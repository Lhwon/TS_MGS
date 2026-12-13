/**
 * 파일명: database.ts
 * 설명: DB 내보내기 표의 실제 노드 번호와 포트 ID를 이용한 일괄 편집
 * 작성자: 이희원
 * 작성일자: 2026-12-13
 */
import { planningEdges } from '@/entities/map/model/legacyWriter.ts'
import type { MapDocument } from '@/entities/map/model/map.ts'
import type { TeachingSheet } from './teaching.ts'

/** 원본의 쉼표와 공백이 포함된 Int32 필드 해석 */
const integer = (value?: string) => {
  const text = value?.replace(/[ ,]/g, '')
  if (!text || !/^[-+]?\d+$/.test(text)) return
  const n = Number(text)
  if (n >= -2147483648 && n <= 2147483647) return n
}

/** 열 이름에 따른 클립보드 표 분류 및 잘못된 통합 문서 시트 검출 */
export const databaseTable = (sheet: TeachingSheet) => {
  const keys = new Set(sheet.headers.map((key) => key.toUpperCase().trim()))
  const name =
    keys.has('NODE ID') && keys.has('NO SEND GOAL')
      ? 'SD_O_NODE'
      : keys.has('NODE ID') && keys.has('CONN NODE ID') && keys.has('PATH WEIGHT')
        ? 'SD_O_PATH'
        : keys.has('PORT ID') &&
            ['UCS IDX', 'PORT ORIENTATION', 'PORT FLOOR'].some((key) => keys.has(key))
          ? 'SD_O_PORT'
          : undefined
  if (!name || (/^SD_O_(NODE|PATH|PORT)$/i.test(sheet.name) && sheet.name.toUpperCase() !== name))
    throw Error(sheet.name + '의 DB 열 이름을 확인하세요.')
  return name
}

/** 편집 트랜잭션의 사본에만 유효한 DB 값을 반영하고 처리 행 수 반환 */
export const applyDatabase = (map: MapDocument, sheets: TeachingSheet[]) => {
  const nodes = new Map<number, (typeof map.nodes)[number] | null>()
  for (const node of map.nodes) {
    if (node.realId === undefined || node.virtual) continue
    nodes.set(node.realId, nodes.has(node.realId) ? null : node)
  }
  const ports = new Map(map.ports.map((port) => [port.id, port]))
  const paths = sheets.some((sheet) => databaseTable(sheet) === 'SD_O_PATH')
    ? planningEdges(map)
    : undefined
  let matched = 0
  let total = 0
  for (const sheet of sheets) {
    const table = databaseTable(sheet)
    for (const source of sheet.rows) {
      total++
      const row = Object.fromEntries(
        Object.entries(source).map(([k, v]) => [k.trim().toUpperCase(), v]),
      )
      if (table === 'SD_O_PORT') {
        const id = row['PORT ID']?.replaceAll(' ', '')
        const port = ports.get(id)
        if (!id || id === '-' || !port) continue
        const index = integer(row['UCS IDX'])
        const orientation = integer(row['PORT ORIENTATION'])
        const floor = integer(row['PORT FLOOR'])
        if (index === undefined && orientation === undefined && floor === undefined) continue
        if (index !== undefined) (port.settings ??= {}).ucs_setting_idx = index
        if (orientation !== undefined) (port.settings ??= {}).orientation = orientation
        if (floor !== undefined) port.floor = floor
      } else {
        const real = integer(row['NODE ID'])
        if (real === undefined) continue
        const node = nodes.get(real)
        if (!node) continue
        if (table === 'SD_O_NODE') {
          if (!row['NO SEND GOAL']?.trim()) continue
          node.noSendGoal = row['NO SEND GOAL'].trim() === 'Y'
        } else {
          const to = integer(row['CONN NODE ID'])
          const target = to === undefined ? undefined : nodes.get(to)
          const weight = integer(row['PATH WEIGHT'])
          if (!target || weight === undefined) continue
          const connected = paths?.get(node.id)?.filter((path) => path.target === target.id)
          if (!connected?.length) continue
          for (const { edge, reverse } of connected) {
            const direction = reverse ? 'backward' : 'forward'
            const controls = (edge.controls ??= {})
            controls[direction] = { ...controls[direction], pathWeight: weight }
          }
        }
      }
      matched++
    }
  }
  return { matched, skipped: total - matched }
}
