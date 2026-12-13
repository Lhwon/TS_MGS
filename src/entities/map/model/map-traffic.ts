/**
 * 파일명: map-traffic.ts
 * 설명: 양방향 구간 그룹과 노드 UID 기반 선점 자료 생성
 * 작성자: 이희원
 * 작성일자: 2026-12-11
 */
import { makeBlocks, featureMap, table, type Block } from './map-blocks.ts'

/** 순번 변경과 무관하게 같은 노드로 구성된 Blocking 판별 */
const signature = (ids: number[]) => [...ids].sort((a, b) => a - b).join(',')

/** 기존 BLK의 마지막 UID 열로 운영자가 지정한 제어 방식 복원 */
const groupTypes = (content: string) => {
  const types = new Map<string, number>()
  if (!content) return types
  for (const line of content.trimEnd().split(/\r?\n/).slice(1)) {
    const row = line.trimEnd().split('\t').map(Number)
    let offset = 4
    for (let i = 0; i < 5; i++) offset += 1 + row[offset]
    if (offset + 1 + row[offset] !== row.length)
      throw new Error('기존 BLK의 노드 UID 목록을 확인하세요.')
    types.set(signature(row.slice(offset + 1)), row[0])
  }
  return types
}

/** 구분 속성, 단방향 출입구, 나머지 양방향 구간 순으로 연결 그룹 구성 */
const blocking = (blocks: Block[], previous: string, pushDistance: number) => {
  const types = groupTypes(previous)
  const assigned = new Set<number>()
  const rows: number[][] = []
  const occupied: number[][] = []
  /** 경계 노드 플래그로 블록 분리 여부 판정 */
  const separate = (block: Block) => !!(block.start.flags & 32) && !!(block.nodes[1].flags & 32)
  const seeds = [...blocks.filter(separate), ...blocks.filter((block) => block.gateway), ...blocks]
  for (const seed of seeds) {
    if (!seed.type || seed.group !== -1) continue
    const members: Block[] = []
    const queue: Block[] = []
    /** 처리 대상 등록 */
    const add = (block: Block, search: boolean) => {
      if (!block.type || block.group !== -1) return
      block.group = rows.length + 1
      members.push(block)
      if (search) queue.push(block)
    }
    add(seed, true)
    add(blocks[seed.opposite - 1], !seed.gateway && !separate(seed))
    for (const block of queue) {
      if (separate(seed) && block.end.flags & 32) break
      if (block.end.start.some((item) => item.gateway)) continue
      for (const item of block.end.end) add(item, false)
      for (const item of block.end.start) add(item, true)
    }
    const points = [...new Set(members.flatMap((block) => block.nodes))]
    const ids = points.map((point) => point.id)
    const uids = points.map((point) => point.uid)
    const type = types.get(signature(uids)) ?? 1
    const ports: number[] = []
    for (const point of points) {
      if (point.port !== undefined && !assigned.has(point.port)) {
        assigned.add(point.port)
        ports.push(point.port)
      }
    }
    const entries = members.filter((block) => block.gateway).map((block) => block.start)
    if (type === 1) occupied.push(ids)
    if (type === 4 && entries.length === 1) {
      const exit = entries[0].start.find((item) => !item.type)
      const push = exit?.nodes.find(
        (point, i) => !point.virtual && !point.curve && exit.distances[i] > pushDistance,
      )
      for (const item of members) item.push = push?.id ?? 0
    }
    const row = [type, ports.length, members.filter((item) => item.type === 2).length, 0]
    for (const list of [
      members.map((item) => item.index),
      entries.map((point) => point.id),
      ids,
      ports,
      [],
      uids,
    ]) {
      row.push(list.length)
      for (const id of list) row.push(id)
    }
    rows.push(row)
  }
  return { blk: table(rows), occupied }
}

/** 경로의 부분집합 또는 상위집합인 첫 미배정 구간을 이전 번호에 배정하고 삭제된 번호 보존 */
const restoreOccupationOrder = (
  previous: Set<string>[],
  rows: number[][],
  groups: Set<string>[],
) => {
  const available = new Set(rows.keys())
  const byPath = new Map<string, number[]>()
  for (const [i, paths] of groups.entries()) {
    for (const path of paths) {
      const indexes = byPath.get(path) ?? []
      indexes.push(i)
      byPath.set(path, indexes)
    }
  }
  const ordered = previous.map((paths) => {
    const counts = new Map<number, number>()
    for (const path of paths) {
      for (const i of byPath.get(path) ?? []) {
        if (available.has(i)) counts.set(i, (counts.get(i) ?? 0) + 1)
      }
    }
    let match = Infinity
    for (const [i, count] of counts) {
      if (count === Math.min(paths.size, groups[i].size)) match = Math.min(i, match)
    }
    if (!available.delete(match)) return [1, 0]
    return rows[match]
  })
  for (const i of available) ordered.push(rows[i])
  return ordered
}

/** 보호된 수동 선점 구간을 유지하고 연결 방향별 UID 쌍에서 자동 구간 재생성 */
const occupation = (lines: string[], groups: number[][], previous: string) => {
  const records = new Map<number, number[][]>()
  const pairs = new Set<string>()
  const count = Number(lines[1].split('\t')[0])
  for (let i = 2; i < count + 2; i++) {
    const row = lines[i].split('\t', 31).map(Number)
    if (row[14] === -1) continue
    const values = records.get(row[0]) ?? []
    values.push(row)
    records.set(row[0], values)
    pairs.add([row[30], row[29]].join(','))
    if (row[3] === 1) pairs.add([row[29], row[30]].join(','))
  }
  const previousGroups: Set<string>[] = []
  const pathsByRow: Set<string>[] = []
  const saved = new Set<string>()
  const rows: number[][] = []
  /** 처리 순서에 따른 결과 누적 */
  const append = (manual: number, paths: Set<string>) => {
    const key = [...paths].sort().join(';')
    if (!key || saved.has(key)) return
    saved.add(key)
    pathsByRow.push(paths)
    rows.push([manual, paths.size, ...[...paths].flatMap((pair) => pair.split(',').map(Number))])
  }
  const existing = previous
    .replace(/^\uFEFF/, '')
    .trimEnd()
    .split(/\r?\n/)
  if (previous && Number(existing[0].trim()) !== existing.length - 1)
    throw Error('기존 선점 구간 수를 확인하세요.')
  for (const line of existing.slice(1)) {
    const data = line.trimEnd().split('\t').map(Number)
    if (
      ![0, 1].includes(data[0]) ||
      data[1] * 2 !== data.length - 2 ||
      !data.every(Number.isSafeInteger)
    )
      throw Error('기존 선점 경로 형식을 확인하세요.')
    const paths = new Set<string>()
    for (let i = 2; i < data.length; i += 2) {
      const key = data.slice(i, i + 2).join(',')
      if (data[0] === 1 && !pairs.has(key))
        throw new Error('수동 선점 구간에 삭제된 경로가 있습니다. ' + key)
      paths.add(key)
    }
    previousGroups.push(paths)
    if (data[0] === 1) append(1, paths)
  }
  for (const group of groups) {
    const ids = new Set(group)
    const paths = new Set<string>()
    for (const id of group) {
      for (const edge of records.get(id) ?? []) {
        if (!ids.has(edge[14]) && (![2, 3].includes(edge[4]) || !ids.has(edge[21]))) continue
        let row: number[] | undefined = edge
        const seen = new Set<number>()
        while (row && !seen.has(row[0])) {
          seen.add(row[0])
          paths.add([row[30], row[29]].join(','))
          if (row[3] === 1) paths.add([row[29], row[30]].join(','))
          if (ids.has(row[14])) break
          row = records.get(row[14])?.find((next) => next[11] === 1)
        }
      }
    }
    append(0, paths)
  }
  const ordered = restoreOccupationOrder(previousGroups, rows, pathsByRow)
  return [[ordered.length], ...ordered].map((row) => row.join('\t') + '\t\n').join('') + '\r\n'
}

/** 동일한 방향별 계획 경로를 기준으로 세 가지 교통 자료 생성 */
export const makeTraffic = (
  content: string,
  previousBlk = '',
  previousPof = '',
  pushDistance = 0,
) => {
  const lines = content.split(/\r?\n/)
  const blocks = makeBlocks(lines)
  const { blk, occupied } = blocking(blocks, previousBlk, pushDistance)
  return { fmd: featureMap(blocks), blk, pof: occupation(lines, occupied, previousPof) }
}
