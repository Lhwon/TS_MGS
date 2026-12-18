/**
 * 파일명: facilityWorkspaceTypes.ts
 * 설명: 설비 작업 공간과 편집기 연결에 사용하는 타입
 * 작성자: 이희원
 * 작성일자: 2026-12-07
 */
import type { useFacilityEditor } from '@/features/facility-editor/model/studio.ts'
import type { useEditor } from '@/features/map-editor/model/editor.ts'
import type { FacilityDocument } from '@bem/map3d'
import type { createFacilityScene } from '../lib/FacilityScene.ts'

export type FacilityTool =
  | 'model'
  | 'lighting'
  | 'paint'
  | 'select'
  | 'place'
  | 'wall'
  | 'floor'
  | 'ceiling'
  | 'opening'
  | 'door'
  | 'window'
  | 'measure'
  | 'mount'
export type FacilityMode = 'equipment' | 'building'
export type FacilityBuildingView = 'structure' | 'wall' | 'ceiling'
export type FacilityEditor = ReturnType<typeof useFacilityEditor>
export type FacilityMapEditor = ReturnType<typeof useEditor>
export type FacilityReference = NonNullable<FacilityDocument['mapRef']>
export type FacilityScene = ReturnType<typeof createFacilityScene>
export type FacilityAttempt = (edit: () => void) => boolean
