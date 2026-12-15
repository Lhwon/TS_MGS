/**
 * 파일명: floorEditing.ts
 * 설명: 바닥 영역 편집 규칙
 * 작성자: hwlee
 * 작성일자: 2026-12-02
 */
import {
  floorMaterials,
  type FacilityDocument,
  type FloorArea,
  type FloorMaterial,
  type FloorPoint,
} from '@bem/map3d'
import type { useFacilityEditor } from '@/features/facility-editor/model/studio.ts'

type FacilityEditor = ReturnType<typeof useFacilityEditor>
type MapReference = FacilityDocument['mapRef']

/** 유효한 바닥 경계를 기존 3D 문서의 실행 취소 이력에 하나의 변경으로 기록 */
export const applyFloorBoundary = (
  studio: FacilityEditor,
  reference: MapReference,
  material: FloorMaterial,
  points: FloorPoint[],
  replaceId?: string,
  showSeams?: boolean,
) => {
  const floors = studio.document.floors ?? []
  const floor = floors.find((area) => area.id === replaceId)
  const preset = floorMaterials[material]
  const area: FloorArea = floor
    ? { ...floor, points }
    : {
        id: crypto.randomUUID(),
        name: `바닥 영역 ${floors.length + 1}`,
        points,
        material: material,
        color: preset.color,
        repeatMm: preset.repeatMm,
        rotation: 0,
        ...(showSeams === undefined ? {} : { showSeams }),
      }
  studio.commit((document) => {
    document.floors = floor
      ? (document.floors ?? []).map((item) => (item.id === floor.id ? area : item))
      : [...(document.floors ?? []), area]
    if (!document.mapRef.geometryKey) document.mapRef = reference
  })
  return area.id
}

/** 선택 바닥의 재질과 이름 및 반복 치수 갱신 */
export const updateFloorArea = (studio: FacilityEditor, area: FloorArea) => {
  studio.commit((document) => {
    document.floors = document.floors?.map((item) => (item.id === area.id ? area : item))
  })
}

/** 인접 영역과 그리는 순서를 교환하여 겹치는 재질 표시 순서 갱신 */
export const moveFloorArea = (studio: FacilityEditor, id: string, offset: number) => {
  const floors = studio.document.floors ?? []
  const index = floors.findIndex((area) => area.id === id)
  const next = index + offset
  if (index < 0 || next < 0 || next >= floors.length) return
  studio.commit((document) => {
    const areas = document.floors!
    const current = areas[index]
    areas[index] = areas[next]!
    areas[next] = current
  })
}

/** 선택 영역 삭제를 설계 이력에 기록 */
export const removeFloorArea = (studio: FacilityEditor, id: string) => {
  studio.commit((document) => {
    document.floors = document.floors?.filter((area) => area.id !== id)
  })
}
