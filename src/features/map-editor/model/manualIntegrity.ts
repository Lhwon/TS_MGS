/**
 * 파일명: manualIntegrity.ts
 * 설명: 저장 마법사의 경로 및 포트, 운행 명령과 Blocking 수동 검사
 * 작성자: 이희원
 * 작성일자: 2026-12-13
 */
import {
  PATH_CONTROLS,
  PORT_SETTINGS,
  type MapDocument,
  type MapNode,
} from '@/entities/map/index.ts'
import { planningEdges } from '@/entities/map/model/legacyWriter.ts'
import { readBlockReview } from './blockReview.ts'
import { readCommandRows } from './commandData.ts'
import { readScheduleGroups, scheduleTypes } from './contextFiles.ts'

export interface InspectionRow {
  text: string
  edge?: string
  port?: string
  node?: number
}
export const inspections = {
  emptyPath: 'Bay 미지정 경로',
  emptyPort: 'Bay 미지정 포트',
  unequalPath: '연속 경로 Bay 불일치',
  unrelatedPort: '포트와 경로 공통 Bay 없음',
  unequalPort: '포트와 경로 Bay 불일치',
  ods: 'ODS 설정',
  reverse: '역주행 설정',
  speed: '속도 설정',
  overlap: '경로 교차 및 포함',
  noGoal: 'SCMD No Send Goal',
  missingIndex: 'LU 높이 인덱스 미지정',
  emptyHeight: 'LU 높이 0',
  blocking: 'Blocking 간 포함 노드 중복',
}
export type Inspection = keyof typeof inspections

/** Bay 소속 번호의 중복 횟수를 유지하고 순서만 제거한 비교 키 반환 */
const membership = (ids: number[] = []) => [...ids].sort((a, b) => a - b).join(',')

/** 두 점을 잇는 직선에 대한 검사점의 상대 위치 반환 */
const direction = (a: MapNode, b: MapNode, p: MapNode) =>
  (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x)

/** 경계 포함 여부와 직선 여부를 함께 검사 */
const onSegment = (a: MapNode, b: MapNode, p: MapNode) =>
  direction(a, b, p) === 0 &&
  p.x >= Math.min(a.x, b.x) &&
  p.x <= Math.max(a.x, b.x) &&
  p.y >= Math.min(a.y, b.y) &&
  p.y <= Math.max(a.y, b.y)

/** 원본의 내부 교차 또는 한 선분의 양 끝이 다른 선분에 포함되는 경우만 반환 */
const crossings = (map: MapDocument) => {
  const nodes = new Map(map.nodes.map((n) => [n.id, n]))
  const paths = map.edges
    .map((edge) => {
      const a = nodes.get(edge.from)
      const b = nodes.get(edge.to)
      if (!a || !b) throw Error('경로의 연결 노드를 먼저 확인하세요.')
      return { a, b, edge, min: Math.min(a.x, b.x), max: Math.max(a.x, b.x) }
    })
    .sort((a, b) => a.min - b.min)
  const result: InspectionRow[] = []
  for (const [i, { a, b, edge, max }] of paths.entries()) {
    for (let j = i + 1; j < paths.length && paths[j].min <= max; j++) {
      const { a: c, b: d } = paths[j]
      if ((a === c && b === d) || (a === d && b === c)) continue
      if (
        (direction(a, b, c) * direction(a, b, d) < 0 &&
          direction(c, d, a) * direction(c, d, b) < 0) ||
        (onSegment(a, b, c) && onSegment(a, b, d)) ||
        (onSegment(c, d, a) && onSegment(c, d, b))
      ) {
        result.push({ text: `N${a.id}–N${b.id} / N${c.id}–N${d.id}`, edge: edge.id })
      }
    }
  }
  return result
}

/** 원본 계획 경로 방향과 반대편 제어값을 구분해 연결 경로와 포트의 검사 결과 반환 */
export const inspectConnections = (map: MapDocument, kind: Inspection): InspectionRow[] => {
  if (kind === 'overlap') return crossings(map)
  if (kind === 'emptyPort')
    return map.ports
      .filter((port) => !port.bays?.length)
      .map((port) => ({ text: port.id, port: port.id }))

  const paths = planningEdges(map)
  const result: InspectionRow[] = []
  const ports = new Map<number, MapDocument['ports']>()
  for (const port of map.ports) {
    const list = ports.get(port.nodeId) ?? []
    list.push(port)
    ports.set(port.nodeId, list)
  }

  const fields = PATH_CONTROLS.filter((field) => field.key.startsWith('odsField'))
  for (const [start, links] of paths) {
    for (const { edge, target, reverse } of links) {
      const path = `N${start} → N${target}`
      const bays = edge.bays ?? []
      const control = edge.controls?.[reverse ? 'backward' : 'forward']
      const value = kind === 'speed' ? control?.controlSpeed : control?.reverse
      if (kind === 'emptyPath' && !bays.length) result.push({ text: path, edge: edge.id })
      if ((kind === 'speed' || kind === 'reverse') && value)
        result.push({ text: path + ' · ' + value, edge: edge.id })
      if (kind === 'ods') {
        const settings = fields
          .filter(({ key }) => control?.[key])
          .map(({ key, label }) => label + ' = ' + control?.[key])
        if (settings.length)
          result.push({ text: path + ' · ' + settings.join(', '), edge: edge.id })
      }
      if (kind === 'unequalPath') {
        for (const next of paths.get(target) ?? []) {
          if (membership(bays) !== membership(next.edge.bays))
            result.push({
              text: `${path} → N${next.target} · [${bays}] / [${next.edge.bays ?? []}]`,
              edge: edge.id,
            })
        }
      }
      if (kind === 'unrelatedPort' || kind === 'unequalPort') {
        for (const port of [...(ports.get(start) ?? []), ...(ports.get(target) ?? [])]) {
          const ids = port.bays ?? []
          const different =
            kind === 'unequalPort'
              ? membership(bays) !== membership(ids)
              : (bays.length || ids.length) && !ids.some((id) => bays.includes(id))
          if (different)
            result.push({ text: `${port.id} · ${path} · [${ids}] / [${bays}]`, port: port.id })
        }
      }
    }
  }
  return result
}

/** 명령 ID와 포트 UID로 원본 그룹의 목적지 및 높이 지정 누락 검사 */
export const inspectSchedules = (
  map: MapDocument,
  kind: Inspection,
  schedule: string,
  items: string,
): InspectionRow[] => {
  const groups = readScheduleGroups(schedule)
  const commands = new Set(
    readCommandRows(items, 'scmd')
      .filter((row, i) => i > 0 && row[14] === '1')
      .map((row) => Number(row[4])),
  )
  const nodes = new Map(map.nodes.map((node) => [node.uid, node]))
  const ports = new Map(map.ports.map((port, i) => [port.uid, { port, i }]))
  const heights = PORT_SETTINGS.filter((setting) => setting.key.startsWith('lu_height'))
  const result: InspectionRow[] = []
  groups.forEach((group, section) => {
    for (const [uid, rows] of group) {
      const entry = ports.get(uid)
      rows.forEach((row, i) => {
        const node = nodes.get(Number(row[3]))
        const text = `${scheduleTypes[section]} · UID ${uid} · IDX ${i}`
        if (kind === 'noGoal') {
          if (node?.noSendGoal) result.push({ text: text + ' · N' + node.id, node: node.id })
          return
        }
        // 기존 검사에서 제외하는 첫 번째 포트와 SCMD 예약 행 유지
        if (!entry?.i || !commands.has(Number(row[0]))) return
        const index = Number(row[6])
        const values = heights.map(({ key }) => Number(entry.port.settings?.[key] ?? 0))
        if (
          (kind === 'missingIndex' && index === -1 && values.some(Boolean)) ||
          (kind === 'emptyHeight' && index !== -1 && values[index] === 0)
        ) {
          result.push({ text: entry.port.id + ' · ' + text, port: entry.port.id })
        }
      })
    }
  })
  return result
}

/** 여러 Blocking에 속한 노드 중 모든 소속의 진입 노드인 항목만 예외 처리 */
export const inspectBlocking = (content: string): InspectionRow[] => {
  const membership = new Map<number, { ids: number[]; internal: boolean }>()
  for (const row of readBlockReview(content, 'blk').rows) {
    const entries = new Set(row.entry)
    for (const id of new Set(row.nodes)) {
      const item = membership.get(id) ?? { ids: [], internal: false }
      item.ids.push(row.id)
      if (!entries.has(id)) item.internal = true
      membership.set(id, item)
    }
  }
  return [...membership]
    .filter(([, item]) => item.ids.length > 1 && item.internal)
    .map(([node, item]) => ({ text: 'N' + node + ' · Blocking ' + item.ids.join(', '), node }))
}
