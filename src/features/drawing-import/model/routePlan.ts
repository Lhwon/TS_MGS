/**
 * 파일명: routePlan.ts
 * 설명: 도면 기준선과 작업 순서로 주행 경로와 랙 포트를 만드는 설계 계산
 * 작성자: 이희원
 * 작성일자: 2026-11-19
 */
import { appendCurve } from '@/entities/map/model/curve.ts'
import { emptyDocument, MAX_NODES, parseDocument, type MapNode } from '@/entities/map/model/map.ts'
import { previewLegacy } from '@/entities/map/model/legacy.ts'
import { planningEdges, serializeLegacy } from '@/entities/map/model/legacyWriter.ts'
import { type MapPoint } from '@/entities/map/model/interaction.ts'
import { createLayout } from '@/features/drawing-import/model/layout.ts'
import type { DrawingAttachment } from '@/features/drawing-import/model/types.ts'

type Rect = MapPoint & { width: number; height: number }
type StopPort = {
  id: string
  routeIndex: number
  rackIndex?: number
  position?: MapPoint
  width: number
  height: number
  floor: number
}

type Rack = { label?: string; bounds: Rect; approach: MapPoint; routeIndex: number; levels: number }
type Reference = { axis: 'x' | 'y'; start: number; end: number; mm: number; cross?: number }
type TravelDirection = 0 | 1

/** 영상 인식 후보의 치수선이 실제 픽셀에서 이어지는지 확인하는 판정 */
export const supportedDimensionLine = (
  drawing: DrawingAttachment,
  reference: Reference & { cross: number },
) => {
  const { analysisWidth: w, analysisHeight: h, pixels } = drawing
  const horizontal = reference.axis === 'x'
  const length = horizontal ? w : h
  const depth = horizontal ? h : w
  const start = Math.round((Math.min(reference.start, reference.end) * length) / 1000)
  const end = Math.round((Math.max(reference.start, reference.end) * length) / 1000)
  const cross = Math.round((reference.cross * depth) / 1000)
  if (start < 2 || end > length - 3 || end - start < 12 || cross < 2 || cross > depth - 3)
    return false
  /** 진행 축 주변의 어두운 픽셀 판정 */
  const dark = (along: number, across: number) => {
    const x = horizontal ? along : across
    const y = horizontal ? across : along
    const i = (y * w + x) * 4
    return pixels[i + 3] > 60 && Math.max(pixels[i], pixels[i + 1], pixels[i + 2]) < 190
  }
  for (let row = cross - 2; row <= cross + 2; row++) {
    let evidence = 0
    for (let i = start; i <= end; i++) if (dark(i, row)) evidence++
    if (evidence / (end - start + 1) >= 0.8 && dark(start + 2, row) && dark(end - 2, row))
      return true
  }
  return false
}

/** 도면에 표시되는 정규화 좌표인지 검사 */
const isPoint = (p: MapPoint) =>
  p && [p.x, p.y].every((v) => Number.isFinite(v) && v >= 0 && v <= 1000)

/** 입력 배열의 개수 제한과 자료형 검사 */
const list = <T>(value: unknown, max: number): T[] => {
  if (value === undefined) return []
  if (!Array.isArray(value) || value.length > max)
    throw new Error('도면 설계 항목의 개수를 확인하세요.')
  return value as T[]
}

/** 주행 선분과 직사각형 장애물의 교차를 축별 매개변수 범위로 검사 */
const intersects = (a: MapPoint, b: MapPoint, rect: Rect, margin: number) => {
  let from = 0
  let to = 1
  for (const [axis, span] of [
    ['x', 'width'],
    ['y', 'height'],
  ] as const) {
    const delta = b[axis] - a[axis]
    const low = rect[axis] - margin
    const high = rect[axis] + rect[span] + margin
    if (!delta) {
      if (a[axis] < low || a[axis] > high) return false
      continue
    }
    const first = (low - a[axis]) / delta
    const last = (high - a[axis]) / delta
    from = Math.max(from, Math.min(first, last))
    to = Math.min(to, Math.max(first, last))
    if (from > to) return false
  }
  return true
}

/** 도면에서 읽은 가로와 세로 길이를 독립 축척으로 처리 */
const calibration = (references: Reference[], drawing: DrawingAttachment) => {
  const scale: Partial<Record<'x' | 'y', number>> = {}
  for (const reference of references) {
    const { axis, start, end, mm, cross } = reference
    const delta = Math.abs(end - start)
    if (
      !['x', 'y'].includes(axis) ||
      scale[axis] !== undefined ||
      ![start, end, mm].every(Number.isFinite) ||
      Math.min(start, end) < 0 ||
      Math.max(start, end) > 1000 ||
      delta < 1 ||
      mm <= 0 ||
      mm > 1e7
    )
      throw new Error('치수선 기준의 축과 양 끝 및 실제 길이를 확인하세요.')
    const candidate = drawing.vision?.references?.find(
      (item) =>
        item.axis === axis &&
        Math.abs(item.start - start) < 2 &&
        Math.abs(item.end - end) < 2 &&
        item.mm === mm,
    )
    const evidence = cross ?? candidate?.cross
    if (
      evidence !== undefined &&
      !supportedDimensionLine(drawing, { ...reference, cross: evidence })
    )
      throw new Error(
        '치수선 후보와 원본 픽셀이 일치하지 않습니다. 확인한 기준 길이를 사용하거나 실제 치수 없이 초안을 만드세요.',
      )
    scale[axis] = (mm * 1000) / (delta * (axis === 'x' ? drawing.width : drawing.height))
  }
  const x = scale.x ?? scale.y ?? 1
  const y = scale.y ?? scale.x ?? 1
  if (drawing.width * x > 1e9 || drawing.height * y > 1e9)
    throw new Error('도면이 지원하는 지도 좌표 범위를 초과합니다.')
  return { x, y }
}

/** 접선 시작과 끝 및 주행 방향이 연속인 원호를 계산 */
const fillet = (a: MapPoint, b: MapPoint, c: MapPoint, radius: number) => {
  const first = Math.hypot(b.x - a.x, b.y - a.y)
  const second = Math.hypot(c.x - b.x, c.y - b.y)
  const u = { x: (b.x - a.x) / first, y: (b.y - a.y) / first }
  const v = { x: (c.x - b.x) / second, y: (c.y - b.y) / second }
  const turn = Math.atan2(u.x * v.y - u.y * v.x, u.x * v.x + u.y * v.y)
  if (Math.abs(turn) < 0.06 || Math.abs(turn) >= Math.PI - 0.06) return
  const tangent = radius * Math.tan(Math.abs(turn) / 2)
  if (tangent < 1 || tangent > Math.min(first, second) * 0.49) return
  const start = { x: b.x - u.x * tangent, y: b.y - u.y * tangent }
  const center = {
    x: start.x - u.y * radius * Math.sign(turn),
    y: start.y + u.x * radius * Math.sign(turn),
  }
  const begin = Math.atan2(start.y - center.y, start.x - center.x)
  const steps = Math.max(2, Math.ceil(Math.abs(turn) / (Math.PI / 12)))
  const points = Array.from({ length: steps + 1 }, (_, index) => ({
    x: Math.round(center.x + radius * Math.cos(begin + (turn * index) / steps)),
    y: Math.round(center.y + radius * Math.sin(begin + (turn * index) / steps)),
  }))
  return {
    points,
    radius,
    angle: Math.round((Math.abs(turn) * 180) / Math.PI),
    goalDegree: Math.round(
      ((Math.atan2(center.y - start.y, center.x - start.x) * 180) / Math.PI + 360) % 360,
    ),
    drivingType: turn > 0 ? 2 : 3,
  }
}

/** 원본 계획 방향으로 출발점과 도착점 및 모든 지정 포트의 연결성 검증 */
const validateAccess = (map: ReturnType<typeof emptyDocument>, start: number, end: number) => {
  const forward = new Map(map.nodes.map(({ id }) => [id, [] as number[]]))
  const backward = new Map(map.nodes.map(({ id }) => [id, [] as number[]]))
  for (const [from, connections] of planningEdges(map)) {
    for (const { target } of connections) {
      forward.get(from)?.push(target)
      backward.get(target)?.push(from)
    }
  }
  /** 도면의 연결 구간 탐색 */
  const walk = (graph: Map<number, number[]>, origin: number) => {
    const seen = new Set([origin])
    for (const current of seen) for (const next of graph.get(current) ?? []) seen.add(next)
    return seen
  }
  const reachable = walk(forward, start)
  const exits = walk(backward, end)
  if (
    !reachable.has(end) ||
    map.ports.some(({ nodeId }) => !reachable.has(nodeId) || !exits.has(nodeId))
  )
    throw new Error('출발점에서 지정 포트와 도착점까지의 계획 경로를 확인하세요.')
}

/** 주행 중심선과 정차점을 검증 가능한 미저장 지도 문서로 구성 */
export const planDrawingRoute = (drawing: DrawingAttachment, args: Record<string, unknown>) => {
  const waypoints = list<MapPoint>(args.waypoints, 80)
  const references = list<Reference>(args.references, 2)
  const ports = list<StopPort>(args.ports, 1000)
  const racks = list<Rack>(args.racks, 40)
  const obstacles = list<Rect>(args.obstacles, 100)
  const scale = calibration(references, drawing)
  const map = emptyDocument()
  map.name = drawing.name.replace(/\.[^.]+$/, '')
  map.units = references.length ? 'mm' : 'px'
  // 축척 없는 픽셀 초안에는 물리 간격 적용 금지
  if (!references.length && args.spacingMm !== undefined)
    throw new Error('간격을 적용하려면 실제 치수 기준선을 지정하세요.')

  const spacing = args.spacingMm
  const radius = Number(args.radiusMm ?? 0)
  const direction = args.direction ?? 0
  if (direction !== 0 && direction !== 1) throw new Error('주행 방향을 확인하세요.')
  const directions = list<TravelDirection>(args.segmentDirections, 79)
  if (
    args.segmentDirections !== undefined &&
    (args.direction !== undefined ||
      directions.length !== waypoints.length - 1 ||
      directions.some((value) => value !== 0 && value !== 1))
  )
    throw new Error('연속 경유점 사이마다 단방향 또는 양방향을 한 개씩 지정하세요.')
  const turns = list<{ routeIndex: number; radiusMm: number }>(args.turns, 78)
  if (turns.length && args.radiusMm !== undefined)
    throw new Error('전체 반경과 구간별 반경 중 하나만 지정하세요.')
  if ((turns.length || radius) && map.units !== 'mm')
    throw new Error('곡선 반경을 적용하려면 실제 기준 길이가 필요합니다.')
  const turnRadii = new Map<number, number>()
  for (const turn of turns) {
    if (
      !Number.isSafeInteger(turn?.routeIndex) ||
      turn.routeIndex < 1 ||
      turn.routeIndex >= waypoints.length - 1 ||
      !Number.isSafeInteger(turn.radiusMm) ||
      turn.radiusMm <= 0 ||
      turn.radiusMm > 1e6 ||
      turnRadii.has(turn.routeIndex)
    )
      throw new Error('곡선을 적용할 중간 경유점과 반경을 확인하세요.')
    turnRadii.set(turn.routeIndex, turn.radiusMm)
  }
  const vehicleWidth = Number(args.vehicleWidthMm ?? 0)
  const clearance = Number(args.clearanceMm ?? 0)
  if (
    waypoints.length < 2 ||
    waypoints.some((p) => !isPoint(p)) ||
    (spacing !== undefined &&
      (typeof spacing !== 'number' || !Number.isFinite(spacing) || spacing < 1)) ||
    !Number.isSafeInteger(radius) ||
    radius < 0 ||
    [vehicleWidth, clearance].some((value) => !Number.isFinite(value) || value < 0 || value > 1e6)
  )
    throw new Error('경유점 좌표와 간격 및 반경을 확인하세요.')
  // 포트의 정차 노드와 실제 표시 위치를 분리하고 중복 식별자 차단
  const stops = new Set(racks.map((rack) => rack.routeIndex))
  const portIds = new Set<string>()
  for (const port of ports) {
    if (
      !port ||
      typeof port.id !== 'string' ||
      !port.id.trim() ||
      port.id !== port.id.trim() ||
      portIds.has(port.id) ||
      !Number.isInteger(port.routeIndex) ||
      !waypoints[port.routeIndex] ||
      (port.position !== undefined && !isPoint(port.position)) ||
      ![port.floor, port.width, port.height].every((v) => Number.isSafeInteger(v) && v > 0) ||
      (port.rackIndex !== undefined &&
        (!Number.isInteger(port.rackIndex) ||
          racks[port.rackIndex]?.routeIndex !== port.routeIndex ||
          port.floor > racks[port.rackIndex].levels))
    )
      throw new Error('포트 식별자와 정차 경유점, 크기 및 층수를 확인하세요.')

    stops.add(port.routeIndex)
    portIds.add(port.id)
  }

  const bounds = [...obstacles, ...racks.map((rack) => rack.bounds)]
  if (
    bounds.some(
      (r) =>
        !isPoint(r) ||
        r.width <= 0 ||
        r.height <= 0 ||
        !isPoint({ x: r.x + r.width, y: r.y + r.height }),
    ) ||
    racks.some(
      (rack) =>
        !isPoint(rack.approach) ||
        !Number.isInteger(rack.routeIndex) ||
        rack.routeIndex <= 0 ||
        rack.routeIndex >= waypoints.length - 1 ||
        !Number.isInteger(rack.levels) ||
        rack.levels < 1 ||
        rack.levels > 20,
    )
  )
    throw new Error('장애물과 랙 경계 및 접근 노드와 층수를 확인하세요.')
  const sx = (scale.x * drawing.width) / 1000
  const sy = (scale.y * drawing.height) / 1000
  /** 월드 공간 좌표 환산 */
  const world = (p: MapPoint) => ({ x: Math.round(p.x * sx), y: Math.round((1000 - p.y) * sy) })
  /** 도면 사각 영역의 지도 좌표 환산 */
  const rectWorld = (r: Rect) => ({
    ...world({ x: r.x, y: r.y + r.height }),
    width: r.width * sx,
    height: r.height * sy,
  })
  const blocked = bounds.map(rectWorld)
  const route = waypoints.map(world)
  if (route.some((p, i) => i > 0 && p.x === route[i - 1].x && p.y === route[i - 1].y))
    throw new Error('연속된 경유점의 좌표가 같습니다.')
  /** 경로 구성 노드 등록 */
  const addNode = (p: MapPoint, travel: TravelDirection = direction) => {
    if (map.nodes.length >= MAX_NODES) throw new Error('노드 수를 줄이도록 간격을 조정하세요.')
    const id = map.nodes.length + 1
    const n = { ...p, id, uid: id, realId: id, name: `N${id}`, direction: travel }
    map.nodes.push(n)
    return n
  }
  const start = addNode(route[0], directions[0])
  let cursor: MapNode = start
  const anchors = new Map<number, MapNode>([[0, start]])
  /** 경로 구간 구성 */
  const segment = (from: MapNode, to: MapNode, travel: TravelDirection) =>
    map.edges.push({
      id: `E${to.id}-${from.id}`,
      from: to.id,
      to: from.id,
      drivingType: 1,
      direction: travel,
    })
  /** 인접 구간까지 경로 연장 */
  const extend = (target: MapPoint, travel: TravelDirection) => {
    const from = cursor
    const length = Math.hypot(target.x - from.x, target.y - from.y)
    const count = spacing === undefined ? 1 : Math.ceil(length / spacing)
    if (map.nodes.length + count > MAX_NODES) throw new Error('노드 간격이 너무 작습니다.')
    for (let i = 1; i <= count; i++) {
      const fraction = spacing === undefined || i === count ? 1 : (spacing * i) / length
      const x = Math.round(from.x + (target.x - from.x) * fraction)
      const y = Math.round(from.y + (target.y - from.y) * fraction)
      if (x === cursor.x && y === cursor.y) continue
      const next = addNode({ x, y }, travel)
      segment(cursor, next, travel)
      cursor = next
    }
  }
  let rounded = 0
  for (let i = 1; i < route.length; i++) {
    const travel = directions[i - 1] ?? direction
    const outgoing = directions[i] ?? travel
    const requested = turnRadii.get(i) ?? radius
    const curve =
      requested && i < route.length - 1 && !stops.has(i) && travel === outgoing
        ? fillet(route[i - 1], route[i], route[i + 1], requested)
        : undefined
    if (turnRadii.has(i) && !curve)
      throw new Error(
        `경유점 ${i}에 ${requested}mm 곡선을 적용할 수 없습니다. 주행 방향과 정차점, 인접 거리를 확인하세요.`,
      )
    if (curve) {
      extend(curve.points[0], travel)
      appendCurve(map, cursor.id, curve, travel, map.nodes.length)
      cursor = map.nodes.at(-1)!
      rounded++
    } else {
      extend(route[i], travel)
      cursor.direction = outgoing
      anchors.set(i, cursor)
    }
  }
  const end = cursor
  const approaches = new Map<number, MapNode>()
  map.shapes = []
  for (const [index, rack] of racks.entries()) {
    const anchor = anchors.get(rack.routeIndex)!
    const approach = world(rack.approach)
    const stop = approach.x === anchor.x && approach.y === anchor.y ? anchor : addNode(approach)
    if (stop !== anchor) segment(anchor, stop, 1)
    const box = rectWorld(rack.bounds)
    const w = Math.round(box.width)
    const h = Math.round(box.height)
    approaches.set(index, stop)
    map.shapes.push({
      id: index + 1,
      type: 1,
      description: rack.label?.trim() ?? '',
      text: '',
      x1: box.x,
      y1: box.y,
      x2: box.x + w,
      y2: box.y + h,
      centerX: box.x + Math.floor(w / 2),
      centerY: box.y + Math.floor(h / 2),
      width: w,
      height: h,
      radius: 0,
      strokeColor: 0x766242,
      strokeStyle: 0,
      strokeWidth: 2,
      fillColor: 0xffffff,
      fontColor: 0,
      fontAlign: 0,
      fontDirection: 0,
      fillStyle: 9,
    })
  }

  for (const { id, routeIndex, rackIndex, position, width, height, floor } of ports) {
    const node = rackIndex === undefined ? anchors.get(routeIndex) : approaches.get(rackIndex)
    if (!node) throw new Error('포트 정차 노드를 확인하세요.')
    const { x, y } = position ? world(position) : node

    map.ports.push({ id, name: id, nodeId: node.id, x, y, width, height, floor })
  }
  const nodes = new Map(map.nodes.map((n) => [n.id, n]))
  const margin = map.units === 'mm' ? vehicleWidth / 2 + clearance : 0
  for (const edge of map.edges)
    if (
      blocked.some((rect) => intersects(nodes.get(edge.from)!, nodes.get(edge.to)!, rect, margin))
    )
      throw new Error(
        `경로 N${edge.to} → N${edge.from}이 장애물 또는 랙의 여유 범위와 겹칩니다. 경유점이나 접근점을 옮겨주세요.`,
      )
  if (args.applyBackground === true) {
    const layout = createLayout(map, drawing, { x: 0, y: 0, widthMm: drawing.width * scale.x })
    layout.height = drawing.height * scale.y
    map.layout = layout
  }
  if (scale.x === scale.y) {
    map.drawing = {
      id: drawing.id,
      name: drawing.name,
      width: drawing.width,
      height: drawing.height,
      image: drawing.image,
      sourceImage: drawing.sourceImage,
      routeColor: 'vision',
      vehicleWidthMm: args.vehicleWidthMm === undefined ? undefined : vehicleWidth,
      clearanceMm: args.clearanceMm === undefined ? undefined : clearance,
      scaleMmPerPixel: map.units === 'mm' ? scale.x : null,
    }
  }
  const checked = parseDocument(JSON.stringify(map))
  if (map.units === 'mm') {
    const native = serializeLegacy(checked)
    validateAccess(previewLegacy(native.content, 'draft.jmapx', native.groups), start.id, end.id)
  } else validateAccess(checked, start.id, end.id)
  return { map: checked, rounded, dimensionAxes: references.length }
}
