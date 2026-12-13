/**
 * 파일명: result.cts
 * 설명: 검증된 모델과 참조 이미지의 공개 결과 변환
 * 작성자: 이희원
 * 작성일자: 2026-12-12
 */
import { randomUUID } from 'node:crypto'
import type { GlbResult } from '../../../src/shared/desktop/glb.d.ts' with {
  'resolution-mode': 'import',
}
import type { planDesign } from './planning.cjs'
import type { reviewDesign } from './review.cjs'
/** 렌더러에 반환할 이름을 안전한 GLB 파일명으로 정규화 */
const filename = (name: string) => {
  const safe = name
    .normalize('NFC')
    .replace(/[<>:"/\\|?*]/g, '_')
    .replace(/\p{Cc}/gu, '_')
    .replace(/[. ]+$/g, '')
    .trim()
  return (
    (/^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/i.test(safe)
      ? '_' + safe
      : safe || 'AI-model') + '.glb'
  )
}

/**
 * 내부 작업 경로를 제외한 모델 정보 반환
 * @param design 설계에 사용한 참조 목록
 * @param reviewed 실제로 검증한 메시와 평가 정보
 * @param previous 수정 원본 식별자
 */
export const createResult = (
  { photos, modelingPhotos }: Awaited<ReturnType<typeof planDesign>>,
  { spec, current, assessment }: Awaited<ReturnType<typeof reviewDesign>>,
  previous?: string,
): GlbResult => {
  return {
    id: randomUUID(),
    specificationId: randomUUID(),
    previous,
    name: spec.name,
    fileName: filename(spec.name),
    description: spec.description,
    assumptions: spec.assumptions,
    iso: current.images.iso,
    photos: photos.length
      ? photos.map((photo: NonNullable<GlbResult['photos']>[number]) => ({
          ...photo,
          used: modelingPhotos.has(photo.index),
        }))
      : undefined,
    visual: current.visual,
    review: assessment.review,
    ...current.measured,
  }
}
