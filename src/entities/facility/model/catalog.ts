import { parseEquipmentLibrary } from '@bem/map3d'

/** 도면 기반 개략 설비 라이브러리의 지연 로딩과 계약 검증 */
export const loadDefaultCatalog = async () =>
  parseEquipmentLibrary(JSON.stringify((await import('../default-equipment.json')).default))
