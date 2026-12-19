/**
 * 파일명: stageGlbModel.ts
 * 설명: 가져온 GLB 임시 자산 구성
 * 작성자: hwlee
 * 작성일자: 2026-12-02
 */
import type { FacilityAsset } from '@bem/map3d'

/**
 * 사용자와 도구가 동일한 이름 규칙을 적용하도록 등록 전 충돌 검사
 * @param name 등록할 표시 이름
 * @param assets 현재 카탈로그
 * @returns 입력 오류 또는 빈 문자열
 */
export const glbNameIssue = (name: string, assets: readonly FacilityAsset[]) => {
  const normalized = name.trim().normalize('NFC').toLowerCase()
  if (!normalized) return '모델 이름을 입력하세요.'
  if (name.trim().length > 300) return '모델 이름은 300자까지 입력할 수 있습니다.'
  return assets.some((asset) => asset.name.trim().normalize('NFC').toLowerCase() === normalized)
    ? '같은 이름의 모델이 이미 있습니다.'
    : ''
}

/** 데스크톱 리소스 계약 또는 웹 데이터 형식으로 등록용 GLB 바이트 준비 */
export const stageGlbModel = async (file: File, bytes: ArrayBuffer) => {
  return window.desktop?.stageSceneModel
    ? await window.desktop.stageSceneModel(bytes)
    : {
        data: await new Promise<string>((resolve, reject) => {
          const reader = new FileReader()
          reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '')
          reader.onerror = () => reject(new Error('GLB 파일을 읽을 수 없습니다.'))
          reader.readAsDataURL(file)
        }),
      }
}

/**
 * 미리보기에서 검증한 GLB와 물리 치수를 설비 자산으로 구성
 * @param file 원본 파일
 * @param bytes 검증한 데이터
 * @param name 등록 이름
 * @param size 실제 등록 치수
 * @param category 카탈로그 종류
 * @param light 조명 설정
 * @returns 문서 반영 전 등록 후보
 */
export const prepareGlbAsset = async (
  file: File,
  bytes: ArrayBuffer,
  name: string,
  size: NonNullable<FacilityAsset['glb']>['size'],
  category: FacilityAsset['catalogCategory'],
  light?: FacilityAsset['light'],
): Promise<FacilityAsset> => {
  // 저장소별 스테이징 완료 후에도 호출자가 문서 수명 재검사
  const resource = await stageGlbModel(file, bytes)
  return {
    id: crypto.randomUUID(),
    name,
    kind: 'equipment',
    parts: [],
    catalogCategory: category,
    glb: { ...resource, size, sourceName: file.name },
    ...(category === 'lighting' ? { light } : {}),
  }
}
