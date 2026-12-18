/**
 * 파일명: lightLayout.ts
 * 설명: 조명 중심 간격과 경로 및 영역 좌표 계산
 * 작성자: 이희원
 * 작성일자: 2026-12-17
 */
import type { FloorPoint } from '@bem/map3d'

export type Layout = 'single' | 'line' | 'grid' | 'path' | 'aim'
export type Options = {
  rows: number
  columns: number
  inset: number
  spacing: number
  height: number
}

// 한 작업 단위의 배치 개수 상한
export const lightLimit = 256

/**
 * 가로, 세로 기준 여백을 제외한 내부에 등간격으로 중심 배분
 * @param a 첫 번째 모서리
 * @param b 대각선 맞은편 모서리
 * @param options 행과 열 및 외곽 여백
 * @returns 행 우선 배치 중심 좌표 목록
 * @throws 수량 또는 여백이 허용 범위를 초과한 경우 오류 반환
 */
export const gridPoints = (a: FloorPoint, b: FloorPoint, { rows, columns, inset }: Options) => {
  if (![rows, columns].every((n) => Number.isInteger(n) && n >= 1) || rows * columns > lightLimit)
    throw Error(
      '행과 열을 양의 정수로 입력하세요. 한 번에 최대 ' + lightLimit + '개까지 배치합니다.',
    )
  const width = Math.abs(b.x - a.x)
  const depth = Math.abs(b.y - a.y)
  if (!Number.isFinite(inset) || inset < 0 || Math.min(width, depth) <= 2 * inset)
    throw Error('배치 영역을 넓히거나 여백을 줄이세요.')

  /** 단일 행 또는 열은 양쪽 여백과 무관하게 가운데 정렬 */
  const at = (span: number, i: number, n: number) =>
    n === 1 ? span / 2 : inset + ((span - 2 * inset) * i) / (n - 1)
  return Array.from({ length: rows * columns }, (_, index) => ({
    x: Math.min(a.x, b.x) + at(width, index % columns, columns),
    y: Math.min(a.y, b.y) + at(depth, Math.floor(index / columns), rows),
  }))
}

/**
 * 꺾이는 지점에서 남은 거리를 다음 구간으로 넘겨 경로 전체에 일정 간격 적용
 * @param points 입력 순서대로 연결할 좌표
 * @param spacing 조명 중심 간 거리
 * @returns 중복 위치를 제외한 배치 중심 좌표 목록
 * @throws 간격이나 경로 길이 또는 배치 수가 유효하지 않은 경우 오류 반환
 */
export const pathPoints = (points: FloorPoint[], spacing: number) => {
  if (!Number.isFinite(spacing) || spacing < 1) throw Error('간격을 1 mm 이상으로 지정하세요.')
  const result = [points[0]]
  let remaining = spacing
  let length = 0
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]
    const dx = points[i].x - a.x
    const dy = points[i].y - a.y
    const distance = Math.hypot(dx, dy)
    if (!distance) continue
    length += distance
    for (; remaining <= distance; remaining += spacing) {
      if (result.length >= lightLimit)
        throw Error('한 번에 최대 ' + lightLimit + '개까지 배치합니다. 간격을 늘리세요.')
      const x = a.x + (dx * remaining) / distance
      const y = a.y + (dy * remaining) / distance
      if (!result.some((p) => Math.hypot(p.x - x, p.y - y) < 0.01)) result.push({ x, y })
    }
    remaining -= distance
  }
  if (!length) throw Error('경로의 끝점을 지정하세요.')
  return result
}
