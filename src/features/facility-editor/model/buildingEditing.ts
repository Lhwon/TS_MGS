/**
 * 파일명: buildingEditing.ts
 * 설명: 구조물과 개구부 및 부착 배치를 편집 이력에 반영
 * 작성자: 이희원
 * 작성일자: 2026-12-07
 */
import type { useFacilityEditor } from './studio.ts'
import {
  ceilingPlacement,
  wallPlacement,
  type wallMountPlacement,
} from '@/entities/facility/model/buildingPlacement.ts'
import type { FacilityAsset, FacilityDocument, FloorPoint, WallDoor } from '@bem/map3d'

type Studio = ReturnType<typeof useFacilityEditor>
type SceneReference = FacilityDocument['mapRef']

/** 직선 벽 계산 결과를 사용하여 기존 편집 이력에 배치 */
export const placeWall = (
  studio: Studio,
  preset: FacilityAsset,
  start: FloorPoint,
  end: FloorPoint,
  size: { thickness: number; height: number },
  mapRef: SceneReference,
) => {
  const asset = studio.document.assets.find(({ id }) => id === preset.id) ?? preset
  const { x, y, transform } = wallPlacement(asset, start, end, size)
  return studio.place(x, y, undefined, transform, { asset, mapRef })
}

/** 모서리와 높이에서 계산된 천장 패널 편집 적용 */
export const placeCeiling = (
  studio: Studio,
  preset: FacilityAsset,
  start: FloorPoint,
  end: FloorPoint,
  height: number,
  mapRef: SceneReference,
) => {
  const asset = studio.document.assets.find(({ id }) => id === preset.id) ?? preset
  const { x, y, transform } = ceilingPlacement(asset, start, end, height)
  return studio.place(x, y, undefined, transform, { asset, mapRef })
}

/** 내장 문 또는 창을 기존 개구부 목록에 추가 */
export const addWallOpening = (studio: Studio, wallId: string, opening: WallDoor) => {
  const wall = studio.document.instances.find(({ id }) => id === wallId)
  if (!wall) throw new Error('개구부를 배치할 벽을 찾을 수 없습니다.')
  studio.updateInstance(wallId, { wallDoors: [...(wall.wallDoors ?? []), opening] })
}

/** 벽면에 GLB 개구부나 표면 부착물을 한 편집 단위로 적용 */
export const commitWallMount = (
  studio: Studio,
  asset: FacilityAsset,
  wallId: string,
  mapRef: SceneReference,
  placement: NonNullable<ReturnType<typeof wallMountPlacement>>,
) => {
  const { opening, pose } = placement
  if (opening) {
    studio.placeWallOpening(asset, mapRef, wallId, opening, pose)
    return
  }
  const { position, rotation } = pose
  studio.place(
    position.x,
    position.y,
    undefined,
    { z: position.z, rotation, attachedTo: wallId, cutawayRole: 'independent' },
    { asset, mapRef },
  )
}
