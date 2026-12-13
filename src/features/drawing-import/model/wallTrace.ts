/**
 * 파일명: wallTrace.ts
 * 설명: 도면의 직교 외곽과 끊어진 벽 구간 추출 및 실측 좌표 변환
 * 작성자: 이희원
 * 작성일자: 2026-12-13
 */
import type { DrawingAttachment } from './types.ts'

interface Band {
  at: number
  span: number
  coverage: Uint32Array
}
interface Point {
  x: number
  y: number
}
interface Segment {
  start: Point
  end: Point
}
export interface WallTrace {
  lineWidth: number
  angle: number
  left: number
  top: number
  right: number
  bottom: number
  walls: Segment[]
  gaps: Segment[]
}
type Raster = Pick<DrawingAttachment, 'analysisWidth' | 'analysisHeight' | 'pixels'>

/**
 * 가로 또는 세로 방향으로 잉크가 집중된 띠를 묶고 연속 구간의 누적합 계산
 * @param mask 어두운 무채색 픽셀 마스크
 * @param length 선을 따라 읽을 픽셀 수
 * @param counts 선별 유효 픽셀 수
 * @param vertical 세로 축 탐색 여부
 */
const bands = (mask: Uint8Array, length: number, counts: Uint32Array, vertical: boolean) => {
  const list: Band[] = []
  const margin = Math.max(2, Math.ceil(counts.length * 0.012))
  const minimum = length * 0.19
  const step = vertical ? counts.length : 1
  const stride = vertical ? 1 : length
  for (let i = margin; i < counts.length - margin; i++) {
    if (counts[i] < minimum) continue
    const start = i
    let at = i
    while (i + 1 < counts.length - margin && counts[i + 1] >= minimum) {
      i++
      if (counts[i] > counts[at]) at = i
    }
    if (i - start > counts.length * 0.06) continue
    list.push({ at, span: i - start + 1, coverage: new Uint32Array(0) })
  }
  // 후보 수를 제한하여 치수선과 반복 격자가 많은 도면에서도 조합 수 제한
  const peaks = list.sort((a, b) => counts[b.at] - counts[a.at]).slice(0, 18)
  for (const band of peaks) {
    const coverage = new Uint32Array(length + 1)
    for (let p = 0; p < length; p++) {
      const index = band.at * stride + p * step
      coverage[p + 1] =
        coverage[p] +
        (mask[index] ||
          mask[index - stride] ||
          mask[index + stride] ||
          mask[index - 2 * stride] ||
          mask[index + 2 * stride])
    }
    band.coverage = coverage
  }
  return peaks.sort((a, b) => a.at - b.at)
}

/** 후보 선분에서 실제로 관찰한 잉크 비율 반환 */
const support = (band: Band, start: number, end: number) =>
  (band.coverage[end] - band.coverage[start]) / (end - start)

/** 서로 마주보며 분석 가능한 길이를 갖는 경계 쌍 반환 */
const pairs = (lines: Band[], size: number) =>
  lines.flatMap((first) =>
    lines.filter((last) => last.at - first.at >= size * 0.25).map((last) => ({ first, last })),
  )

/**
 * 수평과 수직 축으로 투영할 때 잉크가 가장 집중되는 스캔 각도 추정
 * @param mask 이진 영상
 * @param w 분석 가로 픽셀 수
 * @param h 분석 세로 픽셀 수
 * @returns 이미지 중심 회전에 사용할 라디안
 */
const skewAngle = (mask: Uint8Array, w: number, h: number) => {
  // 대형 도면에서도 방향 탐색용 표본 수 제한
  const count = mask.reduce((sum, value) => sum + value, 0)
  if (!count) return 0
  const step = Math.ceil(count / 80000)
  const xs: number[] = []
  const ys: number[] = []
  let next = 0
  for (let i = 0; i < mask.length; i++) {
    if (!mask[i] || next++ % step) continue
    xs.push((i % w) - w / 2)
    ys.push(Math.floor(i / w) - h / 2)
  }
  const bins = new Uint32Array(2 * Math.max(w, h))
  const center = bins.length / 2
  /** 두 축의 선 밀도 제곱합으로 긴 직선 정합도 계산 */
  const score = (angle: number) => {
    let sum = 0
    const c = Math.cos(angle)
    const s = Math.sin(angle)
    for (const axis of [0, 1]) {
      bins.fill(0)
      const dx = axis ? -s : c
      const dy = axis ? c : s
      for (let i = 0; i < xs.length; i++)
        sum += ++bins[Math.round(center + xs[i] * dx + ys[i] * dy)]
    }
    return sum
  }
  const baseline = score(0)
  let best = baseline
  let radians = 0
  for (let n = -30; n <= 30; n++) {
    if (!n) continue
    const angle = (n * Math.PI) / 1800
    const value = score(angle)
    if (value > best) {
      best = value
      radians = angle
    }
  }
  return best > baseline * 1.04 ? radians : 0
}

/** 보정된 영상에서 원본의 가장 가까운 픽셀을 참조하여 얇은 선의 농도 유지 */
const straighten = (source: Uint8Array, w: number, h: number, angle: number) => {
  if (!angle) return source
  const out = new Uint8Array(source.length)
  const c = Math.cos(angle)
  const s = Math.sin(angle)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const xx = Math.round((x - w / 2) * c - (y - h / 2) * s + w / 2)
      const yy = Math.round((x - w / 2) * s + (y - h / 2) * c + h / 2)
      if (xx >= 0 && xx < w && yy >= 0 && yy < h) out[y * w + x] = source[yy * w + xx]
    }
  }
  return out
}

/**
 * 네 방향의 증거가 동시에 존재하는 넓은 공간 탐색
 * @param image 기존 도면 분석용 축소 영상
 * @returns 좌측 상단 기준 픽셀 좌표의 벽체와 개구부 후보
 */
export const traceWalls = (image: Raster): WallTrace | undefined => {
  const { analysisWidth: w, analysisHeight: h, pixels } = image
  if (Math.min(w, h) < 80 || w * h > 2816 ** 2 || pixels.length !== w * h * 4) return
  const source = new Uint8Array(w * h)
  const rows = new Uint32Array(h)
  const columns = new Uint32Array(w)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x
      if (
        Math.max(pixels[4 * i], pixels[4 * i + 1], pixels[4 * i + 2]) > 150 ||
        pixels[4 * i + 3] < 128
      )
        continue
      source[i] = 1
    }
  }
  const angle = skewAngle(source, w, h)
  const mask = straighten(source, w, h, angle)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (!mask[y * w + x]) continue
      rows[y]++
      columns[x]++
    }
  }
  const xs = pairs(bands(mask, h, columns, true), w)
  const ys = pairs(bands(mask, w, rows, false), h)
  let best: { left: Band; right: Band; top: Band; bottom: Band } | undefined
  let highest = 0
  for (const { first: left, last: right } of xs) {
    for (const { first: top, last: bottom } of ys) {
      const width = right.at - left.at
      const depth = bottom.at - top.at
      // 치수선이 벽을 가로질러도 각 모서리 안쪽에 벽의 연속성이 있어야 경계로 채택
      const anchored = (line: Band, start: number, end: number) => {
        const distance = Math.max(3, Math.round((end - start) * 0.065))
        return (
          support(line, start, start + distance) >= 0.55 &&
          support(line, end - distance, end) >= 0.55
        )
      }
      if (
        !anchored(top, left.at, right.at) ||
        !anchored(bottom, left.at, right.at) ||
        !anchored(left, top.at, bottom.at) ||
        !anchored(right, top.at, bottom.at)
      )
        continue
      const evidence = [
        support(top, left.at, right.at),
        support(bottom, left.at, right.at),
        support(left, top.at, bottom.at),
        support(right, top.at, bottom.at),
      ]
      if (Math.min(...evidence) < 0.56) continue
      const mass = [left, right, top, bottom].reduce((sum, line) => sum + Math.min(6, line.span), 0)
      const score = width * depth * evidence.reduce((a, b) => a * b, 1) * (1 + mass / 24)
      if (score > highest) {
        highest = score
        best = { left, right, top, bottom }
      }
    }
  }
  if (!best) return
  const { left, right, top, bottom } = best
  const walls: Segment[] = []
  const gaps: Segment[] = []
  // 축소·압축에 의한 작은 단절은 연결하고 실제 공백은 별도 구간으로 유지
  const minGap = Math.max(4, Math.round(Math.min(right.at - left.at, bottom.at - top.at) * 0.009))
  /** 경계선 위의 공백을 분리하고 지나치게 긴 단절 및 모서리 누락 거부 */
  const split = (line: Band, start: number, end: number, vertical: boolean) => {
    const point = (v: number) => (vertical ? { x: line.at, y: v } : { x: v, y: line.at })
    let cursor = start
    for (let i = start; i < end; i++) {
      if (line.coverage[i + 1] !== line.coverage[i]) continue
      const from = i
      while (i < end && line.coverage[i + 1] === line.coverage[i]) i++
      if (i - from < minGap) continue
      if (i - from > (end - start) * 0.26) return false
      if (from === start || i === end) {
        if (i - from > minGap * 2) return false
        continue
      }
      walls.push({ start: point(cursor), end: point(from) })
      gaps.push({ start: point(from), end: point(i) })
      cursor = i
    }
    walls.push({ start: point(cursor), end: point(end) })
    return true
  }
  if (
    !split(top, left.at, right.at, false) ||
    !split(bottom, left.at, right.at, false) ||
    !split(left, top.at, bottom.at, true) ||
    !split(right, top.at, bottom.at, true) ||
    walls.length > 64
  )
    return
  const spans = [left.span, right.span, top.span, bottom.span].sort((a, b) => a - b)
  return {
    lineWidth: (spans[1] + spans[2]) / 2,
    angle,
    left: left.at,
    right: right.at,
    top: top.at,
    bottom: bottom.at,
    walls,
    gaps,
  }
}

/**
 * 도면 Y축을 뒤집어 지도 좌표로 변환하고 실측 세로가 없을 때 가로 기준 등방 축척 적용
 * @param trace 분석된 벽체 구간
 * @param widthMm 외곽 중심선 간 거리
 * @param origin 사용자가 확인한 좌측 하단 지도 좌표
 * @param openings 사용자가 개방할 단절 구간 번호
 * @param depthMm 사용자가 지정한 세로 길이
 * @param rotation 지도에서 외곽의 회전각 라디안
 */
export const projectWalls = (
  trace: WallTrace,
  widthMm: number,
  origin: Point,
  openings: string[],
  depthMm?: number,
  rotation = 0,
) => {
  const { left, top, right, bottom } = trace
  const scale = widthMm / (right - left)
  const vertical = depthMm === undefined ? scale : depthMm / (bottom - top)
  if (
    vertical <= 0 ||
    scale <= 0 ||
    ![origin.x, origin.y, scale, vertical, rotation].every(Number.isFinite)
  )
    throw Error('외곽 가로 길이와 기준점을 확인하세요.')
  const c = Math.cos(rotation)
  const s = Math.sin(rotation)
  const mapPoint = ({ x, y }: Point) => ({
    x: Math.round(origin.x + (x - left) * c * scale - (bottom - y) * s * vertical),
    y: Math.round(origin.y + (x - left) * s * scale + (bottom - y) * c * vertical),
  })
  const segments: Segment[] = []
  const selected = new Set(openings)
  // 같은 변에 있는 선택 구간만 비워 두고 나머지는 단일 벽으로 연결
  for (const side of [
    { start: { x: left, y: top }, end: { x: right, y: top } },
    { start: { x: left, y: bottom }, end: { x: right, y: bottom } },
    { start: { x: left, y: top }, end: { x: left, y: bottom } },
    { start: { x: right, y: top }, end: { x: right, y: bottom } },
  ]) {
    let cursor = side.start
    trace.gaps.forEach((gap, i) => {
      if (!selected.has(String(i + 1))) return
      const horizontal = side.start.y === side.end.y
      if (
        horizontal
          ? gap.start.y !== side.start.y || gap.end.y !== side.start.y
          : gap.start.x !== side.start.x || gap.end.x !== side.start.x
      )
        return
      segments.push({ start: cursor, end: gap.start })
      cursor = gap.end
    })
    segments.push({ start: cursor, end: side.end })
  }
  return segments.map(({ start, end }) => ({ start: mapPoint(start), end: mapPoint(end) }))
}
