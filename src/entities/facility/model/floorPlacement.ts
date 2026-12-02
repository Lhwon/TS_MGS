import type { FacilityAsset, FacilityInstance, FloorArea, Point3 } from '@bem/map3d'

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
