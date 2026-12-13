/**
 * 파일명: catalogLighting.ts
 * 설명: 카탈로그 광원 정보 처리
 * 작성자: hwlee
 * 작성일자: 2026-12-02
 */
import {
  facilityLight,
  maxLightTemperature,
  minLightTemperature,
  parseFacilityLightAngles,
  type FacilityAsset,
  type FacilityDocument,
  type FacilityLight,
} from '@bem/map3d'
import type { useFacilityEditor } from '@/features/facility-editor/model/studio.ts'

/** 조명 기본 배광과 색온도의 입력 범위 검증 */
export const validateCatalogLight = (light: FacilityLight) => {
  parseFacilityLightAngles(light)
  if (
    !Number.isInteger(light.temperature) ||
    light.temperature < minLightTemperature ||
    light.temperature > maxLightTemperature
  )
    throw new Error(
      '색온도는 ' + minLightTemperature + '~' + maxLightTemperature + ' K의 정수로 입력하세요.',
    )
}

/** 설비 라이브러리의 조명 기본값을 공유하는 배치에 적용 */
export const updateCatalogLight = (
  studio: ReturnType<typeof useFacilityEditor>,
  asset: FacilityAsset,
  light: FacilityLight,
  mapRef: FacilityDocument['mapRef'],
) => {
  validateCatalogLight(light)
  const updated = { ...asset, catalogCategory: 'lighting', light } as const
  studio.setAsset(updated, mapRef)
  return facilityLight(updated)
}
