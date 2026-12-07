/**
 * 파일명: glbTypes.ts
 * 설명: 모델링 명세의 단위와 AI 작업 결과 및 브리지 계약
 * 작성자: 이희원
 * 작성일자: 2026-12-07
 */
export type Triple = [number, number, number]
export type GlbDimensions = { width: number; depth: number; height: number }
export type GlbView = 'iso' | 'front' | 'side' | 'top'

export interface ModelingSpecification {
  schemaVersion: 1
  name: string
  description: string
  unit: 'meter'
  coordinateSystem: 'Z_UP'
  assumptions: string[]
  expectedDimensions: Partial<GlbDimensions>
  materials: {
    id: string
    color: string
    metalness: number
    roughness: number
    opacity: number
    finish?: 'smooth' | 'painted_metal' | 'brushed_metal' | 'plastic' | 'wood' | 'rubber' | 'fabric'
  }[]
  objects: {
    id: string
    type:
      | 'box'
      | 'cylinder'
      | 'sphere'
      | 'cone'
      | 'torus'
      | 'plane'
      | 'mesh'
      | 'extrude'
      | 'curve'
      | 'group'
    position?: Triple
    rotation?: Triple
    scale?: Triple
    dimensions?: Triple
    materialId?: string
    parentId?: string
    vertices?: Triple[]
    faces?: number[][]
    profile?: [number, number][]
    points?: Triple[]
    radius?: number
    helper?: boolean
    modifiers?: (
      | { type: 'bevel'; width: number; segments: number }
      | { type: 'array'; count: number; offset: Triple }
      | { type: 'mirror'; axis: 'X' | 'Y' | 'Z' }
      | { type: 'boolean'; target: string; operation: 'UNION' | 'DIFFERENCE' | 'INTERSECT' }
    )[]
  }[]
}

export interface GlbTurn {
  id: string
  prompt: string
  model?: string
  image?: string
  previous?: string
  context?: string
  regenerate?: boolean
}

export interface GlbResult {
  id: string
  previous?: string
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
}

export type GlbStep =
  | 'routing'
  | 'planning'
  | 'checking'
  | 'queued'
  | 'generating'
  | 'exporting'
  | 'validating'
  | 'previewing'
  | 'reviewing'
export type BlenderStatus = { path: string | null; version: string | null; error?: string }
export type GlbPreview = { bytes: ArrayBuffer; images: Partial<Record<GlbView, string>> }
