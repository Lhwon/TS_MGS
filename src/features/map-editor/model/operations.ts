/**
 * 파일명: operations.ts
 * 설명: 원본 연결과 포트 참조를 유지하는 경로 분할과 식별자 재정렬 및 좌표 변환
 * 작성자: 이희원
 * 작성일자: 2026-11-17
 */
import { planningEdges } from '@/entities/map/model/legacyWriter.ts'
import {
  parseDocument,
  MAX_NODES,
  type MapDocument,
  type MapEdge,
  type MapNode,
} from '@/entities/map/model/map.ts'

// Check Illegal Node에서 선택한 양 끝 번호를 포함하는 공백 구간
export type BlankRange = { start: number; end: number }

/**
 * UID와 실제 연결을 보존하면서 지정한 공백만 제거하거나 전체 번호 재정렬
 * @param input 변경 전 지도
 * @param range 사용자가 지정한 연속 공백, 생략 시 전체 재정렬
 * @returns 변경된 문서와 원본 참조 변환표
 * @throws 기존 노드를 포함하거나 마지막 노드 이후의 범위인 경우
 */
export const renumberMap = (input: MapDocument, range?: BlankRange) => {
  const map = structuredClone(input)
  const ids = map.nodes.map((node) => node.id).sort((a, b) => a - b)
  if (range) {
    const { start, end } = range
    if (
      !Number.isSafeInteger(start) ||
      !Number.isSafeInteger(end) ||
      start < 1 ||
      end < start ||
      end >= (ids.at(-1) ?? 0) ||
      ids.some((id) => id >= start && id <= end)
    )
      throw new Error('노드가 없는 연속된 번호 구간을 선택하세요.')
  }

  const refs = new Map(
    ids.map((value, index) => {
      if (!range) return [value, index + 1] as const
      const count = range.end - range.start + 1
      return [value, value > range.end ? value - count : value] as const
    }),
  )
  /** 변경된 번호가 있는 참조만 치환 */
  const id = (value: number) => refs.get(value) ?? value
  for (const node of map.nodes) {
    const previous = node.id
    node.id = id(previous)
    if (!range || node.name === `N${previous}`) node.name = `N${node.id}`
  }
  for (const edge of map.edges) {
    edge.from = id(edge.from)
    edge.to = id(edge.to)
    if (edge.realConnection !== undefined && edge.realConnection >= 0)
      edge.realConnection = id(edge.realConnection)
  }
  for (const port of map.ports) port.nodeId = id(port.nodeId)
  for (const group of map.portGroups ?? [])
    if (group.nodeId !== undefined) group.nodeId = id(group.nodeId)
  for (const fillet of map.drawing?.fillets ?? []) {
    fillet.corner = id(fillet.corner)
    fillet.end = id(fillet.end)
    fillet.nodes = fillet.nodes.map(id)
  }
  return {
    map: parseDocument(JSON.stringify(map)),
    references: [...refs].map(([before, after]) => ({ before, after })),
  }
}
/** 끝점과 포트 접속점을 보존하며 실제 길이를 기준으로 직선 경로를 세분화하는 노드 간격 적용 */
export const subdividePaths = (
  input: MapDocument,
  spacing: number,
  nodeIds?: number[],
  edgeIds?: string[],
) => {
  if (input.units !== 'mm')
    throw new Error(
      '1000mm 같은 실제 간격에는 도면 축척이 필요합니다. 알려진 실제 길이를 먼저 확인하세요.',
    )
  if (!Number.isSafeInteger(spacing) || spacing < 1 || spacing > 1e8)
    throw new Error('노드 간격은 양의 정수 mm로 지정하세요.')
  const map = structuredClone(input)
  const selected = nodeIds ? new Set(nodeIds) : null
  const exact = edgeIds ? new Set(edgeIds) : undefined
  if (
    edgeIds &&
    exact &&
    (selected ||
      !exact.size ||
      exact.size !== edgeIds.length ||
      map.edges.filter((edge) => exact.has(edge.id)).length !== exact.size)
  )
    throw new Error('분할할 경로 범위와 ID를 확인하세요.')
  const nodes = new Map(map.nodes.map((node) => [node.id, node]))
  const edges: MapDocument['edges'] = []
  let nextId = Math.max(0, ...map.nodes.map((node) => node.id))
  let uid = Math.max(0, ...map.nodes.map((node) => node.uid ?? node.id))
  let realId = Math.max(
    0,
    ...map.nodes.filter((node) => !node.virtual).map((node) => node.realId ?? node.id),
  )
  let added = 0
  let changed = 0
  const created = new Map<string, { id: number; x: number; y: number }[]>()
  for (const edge of map.edges) {
    const a = nodes.get(edge.from)!
    const b = nodes.get(edge.to)!
    const length = Math.hypot(b.x - a.x, b.y - a.y)
    if (
      (exact && !exact.has(edge.id)) ||
      (selected && (!selected.has(a.id) || !selected.has(b.id))) ||
      length <= spacing
    ) {
      edges.push(edge)
      continue
    }
    if ((edge.radius ?? 0) > 0 || [2, 3].includes(edge.drivingType ?? 1) || a.curve || b.curve) {
      edges.push(edge)
      continue
    }
    const key = [a.id, b.id].sort((x, y) => x - y).join('-')
    let middle = created.get(key)
    if (!middle) {
      middle = []
      const first = a.id < b.id ? a : b
      const last = a.id < b.id ? b : a
      const count = Math.ceil(length / spacing) - 1
      if (map.nodes.length + count > MAX_NODES)
        throw new Error('분할 후 노드가 15,000개를 초과합니다. 간격이나 범위를 조정하세요.')
      for (let distance = spacing; distance < length - 0.5; distance += spacing) {
        const t = distance / length
        const node = {
          id: ++nextId,
          name: `N${nextId}`,
          x: Math.round(first.x + (last.x - first.x) * t),
          y: Math.round(first.y + (last.y - first.y) * t),
          uid: ++uid,
          realId: ++realId,
          direction: edge.direction ?? 1,
        }
        if ((node.x === first.x && node.y === first.y) || (node.x === last.x && node.y === last.y))
          continue
        map.nodes.push(node)
        middle.push(node)
        added++
      }
      created.set(key, middle)
    }
    const chain = [a, ...(a.id < b.id ? middle : [...middle].reverse()), b]
    for (let i = 1; i < chain.length; i++) {
      const from = chain[i - 1]
      const to = chain[i]
      edges.push({
        ...edge,
        id: `${edge.id}-S${i}`,
        from: from.id,
        to: to.id,
        realConnection: to.id,
        distance: Math.round(Math.hypot(to.x - from.x, to.y - from.y)),
      })
    }
    changed++
  }
  map.edges = edges
  return {
    map: parseDocument(JSON.stringify(map)),
    added,
    changed,
    spacing,
    curvesPreserved: map.edges.filter((edge) => [2, 3].includes(edge.drivingType ?? 1)).length,
  }
}
/**
 * 편집기 및 JMAPX 계획 방향별로 탐색과 차량 진행각에 동일한 연결 목록 반환
 * @param map 시험 대상 지도
 * @param basis 연결 해석 기준
 */
export const pathConnections = (map: MapDocument, basis: 'editor' | 'planning') => {
  if (basis === 'planning') return planningEdges(map)

  const links: ReturnType<typeof planningEdges> = new Map()
  for (const node of map.nodes) links.set(node.id, [])
  for (const edge of map.edges) {
    links.get(edge.from)?.push({ target: edge.to, edge, reverse: false })
    if ((edge.direction ?? 1) === 1)
      links.get(edge.to)?.push({ target: edge.from, edge, reverse: true })
  }
  return links
}

/**
 * 차량 지정각과 역주행 설정을 반영하고 미지정 시 두 노드의 진행각 반환
 * @param node 출발 노드
 * @param next 연결 노드
 * @param control 해당 진행 방향의 제어 설정
 * @param inspection 수동 지정각을 유지하는 검사 여부
 */
export const vehicleHeading = (
  node: MapNode,
  next: MapNode,
  control?: Record<string, number>,
  inspection = false,
) => {
  const degree = control?.vehicleDegree
  const angle =
    degree !== undefined && degree >= 0
      ? degree / 1000
      : (Math.atan2(next.y - node.y, next.x - node.x) * 180) / Math.PI
  const flip = control?.reverse === 1 && !(inspection && control.manualDegree === 1)
  return (angle + (flip ? 180 : 360)) % 360
}

/**
 * 지정한 방향 기준의 최단 거리와 실제 노드 순서 계산
 * @param map 조회할 편집 문서
 * @param start 출발 노드 번호
 * @param end 도착 노드 번호
 * @param vehicleBays 운행 가능한 Bay 번호
 * @param basis 편집기 연결 또는 현재 연결에서 산출한 JMAPX 계획 방향
 * @returns 경유 노드와 거리 및 지도 단위
 * @throws 조회 대상이나 주행 가능한 경로가 없는 경우
 */
export const shortestMapPath = (
  map: MapDocument,
  start: number,
  end: number,
  vehicleBays: number[] = [],
  basis: 'editor' | 'planning' = 'editor',
) => {
  const nodes = new Map(map.nodes.map((node) => [node.id, node]))
  if (!nodes.has(start) || !nodes.has(end)) throw new Error('출발과 도착 노드를 확인하세요.')
  const adjacency = new Map<number, { to: number; distance: number }[]>()
  for (const node of map.nodes) adjacency.set(node.id, [])
  const assignedBays = new Set(vehicleBays)

  /** 동일한 필터와 길이 기준으로 단일 방향의 인접 경로 등록 */
  const append = (from: number, to: number, edge: MapEdge) => {
    if (assignedBays.size && edge.bays?.length && !edge.bays.some((id) => assignedBays.has(id)))
      return
    const a = nodes.get(from)
    const b = nodes.get(to)
    if (!a || !b) throw new Error('연결된 노드를 찾을 수 없습니다.')
    const distance =
      edge.distance !== undefined && edge.distance >= 0
        ? edge.distance
        : Math.hypot(b.x - a.x, b.y - a.y)
    adjacency.get(from)?.push({ to, distance })
  }

  for (const [from, connections] of pathConnections(map, basis)) {
    for (const { target, edge } of connections) append(from, target, edge)
  }

  const distances = new Map<number, number>([[start, 0]])
  const previous = new Map<number, number>()
  const visited = new Set<number>()
  while (true) {
    let current: number | undefined
    let best = Infinity
    for (const [id, distance] of distances)
      if (!visited.has(id) && distance < best) {
        best = distance
        current = id
      }
    if (current === undefined) throw new Error('지정한 방향으로 도달할 수 있는 경로가 없습니다.')
    if (current === end) break
    visited.add(current)
    for (const next of adjacency.get(current)!) {
      const distance = best + next.distance
      if (distance < (distances.get(next.to) ?? Infinity)) {
        distances.set(next.to, distance)
        previous.set(next.to, current)
      }
    }
  }
  const path = [end]
  while (path[0] !== start) path.unshift(previous.get(path[0])!)
  return { nodes: path, distance: distances.get(end)!, units: map.units }
}

/**
 * 원본 FindBestNodeBasedOnAngle의 축별 허용 방향 및 3m 이내 최근접 후보 반환
 * @param map 현재 지도
 * @param start 출발 노드 번호
 * @param goal 도착 노드 번호
 * @param zone 요청한 회피 방향
 */
export const avoidanceTest = (
  map: MapDocument,
  start: number | undefined,
  goal: number | undefined,
  zone: string,
): { candidate?: number; message: string } => {
  const origin = map.nodes.find((node) => node.id === start)
  const target = map.nodes.find((node) => node.id === goal)
  if (!origin || !target || origin === target)
    return { message: '서로 다른 출발 및 도착 노드를 선택하세요.' }

  // 원본 ValidateAvoidanceDirection은 두 축 모두 양방향 비교에 등호를 포함
  const rejection = (point: typeof target) => {
    if ((point.x >= origin.x || point.x <= origin.x) && zone !== '북' && zone !== '남')
      return 'X축 조건에서 남북 방향만 허용합니다.'
    if ((point.y >= origin.y || point.y <= origin.y) && zone !== '동' && zone !== '서')
      return 'Y축 조건에서 동서 방향만 허용합니다.'
    return ''
  }
  const reason = rejection(target)
  if (reason) return { message: '회피 후보 없음 · 기존 MGS의 ' + reason }
  let candidate: number | undefined
  let shortest = Infinity
  for (const node of map.nodes) {
    if (node === origin || rejection(node)) continue
    const distance = Math.hypot(node.x - origin.x, node.y - origin.y)
    if (distance <= 3000 && distance < shortest) {
      shortest = distance
      candidate = node.id
    }
  }
  return {
    candidate,
    message:
      candidate === undefined ? '3m 이내에 회피 후보가 없습니다.' : '회피 후보 노드 ' + candidate,
  }
}
