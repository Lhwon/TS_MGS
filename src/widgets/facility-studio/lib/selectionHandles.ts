/**
 * 파일명: selectionHandles.ts
 * 설명: 모델의 바깥 모서리를 화면으로 투영하여 편집 핸들 위치 계산
 * 작성자: 이희원
 * 작성일자: 2026-11-24
 */
import * as THREE from 'three'

export type SelectionProjection = { bounds: THREE.Box3; transform: THREE.Matrix4 }
type Corner = { local: THREE.Vector3; screen: THREE.Vector2; index: number }
type HandlePoint = { screen: THREE.Vector2; anchor: THREE.Vector3; outward: THREE.Vector2 }

/** 외곽선에서 보이는 변의 중앙과 모서리를 실제 모델 축과 연결 */
export const projectSelectionHandles = (
  selection: SelectionProjection,
  camera: THREE.Camera,
  width: number,
  height: number,
) => {
  const { bounds, transform } = selection
  if (bounds.isEmpty()) return
  const points = new Map<string, HandlePoint>()
  /** 장면 좌표의 화면 투영 */
  const project = (local: THREE.Vector3) => {
    const p = local.clone().applyMatrix4(transform).project(camera)
    if (!Number.isFinite(p.x) || !Number.isFinite(p.y) || p.z < -1 || p.z > 1) return
    return new THREE.Vector2(((p.x + 1) * width) / 2, ((1 - p.y) * height) / 2)
  }
  const center = bounds.getCenter(new THREE.Vector3())
  const centerScreen = project(center)
  if (!centerScreen) return
  const corners: Corner[] = []
  for (let index = 0; index < 8; index++) {
    const local = new THREE.Vector3(
      index & 1 ? bounds.max.x : bounds.min.x,
      index & 2 ? bounds.max.y : bounds.min.y,
      index & 4 ? bounds.max.z : bounds.min.z,
    )
    const screen = project(local)
    if (!screen) return
    corners.push({ local, screen, index })
  }
  const sorted = [...corners].sort((a, b) => a.screen.x - b.screen.x || a.screen.y - b.screen.y)
  /** 투영 경계의 반쪽 윤곽 계산 */
  const hullHalf = (row: Corner[]) => {
    const hull: Corner[] = []
    for (const corner of row) {
      while (hull.length >= 2) {
        const a = hull.at(-2)!.screen
        const b = hull.at(-1)!.screen
        if (b.clone().sub(a).cross(corner.screen.clone().sub(a)) > 0.01) break
        hull.pop()
      }
      hull.push(corner)
    }
    return hull.slice(0, -1)
  }
  const hull = [...hullHalf(sorted), ...hullHalf(sorted.reverse())]
  if (hull.length < 3) return
  const edges = hull.map((a, index) => {
    const b = hull[(index + 1) % hull.length]
    const direction = b.screen.clone().sub(a.screen)
    return {
      a,
      b,
      length: direction.length(),
      normal: new THREE.Vector2(direction.y, -direction.x).normalize(),
    }
  })
  const usedEdges = new Set<(typeof edges)[number]>()
  for (const [axis, bit] of [
    ['x', 1],
    ['z', 4],
    ['y', 2],
  ] as const) {
    for (const positive of [true, false]) {
      const face = positive ? bounds.max[axis] : bounds.min[axis]
      const opposite = positive ? bounds.min[axis] : bounds.max[axis]
      const sidePoint = center.clone()
      sidePoint[axis] = face
      const oppositePoint = center.clone()
      oppositePoint[axis] = opposite
      const direction = project(sidePoint)!.sub(project(oppositePoint)!)
      if (direction.length() < 6) continue
      direction.normalize()
      let edge: (typeof edges)[number] | undefined
      let score = 0.35
      for (const candidate of edges) {
        if (
          candidate.length < 16 ||
          usedEdges.has(candidate) ||
          !!(candidate.a.index & bit) !== positive ||
          !!(candidate.b.index & bit) !== positive
        )
          continue
        const alignment = candidate.normal.dot(direction)
        if (alignment <= score) continue
        score = alignment
        edge = candidate
      }
      if (!edge) {
        // 얇은 면은 모서리 핸들과 겹치지 않도록 길이 축의 바깥쪽에 배치
        const outward = project(sidePoint)!.sub(project(oppositePoint)!)
        if (outward.length() < 28) continue
        const reach = Math.max(
          ...corners.map((corner) => corner.screen.clone().sub(centerScreen).dot(direction)),
        )
        points.set(positive ? axis : axis + '-min', {
          screen: centerScreen.clone().addScaledVector(direction, reach + 17),
          anchor: oppositePoint,
          outward,
        })
        continue
      }
      usedEdges.add(edge)
      const centerOfEdge = edge.a.local.clone().lerp(edge.b.local, 0.5)
      const anchor = centerOfEdge.clone()
      anchor[axis] = opposite
      points.set(positive ? axis : `${axis}-min`, {
        screen: edge.a.screen.clone().lerp(edge.b.screen, 0.5),
        anchor,
        outward: project(centerOfEdge)!.sub(project(anchor)!),
      })
    }
  }

  const usedCorners = new Set<Corner>()
  for (const [name, x, y] of [
    ['nw', -1, -1],
    ['ne', 1, -1],
    ['sw', -1, 1],
    ['se', 1, 1],
  ] as const) {
    const corner = hull
      .filter((point) => !usedCorners.has(point))
      .sort((a, b) => (b.screen.x - a.screen.x) * x + (b.screen.y - a.screen.y) * y)[0]
    if (!corner) continue
    usedCorners.add(corner)
    const opposite = corners[corner.index ^ 7]
    points.set(name, {
      screen: corner.screen,
      anchor: opposite.local,
      outward: corner.screen.clone().sub(opposite.screen),
    })
  }
  // 축소된 객체의 중심을 이동에 사용할 수 있도록 핸들의 화면 위치만 바깥으로 이동
  // 실제 기준점과 변형 길이는 원래 투영을 유지
  const clearance = 18
  for (const { screen } of points.values()) {
    const radial = screen.clone().sub(centerScreen)
    if (radial.lengthSq() > 0 && radial.lengthSq() < clearance ** 2)
      screen.copy(centerScreen).add(radial.setLength(clearance))
  }
  const top = Math.min(...Array.from(points.values(), ({ screen }) => screen.y))
  points.set('rotate', {
    screen: new THREE.Vector2(centerScreen.x, Math.max(14, top - 24)),
    anchor: center,
    outward: new THREE.Vector2(),
  })
  return { points, center: centerScreen, baseSize: bounds.getSize(new THREE.Vector3()) }
}
