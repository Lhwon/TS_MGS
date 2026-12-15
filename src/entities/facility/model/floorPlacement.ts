/**
 * 파일명: floorPlacement.ts
 * 설명: 바닥 배치와 경계 계산
 * 작성자: hwlee
 * 작성일자: 2026-12-02
 */
import {
  type FacilityAsset,
  type FacilityInstance,
  type FloorArea,
  type FloorPoint,
  type Point3,
} from '@bem/map3d'

/** 평면 좌표의 가로와 세로 경계 계산 */
export const floorBounds = (points: readonly FloorPoint[]) => ({
  left: Math.min(...points.map(({ x }) => x)),
  right: Math.max(...points.map(({ x }) => x)),
  bottom: Math.min(...points.map(({ y }) => y)),
  top: Math.max(...points.map(({ y }) => y)),
})

export type FloorBounds = ReturnType<typeof floorBounds>

/** 드래그한 두 점을 사각 바닥의 경계로 변환 */
export const floorRectangle = (a: FloorPoint, b: FloorPoint): FloorPoint[] => {
  const { left, right, bottom, top } = floorBounds([a, b])
  return [
    { x: left, y: bottom },
    { x: right, y: bottom },
    { x: right, y: top },
    { x: left, y: top },
  ]
}

/** 경계 안의 상대 좌표를 보존하여 기존 다각형을 포함한 바닥의 크기 변경 */
export const resizeFloorBoundary = (
  points: readonly FloorPoint[],
  from: FloorBounds,
  to: FloorBounds,
): FloorPoint[] =>
  points.map(({ x, y }) => ({
    x:
      from.left === to.left && from.right === to.right
        ? x
        : to.left + ((x - from.left) / (from.right - from.left)) * (to.right - to.left),
    y:
      from.bottom === to.bottom && from.top === to.top
        ? y
        : to.bottom + ((y - from.bottom) / (from.top - from.bottom)) * (to.top - to.bottom),
  }))

/** 바닥 외곽에 맞춰 모델을 가로와 세로 방향으로 맞추는 배치 계산 */
export const fitModelToFloor = (
  asset: FacilityAsset,
  size: Point3,
  area: FloorArea,
): FacilityInstance => {
  const { left, right, bottom, top } = floorBounds(area.points)
  return {
    id: crypto.randomUUID(),
    assetId: asset.id,
    name: asset.name,
    position: { x: (left + right) / 2, y: (bottom + top) / 2, z: 0 },
    rotation: 0,
    scale: { x: (right - left) / size.x, y: (top - bottom) / size.y, z: 1 },
  }
}
