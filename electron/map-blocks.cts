/**
 * 파일명: map-blocks.cts
 * 설명: 저장할 JMAPX 계획 경로를 이용한 Feature Map 구간 분리와 연결 정보 계산
 * 작성자: 이희원
 * 작성일자: 2026-12-11
 */
interface Link {
  to: number
  distance: number
  degree: number
  angle: number
  weight: number
  direction: number
  bays: number[]
}

interface Junction {
  id: number
  uid: number
  flags: number
  virtual: boolean
  curve: boolean
  links: Link[]
  incoming: number[]
  lines: number
  divided: boolean
  start: Block[]
  end: Block[]
  port?: number
}

export interface Block {
  index: number
  start: Junction
  end: Junction
  nodes: Junction[]
  distances: number[]
  first: Link
  last: Link
  weight: number
  opposite: number
  type: number
  entry: number
  gateway: boolean
  group: number
  push: number
}

/** 원본의 회전각 범위로 정규화 */
const signedRadians = (angle: number) =>
  angle > Math.PI ? angle - 2 * Math.PI : angle <= -Math.PI ? angle + 2 * Math.PI : angle

/** 지도와 교통 자료에서 동일한 방향, UID 및 Bay 목록을 사용하도록 최종 저장 레코드 해석 */
const readRoutes = (lines: string[]) => {
  const [records, , ports, paths] = lines[1].split('\t').map(Number)
  const nodes = new Map<number, Junction>()
  for (let i = 2; i < records + 2; i++) {
    const row = lines[i].split('\t')
    const id = Number(row[0])
    if (!nodes.has(id))
      nodes.set(id, {
        id,
        uid: Number(row[29]),
        flags: Number(row[32]),
        virtual: row[10] === '1',
        curve: row[11] === '1' || row[12] === '1' || row[4] === '2' || row[4] === '3',
        links: [],
        incoming: [],
        lines: 0,
        divided: false,
        start: [],
        end: [],
      })
  }
  /** 노드 참조 조회 */
  const node = (id: number) => {
    const value = nodes.get(id)
    if (!value) throw new Error('계획 경로에서 참조한 노드가 없습니다. ID ' + id)
    return value
  }
  for (let i = records + 2; i < records + paths + 2; i++) {
    const row = lines[i].trimEnd().split('\t').map(Number)
    const source = node(row[0])
    if (!Number.isSafeInteger(row[9]) || row[9] < 0 || row[9] > Math.floor((row.length - 25) / 55))
      throw new Error('노드 연결 경로의 개수를 확인하세요. ID ' + source.id)
    let at = 25
    for (let j = 0; j < row[9]; j++) {
      const to = node(row[at])
      const count = row[at + 54]
      if (!Number.isSafeInteger(count) || count < 0 || at + 55 + count > row.length)
        throw new Error('계획 경로 Bay 레코드를 확인하세요.')
      const degree = row[at + 15]
      if (![degree, row[at + 6], row[at + 21], row[at + 24]].every(Number.isFinite))
        throw new Error('경로의 거리와 제어값을 확인하세요. ID ' + source.id)
      const reverse = row[at + 16] === 1 && row[at + 27] !== 1
      source.links.push({
        to: to.id,
        distance: row[at + 6],
        degree,
        angle: signedRadians(
          (((Math.fround(degree / 1000) - (reverse ? 180 : 0) + 360) % 360) / 180) * Math.PI,
        ),
        weight: row[at + 21],
        direction: row[at + 24],
        bays: row.slice(at + 55, at + 55 + count),
      })
      to.incoming.push(source.id)
      at += 55 + count
    }
  }
  for (let i = 0; i < ports; i++) {
    const id = Number(lines[2 + records + paths + i].split('\t', 3)[1])
    const target = nodes.get(id)
    if (target) target.port ??= i
  }
  const ordered = [...nodes.values()].sort((a, b) => a.id - b.id)
  for (const point of ordered) {
    const neighbors = new Set(point.incoming)
    for (const link of point.links) neighbors.add(link.to)
    point.lines = neighbors.size
    point.divided =
      !!(point.flags & 2) || point.lines !== 2 || point.links.length !== point.incoming.length
    if (!point.virtual && !point.divided) {
      const paths = [...point.links]
      for (const id of point.incoming) {
        const path = node(id).links.find((link) => link.to === point.id)
        if (path) paths.push(path)
      }
      point.divided = paths.some(
        (link) =>
          link.bays.length !== paths[0].bays.length ||
          link.bays.some((bay) => !paths[0].bays.includes(bay)),
      )
    }
  }
  return { node, ordered }
}

/** 교차점 우선 너비 탐색으로 구간 누적 거리와 경로 가중치 산출 */
export const makeBlocks = (lines: string[]) => {
  const { node, ordered } = readRoutes(lines)
  const visited = new Set<number>()
  const pending: Block[] = []
  const seeds = [...ordered.filter((n) => n.lines >= 3), ...ordered.filter((n) => n.divided)]
  for (const seed of seeds) {
    if (visited.has(seed.id)) continue
    const queue = [seed]
    visited.add(seed.id)
    for (const start of queue) {
      for (const first of start.links) {
        let last = first
        let previous = start
        let end = node(last.to)
        const nodes = [start]
        const distances = [0]
        let weight = 0
        while (true) {
          weight += last.weight
          nodes.push(end)
          distances.push(distances[distances.length - 1] + last.distance)
          if (end.divided) break
          const next = end.links.find((link) => link.to !== previous.id)
          if (!next || nodes.length > ordered.length)
            throw new Error('구간을 분리할 수 없습니다. 경로 연결을 확인하세요. ID ' + end.id)
          previous = end
          last = next
          end = node(next.to)
        }
        pending.push({
          index: 0,
          start,
          end,
          nodes,
          distances,
          first,
          last,
          weight,
          opposite: -1,
          type: 0,
          entry: start.id,
          gateway: false,
          group: -1,
          push: 0,
        })
        if (!visited.has(end.id)) {
          visited.add(end.id)
          queue.push(end)
        }
      }
    }
  }
  // 반대 방향 구간을 바로 다음 번호에 배치하는 원본 인덱스 규칙
  const byStart = new Map<number, Block[]>()
  for (const block of pending) {
    const rows = byStart.get(block.start.id) ?? []
    rows.push(block)
    byStart.set(block.start.id, rows)
  }
  const blocks: Block[] = []
  /** 처리 순서에 따른 결과 누적 */
  const append = (block: Block) => {
    block.index = blocks.push(block)
    block.start.start.push(block)
    block.end.end.push(block)
  }
  for (const block of pending) {
    if (block.index) continue
    append(block)
    const reverse = byStart
      .get(block.end.id)
      ?.find(
        (item) => !item.index && item.end === block.start && item.nodes.at(-2) === block.nodes[1],
      )
    if (!reverse) continue
    append(reverse)
    block.type = reverse.type = block.start.lines === 1 || block.end.lines === 1 ? 2 : 1
    block.opposite = reverse.index
    reverse.opposite = block.index
    reverse.entry = block.entry
  }
  for (const block of blocks) {
    const point = block.start
    block.gateway =
      block.type !== 0 &&
      point.end.some((item) => !item.type) &&
      point.start.some((item) => !item.type)
  }
  return blocks
}

/** 원본의 미사용 첫 인덱스와 행 끝 탭을 포함한 테이블 생성 */
export const table = (rows: number[][]) =>
  [[rows.length + 1], ...rows]
    .map(
      (row) =>
        row
          .map((value) =>
            Math.abs(value) < 0.0001 && value !== 0
              ? value.toExponential().replace(/e-(\d)$/, 'E-0$1')
              : String(value),
          )
          .join('\t') + '\t\r\n',
    )
    .join('')

/** 진입 및 진출 연결과 회전각 차이를 포함한 FMD 직렬화 */
export const featureMap = (blocks: Block[]) => {
  // 기존 작성기는 마지막 출구에서 계산한 각도를 다음 연결 레코드의 초기값으로 유지
  let angle = -1
  return table(
    blocks.map((block) => {
      const { start, end, last, first, distances, nodes } = block
      const row = [
        start.id,
        end.id,
        block.type,
        distances[distances.length - 1],
        block.group,
        block.opposite,
        -1,
        last.direction,
        block.entry,
        block.push,
        0,
        0,
        0,
        block.weight,
        Number(block.gateway),
        0,
        last.degree,
        last.degree,
        nodes.length,
      ]
      nodes.forEach((point, i) => row.push(point.id, distances[i]))
      const links = [start.end, start.start, end.end, end.start]
      // 연결 번호 순으로 출구에서만 각도를 갱신하는 기존 MAP 형식
      const values = links.map(() => [] as number[])
      const adjacent = [...new Set(links.flat())].sort((a, b) => a.index - b.index)
      for (const item of adjacent) {
        if (item.end === start) values[0].push(item.index, angle)
        if (item.start === start) values[1].push(item.index, angle)
        if (item.end === end) values[2].push(item.index, angle)
        if (item.start === end) {
          angle = Number(signedRadians(item.first.angle - last.angle).toFixed(6))
          values[3].push(item.index, angle)
        }
      }
      for (const pairs of values) row.push(pairs.length / 2, ...pairs)
      row.push(0, first.bays.length, ...first.bays)
      return row
    }),
  )
}
