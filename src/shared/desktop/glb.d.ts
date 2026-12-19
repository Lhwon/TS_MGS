/**
 * 파일명: glb.d.ts
 * 설명: 모델링 작업과 미리보기 및 Blender 연결 데이터 계약
 * 작성자: 이희원
 * 작성일자: 2026-12-11
 */
export type GlbDimensions = { width: number; depth: number; height: number }
export type GlbView =
  | 'iso'
  | 'front'
  | 'side'
  | 'top'
  | 'left'
  | 'rear'
  | 'frontLeft'
  | 'rearLeft'
  | 'rearRight'
  | 'bottom'
export type GlbVisual = {
  status: 'passed' | 'fair' | 'warning' | 'failed' | 'unavailable'
  detail: string
  mean?: number
  ratioError?: number
  shapeScore?: number
  matchCount?: number
  referenceCount?: number
  pairs: {
    index: number
    view: GlbView
    iou: number
    ratioError?: number
    shapeScore?: number
    edgeError?: number
    boundaryMatch?: number
    widthHeightDelta?: number
    symmetryDelta?: number | null
    alignmentConfidence?: 'low' | 'moderate'
    regions?: {
      region: [number, number, number, number]
      missingSilhouette: number
      excessSilhouette: number
      localEdgeMismatch: number
      candidate: 'missingBulge' | 'missingConcavity' | 'boundary'
    }[]
  }[]
}

export interface GlbReferenceImage {
  name: string
  data: string
}

// 모델 파일과 구분하여 런타임으로 반환하는 질문 또는 강제 중단 사유
export type GlbInterruption =
  | { status: 'ask_user'; question: string }
  | {
      status: 'stopped'
      code: 'PERMISSION_DENIED' | 'CANCELLED' | 'BUDGET_EXCEEDED'
      message: string
    }

export interface GlbTurn {
  turnId?: string
  think?: import('./assistant.d.ts').AssistantThink
  id: string
  prompt: string
  model?: string
  image?: string
  images?: readonly GlbReferenceImage[]
  previous?: string
  drafts?: readonly string[]
  context?: string
  regenerate?: boolean
  // 공통 에이전트가 선택한 독립 모델링 작업과 제한된 형상 단서
  plan?: {
    action: 'create' | 'revise'
    name?: string
    draftId?: string
    form?: string
    edit?: string
    preserveMaterials?: boolean
    removalQuote?: string
    sizeScope?: 'overall' | 'relative' | 'stock' | 'feature'
    dimensionQuote?: string
    requiredFeatures?: (
      'curvature' | 'bend' | 'recess' | 'ridge' | 'opening' | 'rounding' | 'thickness'
    )[]
    requiredOperations?: string[]
    complexity?: string
  }
}

export interface GlbResult {
  id: string
  previous?: string
  specificationId?: string
  name: string
  fileName: string
  description: string
  assumptions: string[]
  dimensions: GlbDimensions
  bytes: number
  vertices: number
  objects: number
  polygons: number
  materials: number
  warnings: string[]
  iso?: string
  review?: string
  visual?: GlbVisual
  photos?: { index: number; name: string; used: boolean; view?: GlbView }[]
  textures?: number
  vertexColors?: boolean
}

export type GlbStep =
  | 'routing'
  | 'preprocessing'
  | 'planning'
  | 'checking'
  | 'queued'
  | 'generating'
  | 'exporting'
  | 'validating'
  | 'previewing'
  | 'reviewing'

export type BlenderStatus = { path: string | null; version: string | null; error?: string }
export type GlbPreview = {
  bytes: ArrayBuffer
  images: Partial<Record<GlbView, string>>
  neutral?: Partial<Record<GlbView, string>>
  references?: readonly GlbReferenceImage[]
}
