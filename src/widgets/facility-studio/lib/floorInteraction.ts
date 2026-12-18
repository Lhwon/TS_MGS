/**
 * 파일명: floorInteraction.ts
 * 설명: 바닥 생성 드래그와 선택 영역의 크기 조절 핸들 관리
 * 작성자: 이희원
 * 작성일자: 2026-12-14
 */
import { Vector3, type Camera } from 'three'
import type { FloorArea, FloorPoint } from '@bem/map3d'
import {
  floorBounds,
  floorRectangle,
  resizeFloorBoundary,
  type FloorBounds,
} from '@/entities/facility/model/floorPlacement.ts'
import { snapToStep } from './transformSnap.ts'

// 평면 축에 대응하는 네 변과 네 모서리의 조작점 구성
const handles = [
  { id: 'top-left', x: 'left', y: 'top', label: '왼쪽 위', cursor: 'nwse-resize' },
  { id: 'top', y: 'top', label: '위', cursor: 'ns-resize' },
  { id: 'top-right', x: 'right', y: 'top', label: '오른쪽 위', cursor: 'nesw-resize' },
  { id: 'right', x: 'right', label: '오른쪽', cursor: 'ew-resize' },
  { id: 'bottom-right', x: 'right', y: 'bottom', label: '오른쪽 아래', cursor: 'nwse-resize' },
  { id: 'bottom', y: 'bottom', label: '아래', cursor: 'ns-resize' },
  { id: 'bottom-left', x: 'left', y: 'bottom', label: '왼쪽 아래', cursor: 'nesw-resize' },
  { id: 'left', x: 'left', label: '왼쪽', cursor: 'ew-resize' },
] as const satisfies {
  id: string
  x?: 'left' | 'right'
  y?: 'bottom' | 'top'
  label: string
  cursor: string
}[]

type Handle = (typeof handles)[number]
type Drag = {
  id: number
  capture: HTMLElement
  start: FloorPoint
  screen: FloorPoint
  selection?: { area: FloorArea; bounds: FloorBounds; handle: Handle }
}

type FloorInteractionOptions = {
  host: HTMLElement
  canvas: HTMLCanvasElement
  camera: Camera
  pick: (event: PointerEvent) => FloorPoint | undefined
  anchor: () => FloorPoint | undefined
  step: () => number
  canResize: () => boolean
  preview: (points?: FloorPoint[]) => void
  dimensions: (event: PointerEvent, width: number, height: number) => void
  commit: (points: FloorPoint[], area?: FloorArea) => void
}

/** 한 번의 바닥 드래그를 미리보기와 문서 확정으로 분리 */
export const createFloorInteraction = (options: FloorInteractionOptions) => {
  const { host, canvas, camera, pick, step, canResize, preview, commit } = options
  const projectedPoint = new Vector3()
  let area: FloorArea | undefined
  let bounds: FloorBounds | undefined
  let previewBounds: FloorBounds | undefined
  let drag: Drag | undefined

  /** 캔버스 또는 크기 핸들에 속한 포인터 조작 시작 */
  const begin = (event: PointerEvent, capture: HTMLElement = canvas, handle?: Handle) => {
    if (drag || !event.isPrimary || event.button !== 0) return false
    const point = pick(event)
    if (!point) return false
    const selection = handle && area && bounds ? { area, bounds, handle } : undefined
    if (handle && (!selection || !canResize())) return false
    drag = {
      id: event.pointerId,
      capture,
      // 이미 지정한 첫 점을 유지하고 크기 조절은 핸들의 누른 위치를 기준으로 처리
      start: selection ? point : (options.anchor() ?? point),
      screen: { x: event.clientX, y: event.clientY },
      selection,
    }
    canvas.focus()
    capture.setPointerCapture(event.pointerId)
    event.preventDefault()
    event.stopImmediatePropagation()
    return true
  }

  /** 고정된 맞은편 경계를 기준으로 이동한 축에만 드래그 변위 적용 */
  const pointsAt = (event: PointerEvent, current: Drag) => {
    if (Math.hypot(event.clientX - current.screen.x, event.clientY - current.screen.y) <= 4) return
    const point = pick(event)
    if (!point) return
    const spacing = event.altKey ? 1 : step()
    /** 활성 스냅 간격으로 평면 좌표 반올림 */
    const snap = (value: number) => snapToStep(value, spacing)
    const selection = current.selection
    if (!selection) {
      const a = { x: snap(current.start.x), y: snap(current.start.y) }
      const b = { x: snap(point.x), y: snap(point.y) }
      if (a.x === b.x || a.y === b.y) return
      return floorRectangle(a, b)
    }
    const { bounds: from, handle, area } = selection
    const next = { ...from }
    const x = 'x' in handle ? handle.x : undefined
    const y = 'y' in handle ? handle.y : undefined
    if (x) {
      const value = from[x] + snap(point.x - current.start.x)
      next[x] = x === 'left' ? Math.min(value, from.right - 1) : Math.max(value, from.left + 1)
    }
    if (y) {
      const value = from[y] + snap(point.y - current.start.y)
      next[y] = y === 'bottom' ? Math.min(value, from.top - 1) : Math.max(value, from.bottom + 1)
    }
    if ((!x || from[x] === next[x]) && (!y || from[y] === next[y])) return
    return resizeFloorBoundary(area.points, from, next)
  }

  /** 이동 중에는 경계 미리보기만 갱신 */
  const move = (event: PointerEvent) => {
    if (drag?.id !== event.pointerId) return false
    const points = pointsAt(event, drag)
    previewBounds = points && floorBounds(points)
    if (previewBounds)
      options.dimensions(
        event,
        Math.round(previewBounds.right - previewBounds.left),
        Math.round(previewBounds.top - previewBounds.bottom),
      )
    preview(points)
    return true
  }

  /** 캡처 해제 및 미확정 경계 복원 */
  const cancel = (event?: PointerEvent) => {
    if (!drag || (event && event.pointerId !== drag.id)) return
    const { capture, id } = drag
    drag = undefined
    previewBounds = undefined
    if (capture.hasPointerCapture(id)) capture.releasePointerCapture(id)
    preview()
  }

  /** 포인터를 놓을 때 현재 대상에 한 번만 경계 반영 */
  const finish = (event: PointerEvent) => {
    const current = drag
    if (!current || current.id !== event.pointerId) return false
    const points = pointsAt(event, current)
    const selection = current.selection
    cancel()
    if (
      !selection &&
      !points &&
      Math.hypot(event.clientX - current.screen.x, event.clientY - current.screen.y) <= 4
    )
      return false
    if (points && (!selection || (selection.area === area && canResize())))
      commit(points, selection?.area)
    return true
  }

  /** Esc 입력 시 진행 중인 드래그만 취소 */
  const cancelByKey = (event: KeyboardEvent) => {
    if (!drag || event.key !== 'Escape') return
    event.preventDefault()
    event.stopPropagation()
    cancel()
  }

  const buttons = handles.map((handle) => {
    const button = document.createElement('button')
    button.type = 'button'
    button.tabIndex = -1
    button.hidden = true
    button.className = 'facility-floor-handle'
    button.dataset.testid = 'floor-resize-' + handle.id
    button.setAttribute('aria-label', handle.label + ' 바닥 크기 조절')
    button.style.cursor = handle.cursor
    button.addEventListener('pointerdown', (event) => begin(event, button, handle))
    button.addEventListener('pointermove', move)
    button.addEventListener('pointerup', finish)
    button.addEventListener('pointercancel', cancel)
    button.addEventListener('lostpointercapture', cancel)
    host.append(button)
    return { button, handle }
  })
  canvas.addEventListener('keydown', cancelByKey)

  /** 선택이 바뀌면 이전 영역의 미확정 크기 변경 폐기 */
  const setArea = (next?: FloorArea) => {
    if (area === next) return
    cancel()
    area = next
    bounds = next && floorBounds(next.points)
  }

  /** 카메라 프레임마다 바닥의 모서리와 변 중앙을 화면으로 투영 */
  const draw = () => {
    const rect = canResize() ? (previewBounds ?? bounds) : undefined
    const width = host.clientWidth
    const height = host.clientHeight
    for (const { button, handle } of buttons) {
      if (!rect) {
        button.hidden = true
        continue
      }
      const x = 'x' in handle ? rect[handle.x] : (rect.left + rect.right) / 2
      const y = 'y' in handle ? rect[handle.y] : (rect.bottom + rect.top) / 2
      const point = projectedPoint.set(x / 1000, y / 1000, 0).project(camera)
      const hidden =
        !Number.isFinite(point.x + point.y) ||
        Math.max(Math.abs(point.x), Math.abs(point.y), Math.abs(point.z)) > 1
      button.hidden = hidden && drag?.capture !== button
      if (hidden) continue
      button.style.left = `${((point.x + 1) * width) / 2}px`
      button.style.top = `${((1 - point.y) * height) / 2}px`
    }
  }

  /** 포인터 캡처와 바닥에 연결된 화면 요소 정리 */
  const dispose = () => {
    cancel()
    canvas.removeEventListener('keydown', cancelByKey)
    for (const { button } of buttons) button.remove()
  }

  return { begin, move, finish, cancel, setArea, draw, dispose, active: () => !!drag }
}
