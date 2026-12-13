/**
 * 파일명: types.cts
 * 설명: 설계와 부품의 형상 특징 및 Blender 연산 결과 계약
 * 작성자: 이희원
 * 작성일자: 2026-12-11
 */
import type { GlbDimensions, GlbTurn, GlbView } from '../../../src/shared/desktop/glb.d.ts' with {
  'resolution-mode': 'import',
}

export type Dimensions = Partial<GlbDimensions>
type AssetPlan = NonNullable<GlbTurn['plan']>
export type FeatureKind = NonNullable<AssetPlan['requiredFeatures']>[number]

export interface Feature {
  id: string
  kind: FeatureKind
  source: string
  confidence?: string
  unit?: string
  value?: number
  direction?: string
  quote?: string
}
export interface Evidence {
  index: number
  photoId?: string
}
export interface Part {
  id: string
  alias?: string
  category?: string
  intent: string
  construction: string
  referenceId?: string
  features?: Feature[]
  evidence?: Evidence[]
}
export interface Plan {
  parts: Part[]
}
export interface Observation {
  parts: (Omit<Part, 'intent' | 'construction'> & { count: number; name: string })[]
  hasOpenSpace?: boolean
  views?: { index: number; view: GlbView }[]
}
export interface Projection {
  index: number
  widthHeight: number
  view?: GlbView
  viewSource?: string
  profile?: { usable: boolean; curveRatio: number; points: number[][] }
}
export interface Modifier {
  id?: string
  type: string
  pathShape?: string
  line?: number[][]
  method?: string
  operation?: string
  count?: number
  target?: string
}
export interface Shape {
  id: string
  type: string
  planId?: string
  parentId?: string
  helper?: boolean
  cornerRadius?: number
  materialId?: string
  dimensions?: number[]
  rotation?: number[]
  position?: number[]
  scale?: number[]
  relief?: Relief[]
  grid?: number[][][]
  features?: { id: string; pathShape?: string; line?: number[][] }[]
  modifiers?: Modifier[]
}
export interface Design {
  unit: 'meter'
  coordinateSystem: 'Z_UP'
  schemaVersion: number
  name: string
  description: string
  assumptions: string[]
  expectedDimensions: Dimensions
  objects: Shape[]
  materials: { id: string; color: string; opacity: number }[]
  alignments?: {
    object: string
    target: string
    axis: 'X' | 'Y' | 'Z'
    anchor: 'min' | 'max' | 'center'
    targetAnchor: 'min' | 'max' | 'center'
    offset?: number
  }[]
}
export interface Revision {
  expectedDimensions?: Dimensions
  objects?: (Partial<Shape> & { id: string })[]
  materials?: { id: string }[]
  alignments?: Design['alignments']
  removeObjects?: string[]
  removeMaterials?: string[]
}
export interface MeshPart {
  id: string
  planId?: string
  lower: number[]
  upper: number[]
  curvedArea: number
  curvedEdges: number
  throughTopology: boolean
}
interface MeshState {
  volume?: number
  faces: number
}
export interface Operation {
  object: string
  operation: string
  booleanMode?: string
  featureId?: string
  failed?: boolean
  ineffective?: boolean
  after?: MeshState
  before?: MeshState
  relief?: number[]
  measuredAmount?: number
  thickness?: number
}
export interface Issue {
  id: string
  axis?: 'X' | 'Y' | 'Z'
  problem: string
  global?: boolean
  related?: string[]
  featureId?: string
  kind?: string
}
export interface Assessment {
  issues: Issue[]
  reviewed?: boolean
  review?: string
  spatial?: boolean
  reviewUnavailable?: boolean
}

export interface Relief {
  id: string
  kind: 'ridge' | 'recess'
  height?: number
  depth?: number
  count?: number
  line?: number[][]
  pathShape?: string
  region?: number[]
  direction?: string
}
export type Route = Omit<AssetPlan, 'action'> & {
  action: AssetPlan['action'] | 'delegate'
  request?: string
}

export interface ModelingError extends Error {
  log?: string
  contextOverflow?: unknown
  invalidStructuredOutput?: boolean
  code?: string
  field?: string
  ids?: string[]
}
/** 작업별 진단 정보를 보존하는 오류 정규화 */
export const modelingError = (cause: unknown): ModelingError =>
  cause instanceof Error ? cause : Error(String(cause))
