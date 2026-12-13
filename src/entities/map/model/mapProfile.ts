/**
 * 파일명: mapProfile.ts
 * 설명: 식별자와 현장 좌표를 노출하지 않는 지도 구조 통계 및 편집 결과 대조
 * 작성자: 이희원
 * 작성일자: 2026-12-13
 */
import type { MapDocument } from './map.ts'

/**
 * 좌표계 내 관측값의 분포 요약
 * @param values 내부 계산용 길이 표본
 * @returns 표본 수와 사분위수 또는 관측 불가
 */
const distribution = (values: number[]) => {
  if (!values.length) return null
  values.sort((a, b) => a - b)

  /** 짝수 개의 표본도 반영하는 선형 보간 */
  const quantile = (fraction: number) => {
    const position = (values.length - 1) * fraction
    const low = values[Math.floor(position)]
    return Math.round((low + (values[Math.ceil(position)] - low) * (position % 1)) * 100) / 100
  }

  return { count: values.length, q1: quantile(0.25), median: quantile(0.5), q3: quantile(0.75) }
}

// 저장 표본의 통계에는 포함하지 않고 현재 작업의 후속 조회에만 사용하는 식별자
const reviewLimit = 8

/** 지도별 검토 대상의 종류별 표본 초기화 */
const reviewTargets = () => ({
  isolatedNodes: new Array<number>(),
  componentAnchors: new Array<number>(),
  brokenEdges: new Array<string>(),
  zeroLengthEdges: new Array<string>(),
  brokenPorts: new Array<string>(),
  bends: new Array<{ id: number; adjacent: number[]; turnDegrees: number; vectors: number[][] }>(),
})

/**
 * 지도와 영상 중심선의 무방향 연결 성분 측정
 * @param neighbors 정점별 인접 정점 목록
 * @param targets 현재 문서의 검토 대상 수집기
 * @returns 연결망 크기와 정차·분기 후보 수
 */
export const measureNetwork = (
  neighbors: ReadonlyMap<number, number[]>,
  targets?: ReturnType<typeof reviewTargets>,
) => {
  const visited = new Set<number>()
  let components = 0
  let isolated = 0
  let junctions = 0
  let endpoints = 0
  let largest = 0

  for (const [id, adjacent] of neighbors) {
    const degree = adjacent.length < 2 ? adjacent.length : new Set(adjacent).size
    if (!degree) {
      isolated++
      if (targets && targets.isolatedNodes.length < reviewLimit) targets.isolatedNodes.push(id)
    }
    if (degree === 1) endpoints++
    if (degree >= 3) junctions++
    if (visited.has(id)) continue

    const before = visited.size
    components++
    if (targets && targets.componentAnchors.length < reviewLimit) targets.componentAnchors.push(id)
    const stack = [id]
    visited.add(id)
    while (stack.length) {
      const current = stack.pop()
      if (current === undefined) break
      for (const next of neighbors.get(current) ?? []) {
        if (visited.has(next)) continue
        visited.add(next)
        stack.push(next)
      }
    }
    largest = Math.max(largest, visited.size - before)
  }
  return { components, isolated, junctions, endpoints, largest }
}

/**
 * 편집 문서를 변경하지 않고 경로 구조와 포트 배치 관찰
 * @param map 저장 기준 또는 작업 중 지도
 * @returns 현장 간 비교 가능한 집계값
 */
const analyzeMap = (map: MapDocument) => {
  const targets = reviewTargets()
  const nodes = new Map(map.nodes.map((node) => [node.id, node]))
  const neighbors = new Map(map.nodes.map((node) => [node.id, [] as number[]]))
  const lengths: number[] = []
  const curvedEnds = new Set<number>()
  const offsets: number[] = []
  const directions = new Map<number, number>()
  const drivingTypes = new Map<number, number>()
  let brokenEdges = 0
  let brokenPorts = 0
  let zeroLength = 0
  let curves = 0

  for (const edge of map.edges) {
    const from = nodes.get(edge.from)
    const to = nodes.get(edge.to)
    if (!from || !to) {
      brokenEdges++
      if (targets.brokenEdges.length < reviewLimit) targets.brokenEdges.push(edge.id)
      continue
    }

    neighbors.get(from.id)?.push(to.id)
    neighbors.get(to.id)?.push(from.id)
    if (edge.direction !== undefined)
      directions.set(edge.direction, (directions.get(edge.direction) ?? 0) + 1)
    if (edge.drivingType !== undefined)
      drivingTypes.set(edge.drivingType, (drivingTypes.get(edge.drivingType) ?? 0) + 1)

    const length = Math.hypot(to.x - from.x, to.y - from.y)
    if (!length) {
      zeroLength++
      if (targets.zeroLengthEdges.length < reviewLimit) targets.zeroLengthEdges.push(edge.id)
    }
    // 기존 파일의 미지정 반경과 각도는 음수로 기록되므로 양의 반경과 실제 곡선 노드만 반영
    else if ((edge.radius ?? 0) > 0 || from.curve || to.curve) {
      curves++
      curvedEnds.add(from.id)
      curvedEnds.add(to.id)
    } else lengths.push(length)
  }

  // 보정 방향이나 반경을 정하지 않고 직선 연결부의 기울기와 꺾인 정도만 모델에 제공
  for (const [id, links] of neighbors) {
    if (targets.bends.length >= reviewLimit) break
    if (links.length !== 2 || links[0] === links[1] || curvedEnds.has(id)) continue
    const joint = nodes.get(id)
    const first = nodes.get(links[0])
    const last = nodes.get(links[1])
    if (!joint || !first || !last) continue
    const ax = joint.x - first.x
    const ay = joint.y - first.y
    const bx = last.x - joint.x
    const by = last.y - joint.y
    if (!(ax || ay) || !(bx || by)) continue
    const radians = Math.atan2(Math.abs(ax * by - ay * bx), ax * bx + ay * by)
    if (radians > 0)
      targets.bends.push({
        id,
        adjacent: links,
        turnDegrees: Number(((radians * 180) / Math.PI).toFixed(3)),
        vectors: [
          [ax, ay],
          [bx, by],
        ],
      })
  }

  for (const port of map.ports) {
    const node = nodes.get(port.nodeId)
    if (node) offsets.push(Math.hypot(port.x - node.x, port.y - node.y))
    else {
      brokenPorts++
      if (targets.brokenPorts.length < reviewLimit) targets.brokenPorts.push(port.id)
    }
  }

  const ids = map.nodes.map((node) => node.id).sort((a, b) => a - b)
  const profile = {
    units: map.units,
    nodes: ids.length,
    edges: map.edges.length,
    ports: map.ports.length,
    topology: {
      ...measureNetwork(neighbors, targets),
      brokenEdges,
      brokenPorts,
      zeroLength,
      curves,
    },
    numbering: {
      gaps: ids.filter((id, i) => i > 0 && id !== ids[i - 1] + 1).length,
      nonMatchingRealIds: map.nodes.filter(
        (node) => node.realId !== undefined && node.realId !== node.id,
      ).length,
    },
    directions: Object.fromEntries(directions),
    drivingTypes: Object.fromEntries(drivingTypes),
    straightSpacing: distribution(lengths),
    portOffset: distribution(offsets),
    areas: map.areas
      ? {
          bays: map.areas.bays.length,
          groups: map.areas.groups.length,
          zones: map.areas.zones.length,
        }
      : null,
  }
  if (profile.topology.components <= 1) targets.componentAnchors = []
  return { profile, targets }
}

/** 현장별 표본 조회 시 식별자를 제외한 집계 반환 */
export const mapProfile = (map: MapDocument) => analyzeMap(map).profile

export type MapProfile = ReturnType<typeof mapProfile>

// 편집 이력이 공유하는 불변 스냅샷별 집계 재사용
const cache = new WeakMap<MapDocument, ReturnType<typeof analyzeMap>>()

/** 편집 전후 문서별로 연결망 탐색과 분포 계산 결과 재사용 */
const observe = (snapshot: MapDocument) => {
  const result = cache.get(snapshot) ?? analyzeMap(snapshot)
  cache.set(snapshot, result)
  return result
}

/**
 * 저장 기준과 편집 결과 비교용 관찰값 반환
 * @param snapshot 편집 트랜잭션의 확정 문서
 */
export const snapshotProfile = (snapshot: MapDocument) => observe(snapshot).profile

/**
 * 편집 전후 변화와 기준 지도 대비 편차를 구분하는 재검토 자료
 * @param before 명령 실행 전 문서
 * @param after 명령 실행 후 문서
 * @param reference 같은 프로젝트의 저장 기준
 */
export const reviewMap = (before: MapDocument, after: MapDocument, reference?: MapProfile) => {
  const { profile: current, targets } = observe(after)
  const previous = snapshotProfile(before).topology
  const comparable = reference?.units === after.units ? reference : undefined
  const { topology } = current

  /** 동일 단위와 표본이 있는 경우에만 중앙값 차이 계산 */
  const difference = (key: 'straightSpacing' | 'portOffset') => {
    const original = comparable?.[key]
    const observed = current[key]
    return original && observed ? observed.median - original.median : null
  }

  return {
    delta: {
      nodes: after.nodes.length - before.nodes.length,
      edges: after.edges.length - before.edges.length,
      ports: after.ports.length - before.ports.length,
    },
    topologyDelta: {
      components: topology.components - previous.components,
      isolated: topology.isolated - previous.isolated,
      zeroLength: topology.zeroLength - previous.zeroLength,
      brokenReferences:
        topology.brokenEdges + topology.brokenPorts - previous.brokenEdges - previous.brokenPorts,
    },
    targets,
    targetLimit: reviewLimit,
    current,
    referenceUnits: reference?.units,
    spacingDelta: difference('straightSpacing'),
    portOffsetDelta: difference('portOffset'),
    check: {
      disconnected: topology.components > 1,
      unscaled: after.units === 'px',
      invalidReferences: topology.brokenEdges + topology.brokenPorts,
      zeroLength: topology.zeroLength,
    },
    scope:
      '무방향 연결 및 직선 간격 관찰. 현장 표본은 참고용이며 실제 주행 방향과 사용자 요구 충족 여부는 별도 확인.',
  }
}
