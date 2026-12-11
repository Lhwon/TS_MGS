/**
 * 파일명: glbTypes.ts
 * 설명: 모델링 명세의 단위와 AI 작업 결과 및 브리지 계약
 * 작성자: 이희원
 * 작성일자: 2026-12-07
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
export const MAX_GLB_REFERENCE_IMAGES = 8

export interface GlbReferenceImage {
  name: string
  data: string
}

export interface GlbTurn {
  id: string
  prompt: string
  model?: string
  image?: string
  images?: readonly GlbReferenceImage[]
  previous?: string
  drafts?: readonly string[]
  context?: string
  regenerate?: boolean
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
