/**
 * 파일명: buildingFace.ts
 * 설명: 실제 렌더링 메시의 선택 면 외곽과 내부 개구부 추출
 * 작성자: 이희원
 * 작성일자: 2026-12-17
 */
import { Matrix4, ShapeUtils, Vector2, Vector3, type BufferGeometry } from 'three'
import { workPlane, type XY } from './buildingSketch.ts'

// GLB 단정밀도 변환에 따른 동일 좌표 판정 공차(mm)
const tolerance = 0.02

/** 경계 내부의 점 여부를 수평 교차 횟수로 판정 */
export const containsPoint = (points: XY[], p: XY) => {
  let inside = false
  for (const [i, a] of points.entries()) {
    const b = points[(i + 1) % points.length]
    if (a.y > p.y !== b.y > p.y && p.x < a.x + ((p.y - a.y) * (b.x - a.x)) / (b.y - a.y))
      inside = !inside
  }
  return inside
}

/**
 * 절삭으로 생긴 짧은 변의 양 끝을 동시에 지우지 않도록 구간별 최대 편차점 보존
 * @param loop 닫힌 면의 경계점
 * @returns 모서리를 유지한 단면
 */
const simplify = (loop: Vector2[]) => {
  if (loop.length < 4) return loop
  const center = loop.reduce((sum, p) => sum.add(p), new Vector2()).divideScalar(loop.length)
  const first = loop.reduce(
    (best, p, i) => (p.distanceToSquared(center) > loop[best].distanceToSquared(center) ? i : best),
    0,
  )
  loop = loop.slice(first).concat(loop.slice(0, first))
  const keep = new Set([0])
  const pending = [[0, loop.length]]
  while (pending.length) {
    const range = pending.pop()
    if (!range) break
    const [start, end] = range
    const a = loop[start]
    const d = loop[end % loop.length].clone().sub(a)
    const length = d.lengthSq()
    let max = tolerance * tolerance
    let split = start
    for (let index = start + 1; index < end; index++) {
      const offset = loop[index].clone().sub(a)
      if (length) offset.addScaledVector(d, -Math.max(0, Math.min(1, offset.dot(d) / length)))
      if (offset.lengthSq() > max) {
        max = offset.lengthSq()
        split = index
      }
    }
    if (split === start) continue
    keep.add(split)
    pending.push([start, split], [split, end])
  }
  return loop.filter((_, i) => keep.has(i))
}

/**
 * 역방향으로 공유되는 선분을 소거하고 선택 지점을 포함하는 면만 반환
 * @param geometry 배치 전 삼각형 메시
 * @param world 배치 좌표를 밀리미터로 변환하는 행렬
 * @param point 선택한 화면 교차점
 * @param normal 가시 면의 월드 법선
 * @returns 단일 연결 영역의 작업면과 바깥 윤곽 및 구멍
 * @throws 열린 경계 또는 분리할 수 없는 교차 형상 오류
 */
export const faceRegion = (
  geometry: BufferGeometry,
  world: Matrix4,
  point: Vector3,
  normal: Vector3,
) => {
  const frame = workPlane(point, normal)
  const attr = geometry.getAttribute('position')
  const index = geometry.index
  const count = index?.count ?? attr.count
  const points: Vector2[] = []
  const vertices = new Map<string, number>()
  const edges = new Map<string, [number, number]>()
  const a = new Vector3()
  const b = new Vector3()
  const c = new Vector3()

  /** 동일 점의 인덱스 공유 */
  const register = (v: Vector3) => {
    const p = frame.local(v)
    const key = Math.round(p.x * 1000) + ',' + Math.round(p.y * 1000)
    const existing = vertices.get(key)
    if (existing !== undefined) return existing
    vertices.set(key, points.length)
    return points.push(p) - 1
  }
  /** 같은 평면의 삼각형이 공유하는 내부 대각선 소거 */
  const add = (from: number, to: number) => {
    if (from !== to && !edges.delete(to + ':' + from)) edges.set(from + ':' + to, [from, to])
  }
  /** 렌더링 인덱스와 인스턴스 행렬을 반영한 정점 복원 */
  const read = (i: number, v: Vector3) =>
    v.fromBufferAttribute(attr, index ? index.getX(i) : i).applyMatrix4(world)

  for (let i = 0; i < count; i += 3) {
    if (
      Math.abs(frame.plane.distanceToPoint(read(i, a))) > tolerance ||
      Math.abs(frame.plane.distanceToPoint(read(i + 1, b))) > tolerance ||
      Math.abs(frame.plane.distanceToPoint(read(i + 2, c))) > tolerance
    )
      continue
    const u = register(a)
    const v = register(b)
    const w = register(c)
    if (points[v].clone().sub(points[u]).cross(points[w].clone().sub(points[u])) <= 0) continue
    add(u, v)
    add(v, w)
    add(w, u)
  }

  // 절삭 결과의 긴 변과 맞닿은 여러 짧은 변을 같은 구간으로 분할
  const boundary = [...edges.values()]
  if (!boundary.length || boundary.length > 2048)
    throw new Error('선택 면의 경계를 분리할 수 없습니다.')
  const ends = new Set(boundary.flat())
  edges.clear()
  for (const [from, to] of boundary) {
    const dir = points[to].clone().sub(points[from])
    const length = dir.length()
    dir.normalize()
    const splits: { id: number; distance: number }[] = []
    for (const id of ends) {
      if (id === from || id === to) continue
      const diff = points[id].clone().sub(points[from])
      const distance = diff.dot(dir)
      if (
        distance > tolerance &&
        distance < length - tolerance &&
        Math.abs(dir.cross(diff)) < tolerance
      )
        splits.push({ id, distance })
    }
    let last = from
    for (const { id } of splits.sort((l, r) => l.distance - r.distance)) {
      add(last, id)
      last = id
    }
    add(last, to)
  }
  const next = new Map(edges.values())
  if (next.size !== edges.size) throw new Error('선택한 면의 경계가 분기됩니다.')
  const loops: Vector2[][] = []
  while (next.size) {
    const first = next.keys().next().value
    if (first === undefined) break
    const loop: Vector2[] = []
    let current = first
    do {
      const end = next.get(current)
      if (end === undefined) throw new Error('면의 경계가 닫히지 않았습니다.')
      next.delete(current)
      loop.push(points[current])
      current = end
    } while (current !== first)
    const contour = simplify(loop)
    if (contour.length >= 3) loops.push(contour)
  }
  const outer = loops
    .filter((loop) => ShapeUtils.area(loop) > 0)
    .sort((l, r) => ShapeUtils.area(l) - ShapeUtils.area(r))
  const path = outer.find((loop) => containsPoint(loop, new Vector2()))
  if (!path) throw new Error('모서리에서 떨어진 면 안쪽을 선택하세요.')
  const holes = loops.filter(
    (loop) => ShapeUtils.area(loop) < 0 && outer.find((o) => containsPoint(o, loop[0])) === path,
  )
  return { frame, path, holes }
}
