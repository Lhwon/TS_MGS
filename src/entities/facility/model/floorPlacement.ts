/**
 * 파일명: floorPlacement.ts
 * 설명: 바닥 배치와 경계 계산
 * 작성자: hwlee
 * 작성일자: 2026-12-02
 */
import {
  MAX_FLOOR_POINTS,
  type FacilityAsset,
  type FacilityInstance,
  type FloorArea,
  type FloorPoint,
  type Point3,
} from '@bem/map3d'

/** 바닥 경계의 꼭짓점 한도를 검증하고 사각형의 두 번째 점에서 전체 외곽 생성 */
export const extendFloorBoundary = (
  shape: 'rectangle' | 'polygon',
  points: readonly FloorPoint[],
  point: FloorPoint,
) => {
  const start = points[0]
  if (shape === 'rectangle' && start) {
    const { x, y } = point
    return { closed: true, points: [start, { x, y: start.y }, point, { x: start.x, y }] }
  }

  if (points.length >= MAX_FLOOR_POINTS) throw new Error('최대 꼭짓점 수에 도달했습니다.')
  return { closed: false, points: [...points, point] }
}

/** 바닥 외곽에 맞춰 모델을 가로와 세로 방향으로 맞추는 배치 계산 */
export const fitModelToFloor = (
  asset: FacilityAsset,
  size: Point3,
  area: FloorArea,
): FacilityInstance => {
  const minX = Math.min(...area.points.map(({ x }) => x))
  const maxX = Math.max(...area.points.map(({ x }) => x))
  const minY = Math.min(...area.points.map(({ y }) => y))
  const maxY = Math.max(...area.points.map(({ y }) => y))
  return {
    id: crypto.randomUUID(),
    assetId: asset.id,
    name: asset.name,
    position: { x: (minX + maxX) / 2, y: (minY + maxY) / 2, z: 0 },
    rotation: 0,
    scale: { x: (maxX - minX) / size.x, y: (maxY - minY) / size.y, z: 1 },
  }
}
