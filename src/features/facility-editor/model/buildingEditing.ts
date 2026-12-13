/**
 * 파일명: buildingEditing.ts
 * 설명: 구조물과 개구부 및 부착 배치를 편집 이력에 반영
 * 작성자: 이희원
 * 작성일자: 2026-12-07
 */
import { createInteriorModel } from '@/entities/facility/interiorModels.ts'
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

/**
 * 도면에서 확인한 벽체를 전부 검증한 뒤 하나의 실행 이력으로 배치
 * @param studio 현재 설비 편집기
 * @param segments 지도 좌표의 벽체 중심선
 * @param size 벽 두께와 높이
 * @param mapRef 현재 지도의 참조 정보
 * @returns 배치한 벽체 목록
 */
export const placeDrawingWalls = (
  studio: Studio,
  segments: { start: FloorPoint; end: FloorPoint }[],
  size: { height: number; thickness: number },
  mapRef: SceneReference,
) => {
  if (studio.busy || !segments.length || segments.length > 64)
    throw Error('편집 상태와 벽체 개수를 확인하세요.')
  const preset = createInteriorModel('wall')
  const asset = studio.document.assets.find((item) => item.id === preset.id) ?? preset
  const placements = segments.map(({ start, end }) => wallPlacement(asset, start, end, size))
  const existing = studio.document.instances.filter(
    (item) => item.assetId === asset.id && item.position.z === 0,
  )
  for (const { x, y, transform } of placements) {
    if (
      existing.some(
        (item) =>
          item.position.x === x &&
          item.position.y === y &&
          (item.rotation - transform.rotation) % 180 === 0 &&
          (item.scale?.x ?? 1) === transform.scale.x,
      )
    )
      throw Error('같은 위치에 이미 벽이 있습니다. 중복 배치를 중단했습니다.')
  }
  return studio.placeInstances(asset, placements, mapRef)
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
