/**
 * 파일명: aes.ts
 * 설명: 원본 차량 외곽 표본과 경로 순서로 현재 및 다음 위치의 AES 충돌 데이터를 구성하는 생성
 * 작성자: 이희원
 * 작성일자: 2026-11-18
 */
import { serializeLegacy, type LegacySource } from '@/entities/map/model/legacyWriter.ts'
import { type MapDocument } from '@/entities/map/model/map.ts'

export interface AesVehicle {
  width: number
  height: number
  leftWidth: number
  topHeight: number
  sampleLength: number
  detectionDistance: number
  searchRatio: number
}

export const DEFAULT_AES_VEHICLE: AesVehicle = {
  width: 1370,
  height: 900,
  leftWidth: 685,
  topHeight: 450,
  sampleLength: 200,
  detectionDistance: 100,
  searchRatio: 2.5,
}

type Point = { x: number; y: number }
type Connection = {
  head: number
  target: number
  degree: number
  index: number
  pre: Point
  next: Point
}

/** 차량 형상과 표본 수 및 탐색 반경의 유효 범위를 확인하는 생성 사전 검사 */
export const validateAesVehicle = (vehicle: AesVehicle) => {
  for (const [key, value] of Object.entries(vehicle))
    if (
      !Number.isFinite(value) ||
      value < 0 ||
      value > 1e7 ||
      (key !== 'searchRatio' && !Number.isSafeInteger(value))
    )
      throw new Error('차량 치수는 영 이상의 정수 mm이며 탐색 비율은 유한한 양수여야 합니다.')
  if (
    vehicle.width < 1 ||
    vehicle.height < 1 ||
    vehicle.sampleLength < 1 ||
    vehicle.searchRatio <= 0
  )
    throw new Error('차량 폭과 높이 및 표본 간격과 탐색 비율은 양수여야 합니다.')
  if (vehicle.leftWidth > vehicle.width || vehicle.topHeight > vehicle.height)
    throw new Error('차량 중심 Offset은 외곽 치수 안에 있어야 합니다.')
  if (vehicle.sampleLength > Math.min(vehicle.width, vehicle.height))
    throw new Error('외곽 표본 간격은 차량 폭과 높이 이하여야 합니다.')
  if (
    2 *
      (Math.trunc(vehicle.width / vehicle.sampleLength) +
        Math.trunc(vehicle.height / vehicle.sampleLength)) >
    20000
  )
    throw new Error('외곽 표본은 차량당 이만 개 이하로 설정하세요.')
  return { ...vehicle }
}

/** 원본 AGV TYPE의 첫 번째 차량 설정을 AES 생성 치수로 읽는 설정 해석 */
export const readAesVehicle = (content: string): AesVehicle => {
  const values: Record<string, number> = {}
  let active = false
  for (const line of content.replace(/^\uFEFF/, '').split(/\r?\n/)) {
    const section = /^\s*\[([^\]]+)\]/.exec(line)
    if (section) active = section[1].toUpperCase() === 'AGV_TYPE_01'
    else if (active) {
      const field = /^\s*([^;#=]+?)\s*=\s*([^;#]*)/.exec(line)
      if (field) values[field[1].toLowerCase()] = Number(field[2].trim())
    }
  }
  const width = values.width ?? 1370
  const height = values.height ?? 900
  return validateAesVehicle({
    width,
    height,
    leftWidth: values.left_width ?? Math.trunc(width / 2),
    topHeight: values.top_height ?? Math.trunc(height / 2),
    sampleLength: values.min_len ?? 200,
    detectionDistance: values.detect_dist_mm ?? 100,
    searchRatio: values.ratio ?? 2.5,
  })
}

/** 정수 각도로 회전한 차량의 원본 모서리 순서를 구성하는 외곽 좌표 계산 */
const corners = (vehicle: AesVehicle, degree: number, expansion: number): Point[] => {
  const left = vehicle.leftWidth + expansion
  const right = vehicle.width - vehicle.leftWidth + expansion
  const top = vehicle.topHeight + expansion
  const bottom = vehicle.height - vehicle.topHeight + expansion
  const radian = (degree * Math.PI) / 180
  const cos = Math.cos(radian)
  const sin = Math.sin(radian)
  return [
    { x: -left * cos - bottom * sin, y: -left * sin + bottom * cos },
    { x: right * cos - bottom * sin, y: right * sin + bottom * cos },
    { x: right * cos + top * sin, y: right * sin - top * cos },
    { x: -left * cos + top * sin, y: -left * sin - top * cos },
  ]
}

/** 원본 정수 나눗셈에 따른 변별 표본을 차례대로 구성하는 차량 외곽 분할 */
const sampleContour = (vehicle: AesVehicle, degree: number) => {
  const vertices = corners(vehicle, degree, 0)
  const samples: Point[] = []
  for (let side = 0; side < 4; side++) {
    const start = vertices[side]
    const end = vertices[(side + 1) % 4]
    const count = Math.trunc(
      (side % 2 === 0 ? vehicle.width : vehicle.height) / vehicle.sampleLength,
    )
    for (let index = 0; index < count; index++)
      samples.push({
        x: start.x + ((end.x - start.x) / count) * index,
        y: start.y + ((end.y - start.y) / count) * index,
      })
  }
  return samples
}

/** 원본 수평 반직선 교점 규칙으로 표본의 장애물 내부 포함을 확인하는 충돌 판정 */
const collides = (samples: Point[], obstacle: Point[], position: Point, other: Point) => {
  // 경계 접촉 시 원본과 같은 부동소수점 반올림 순서를 유지하기 위해 절대 좌표에서 교차 판정
  for (const sample of samples) {
    const x = sample.x + position.x
    const y = sample.y + position.y
    let crosses = 0
    for (let index = 0; index < 4; index++) {
      const start = obstacle[index]
      const end = obstacle[(index + 1) % 4]
      const y1 = start.y + other.y
      const y2 = end.y + other.y
      if (y1 > y === y2 > y) continue
      const x1 = start.x + other.x
      const x2 = end.x + other.x
      if (x < ((x2 - x1) * (y - y1)) / (y2 - y1) + x1) crosses++
    }
    if (crosses % 2) return true
  }
  return false
}

/** 저장 대상과 동일한 계획 경로의 인덱스 및 수동각과 후진각을 해석하는 AES 입력 구성 */
const planningConnections = (map: MapDocument, source?: LegacySource | null) => {
  const content = serializeLegacy(map, source).content
  const lines = content.replace(/^\uFEFF/, '').split(/\r?\n/)
  const header = lines[1].split('\t')
  const nodes = new Map(map.nodes.map((node) => [node.id, node]))
  const connections: Connection[] = []
  const sorted = [...nodes.keys()].sort((a, b) => a - b)
  if (sorted.some((id, index) => id !== index + 1))
    throw new Error('AES 생성 전에 연속 노드 ID를 적용하세요.')
  const rows = lines
    .slice(2 + Number(header[0]), 2 + Number(header[0]) + Number(header[3]))
    .map((line) => line.split('\t'))
    .sort((a, b) => Number(a[0]) - Number(b[0]))
  for (const row of rows) {
    const head = Number(row[0])
    const pre = nodes.get(head)
    if (!pre) throw new Error('계획 경로의 기준 노드가 없습니다.')
    let offset = 25
    for (let index = 0; index < Number(row[9]); index++) {
      const target = Number(row[offset])
      const next = nodes.get(target)
      if (!next) throw new Error('계획 경로의 연결 노드가 없습니다.')
      let angle = Math.fround(Number(row[offset + 15]) / 1000)
      if (Number(row[offset + 16]) === 1) angle = (((angle - 180) % 360) + 360) % 360
      angle += 0.5
      if (angle > 360) angle = 0
      if (!Number.isFinite(angle) || angle < 0 || angle >= 360)
        throw new Error(`경로 ${head}-${target}의 차량 각도는 원본 AES 허용 범위를 벗어납니다.`)
      connections.push({
        head,
        target,
        degree: Math.trunc(angle),
        index: connections.length + 1,
        pre,
        next,
      })
      offset += 55 + Number(row[offset + 54])
    }
  }
  return connections
}

/** 경로별 현재와 다음 위치의 충돌 인덱스 및 노드 목록을 원본 AESX 형식으로 구성하는 데이터 생성 */
export const makeAesData = (map: MapDocument, input: AesVehicle, source?: LegacySource | null) => {
  const vehicle = validateAesVehicle(input)
  const connections = planningConnections(map, source)
  const radius = vehicle.width * vehicle.searchRatio
  const cellSize = Math.max(1, radius + 1)
  const cells = new Map<string, Connection[]>()
  const contours = new Map<number, { vehicle: Point[]; obstacle: Point[] }>()
  for (const connection of connections) {
    const key = `${Math.floor(connection.pre.x / cellSize)},${Math.floor(connection.pre.y / cellSize)}`
    if (!cells.has(key)) cells.set(key, [])
    cells.get(key)!.push(connection)
    if (!contours.has(connection.degree))
      contours.set(connection.degree, {
        vehicle: sampleContour(vehicle, connection.degree),
        obstacle: corners(vehicle, connection.degree, vehicle.detectionDistance),
      })
  }
  const review: AesRow[] = []
  for (const connection of connections) {
    const x = Math.floor(connection.pre.x / cellSize)
    const y = Math.floor(connection.pre.y / cellSize)
    const candidates: Connection[] = []
    for (let dx = -1; dx <= 1; dx++)
      for (let dy = -1; dy <= 1; dy++)
        for (const other of cells.get(`${x + dx},${y + dy}`) ?? [])
          if (
            Math.trunc(
              Math.hypot(connection.pre.x - other.pre.x, connection.pre.y - other.pre.y),
            ) <= radius
          )
            candidates.push(other)
    candidates.sort((a, b) => a.index - b.index)
    const paths: number[][] = [[], [], [], []]
    const nodes: number[][] = [[], [], [], []]
    for (const [index, position] of (['pre', 'next'] as const).entries()) {
      for (const other of candidates)
        if (
          collides(
            contours.get(connection.degree)!.vehicle,
            contours.get(other.degree)!.obstacle,
            connection[position],
            other[position],
          )
        ) {
          paths[index].push(other.index)
          // 차량의 현재 위치는 출발 노드, 다음 위치는 연결된 도착 노드로 참조
          nodes[index].push(index === 0 ? other.head : other.target)
        }
      nodes[index] = [...new Set(nodes[index])]
    }
    paths[2] = [...new Set([...paths[0], ...paths[1]])]
    nodes[2] = [...new Set([...nodes[0], ...nodes[1]])]
    review.push({ ...connection, paths, nodes })
  }
  return serializeReview(review)
}

type AesRow = Connection & { paths: number[][]; nodes: number[][] }

/** 원본 AESX의 경로 및 노드 참조 행 순서를 계산과 수동 편집에서 공유 */
const serializeReview = (review: AesRow[]) => {
  const pathRows: string[] = []
  const nodeRows: string[] = []
  let collisionCount = 0
  for (const connection of review) {
    const { paths, nodes } = connection
    collisionCount += paths[2].length
    pathRows.push(
      [
        connection.head,
        connection.target,
        Math.trunc((connection.pre.x + connection.next.x) / 2),
        Math.trunc((connection.pre.y + connection.next.y) / 2),
        ...paths.flatMap((list) => [list.length, ...list]),
      ].join('\t') + '\t',
    )
    nodeRows.push(
      [connection.head, connection.target, ...nodes.flatMap((list) => [list.length, ...list])].join(
        '\t',
      ) + '\t',
    )
  }
  const count = `${review.length + 1}\t`
  return {
    content: [count, ...pathRows, count, ...nodeRows].join('\r\n') + '\r\n',
    paths: review.length,
    collisions: collisionCount,
    review,
  }
}

/** 원본 AES 수정창의 차량 폭 세 배 미만 인접 경로 후보 반환 */
export const nearAesPaths = (review: AesRow[], row: AesRow, phase: number, width: number) => {
  const used = new Set(row.paths[phase])
  return review.filter(
    (path) =>
      !used.has(path.index) &&
      Math.trunc(Math.hypot(row.pre.x - path.pre.x, row.pre.y - path.pre.y)) < width * 3,
  )
}

/** 원본 수정창과 같이 선택 단계의 충돌 경로만 편집하고 별도 계산된 노드 표 보존 */
export const editAesReference = (
  review: AesRow[],
  index: number,
  phase: number,
  reference: number,
  add: boolean,
  width: number,
) => {
  const row = review[index - 1]
  const other = review[reference - 1]
  if (!row || !other || !row.paths[phase]) throw Error('AES 경로와 단계를 다시 선택하세요.')
  const existing = row.paths[phase]
  if (existing.includes(reference) === add)
    throw Error('충돌 목록이 변경되었습니다. 다시 선택하세요.')
  if (add && !nearAesPaths([other], row, phase, width).length)
    throw Error('인접 경로만 추가할 수 있습니다.')
  const paths = row.paths.slice()
  paths[phase] = add ? [...existing, reference] : existing.filter((id) => id !== reference)
  const next = review.slice()
  next[index - 1] = { ...row, paths }
  return serializeReview(next)
}

/** 현재 및 다음 위치의 차량 외곽과 검사 영역을 상대 좌표로 투영한 검토 자료 반환 */
export const aesFootprints = (vehicle: AesVehicle, row: AesRow, phase: number, other?: AesRow) => {
  const points = [row, ...(other ? [other] : [])].flatMap((part, i) =>
    [part.pre, part.next].flatMap((position, j) =>
      phase < 2 && phase !== j
        ? []
        : [
            corners(vehicle, part.degree, i ? vehicle.detectionDistance : 0).map((p) => ({
              x: p.x + position.x - row.pre.x,
              y: -(p.y + position.y - row.pre.y),
            })),
          ],
    ),
  )
  const xs = points.flat().map((p) => p.x)
  const ys = points.flat().map((p) => p.y)
  const pad = Math.max(vehicle.width, vehicle.height) * 0.12
  return {
    view: [
      Math.min(...xs) - pad,
      Math.min(...ys) - pad,
      Math.max(...xs) - Math.min(...xs) + 2 * pad,
      Math.max(...ys) - Math.min(...ys) + 2 * pad,
    ].join(' '),
    polygons: points.map((list) => list.map((p) => p.x + ',' + p.y).join(' ')),
  }
}
