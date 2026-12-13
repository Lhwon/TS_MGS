/**
 * 파일명: scheduleOperations.ts
 * 설명: 포트 UID 기준 SCMD 복사와 노드 자동 연결 및 누락 검사
 * 작성자: 이희원
 * 작성일자: 2026-12-13
 */
import type { MapDocument, MapPort } from '@/entities/map/index.ts'
import { scheduleTypes, type ScheduleGroups } from './contextFiles.ts'

// MGS 전역 정의의 IN, 피킹 높이, 적재 및 하역 명령과 MOVE, OUT 명령 구분
const atPort = new Set([13, 17, 23, 25, 31, 61])
const atConnection = new Set([11, 15, 19])

export const portFilters = [
  { title: 'Load', keys: ['b_load_port'] },
  { title: 'Unload', keys: ['b_unload_port'] },
  { title: 'Load + Unload', keys: ['b_load_port', 'b_unload_port'] },
  { title: 'Charger', keys: ['b_charge_port'] },
  { title: 'Standby', keys: ['b_standby_port'] },
  { title: 'Lift', keys: ['b_lift'] },
  { title: 'Door', keys: ['b_door'] },
  { title: 'Air Shower', keys: ['b_air_shower'] },
  { title: 'Air Shower Door', keys: ['b_wait_port'] },
]

/** 같은 포트를 제외하고 선택한 포트 속성을 모두 가진 대상 UID 반환 */
export const copyTargets = (ports: MapPort[], source: number, keys: string[]) =>
  ports.flatMap(({ uid, settings }) =>
    uid !== undefined &&
    uid !== source &&
    keys.length &&
    keys.every((key) => Number(settings?.[key]) === 1)
      ? [uid]
      : [],
  )

/** 대상 그룹을 원본의 네 가지 스케줄로 교체하고 상위 통신 내역까지 독립 복사 */
export const copySchedules = (
  groups: ScheduleGroups,
  source: number,
  targets: number[],
  keepIds: boolean,
) => {
  if (targets.includes(source) || !groups.some((group) => group.has(source)))
    throw new Error('원본 포트의 스케줄과 대상 UID를 확인하세요.')
  for (const group of groups) {
    const rows = group.get(source)
    for (const uid of targets) {
      group.delete(uid)
      if (rows)
        group.set(
          uid,
          rows.map((row) => {
            const copy = row.slice()
            if (!keepIds) {
              copy[3] = '-1'
              copy[4] = '-1'
            }
            return copy
          }),
        )
    }
  }
}

/** 수동으로 입력한 노드 UID를 보존하면서 원본 맵의 첫 연결 기준으로 비어 있는 이동 명령 보완 */
export const assignScheduleNodes = (groups: ScheduleGroups, map: MapDocument, usePort: boolean) => {
  const ports = new Map(map.ports.map((port) => [port.uid, port.nodeId]))
  const nodes = new Map(map.nodes.map((node) => [node.id, node]))
  const next = new Map<number, number>()
  for (const edge of map.edges) if (!next.has(edge.from)) next.set(edge.from, edge.to)

  let updated = 0
  let unresolved = 0
  for (const group of groups) {
    for (const [uid, rows] of group) {
      const id = ports.get(uid)
      for (const row of rows) {
        const command = Number(row[0])
        if (!(Number(row[3]) <= 0) || (!atPort.has(command) && !atConnection.has(command))) continue

        const target = id !== undefined && atConnection.has(command) && !usePort ? next.get(id) : id
        const node = target === undefined ? undefined : nodes.get(target)
        if (!node?.uid || node.realId === undefined) {
          unresolved++
          continue
        }
        row[3] = String(node.uid)
        row[4] = String(node.realId)
        updated++
      }
    }
  }
  return { updated, unresolved }
}

/** 그룹 미등록 포트와 목적지로 사용할 수 없는 명령의 위치 반환 */
export const scheduleIssues = (groups: ScheduleGroups, map: MapDocument, empty: boolean) => {
  if (empty)
    return map.ports
      .filter((port) => !groups.some((group) => port.uid !== undefined && group.has(port.uid)))
      .map((port) => port.id + ' · UID ' + (port.uid ?? '없음'))

  const nodes = new Map(map.nodes.map((node) => [node.uid, node]))
  const issues: string[] = []
  groups.forEach((group, section) => {
    for (const [uid, rows] of group) {
      rows.forEach((row, index) => {
        const node = nodes.get(Number(row[3]))
        if (!node || node.noSendGoal)
          issues.push(
            `포트 UID ${uid} · ${scheduleTypes[section]} · ${index + 1}번 · 노드 UID ${row[3]} · ${node ? 'No Send Goal' : '지도에 없음'}`,
          )
      })
    }
  })
  return issues
}
