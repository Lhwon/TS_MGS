/**
 * 파일명: index.ts
 * 설명: 슬라이스의 컴포넌트와 데이터 및 기능을 외부에 제공하는 공개 진입점
 * 작성자: 이희원
 * 작성일자: 2026-10-20
 */
export * from '@bem/map3d'
export { buildWipRacks, wipRackKey } from './wipRacks'
export { createInteriorModel, fillLegacyStainlessPipe, interiorModels, type InteriorModel } from './interiorModels'
export {
  FACILITY_CYLINDER_SEGMENTS,
  facilityModelBounds,
  facilityModelSize,
  facilityPartMatrix,
} from './facilityDimensions'

export { readSceneResource, registerFloorTexture } from './api/sceneResources.ts'
export { defaultModelLabel, loadDefaultCatalog } from './model/catalog.ts'
