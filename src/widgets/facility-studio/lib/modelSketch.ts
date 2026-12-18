/**
 * 파일명: modelSketch.ts
 * 설명: 제작 화면의 작업 평면과 면 이동을 부품 치수와 위치로 변환
 * 작성자: 이희원
 * 작성일자: 2026-12-17
 */
import * as THREE from 'three'
import type { FacilityPart } from '@bem/map3d'

export type SketchTool = 'rectangle' | 'circle' | 'pull'
type Solid = Pick<FacilityPart, 'shape' | 'position' | 'size' | 'rotation' | 'tiltX' | 'tiltY'>
export type SketchResult = { solid: Solid; target?: string; label: string }

const axes = ['x', 'y', 'z'] as const
const up = new THREE.Vector3(0, 0, 1)

/** 화면 투영 과정에서 발생한 부동소수점 오차와 음의 영 제거 */
const clean = (value: number) => {
  const rounded = Math.round(value * 1e6) / 1e6
  return Object.is(rounded, -0) ? 0 : rounded
}

/** 모델 단위로 환산한 위치와 치수의 직렬화 */
const vector = (point: THREE.Vector3) => ({
  x: clean(point.x),
  y: clean(point.y),
  z: clean(point.z),
})

/** 제작 화면 회전을 부품 계약의 각도 단위로 변환 */
const orientation = (angles: THREE.Euler) => ({
  rotation: clean(THREE.MathUtils.radToDeg(angles.z)),
  tiltX: clean(THREE.MathUtils.radToDeg(angles.x)),
  tiltY: clean(THREE.MathUtils.radToDeg(angles.y)),
})

/**
 * 화면 광선이 닿은 평면 기준으로 스케치 또는 밀기 동작 시작
 * @param tool 선택한 형상 도구
 * @param ray 제작 캔버스의 시작 광선
 * @param hit 시작 지점의 부품 교차 정보
 * @param camera 편집 시점
 * @param viewport 캔버스 표시 영역
 * @param start 포인터 시작 좌표
 * @param height 새 부품의 돌출 길이
 * @returns 현재 포인터에서 미리보기와 확정에 공통으로 사용할 치수 계산 함수
 * @throws 곡면을 선택하거나 작업 평면을 찾지 못한 경우
 */
export const beginSketch = (
  tool: SketchTool,
  ray: THREE.Ray,
  hit: THREE.Intersection | undefined,
  camera: THREE.PerspectiveCamera,
  viewport: DOMRect,
  start: PointerEvent,
  height: number,
) => {
  // 원통 옆면은 평면이 아니므로 밑면과 윗면만 작업 대상으로 허용
  const mesh = hit?.object
  const round = mesh instanceof THREE.Mesh && mesh.geometry instanceof THREE.CylinderGeometry
  const local = hit?.face?.normal ?? up
  if (round && Math.abs(local.z) < 0.999) throw new Error('원통의 윗면이나 평평한 면을 선택하세요.')
  const root = mesh?.parent
  const rotation = root?.quaternion.clone() ?? new THREE.Quaternion()
  const axis = axes.find((key) => Math.abs(local[key]) > 0.999)
  if (!axis) throw new Error('평평한 면을 선택하세요.')
  const normal = new THREE.Vector3()
  normal[axis] = Math.sign(local[axis])
  normal.applyQuaternion(rotation)
  const anchor = hit?.point ?? ray.intersectPlane(new THREE.Plane(up, 0), new THREE.Vector3())
  if (!anchor) throw new Error('시점을 돌려 작업할 면을 선택하세요.')

  if (tool === 'pull') {
    if (!root || !hit) throw new Error('크기를 바꿀 부품의 평평한 면에서 드래그하세요.')
    const target: string = root.userData.id
    const size = root.scale.clone().multiplyScalar(1000)
    const position = root.position.clone().multiplyScalar(1000)
    const angles = new THREE.Euler().setFromQuaternion(rotation, 'ZXY')
    // 시작점을 지나고 이동 축을 포함하는 평면에서 원근을 반영한 실제 이동량 산출
    const lateral = ray.direction.clone().projectOnPlane(normal)
    const dragPlane = new THREE.Plane().setFromNormalAndCoplanarPoint(lateral.normalize(), anchor)
    // 면을 정면에서 보는 경우에만 수직 드래그를 화면 깊이 기준으로 환산
    const front = Math.abs(ray.direction.dot(normal)) > 0.98
    const depth = -anchor.clone().applyMatrix4(camera.matrixWorldInverse).z
    const mmPerPixel =
      (2000 * depth * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2))) / viewport.height

    return (current: THREE.Ray, event: PointerEvent): SketchResult | undefined => {
      let distance = (start.clientY - event.clientY) * mmPerPixel
      if (!front) {
        const point = current.intersectPlane(dragPlane, new THREE.Vector3())
        if (!point) return
        distance = point.sub(anchor).dot(normal) * 1000
      }

      const step = event.altKey ? 1 : 10
      const next = size.clone()
      next[axis] = THREE.MathUtils.clamp(size[axis] + Math.round(distance / step) * step, 1, 100000)

      // 반대쪽 면을 고정하기 위해 증가한 길이의 절반만 중심 이동
      const centre = position.clone().addScaledVector(normal, (next[axis] - size[axis]) / 2)
      return {
        target,
        label: `${axis.toUpperCase()}  ${Math.round(next[axis])} mm`,
        solid: {
          shape: round ? 'cylinder' : 'box',
          position: vector(centre),
          size: vector(next),
          ...orientation(angles),
        },
      }
    }
  }

  if (!Number.isFinite(height) || height < 1 || height > 100000)
    throw new Error('돌출 길이는 1~100,000 mm로 입력하세요.')
  const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(normal, anchor)
  const u = (
    axis === 'x' ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0)
  ).applyQuaternion(rotation)
  const v = normal.clone().cross(u).normalize()
  const angles = new THREE.Euler().setFromRotationMatrix(
    new THREE.Matrix4().makeBasis(u, v, normal),
    'ZXY',
  )
  const circle = tool === 'circle'
  const origin = root?.position ?? new THREE.Vector3()
  const offset = anchor.clone().sub(origin)
  const base = origin.clone().addScaledVector(normal, offset.dot(normal))
  const firstStep = start.altKey ? 1 : 10
  const x0 = Math.round((offset.dot(u) * 1000) / firstStep) * firstStep
  const y0 = Math.round((offset.dot(v) * 1000) / firstStep) * firstStep

  return (current: THREE.Ray, event: PointerEvent): SketchResult | undefined => {
    const point = current.intersectPlane(plane, new THREE.Vector3())
    if (!point) return
    const step = event.altKey ? 1 : 10
    const relative = point.sub(base).multiplyScalar(1000)
    const dx = Math.round(relative.dot(u) / step) * step - x0
    const dy = Math.round(relative.dot(v) / step) * step - y0
    const diameter = 2 * Math.round(Math.hypot(dx, dy) / step) * step
    const x = circle ? diameter : Math.abs(dx)
    const y = circle ? diameter : Math.abs(dy)
    if (!x || !y || Math.max(x, y) > 100000) return
    const centre = base
      .clone()
      .multiplyScalar(1000)
      .addScaledVector(u, circle ? x0 : x0 + dx / 2)
      .addScaledVector(v, circle ? y0 : y0 + dy / 2)
      .addScaledVector(normal, height / 2)
    return {
      label: `${circle ? 'Ø ' + diameter : x + ' × ' + y} × ${height} mm`,
      solid: {
        shape: circle ? 'cylinder' : 'box',
        position: vector(centre),
        size: { x, y, z: height },
        ...orientation(angles),
      },
    }
  }
}
