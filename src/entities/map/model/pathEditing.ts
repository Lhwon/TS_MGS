/**
 * 파일명: pathEditing.ts
 * 설명: 경로 작성 좌표와 직선 분할 및 노드 삭제 시 연결 규칙
 * 작성자: 이희원
 * 작성일자: 2026-12-12
 */

import { MAX_NODES, type MapDocument } from '@/entities/map/model/map.ts'
import type { MapPoint } from '@/entities/map/model/interaction.ts'

export interface MapNodePlacement {
  point: MapPoint
  guides: Partial<Record<'x' | 'y', MapPoint>>
}

// 원본 MGS의 자석 거리와 축척 확정 전 도면의 픽셀 허용 범위
const magnetDistance = { mm: 500, px: 8 } as const

/**
 * 원본 지도 자석 거리와 화면상 최소 감지 폭 중 넓은 범위 반환
 * @param units 지도 좌표 단위
 * @param unitsPerPixel 화면 한 픽셀의 지도 거리
 */
export const mapMagnetDistance = (units: MapDocument['units'], unitsPerPixel = 0) =>
  Math.max(magnetDistance[units], 8 * unitsPerPixel)

/**
 * 직각 보정 이후 기존 노드에 가까운 축을 정렬한 좌표 반환
 * @param map 기준 지도
 * @param point 입력 좌표
 * @param anchor 직각 보정 기준 노드 식별자
 * @param options 직각과 축별 정렬 옵션
 * @param unitsPerPixel 축소 화면의 최소 감지 폭 계산용 지도 거리
 * @returns 보정된 좌표와 축별 안내선의 기준점
 */
export const snapMapPoint = (
  map: MapDocument,
  point: MapPoint,
  anchor: number | null,
  options: { rightAngle: boolean; xMagnet: boolean; yMagnet: boolean },
  unitsPerPixel = 0,
): MapNodePlacement => {
  let { x, y } = point
  const guides: MapNodePlacement['guides'] = {}
  const origin = anchor === null ? undefined : map.nodes.find((node) => node.id === anchor)
  const horizontal = origin && Math.abs(x - origin.x) > Math.abs(y - origin.y)
  if (origin && options.rightAngle) {
    if (horizontal) {
      y = origin.y
      guides.y = origin
    } else {
      x = origin.x
      guides.x = origin
    }
  }

  const snapX = options.xMagnet && !guides.x
  const snapY = options.yMagnet && !guides.y
  if (snapX || snapY) {
    let dx = mapMagnetDistance(map.units, unitsPerPixel)
    let dy = dx
    for (const node of map.nodes) {
      // 경로를 내부적으로 분할하는 곡선 노드는 일반 노드의 정렬 기준에서 제외
      if (node.curve) continue
      const deltaX = Math.abs(node.x - x)
      const deltaY = Math.abs(node.y - y)
      if (snapX && deltaX < dx) {
        guides.x = node
        dx = deltaX
      }
      if (snapY && deltaY < dy) {
        guides.y = node
        dy = deltaY
      }
    }
  }

  // 짧은 이동에서 두 자석이 출발점으로 되돌릴 때 진행 축의 입력 거리 보존
  if (origin && (guides.x?.x ?? x) === origin.x && (guides.y?.y ?? y) === origin.y) {
    if (horizontal) delete guides.x
    else delete guides.y
  }

  return { point: { x: guides.x?.x ?? x, y: guides.y?.y ?? y }, guides }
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
