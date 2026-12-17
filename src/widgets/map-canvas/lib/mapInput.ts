/**
 * 파일명: mapInput.ts
 * 설명: 지도 포인터 및 키보드 이동과 드래그 세션 처리
 * 작성자: 이희원
 * 작성일자: 2026-12-12
 */
import { createSpacePan } from '@/shared/lib/input/spacePan.ts'
import type * as THREE from 'three'
import { toCanvasPoint, toScreen } from './coordinates.ts'
import type { MapDocument } from '@/entities/map/model/map.ts'
import { pickMgsNode, type MapPoint } from '@/entities/map/model/interaction.ts'

export interface MapEvents {
  captureContext?: () => () => boolean
  click(id: number | null, x: number, y: number): void
  context(
    id: number | null,
    x: number,
    y: number,
    screenX: number,
    screenY: number,
    distance: number,
    unitsPerPixel: number,
  ): void
  area(
    start: {
      x: number
      y: number
    },
    end: {
      x: number
      y: number
    },
    adding: boolean,
    client?: MapPoint,
  ): void
  cursor(x: number, y: number): MapPoint | void
  cursorLeave(): void
  zoom(value: number): void
}

interface InputSurface {
  host: HTMLElement
  canvas: HTMLCanvasElement
  camera: THREE.OrthographicCamera
  events: MapEvents
  onNavigate: () => void
  bounds: () => { viewportWidth: number; viewportHeight: number }
  documentData: () => MapDocument | null | undefined
  screenToWorld: (x: number, y: number) => THREE.Vector3
  getScale: () => number
  setScale: (scale: number) => void
  requestRender: () => void
}

/**
 * 단일 포인터 세션과 선택 사각형, 십자선, 이동 도구의 수명 관리
 * @param surface 현재 카메라와 표시 중인 문서의 읽기 경계
 * @returns 편집 도구 전환, 조작 취소 및 입력 자원 해제 함수
 */
export const bindMapInput = ({
  host,
  canvas,
  camera,
  events,
  onNavigate,
  bounds,
  documentData,
  screenToWorld,
  getScale,
  setScale,
  requestRender,
}: InputSurface) => {
  let showCrosshair = true
  let toolMode: 'select' | 'add' | 'connect' | 'pan' | 'measure' = 'select'
  let drag: {
    isCurrent?: () => boolean
    pointerId: number
    button: number
    pan: boolean
    anchor: THREE.Vector3
    startX: number
    startY: number
    moved: boolean
  } | null = null
  const selectionBox = document.createElement('div')
  /**
   * 렌더러의 사용자 메뉴와 충돌하는 브라우저 기본 메뉴를 억제하는 우클릭 처리
   *
   * @param event 브라우저 또는 데스크톱에서 전달한 입력 이벤트
   */
  const contextMenu = (event: Event) => event.preventDefault()
  /**
   * 도구 변경 시 이전 드래그를 취소하고 현재 도구에 맞춘 커서 갱신
   *
   * @param tool 현재 활성화할 선택 또는 노드 추가나 연결 도구
   */
  const setTool = (tool: 'select' | 'add' | 'connect' | 'pan' | 'measure') => {
    if (tool !== toolMode) cancelDrag()
    toolMode = tool
    canvas.style.cursor =
      spacePan.active() || toolMode === 'pan'
        ? 'grab'
        : tool === 'add' || tool === 'connect'
          ? 'crosshair'
          : 'default'
  }
  /**
   * 브라우저 입력 위치에서 캔버스 오프셋을 제거하는 화면 상대 좌표 계산
   *
   * @param event 브라우저 또는 데스크톱에서 전달한 입력 이벤트
   * @returns 캔버스 원점 기준 입력 좌표
   */
  const getPointerPosition = (event: MouseEvent) => {
    const { viewportWidth, viewportHeight } = bounds()
    return toCanvasPoint(
      { x: event.clientX, y: event.clientY },
      canvas.getBoundingClientRect(),
      viewportWidth,
      viewportHeight,
    )
  }
  /**
   * 마우스 버튼과 현재 도구에 맞는 선택 또는 드래그 시작 상태를 기록하는 입력 시작 처리
   *
   * @param event 브라우저 또는 데스크톱에서 전달한 입력 이벤트
   */
  const pointerDown = (event: PointerEvent) => {
    if (drag || ![0, 1, 2].includes(event.button)) return
    event.preventDefault()
    const p = getPointerPosition(event)
    const world = screenToWorld(p.x, p.y)
    canvas.focus()
    // 팝업이나 드래그 조작 중 이전 포인터의 작도 치수 해제
    events.cursorLeave()
    if (event.button === 2) {
      const unitsPerPixel = 10 / getScale()
      const target = pickMgsNode(
        documentData()?.nodes ?? [],
        world,
        'right',
        unitsPerPixel,
        documentData()?.units,
      )
      events.context(
        target.node?.id ?? null,
        world.x,
        world.y,
        p.x,
        p.y,
        target.distance,
        unitsPerPixel,
      )
      return
    }
    const pan = event.button === 1 || spacePan.active() || toolMode === 'pan'
    onNavigate()
    canvas.setPointerCapture(event.pointerId)
    // 선택 조작으로 좌표를 변경하지 않고 속성 입력에서만 위치를 편집하는 원본 동작
    drag = {
      isCurrent: events.captureContext?.(),
      pointerId: event.pointerId,
      button: event.button,
      pan,
      anchor: world,
      startX: p.x,
      startY: p.y,
      moved: false,
    }
  }
  /**
   * 클릭한 지도 위치를 중심으로 원본 기본 배율을 적용하는 더블 클릭 확대
   *
   * @param event 브라우저 또는 데스크톱에서 전달한 입력 이벤트
   */
  const doubleClick = (event: MouseEvent) => {
    if (spacePan.active() || toolMode === 'pan') return
    if (event.button !== 0) return
    event.preventDefault()
    onNavigate()
    cancelDrag()
    const pointer = getPointerPosition(event)
    const world = screenToWorld(pointer.x, pointer.y)
    const { viewportWidth, viewportHeight } = bounds()
    const centre = screenToWorld(viewportWidth / 2, viewportHeight / 2)
    camera.position.x += world.x - centre.x
    camera.position.y += world.y - centre.y
    setScale(0.6)
    requestRender()
  }
  /**
   * 작도 미리보기와 같은 지도 좌표를 회전 및 확대 상태에 맞춰 십자선에 투영
   * @param pointer 캔버스의 실제 입력 위치
   * @param world 지도 평면과의 교점
   */
  const updateCursor = (pointer: MapPoint, world: THREE.Vector3) => {
    const placement = events.cursor(world.x, world.y)
    if (!showCrosshair || drag) return

    const { viewportWidth, viewportHeight } = bounds()
    const cursor = placement
      ? toScreen(
          world.set(placement.x, placement.y, 0).project(camera),
          viewportWidth,
          viewportHeight,
        )
      : pointer
    crosshair.style.setProperty('--pointer-x', `${cursor.x}px`)
    crosshair.style.setProperty('--pointer-y', `${cursor.y}px`)
    crosshair.hidden = false
  }

  /**
   * 지도 커서 좌표를 알리고 드래그 미리보기 또는 선택 상자를 갱신하는 포인터 이동 처리
   *
   * @param event 브라우저 또는 데스크톱에서 전달한 입력 이벤트
   */
  const pointerMove = (event: PointerEvent) => {
    const p = getPointerPosition(event)
    const world = screenToWorld(p.x, p.y)
    if (!drag) updateCursor(p, world)
    if (!drag || drag.pointerId !== event.pointerId) return
    crosshair.hidden = true
    if (drag.isCurrent && !drag.isCurrent()) return cancelDrag()
    drag.moved ||= Math.hypot(p.x - drag.startX, p.y - drag.startY) >= (drag.pan ? 1 : 4)
    if (!drag.moved) return
    if (drag.pan) {
      // 포인터 아래 지도 좌표를 고정하여 드래그 중 즉시 화면을 옮기는 이동 처리
      camera.position.x += drag.anchor.x - world.x
      camera.position.y += drag.anchor.y - world.y
      canvas.style.cursor = 'grabbing'
    } else if (toolMode === 'select') {
      Object.assign(selectionBox.style, {
        left: `${Math.min(p.x, drag.startX)}px`,
        top: `${Math.min(p.y, drag.startY)}px`,
        width: `${Math.abs(p.x - drag.startX)}px`,
        height: `${Math.abs(p.y - drag.startY)}px`,
      })
      selectionBox.dataset.operation = p.x > drag.startX ? 'add' : 'remove'
      selectionBox.hidden = false
    }
    requestRender()
  }
  /**
   * 드래그 상태와 이동량을 확인하여 화면 이동 또는 클릭과 영역 선택을 확정하는 입력 종료 처리
   *
   * @param event 브라우저 또는 데스크톱에서 전달한 입력 이벤트
   */
  const pointerUp = (event: PointerEvent) => {
    const previousDrag = drag
    if (
      !previousDrag ||
      previousDrag.pointerId !== event.pointerId ||
      previousDrag.button !== event.button
    )
      return
    if (previousDrag.isCurrent && !previousDrag.isCurrent()) return cancelDrag()
    const p = getPointerPosition(event)
    const world = screenToWorld(p.x, p.y)
    cancelDrag()

    if (previousDrag.moved && previousDrag.pan) {
      camera.position.x += previousDrag.anchor.x - world.x
      camera.position.y += previousDrag.anchor.y - world.y
      requestRender()
    }
    if (previousDrag.pan) return
    if (
      previousDrag.moved ||
      Math.hypot(p.x - previousDrag.startX, p.y - previousDrag.startY) >= 4
    ) {
      if (toolMode === 'select')
        events.area(previousDrag.anchor, world, p.x > previousDrag.startX, {
          x: event.clientX,
          y: event.clientY,
        })
      return
    }
    const target = pickMgsNode(
      documentData()?.nodes ?? [],
      previousDrag.anchor,
      'left',
      10 / getScale(),
      documentData()?.units,
    )
    events.click(target.node?.id ?? null, previousDrag.anchor.x, previousDrag.anchor.y)
  }
  /**
   * 진행 중인 드래그 상태와 선택 상자를 초기화하는 조작 취소
   */
  const cancelDrag = () => {
    const pointer = drag?.pointerId
    drag = null
    if (pointer !== undefined && canvas.hasPointerCapture(pointer))
      canvas.releasePointerCapture(pointer)
    selectionBox.hidden = true
    canvas.style.cursor =
      spacePan.active() || toolMode === 'pan'
        ? 'grab'
        : toolMode === 'select'
          ? 'default'
          : 'crosshair'
    requestRender()
  }
  /**
   * 입력 취소 또는 포인터 캡처 해제에 맞춰 드래그를 정리하는 입력 중단 처리
   */
  const pointerCancel = (event: PointerEvent) => {
    if (drag?.pointerId === event.pointerId) cancelDrag()
  }
  /**
   * 외부 편집 명령이 실행되기 전에 현재 드래그를 종료하는 조작 상태 정리
   */
  const cancelInteraction = () => {
    cancelDrag()
  }
  /**
   * 마우스가 가리키는 지도 좌표를 유지하면서 배율을 조절하는 커서 기준 확대
   *
   * @param event 브라우저 또는 데스크톱에서 전달한 입력 이벤트
   */
  const wheel = (event: WheelEvent) => {
    event.preventDefault()
    if (drag || !event.deltaY) return
    onNavigate()
    const p = getPointerPosition(event)
    const before = screenToWorld(p.x, p.y)
    setScale(getScale() * (event.deltaY < 0 ? 1.2 : 1 / 1.2))
    const after = screenToWorld(p.x, p.y)
    camera.position.x += before.x - after.x
    camera.position.y += before.y - after.y
    updateCursor(p, screenToWorld(p.x, p.y))
    requestRender()
  }
  const spacePan = createSpacePan((pressed) => {
    if (drag?.button === 1) return
    if (!pressed && drag?.pan) cancelDrag()
    canvas.style.cursor = pressed || toolMode === 'pan' ? 'grab' : 'default'
  })
  selectionBox.className = 'mgs-selection-box'
  selectionBox.hidden = true
  const crosshair = document.createElement('div')
  crosshair.className = 'map-crosshair'
  crosshair.hidden = true
  /** 지도 밖의 십자선 숨김 처리 */
  const hideCrosshair = () => {
    crosshair.hidden = true
  }
  /** 캔버스 밖에서 좌표 표시와 노드 배치 미리보기 해제 */
  const pointerLeave = () => {
    hideCrosshair()
    events.cursorLeave()
  }
  /** 조작 중이거나 캔버스를 벗어나면 숨기는 마우스 십자선 표시 설정 */
  const setCrosshair = (visible: boolean) => {
    showCrosshair = visible
    if (!visible) hideCrosshair()
  }

  host.append(crosshair, selectionBox)
  canvas.addEventListener('pointerdown', pointerDown)
  canvas.addEventListener('dblclick', doubleClick)
  canvas.addEventListener('pointermove', pointerMove)
  canvas.addEventListener('pointerleave', pointerLeave)
  canvas.addEventListener('pointerup', pointerUp)
  canvas.addEventListener('pointercancel', pointerCancel)
  canvas.addEventListener('lostpointercapture', pointerCancel)
  canvas.addEventListener('wheel', wheel, { passive: false })
  canvas.addEventListener('contextmenu', contextMenu)

  /** 포인터와 키보드, 캡처 및 화면 오버레이 해제 */
  const dispose = () => {
    cancelInteraction()
    spacePan.dispose()
    canvas.removeEventListener('pointerdown', pointerDown)
    canvas.removeEventListener('dblclick', doubleClick)
    canvas.removeEventListener('pointermove', pointerMove)
    canvas.removeEventListener('pointerleave', pointerLeave)
    canvas.removeEventListener('pointerup', pointerUp)
    canvas.removeEventListener('pointercancel', pointerCancel)
    canvas.removeEventListener('lostpointercapture', pointerCancel)
    canvas.removeEventListener('wheel', wheel)
    canvas.removeEventListener('contextmenu', contextMenu)
    crosshair.remove()
    selectionBox.remove()
  }
  return { dispose, setCrosshair, setTool, cancelInteraction }
}
