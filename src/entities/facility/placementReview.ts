/**
 * 파일명: placementReview.ts
 * 설명: 실제 배치 변환에 따른 설비 외곽과 겹침 후보 관찰
 * 작성자: 이희원
 * 작성일자: 2026-12-13
 */
import { Box3, Vector3 } from 'three'
import { resolveFacilityInstance, type FacilityDocument } from '@bem/map3d'
import { facilityModelBounds, placementTransform } from './facilityDimensions.ts'

/**
 * 배치 외곽의 교차는 개구부와 빈 공간을 포함하므로 정밀 충돌 판정과 구분
 * @param before 변경 전 장면
 * @param scene 현재 장면
 * @param ports 현재 지도의 포트 좌표
 * @param id 개별 조회 대상이 없으면 변경된 배치만 관찰
 * @returns 월드 좌표계 치수 및 교차 후보와 조회 범위
 */
export const reviewPlacement = (
  before: FacilityDocument,
  scene: FacilityDocument,
  ports: Parameters<typeof resolveFacilityInstance>[1],
  id?: string,
) => {
  const assets = new Map(scene.assets.map((asset) => [asset.id, asset]))
  const originals = new Map(before.instances.map((item) => [item.id, item]))
  const previousAssets = new Map(before.assets.map((asset) => [asset.id, asset]))
  const targets = scene.instances.filter((item) => {
    if (id !== undefined) return item.id === id
    const previous = originals.get(item.id)
    return (
      previousAssets.get(item.assetId) !== assets.get(item.assetId) ||
      (previous !== item && JSON.stringify(previous) !== JSON.stringify(item))
    )
  })
  if (!targets.length) return { total: 0, items: [] }

  // 동일한 모델의 외곽은 한 번만 계산하고 렌더링 행렬의 이동 단위를 밀리미터로 환산
  const local = new Map<string, Box3>()
  const bounds = new Map<string, Box3>()
  const byPort = new Map(ports.map((port) => [port.id, port]))
  for (const item of scene.instances) {
    const asset = assets.get(item.assetId)
    if (!asset) continue
    const box = local.get(asset.id) ?? facilityModelBounds(asset)
    local.set(asset.id, box)
    if (box.isEmpty()) continue
    const port = item.portId === undefined ? undefined : byPort.get(item.portId)
    const resolved = port ? resolveFacilityInstance(item, [port]) : item
    const { x, y, z } = resolved.position
    bounds.set(item.id, box.clone().applyMatrix4(placementTransform(resolved).setPosition(x, y, z)))
  }

  // 대규모 일괄 편집 시 응답과 후보 탐색 비용 제한
  const items = targets.slice(0, 12).map((item) => {
    const box = bounds.get(item.id)
    if (!box) return { id: item.id, unavailable: true }
    const overlapCandidates: string[] = []
    let count = 0
    const intersection = new Box3()
    const size = new Vector3()
    for (const other of scene.instances) {
      if (other.id === item.id || other.attachedTo === item.id || item.attachedTo === other.id)
        continue
      const otherBox = bounds.get(other.id)
      if (!otherBox || !box.intersectsBox(otherBox)) continue
      intersection.copy(box).intersect(otherBox).getSize(size)
      if (Math.min(size.x, size.y, size.z) <= 1e-6) continue
      count++
      if (overlapCandidates.length < 8) overlapCandidates.push(other.id)
    }
    return {
      id: item.id,
      missingPort: item.portId !== undefined && !byPort.has(item.portId),
      centerMm: box
        .getCenter(size)
        .toArray()
        .map((value) => Number(value.toFixed(3))),
      sizeMm: box
        .getSize(size)
        .toArray()
        .map((value) => Number(value.toFixed(3))),
      overlapCandidates,
      count,
    }
  })
  return { total: targets.length, items }
}
