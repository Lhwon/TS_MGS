/**
 * 파일명: mapPicking.ts
 * 설명: 지도 좌표에서 선분 및 도형과 겹친 경로의 대상 판정
 * 작성자: 이희원
 * 작성일자: 2026-12-12
 */

import type { MapNode, MapShape, MapEdge } from '../model/map.ts'
export interface MapRoute {
  edge: MapEdge
  from: MapNode
  to: MapNode
}
/** 두 끝점으로 이루어진 선분에 대한 투영 위치와 수직 거리 계산 */
const projectPoint = (
  point: { x: number; y: number },
  start: { x: number; y: number },
  end: { x: number; y: number },
) => {
  const dx = end.x - start.x
  const dy = end.y - start.y
  const length = Math.hypot(dx, dy)
  const ratio = length
    ? Math.max(0, Math.min(1, ((point.x - start.x) * dx + (point.y - start.y) * dy) / length ** 2))
    : 0
  return {
    length,
    offset: length * ratio,
    distance: Math.hypot(point.x - start.x - dx * ratio, point.y - start.y - dy * ratio),
  }
}
/** 렌더링에 쓰는 도형 크기와 선분 위치로 우클릭 대상 판정 */
export const hitShape = (shape: MapShape, x: number, y: number, tolerance: number) => {
  if (shape.type === 6) {
    const lines = shape.text.split('\n')
    const size = Math.max(1, shape.height * 10)
    const width = Math.max(...lines.map((line) => [...line].length)) * size * 0.8
    const left = shape.fontAlign === 2 ? -width : shape.fontAlign === 3 ? -width / 2 : 0
    const dx = x - shape.x1
    const dy = y - shape.y1
    const along = shape.fontDirection === 2 ? dy : dx
    const down = shape.fontDirection === 2 ? dx : -dy
    return (
      along >= left - tolerance &&
      along <= left + width + tolerance &&
      down >= -tolerance &&
      down <= lines.length * size * 1.3 + tolerance
    )
  }

  if (shape.type === 5)
    return (
      projectPoint({ x, y }, { x: shape.x1, y: shape.y1 }, { x: shape.x2, y: shape.y2 }).distance <=
      tolerance + shape.strokeWidth * 5
    )

  const cx = (shape.x1 + shape.x2) / 2
  const cy = (shape.y1 + shape.y2) / 2
  const halfWidth = (shape.type === 3 ? shape.width : Math.abs(shape.x2 - shape.x1)) / 2 + tolerance
  const halfHeight =
    (shape.type === 3
      ? shape.height
      : shape.type === 4
        ? Math.abs(shape.x2 - shape.x1)
        : Math.abs(shape.y2 - shape.y1)) /
      2 +
    tolerance

  if (shape.type === 3 || shape.type === 4)
    return ((x - cx) / halfWidth) ** 2 + ((y - cy) / halfHeight) ** 2 <= 1

  return Math.abs(x - cx) <= halfWidth && Math.abs(y - cy) <= halfHeight
}

/**
 * 겹친 선분 중 직접 선택한 경로의 다음 ID 반환
 * @param routes 탐색할 전체 경로 또는 삽입 가능한 직선 목록
 * @param point 지도 좌표
 * @param tolerance 지도 단위의 허용 거리
 * @param previous 직전 경로 ID, 미지정 시 첫 후보 반환
 */
export const pickRoute = (
  routes: readonly MapRoute[],
  point: { x: number; y: number },
  tolerance: number,
  previous?: string,
) => {
  const candidates: { edgeId: string; startId: number; offset: number; distance: number }[] = []
  for (const { edge, from, to } of routes) {
    const { offset, length, distance } = projectPoint(point, from, to)
    if (offset <= 0 || offset >= length || distance > tolerance) continue

    const closest = candidates[0]
    if (closest && distance > closest.distance + 1e-6) continue
    if (closest && distance < closest.distance - 1e-6) candidates.length = 0
    candidates.push({ edgeId: edge.id, startId: from.id, offset, distance })
  }

  // 삽입은 기존 최단 직선 기준을 유지하고 선택만 동일 위치의 다음 경로로 전환
  if (previous === undefined || candidates.length < 2) return candidates[0]
  const index = candidates.findIndex((item) => item.edgeId === previous)
  return candidates[(index + 1) % candidates.length]
}
