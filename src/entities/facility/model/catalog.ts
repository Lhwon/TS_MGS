/**
 * 파일명: catalog.ts
 * 설명: 기본 설비 라이브러리 로딩
 * 작성자: hwlee
 * 작성일자: 2026-12-02
 */
import { parseEquipmentLibrary } from '@bem/map3d'

/** 도면 기반 개략 설비 라이브러리의 지연 로딩과 계약 검증 */
export const loadDefaultCatalog = async () => {
  // 설치본과 하위 경로 웹 배포에서 동일한 공개 원본 사용
  const response = await fetch(
    new URL('./models/default-equipment/default-equipment.json', document.baseURI),
  )
  if (!response.ok) throw Error('기본 설비 목록을 불러올 수 없습니다.')
  return parseEquipmentLibrary(await response.text())
}
