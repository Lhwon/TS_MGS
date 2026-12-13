/**
 * 파일명: types.ts
 * 설명: 도면 첨부와 색상 경로 추출 결과의 데이터 계약
 * 작성자: 이희원
 * 작성일자: 2026-11-16
 */
export type RouteColor = 'green' | 'magenta' | 'cyan' | 'blue' | 'red' | 'black'
import type { DrawingVision } from '@/entities/map/model/map.ts'
export type { DrawingVision } from '@/entities/map/model/map.ts'
// 분석과 실제 경로 추적이 공유하는 색상 채널 판정
export const routeMasks = {
  green: (r, g, b) => g > 100 && g > r * 1.45 && g > b * 1.45,
  magenta: (r, g, b) => r > 120 && b > 120 && g < Math.min(r, b) * 0.65,
  cyan: (r, g, b) => g > 120 && b > 120 && r < Math.min(g, b) * 0.65,
  blue: (r, g, b) => b > 100 && b > r * 1.45 && b > g * 1.45,
  red: (r, g, b) => r > 100 && r > g * 1.45 && r > b * 1.45,
  black: (r, g, b) => Math.max(r, g, b) < 110,
} satisfies Record<RouteColor, (r: number, g: number, b: number) => boolean>

export interface DrawingGraph {
  points: { x: number; y: number }[]
  edges: [number, number][]
  components: number
  maskPixels: number
  color: RouteColor
}
export interface DrawingAttachment {
  id: string
  name: string
  width: number
  height: number
  analysisWidth: number
  analysisHeight: number
  image: string
  sourceImage?: string
  visionImage: string
  source?: Blob
  objectsAnalyzed?: boolean
  analyzedTiles?: number
  tileResults?: Map<string, DrawingVision>
  detections?: import('@/entities/map/model/map.ts').DrawingObject[]
  routes?: NonNullable<DrawingVision['routes']>
  pixels: Uint8ClampedArray
  colors: Record<RouteColor, number>
  vision?: DrawingVision
}

/** CAD 도면의 단위 및 도형과 치수 및 주석 요약 정의 */
export type { CadDrawingSummary } from '@/shared/desktop/assistant.d.ts'
