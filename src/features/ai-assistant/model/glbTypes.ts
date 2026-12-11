/**
 * 파일명: glbTypes.ts
 * 설명: 모델링 명세의 단위와 AI 작업 결과 및 브리지 계약
 * 작성자: 이희원
 * 작성일자: 2026-12-07
 */
export type {
  GlbDimensions,
  GlbView,
  GlbVisual,
  GlbReferenceImage,
  GlbTurn,
  GlbResult,
  GlbStep,
  BlenderStatus,
  GlbPreview,
} from '@/shared/desktop/glb.d.ts'
export const MAX_GLB_REFERENCE_IMAGES = 8
