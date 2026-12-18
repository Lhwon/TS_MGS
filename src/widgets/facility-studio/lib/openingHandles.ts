/**
 * 파일명: openingHandles.ts
 * 설명: 벽 정면과 삼차원 뷰의 개구부 치수 변경 및 직접 조작
 * 작성자: 이희원
 * 작성일자: 2026-12-17
 */
import { Vector3, Plane, MathUtils, type Camera, type Ray } from 'three'
import { wallLocalPoint, wallWorldPoint, type wallMountFrame, type WallDoor } from '@bem/map3d'

type Frame = NonNullable<ReturnType<typeof wallMountFrame>>
export type OpeningTarget = { frame: Frame; opening: WallDoor }

/**
 * 반대쪽 경계를 고정하고 벽 폭과 높이 안에서 위치 및 치수 조절
 * @param frame 벽 크기
 * @param original 조작 시작 시점의 개구부
 * @param dx 벽 좌우 변위
 * @param dz 바닥 기준 높이 변위
 * @param snap 현재 스냅 규칙
 * @param handle 조절할 모서리 또는 변
 * @returns 원본 식별자를 유지한 개구부
 */
export const adjustOpening = (
  frame: { width: number; height: number },
  original: WallDoor,
  dx: number,
  dz: number,
  snap: (mm: number) => number,
  handle?: string,
): WallDoor => {
  const clamp = MathUtils.clamp
  const window = original.kind === 'window' || original.kind === 'opening'
  const canLift = window || !!original.modelId
  const sill = original.sill ?? 0
  const half = frame.width / 2
  if (!handle) {
    const limit = half - original.width / 2
    return {
      ...original,
      offset: dx === 0 ? original.offset : clamp(snap(original.offset + dx), -limit, limit),
      ...(canLift && dz !== 0
        ? { sill: clamp(snap(sill + dz), 0, Math.max(0, frame.height - original.height)) }
        : {}),
    }
  }
  let left = original.offset - original.width / 2
  let right = original.offset + original.width / 2
  let bottom = sill
  let top = sill + original.height
  if (handle.includes('w')) left = clamp(snap(left + dx), -half, right - 100)
  if (handle.includes('e')) right = clamp(snap(right + dx), left + 100, half)
  if (handle.includes('n')) top = clamp(snap(top + dz), bottom + 200, frame.height)
  if (window && handle.includes('s')) bottom = clamp(snap(bottom + dz), 0, top - 200)
  return {
    ...original,
    offset: (right + left) / 2,
    width: right - left,
    height: top - bottom,
    ...(window ? { sill: bottom } : {}),
  }
}

/**
 * 선택 개구부의 중심과 모서리를 카메라에 투영하고 드래그 종료 시 한 번만 반영
 * @param host 화면 포인터 영역
 * @param camera 편집 시점
 * @param events 선택과 투영 및 문서 반영 동작
 */
export const createOpeningHandles = (
  host: HTMLElement,
  camera: Camera,
  events: {
    target: () => OpeningTarget | undefined
    ray: (event: PointerEvent) => Ray
    snap: (value: number, free: boolean) => number
    apply: (opening: WallDoor) => void
    render: () => void
    preview: (frame: Frame, opening: WallDoor, event: PointerEvent) => void
  },
) => {
  let drag:
    | {
        id: number
        target: OpeningTarget
        event: PointerEvent
        next: WallDoor
        start: Vector3
        plane: Plane
        handle?: string
      }
    | undefined
  /** 벽의 앞면과 뒷면 중 카메라 쪽 표면까지의 로컬 거리 계산 */
  const face = (frame: Frame) => {
    const eye = wallLocalPoint(frame.instance, camera.position.clone().multiplyScalar(1000))
    return frame.center.y + ((eye.y < frame.center.y ? -1 : 1) * frame.depth) / 2
  }
  /** 시작 평면의 교차점을 로컬 좌표로 변환 */
  const project = (e: PointerEvent, plane: Plane, frame: Frame) => {
    const world = events.ray(e).intersectPlane(plane, new Vector3())
    if (!world) return
    const { x, y, z } = wallLocalPoint(frame.instance, world.multiplyScalar(1000))
    return new Vector3(x, y, z)
  }
  /** 선택 변경과 포인터 취소 시 문서 반영 방지 */
  const cancel = () => {
    drag = undefined
    events.render()
  }
  const buttons = ['move', 'w', 'e', 'n', 's', 'nw', 'ne', 'sw', 'se'].map((key) => {
    const handle = key === 'move' ? undefined : key
    const button = document.createElement('button')
    button.type = 'button'
    button.className = 'facility-direct-handle'
    button.hidden = true
    button.dataset.testid = 'opening-3d-' + key
    button.style.cursor = handle ? handle + '-resize' : 'move'
    button.textContent = handle ? '' : '✥'
    button.setAttribute('aria-label', handle ? '개구부 크기 조절 ' + key : '개구부 이동')
    button.addEventListener('pointerdown', (e) => {
      const target = events.target()
      if (!target || drag || e.button !== 0) return
      const { frame, opening } = target
      const angle = MathUtils.degToRad(frame.instance.rotation)
      const point = wallWorldPoint(frame.instance, { ...frame.center, y: face(frame) })
      const plane = new Plane().setFromNormalAndCoplanarPoint(
        new Vector3(-Math.sin(angle), Math.cos(angle), 0),
        new Vector3(point.x, point.y, point.z).multiplyScalar(0.001),
      )
      const start = project(e, plane, frame)
      if (!start) return
      button.focus()
      button.setPointerCapture(e.pointerId)
      drag = { id: e.pointerId, target, start, plane, handle, next: opening, event: e }
    })
    /** 현재 포인터의 축 제한과 스냅을 적용한 임시 치수 계산 */
    const update = (e: PointerEvent) => {
      if (!drag || drag.id !== e.pointerId) return
      const { frame, opening } = drag.target
      const p = project(e, drag.plane, frame)
      if (!p) return
      const delta = p.sub(drag.start)
      if (e.shiftKey && !handle) delta[Math.abs(delta.x) > Math.abs(delta.z) ? 'z' : 'x'] = 0
      drag.next =
        delta.lengthSq() < 1e-6
          ? opening
          : adjustOpening(
              frame,
              opening,
              delta.x,
              delta.z,
              (value) => events.snap(value, e.altKey),
              handle,
            )
      drag.event = e
      events.render()
    }
    button.addEventListener('pointermove', update)
    button.addEventListener('pointerup', (e) => {
      if (!drag || drag.id !== e.pointerId) return
      update(e)
      const { target, next } = drag
      cancel()
      const current = events.target()
      if (
        current?.opening === target.opening &&
        current.frame.instance.id === target.frame.instance.id &&
        JSON.stringify(next) !== JSON.stringify(target.opening)
      )
        events.apply(next)
    })
    button.addEventListener('lostpointercapture', cancel)
    button.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && drag) {
        e.stopPropagation()
        cancel()
      }
    })
    host.append(button)
    return { button, handle }
  })
  /** 활성 작업 면에서만 개구부 조절점 표시 */
  const draw = () => {
    const target = events.target()
    if (drag && drag.target.opening !== target?.opening) drag = undefined
    if (drag) events.preview(drag.target.frame, drag.next, drag.event)
    const width = host.clientWidth
    const height = host.clientHeight
    for (const { button, handle } of buttons) {
      if (!target) {
        if (!button.hidden) button.hidden = true
        continue
      }
      const { frame } = target
      const opening = drag?.next ?? target.opening
      if (handle?.includes('s') && opening.kind !== 'window' && opening.kind !== 'opening') {
        button.hidden = true
        continue
      }
      const local = wallWorldPoint(frame.instance, {
        x:
          frame.center.x +
          opening.offset +
          (handle?.includes('w') ? -0.5 : handle?.includes('e') ? 0.5 : 0) * opening.width,
        y: face(frame),
        z:
          frame.center.z +
          (opening.sill ?? 0) +
          (handle?.includes('n') ? 1 : handle?.includes('s') ? 0 : 0.5) * opening.height,
      })
      const p = new Vector3(local.x, local.y, local.z).multiplyScalar(0.001).project(camera)
      button.hidden = Math.abs(p.z) > 1
      button.style.left = ((1 + p.x) * width) / 2 + 'px'
      button.style.top = ((1 - p.y) * height) / 2 + 'px'
    }
  }
  return { draw, dispose: () => buttons.forEach(({ button }) => button.remove()) }
}
