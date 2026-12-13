/**
 * 파일명: floorMarkings.ts
 * 설명: 바닥 표식 모델과 좌표 처리
 * 작성자: hwlee
 * 작성일자: 2026-12-02
 */
import type { FloorPoint } from './floorAreas'

export const floorMarkingLabels = {
  rectangle: '사각형',
  circle: '원형',
  triangle: '삼각형',
  line: '라인',
} as const
export type FloorMarkingShape = keyof typeof floorMarkingLabels

export interface FloorMarkingStyle {
  shape: FloorMarkingShape
  color: string
  widthMm: number
  filled: boolean
}

export interface FloorMarkingDraft extends FloorMarkingStyle {
  points: FloorPoint[]
}

export interface FloorMarking extends FloorMarkingDraft {
  id: string
  name: string
}

export const MAX_MARKING_POINTS = 64
const maxMarkings = 256
export const floorMarkingPointCount = { rectangle: 2, circle: 2, triangle: 3, line: 2 } as const

/** 점, 치수 및 꼭짓점의 배치가 실제로 그릴 수 있는 표식인지 판정 */
export const canDrawFloorMarking = ({ shape, points, widthMm }: FloorMarkingDraft) => {
  const required = floorMarkingPointCount[shape]
  if (!Number.isFinite(widthMm) || widthMm < 1 || widthMm > 10000) return false
  if (shape === 'line' ? points.length < required : points.length !== required) return false
  const [a, b, c] = points
  const dx = b.x - a.x
  const dy = b.y - a.y
  if (shape === 'rectangle') return dx !== 0 && dy !== 0
  if (shape === 'circle') return dx !== 0 || dy !== 0
  if (shape === 'triangle') return Math.abs(dx * (c.y - a.y) - dy * (c.x - a.x)) >= 2
  return points.every((p, i) => i === 0 || p.x !== points[i - 1].x || p.y !== points[i - 1].y)
}

/** 도료 표식을 기존 설계 버전에서 선택적으로 읽고 좌표와 외관 검증 */
export const parseFloorMarkings = (value: unknown): FloorMarking[] | undefined => {
  if (value === undefined) return
  if (!Array.isArray(value) || value.length > maxMarkings)
    throw new Error('바닥 페인트 표식은 최대 ' + maxMarkings + '개까지 만들 수 있습니다.')
  const ids = new Set<string>()
  return value.map((mark: FloorMarking) => {
    if (
      !mark ||
      typeof mark.id !== 'string' ||
      !mark.id ||
      mark.id.length > 300 ||
      ids.has(mark.id) ||
      typeof mark.name !== 'string' ||
      !mark.name.trim() ||
      mark.name.length > 300 ||
      typeof mark.shape !== 'string' ||
      !Object.hasOwn(floorMarkingLabels, mark.shape) ||
      typeof mark.color !== 'string' ||
      !/^#[0-9a-f]{6}$/i.test(mark.color) ||
      typeof mark.filled !== 'boolean' ||
      !Array.isArray(mark.points) ||
      mark.points.length > MAX_MARKING_POINTS
    )
      throw new Error('바닥 페인트 표식의 도형과 색상을 확인하세요.')
    const points = mark.points.map((point) => {
      if (
        !point ||
        !Number.isFinite(point.x) ||
        !Number.isFinite(point.y) ||
        Math.abs(point.x) > 1e9 ||
        Math.abs(point.y) > 1e9
      )
        throw new Error('바닥 페인트의 좌표를 확인하세요.')
      return { x: point.x, y: point.y }
    })
    if (!canDrawFloorMarking({ ...mark, points }))
      throw new Error('바닥 페인트의 폭과 꼭짓점 위치를 확인하세요.')
    ids.add(mark.id)
    return {
      id: mark.id,
      name: mark.name.trim(),
      shape: mark.shape,
      points,
      color: mark.color,
      widthMm: mark.widthMm,
      filled: mark.shape !== 'line' && mark.filled,
    }
  })
}
