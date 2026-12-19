/**
 * 파일명: assistant.d.ts
 * 설명: 지도 에이전트와 도면 분석 요청 및 응답의 공통 데이터 계약
 * 작성자: 이희원
 * 작성일자: 2026-12-11
 */
export type AssistantThink = 'low' | 'medium' | 'high'

export interface AssistantModelFeatures {
  text?: boolean
  vision?: boolean
  tools?: boolean
  thinking?: boolean
  thinkingLevels?: AssistantThink[]
  embedding?: boolean
  context?: number
}

export interface AssistantModel {
  name: string
  size: number
  parameterSize: string
  quantization: string
  features?: AssistantModelFeatures
}
export interface AssistantStatus {
  glbAvailable?: boolean
  ready: boolean
  defaultModel: string
  models: AssistantModel[]
}

export interface AssistantHistory {
  role: 'user' | 'assistant' | 'tool'
  tool_name?: string
  tool_calls?: AssistantToolCall[]
  content: string
}

export interface AssistantToolCall {
  validation?: { message: string; fields: string[]; issue?: Record<string, unknown> }
  type?: string
  function: { name: string; arguments: Record<string, unknown> }
}

// 도구 실행과 대화 완료를 구별하는 관찰 상태
export type ToolStatus =
  'observed' | 'changed' | 'awaiting_user' | 'noop' | 'cancelled' | 'failed' | 'completed'

export interface AssistantTurn {
  role: 'assistant'
  content: string
  tool_calls?: AssistantToolCall[]
}

export interface CadDrawingSummary {
  name: string
  units: 'mm' | 'm' | 'unspecified'
  bounds: { min: number[] | null; max: number[] | null }
  entityCount: number
  skippedRecords: number
  entities: [string, number][]
  layouts: string[]
  layers: string[]
  dimensions: [number, number][]
  notes: string[]
}

export interface DrawingVision {
  ask_user?: string
  routeColor: string
  summary: string
  uncertainty: string
  reviewArea?: DrawingReviewArea
  directionMarkerColors?: string[]
  routeMarkers?: {
    x: number
    y: number
    travel: 'oneWay' | 'bothWays'
    tip?: { x: number; y: number }
  }[]
  references?: { axis: 'x' | 'y'; start: number; end: number; cross: number; mm: number }[]
  doors?: { label: string; x: number; y: number }[]
  objects?: {
    kind: 'rack' | 'shelf' | 'conveyor' | 'equipment' | 'port' | 'obstacle' | 'text'
    label: string
    x: number
    y: number
    width: number
    height: number
    rotation: number
    confidence: number
  }[]
  routes?: { points: { x: number; y: number }[]; confidence: number }[]
}

export interface DrawingReviewArea {
  x: number
  y: number
  width: number
  height: number
  question: string
}
