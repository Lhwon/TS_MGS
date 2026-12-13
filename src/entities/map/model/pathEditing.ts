/**
 * 파일명: pathEditing.ts
 * 설명: 경로 작성 좌표와 직선 분할 및 노드 삭제 시 연결 규칙
 * 작성자: 이희원
 * 작성일자: 2026-12-12
 */

import { MAX_NODES, type MapDocument } from '@/entities/map/model/map.ts'
import type { MapPoint } from '@/entities/map/model/interaction.ts'

/**
 * 직각 보정 이후 기존 노드에 가까운 축을 정렬한 좌표 반환
 * @param map 기준 지도
 * @param point 입력 좌표
 * @param connection 기준 노드 식별자
 * @param options 직각과 축별 정렬 옵션
 * @returns 보정된 지도 좌표
 */
export const snapMapPoint = (
  map: MapDocument,
  point: MapPoint,
  connection: number | null,
  options: { rightAngle: boolean; xMagnet: boolean; yMagnet: boolean },
) => {
  let { x, y } = point
  const origin = map.nodes.find((node) => node.id === connection)
  if (options.rightAngle && origin) {
    if (Math.abs(x - origin.x) > Math.abs(y - origin.y)) y = origin.y
    else x = origin.x
  }
  // 동일 거리일 때 먼저 등장한 노드 유지
  /** 지정 축에 가장 가까운 좌표 탐색 */
  const nearest = (axis: 'x' | 'y', value: number) => {
    let distance = 500
    let result = value
    for (const node of map.nodes) {
      const delta = Math.abs(node[axis] - value)
      if (delta < distance) {
        result = node[axis]
        distance = delta
      }
    }
    return result
  }
  return { x: options.xMagnet ? nearest('x', x) : x, y: options.yMagnet ? nearest('y', y) : y }
}

/**
 * 직선 경로와 반대편 직선 경로의 분할 지점을 동일한 노드로 연결
 * @param map 편집 후보 문서
 * @param edgeId 기준 경로
 * @param startId 거리 측정 시작점
 * @param offsets 시작점으로부터의 삽입 거리
 * @returns 시작점에서 가장 가까운 신규 노드 번호
 */
export const insertNodesOnPath = (
  map: MapDocument,
  edgeId: string,
  startId: number,
  offsets: number[],
) => {
  const edge = map.edges.find((item) => item.id === edgeId)
  const from = map.nodes.find((node) => node.id === edge?.from)
  const to = map.nodes.find((node) => node.id === edge?.to)
  if (!edge || !from || !to || from.curve || to.curve || [2, 3].includes(edge.drivingType ?? 1))
    throw new Error('일반 노드 사이의 직선 경로를 선택하세요.')
  if (startId !== from.id && startId !== to.id)
    throw new Error('삽입 기준 노드는 경로 양 끝 중 하나여야 합니다.')
  if (!offsets.length || map.nodes.length + offsets.length > MAX_NODES)
    throw new Error('삽입할 노드 수를 확인하세요.')
  const length = Math.hypot(to.x - from.x, to.y - from.y)
  const distances = offsets
    .map((offset) => (startId === from.id ? offset : length - offset))
    .sort((a, b) => a - b)
  const ordered = [0, ...distances, length]
  if (
    ordered.some(
      (distance, index) =>
        !Number.isFinite(distance) || (index > 0 && distance <= Number(ordered[index - 1])),
    )
  )
    throw new Error('삽입 위치는 경로 양 끝 사이여야 합니다.')
  const occupied = new Set(map.nodes.map((node) => `${node.x},${node.y}`))
  const directionEdges = map.edges.filter(
    (item) =>
      item.id === edgeId ||
      (item.from === to.id && item.to === from.id && ![2, 3].includes(item.drivingType ?? 1)),
  )

  let id = Math.max(0, ...map.nodes.map((node) => node.id))
  let uid = Math.max(0, ...map.nodes.map((node) => node.uid ?? node.id))
  let realId = Math.max(
    0,
    ...map.nodes
      .filter((node) => !node.virtual && !node.curve)
      .map((node) => node.realId ?? node.id),
  )
  const inserts = distances.map((distance) => {
    const ratio = distance / length
    const x = Math.round(from.x + (to.x - from.x) * ratio)
    const y = Math.round(from.y + (to.y - from.y) * ratio)
    const key = `${x},${y}`
    if (occupied.has(key)) throw new Error('삽입 위치에 기존 노드가 있습니다.')
    occupied.add(key)
    id++
    return {
      id,
      uid: ++uid,
      realId: ++realId,
      name: `N${id}`,
      x,
      y,
      direction: edge.direction ?? 0,
    }
  })
  map.nodes.push(...inserts)
  const selection = startId === from.id ? inserts[0] : inserts.at(-1)
  if (!selection) throw new Error('삽입 위치를 확인하세요.')
  const points = [from, ...inserts, to]
  map.edges = map.edges.flatMap((item) => {
    if (!directionEdges.some((route) => route.id === item.id)) return [item]
    const chain = item.from === from.id ? points : [...points].reverse()
    return chain.slice(1).map((end, index) => {
      const start = chain[index]
      if (!start) throw new Error('경로의 시작 노드가 없습니다.')
      return {
        ...structuredClone(item),
        id: `E${start.id}-${end.id}`,
        from: start.id,
        to: end.id,
        realConnection: end.id,
        distance: Math.trunc(Math.hypot(end.x - start.x, end.y - start.y)),
      }
    })
  })
  return selection.id
}

/**
 * 삭제할 일반 노드의 두 이웃 사이에 기존 통행 방향으로 경로 연결
 * @param map 편집 후보 지도
 * @param id 삭제 예정 노드 번호
 */
export const reconnectNeighbors = (map: MapDocument, id: number) => {
  const incident = map.edges.filter((edge) => edge.from === id || edge.to === id)
  const neighbors = [
    ...new Set(incident.flatMap((edge) => [edge.from, edge.to]).filter((value) => value !== id)),
  ]
  if (neighbors.length === 2 && incident.every((edge) => (edge.drivingType ?? 1) === 1)) {
    const arcs = incident.flatMap((edge) =>
      (edge.direction ?? 1) === 1
        ? [
            [edge.from, edge.to],
            [edge.to, edge.from],
          ]
        : [[edge.from, edge.to]],
    )
    const [a, b] = neighbors
    const forward =
      arcs.some(([from, to]) => from === a && to === id) &&
      arcs.some(([from, to]) => from === id && to === b)
    const backward =
      arcs.some(([from, to]) => from === b && to === id) &&
      arcs.some(([from, to]) => from === id && to === a)
    if (forward || backward) {
      const from = map.nodes.find((node) => node.id === (forward ? a : b))
      const to = map.nodes.find((node) => node.id === (forward ? b : a))
      if (!from || !to) throw new Error('재연결할 이웃 노드가 없습니다.')
      if (!map.edges.some((edge) => edge.from === from.id && edge.to === to.id))
        map.edges.push({
          ...incident[0],
          id: `E-${crypto.randomUUID()}`,
          from: from.id,
          to: to.id,
          realConnection: to.id,
          direction: forward && backward ? 1 : 0,
          distance: Math.trunc(Math.hypot(to.x - from.x, to.y - from.y)),
        })
    }
  }
}
