/**
 * 파일명: blockPath.ts
 * 설명: 원본 Feature Map의 유향 구간과 진출 조건을 사용한 편집기 Block PP 시험
 * 작성자: 이희원
 * 작성일자: 2026-12-13
 */
import type { MapDocument } from '@/entities/map/model/map.ts'
import {
  planningEdges,
  serializeLegacy,
  type LegacySource,
} from '@/entities/map/model/legacyWriter.ts'
// 디스크 접근이 없는 원본 FMD 작성기를 데스크톱 저장과 웹 미리보기에서 공유
import { makeBlocks, featureMap } from '@/entities/map/model/map-blocks.ts'
import { readBlockReview } from './blockReview.ts'

type Block = NonNullable<ReturnType<typeof readBlockReview>['rows'][number]['traversal']>
interface Step {
  id: number
  begin: number
  finish: number
  distance: number
  cost: number
  penalty: number
  priority: number
  parent?: Step
}

/** 저장 파일이 없는 현재 편집 문서의 계획 방향과 제어값으로 FMD 생성 */
export const buildFeatureMap = (map: MapDocument, source?: LegacySource | null) => {
  const lines = serializeLegacy(map, source)
    .content.replace(/^\uFEFF/, '')
    .split(/\r?\n/)
  return featureMap(makeBlocks(lines))
}

/** 우선순위가 같은 경우 마지막에 열린 구간을 먼저 확인하는 원본 탐색 순서 적용 */
const takeNext = (pending: Map<number, Step>) => {
  let chosen: Step | undefined
  for (const step of pending.values()) {
    if (!chosen || step.priority <= chosen.priority) chosen = step
  }
  if (chosen) pending.delete(chosen.id)
  return chosen
}

/**
 * 구간별 노드 순서 및 교차점 연결을 현재 계획 경로와 대조하고 반복 조회용 탐색 함수 반환
 * @param map 시험 대상 지도
 * @param content 원본 또는 현재 편집 문서에서 생성한 FMD
 */
export const blockPlanner = (map: MapDocument, content: string) => {
  const coords = new Map(map.nodes.map((n) => [n.id, n]))
  const edges = planningEdges(map)
  const blocks = new Map<number, Block>()
  const departures = new Map<number, Map<number, { id: number; begin: number }>>()
  const limits = new Map<number, number>()
  for (const { id, traversal: block } of readBlockReview(content, 'fmd').rows) {
    if (
      !block ||
      block.nodes.length < 2 ||
      block.start !== block.nodes[0] ||
      block.end !== block.nodes.at(-1) ||
      block.distances[0] !== 0
    )
      throw Error('FMD 구간의 시작과 끝을 확인하세요. Block ' + id)
    for (let i = 1; i < block.nodes.length; i++) {
      const link = edges.get(block.nodes[i - 1])?.find((item) => item.target === block.nodes[i])
      if (!link || block.distances[i] < block.distances[i - 1])
        throw Error('현재 지도와 FMD의 경로 또는 거리가 다릅니다. Block ' + id)
      const from = block.nodes[i - 1]
      const byTarget = departures.get(from) ?? new Map<number, { id: number; begin: number }>()
      byTarget.set(block.nodes[i], { id, begin: i - 1 })
      departures.set(from, byTarget)
      if (i === 1)
        limits.set(
          id,
          link.edge.controls?.[link.reverse ? 'backward' : 'forward']?.spinturnableDegree ?? 0,
        )
    }
    blocks.set(id, block)
  }
  /** 연결된 원본 구간의 유효성 검증 */
  const get = (id: number) => {
    const block = blocks.get(id)
    if (!block) throw Error('FMD에 없는 구간을 참조합니다. Block ' + id)
    return block
  }
  for (const block of blocks.values()) {
    for (const next of block.out)
      if (get(next).start !== block.end) throw Error('FMD 출구와 다음 구간이 연결되지 않습니다.')
  }

  /** 동일 구간의 직접 이동과 교차점 경유 이동을 구분하고 실제 주행 거리 반환 */
  return (start: number, goal: number, bays: number[]) => {
    const destination = coords.get(goal)
    if (!coords.has(start) || !destination || start === goal)
      throw Error('출발과 도착 노드를 확인하세요.')
    const pending = new Map<number, Step>()
    const closed = new Map<number, Step>()
    let direct: Step | undefined

    /** 구간의 양 끝을 중복하지 않고 지도 표시 순서로 복원 */
    const result = (step: Step) => {
      const parts: number[][] = []
      let current: Step | undefined = step
      let distance = 0
      while (current) {
        if (parts.length > blocks.size) throw Error('구간의 순환 연결을 확인하세요.')
        const block = get(current.id)
        distance += block.distances[current.finish] - block.distances[current.begin]
        parts.push(
          get(current.id).nodes.slice(current.begin + Number(!!current.parent), current.finish + 1),
        )
        current = current.parent
      }
      return { nodes: parts.reverse().flat(), distance, units: map.units }
    }

    /** 시작과 도착이 구간 중간에 있는 경우 누적 거리의 차이만 주행 거리에 반영 */
    const enqueue = (id: number, begin: number, parent?: Step, turn = 0) => {
      const block = get(id)
      const end = coords.get(block.end)
      if (!end) throw Error('구간의 끝 노드를 찾을 수 없습니다.')
      const target = block.nodes.indexOf(goal, begin + 1)
      const finish = target < 0 ? block.nodes.length - 1 : target
      const length = block.distances[finish] - block.distances[begin]
      const distance = (parent?.distance ?? 0) + length
      // 구간 재방문 시에는 회전 비용을 제외한 실제 누적 거리와 가중치로 부모 갱신
      const cost =
        (parent?.cost ?? 0) +
        block.distances[block.nodes.length - 1] -
        block.distances[begin] +
        (parent ? block.weight : 0)
      const remaining = Math.hypot(end.x - destination.x, end.y - destination.y)
      const seen = pending.get(id) ?? closed.get(id)
      if (seen) {
        if (cost < seen.cost) {
          Object.assign(seen, {
            parent,
            cost,
            begin,
            finish,
            distance,
            priority: cost + remaining,
            penalty: parent?.penalty ?? 0,
          })
        }
        return
      }
      const penalty = (parent?.penalty ?? 0) + turn
      const priority = cost + remaining + penalty
      const step = { id, begin, finish, distance, cost, priority, penalty, parent }
      if (!parent && target >= 0 && (!direct || direct.distance > distance)) direct = step
      pending.set(id, step)
    }
    const allowed = new Set(bays)
    // 동일 비용의 경로는 원본처럼 출발 노드의 연결 순서로 등록한 뒤 마지막 후보 우선
    for (const { target, edge } of edges.get(start) ?? []) {
      if (allowed.size && edge.bays?.length && !edge.bays.some((id) => allowed.has(id))) continue
      const departure = departures.get(start)?.get(target)
      if (departure) enqueue(departure.id, departure.begin)
    }
    if (direct) return result(direct)
    while (pending.size) {
      const current = takeNext(pending)
      if (!current) break
      const block = get(current.id)
      if (block.nodes[current.finish] === goal) return result(current)
      closed.set(current.id, current)
      const limit = limits.get(current.id) ?? 0
      for (const [i, id] of block.out.entries()) {
        const next = get(id)
        if (next.type === 2 && current.parent && !next.nodes.includes(goal)) continue
        if (allowed.size && !next.bays.some((bay) => allowed.has(bay))) continue
        if (limit > 0 && Math.abs(block.angles[i]) > (limit * Math.PI) / 180) continue
        const end = coords.get(next.end)
        if (!end) throw Error('FMD의 도착 노드를 확인하세요.')
        // 도착 축 근처의 회전에는 기존 시험기와 동일하게 추가 비용 제외
        const offAxis =
          Math.abs(end.x - destination.x) >= 100 && Math.abs(end.y - destination.y) >= 100
        const diff = Math.abs(block.exitDegree - next.degree) % 360
        enqueue(id, 0, current, offAxis && Math.min(diff, 360 - diff) > 30 ? 2000 : 0)
      }
    }
    throw Error('현재 Block 연결과 회전 및 Bay 조건으로 도달할 수 없습니다.')
  }
}
