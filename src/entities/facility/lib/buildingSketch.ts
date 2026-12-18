/**
 * 파일명: buildingSketch.ts
 * 설명: 작업면 좌표 변환과 폐합 윤곽 및 평행선 계산
 * 작성자: 이희원
 * 작성일자: 2026-12-17
 */
import { Plane, Ray, Vector2, Vector3 } from 'three'
import type { BuildingFeature, Point3 } from '@bem/map3d'

export type ProfileTool = 'line' | 'rectangle' | 'circle' | 'polygon' | 'arc'
export type XY = { x: number; y: number }
export type WorkPlane = ReturnType<typeof workPlane>

/**
 * 수직면의 위쪽과 수평면의 지도 방향을 보존하는 직교 기저 계산
 * @param origin 작업 기준점
 * @param normal 바깥쪽 법선
 * @returns 평면과 양방향 좌표 변환
 */
export const workPlane = (origin: Vector3, normal: Vector3) => {
  const n = normal.clone().normalize()
  const u =
    Math.abs(n.z) > 0.99999
      ? new Vector3(1, 0, 0).projectOnPlane(n).normalize()
      : new Vector3(-n.y, n.x, 0).normalize()
  const v = n.clone().cross(u)
  const plane = new Plane().setFromNormalAndCoplanarPoint(n, origin)
  const world = ({ x, y }: XY) => origin.clone().addScaledVector(u, x).addScaledVector(v, y)
  const local = (p: Point3) => {
    const d = new Vector3(p.x, p.y, p.z).sub(origin)
    return new Vector2(d.dot(u), d.dot(v))
  }
  return { origin, n, u, v, plane, world, local }
}

/**
 * 기준 돌출의 끝 면에 놓인 후속 가공의 위치와 관통 거리 동기화
 * @param features 배치 좌표 기준의 원본 가공 이력
 * @param depth 새 돌출 깊이
 * @returns 편집 전 명세를 유지하는 새 가공 이력
 */
export const resizeExtrusion = (features: BuildingFeature[], depth: number) => {
  const [base, ...rest] = features
  const axis = new Vector3().copy(base.normal)
  const end = new Vector3().copy(base.origin).addScaledVector(axis, base.depth)
  const shift = depth - base.depth
  const operations = rest.map((feature) => {
    const origin = new Vector3().copy(feature.origin)
    if (axis.dot(feature.normal) < 0.99999 || Math.abs(origin.clone().sub(end).dot(axis)) > 0.1)
      return feature

    const { x, y, z } = origin.addScaledVector(axis, shift)
    return {
      ...feature,
      origin: { x, y, z },
      depth: feature.through ? Math.max(feature.depth, depth + 1) : feature.depth,
    }
  })
  return [{ ...base, depth }, ...operations]
}

/**
 * 전체 끝면과 양옆이 직각인 측면은 원본 단면에서 직접 이동해 부동소수점 잔여면 방지
 * @param base 원래 돌출
 * @param face 배치 좌표로 변환한 선택 면
 * @param distance 바깥쪽으로 이동할 거리
 * @returns 직접 수정할 수 있는 단면 또는 부분 가공이 필요한 경우 미반환
 */
export const moveProfileFace = (base: BuildingFeature, face: BuildingFeature, distance: number) => {
  const axis = new Vector3().copy(base.normal)
  const origin = new Vector3().copy(base.origin)
  const delta = new Vector3().copy(face.origin).sub(origin)
  const sign = axis.dot(face.normal)
  const tolerance = 0.02
  if (Math.abs(sign) > 0.99999) {
    if (Math.abs(delta.dot(axis) - (sign > 0 ? base.depth : 0)) > tolerance) return
    if (sign < 0) origin.addScaledVector(axis, -distance)
    const { x, y, z } = origin
    return { ...base, origin: { x, y, z }, depth: base.depth + distance }
  }
  if (Math.abs(sign) > 1e-6 || base.inset || base.holes?.length) return
  const u = new Vector3().copy(base.horizontal)
  const v = axis.cross(u)
  const direction = new Vector2(u.dot(face.normal), v.dot(face.normal)).normalize()
  const pick = new Vector2(u.dot(delta), v.dot(delta))
  const points = base.points.map((p) => new Vector2().copy(p))
  const count = points.length
  for (const [i, a] of points.entries()) {
    const b = points[(i + 1) % count]
    const edge = b.clone().sub(a)
    const offset = pick.clone().sub(a)
    if (
      Math.abs(direction.dot(offset)) > tolerance ||
      Math.abs(direction.dot(edge)) > tolerance ||
      offset.dot(edge) < 0 ||
      offset.dot(edge) > edge.lengthSq()
    )
      continue

    const prev = points[(i + count - 1) % count]
    const next = points[(i + 2) % count]
    const adjacent = [a.clone().sub(prev), b.clone().sub(next)]
    if (adjacent.some((d) => Math.abs(direction.cross(d)) > tolerance)) return
    if (adjacent.some((d) => d.lengthSq() + d.dot(direction) * distance <= 0))
      throw new Error('이동할 면이 이웃 모서리를 넘어갑니다. 이동량을 줄이세요.')
    a.addScaledVector(direction, distance)
    b.addScaledVector(direction, distance)
    return { ...base, points: points.map(({ x, y }) => ({ x, y })) }
  }
}

/**
 * 작업면 위 요소 스냅을 격자보다 우선하고 축 잠금 적용
 * @param frame 고정된 작업면
 * @param ray 밀리미터 광선
 * @param snap 화면에서 선택한 꼭짓점 또는 선
 * @param step 기준점 기준 양자화 간격
 * @param axis 축 잠금 시작점
 * @returns 평면 좌표 또는 평행 시 미선택
 */
export const projectSketch = (
  frame: WorkPlane,
  ray: Ray,
  snap: Vector3 | undefined,
  step: number,
  axis?: Vector2,
) => {
  const exact = snap && Math.abs(frame.plane.distanceToPoint(snap)) < 0.1
  const point = exact ? snap : ray.intersectPlane(frame.plane, new Vector3())
  if (!point) return
  const p = frame.local(point)
  if (!exact) p.divideScalar(step).round().multiplyScalar(step)
  if (axis) {
    if (Math.abs(p.x - axis.x) > Math.abs(p.y - axis.y)) p.y = axis.y
    else p.x = axis.x
  }
  return p
}

/**
 * 선의 두께와 원의 반지름 및 세 점을 통과하는 호로 폐합 단면 구성
 * @param tool 윤곽 작성 방식
 * @param points 순서대로 선택한 작업면 점
 * @param width 선 또는 곡면 벽의 전체 폭
 * @param arcWall 원호 중심선을 기준으로 양쪽에 벽 두께를 적용할지 여부
 * @returns 돌출 가능한 선분 목록
 */
export const profilePoints = (
  tool: ProfileTool,
  points: Vector2[],
  width: number,
  arcWall = false,
) => {
  const [a, b, c] = points
  if (!b || tool === 'polygon') return points
  if (a.distanceTo(b) < 1) throw new Error('서로 다른 위치를 지정하세요.')
  if (tool === 'rectangle') return [a, new Vector2(b.x, a.y), b, new Vector2(a.x, b.y)]
  if (tool === 'line') {
    const side = b
      .clone()
      .sub(a)
      .normalize()
      .rotateAround(new Vector2(), Math.PI / 2)
      .multiplyScalar(width / 2)
    return [a.clone().sub(side), b.clone().sub(side), b.clone().add(side), a.clone().add(side)]
  }
  if (tool === 'arc' && !c) return points
  let center = a
  let start = 0
  let span = Math.PI * 2
  if (tool === 'arc') {
    const d = b.clone().sub(a)
    const e = c.clone().sub(a)
    const det = 2 * d.cross(e)
    if (Math.abs(det) < 1) throw new Error('호의 중간점을 직선 밖으로 옮기세요.')
    center = new Vector2(
      d.lengthSq() * e.y - e.lengthSq() * d.y,
      e.lengthSq() * d.x - d.lengthSq() * e.x,
    )
      .divideScalar(det)
      .add(a)
    start = a.clone().sub(center).angle()
    span = c.clone().sub(center).angle() - start
    if (span * det < 0) span += Math.sign(det) * Math.PI * 2
  }
  const r = center.distanceTo(tool === 'arc' ? a : b)
  const count = Math.max(
    4,
    Math.ceil(Math.abs(span) / Math.max(0.05, 2 * Math.acos(1 - Math.min(1, 1 / r)))),
  )
  /** 같은 각도 분할을 공유하는 외측과 내측 원호 계산 */
  const arc = (radius: number) =>
    Array.from({ length: count + Number(tool === 'arc') }, (_, i) => {
      const t = start + (span * i) / count
      return new Vector2(Math.cos(t), Math.sin(t)).multiplyScalar(radius).add(center)
    })
  if (tool !== 'arc' || !arcWall) return arc(r)
  if (!Number.isFinite(width) || width < 1 || width >= 2 * r)
    throw new Error('벽 두께는 지름보다 작아야 합니다.')
  return [...arc(r + width / 2), ...arc(r - width / 2).reverse()]
}

/**
 * 인접한 평행선의 교점으로 안쪽 경계 계산
 * @param points 외곽 꼭짓점
 * @param gap 안쪽 이동 거리
 * @returns 벽 두께를 반영한 내부 윤곽
 */
export const insetProfile = (points: Vector2[], gap: number) => {
  const size = points.length
  const area = points.reduce((sum, p, i) => sum + p.cross(points[(i + 1) % size]), 0)
  const inward = points.map((p, i) => {
    const d = points[(i + 1) % size].clone().sub(p).normalize()
    return new Vector2(-d.y, d.x).multiplyScalar(Math.sign(area))
  })
  const inner = points.map((p, i) => {
    const before = inward[(i + size - 1) % size]
    const after = inward[i]
    const scale = 1 + before.dot(after)
    if (scale < 1e-6) throw new Error('되돌아가는 선분을 제거하세요.')
    return before
      .clone()
      .add(after)
      .multiplyScalar(gap / scale)
      .add(p)
  })
  if (
    inner.some((p, i) => {
      const next = (i + 1) % size
      return inner[next].clone().sub(p).dot(points[next].clone().sub(points[i])) <= 0
    })
  )
    throw new Error('옵셋이 커서 내부 윤곽이 사라집니다.')
  return inner
}
