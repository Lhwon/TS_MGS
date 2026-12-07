/**
 * 파일명: catalogPlacement.ts
 * 설명: 카탈로그의 실측 배치 조건과 맵 중심 좌표 계산
 * 작성자: 이희원
 * 작성일자: 2026-12-07
 */
import { interiorModels } from '@/entities/facility/interiorModels.ts'
import type { FacilityAsset, FloorPoint } from '@bem/map3d'

const interiorIds = new Set(Object.keys(interiorModels).map((id) => 'interior-' + id))

/** 내장 인테리어를 배치하기 전 지도 단위 검증 */
export const assertCatalogPlacement = (asset: FacilityAsset, units: string) => {
  if (units !== 'mm' && interiorIds.has(asset.id))
    throw new Error('인테리어를 배치하기 전에 2D 맵 축척을 확정하세요.')
}

/** 기준 노드의 중심점을 구하고 배치 격자에 맞춘 좌표 반환 */
export const mapPlacementCenter = (
  nodes: readonly FloorPoint[],
  snap: (value: number) => number,
) => {
  const x = nodes.length ? nodes.reduce((sum, node) => sum + node.x, 0) / nodes.length : 0
  const y = nodes.length ? nodes.reduce((sum, node) => sum + node.y, 0) / nodes.length : 0
  return { x: snap(x), y: snap(y) }
}
