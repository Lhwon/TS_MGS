/**
 * 파일명: cad-drawing.cts
 * 설명: DWG 객체와 치수 및 설비 주석 요약
 * 작성자: 이희원
 * 작성일자: 2026-12-11
 */
import type { CadDrawingSummary } from '../src/shared/desktop/assistant.d.ts' with {
  'resolution-mode': 'import',
}
/** 사용자가 선택한 DWG의 치수와 주석을 로컬에서 해석하는 도면 첨부 처리 */
import { spawn } from 'node:child_process'
import { stat } from 'node:fs/promises'
import path from 'node:path'

/** 도면 원본 및 변환 출력의 크기 제한 */
const MAX_FILE_BYTES = 64 * 1024 * 1024
const MAX_OUTPUT_BYTES = 1024 * 1024 * 1024
const MAX_RECORD_LENGTH = 128 * 1024
const RECORD_START = /\{"(entity|object)":"([^"]+)"/g
const STRUCTURAL_NOTE =
  /ceiling|elevation|pass\s*line|clearance|height|(?:BOP|TOP|BOC|TOC)\s+EL|조명|천[장정]|층고|설치고|높이|단면/i
const EQUIPMENT_NOTE =
  /rack|conveyor|lehr|spray|repack|width|spacing|frame|floor plan|간격|배치|설비|컨베이어|랙|조립/i
let lastDrawing: { key: string; summary: CadDrawingSummary } | undefined
let reading = false

/** 도면 표기의 문자 이스케이프 정리 */
const plainText = (value: unknown) =>
  String(value ?? '')
    .replace(/\\U\+([\da-f]{4})/gi, (_, code) => String.fromCharCode(parseInt(code, 16)))
    .replace(/\\[FfWH][^;]*;/g, '')
    .replace(/\\[PX]/g, ' ')
    .replace(/[\u0000-\u001f{}]/g, ' ')
    .trim()
    .slice(0, 180)

/** 대형 도면의 정점과 프록시 데이터는 유지하지 않고 치수와 요약 항목만 수집 */
const summarizeCad = async (
  stream: AsyncIterable<string | Buffer>,
): Promise<Omit<CadDrawingSummary, 'name'>> => {
  let outputBytes = 0
  let header
  let carry = ''
  let discarded = false
  let entityCount = 0
  let skippedRecords = 0
  const entities: Record<string, number> = Object.create(null)
  const structuralNotes = new Set<string>()
  const equipmentNotes = new Set<string>()
  const otherNotes = new Set<string>()
  const layers = new Set<string>()
  const layouts = new Set<string>()
  const dimensions = new Map<number, number>()

  /** 요약에 필요한 레코드만 파싱 */
  const collect = (kind: string, type: string, record: string) => {
    if (kind === 'entity') {
      entities[type] = (entities[type] ?? 0) + 1
      entityCount++
    }
    if (
      !/^(?:LAYER|LAYOUT|TEXT|MTEXT|ATTRIB|DIMENSION_(?:LINEAR|ALIGNED|DIAMETER|RADIUS|ORDINATE))$/.test(
        type,
      )
    )
      return
    if (record.length > MAX_RECORD_LENGTH || record.lastIndexOf('}') === -1) {
      skippedRecords++
      return
    }
    let value
    try {
      value = JSON.parse(
        record
          .slice(0, record.lastIndexOf('}') + 1)
          .replace(/(?<=[\[, :])(?:-?inf|nan)(?=[,\]}])/gi, 'null'),
      )
    } catch {
      skippedRecords++
      return
    }
    if (type.startsWith('DIMENSION_')) {
      if (
        value.entmode !== 2 ||
        !(value.act_measurement > 0) ||
        !Number.isFinite(value.act_measurement)
      )
        return
      const measured = Math.round(value.act_measurement * 100) / 100
      dimensions.set(measured, (dimensions.get(measured) ?? 0) + 1)
      return
    }
    const label = plainText(value.text ?? value.text_value ?? value.layout_name ?? value.name)
    if (!label) return
    if (type === 'LAYER' || type === 'LAYOUT') {
      const target = type === 'LAYER' ? layers : layouts
      if (target.size < 80) target.add(label)
      return
    }
    if (!/[a-z가-힣]{2}/i.test(label)) return
    const target = STRUCTURAL_NOTE.test(label)
      ? structuralNotes
      : EQUIPMENT_NOTE.test(label)
        ? equipmentNotes
        : otherNotes
    if (target.size < 32) target.add(label)
  }

  for await (const chunk of stream) {
    outputBytes += Buffer.byteLength(chunk)
    if (outputBytes > MAX_OUTPUT_BYTES) throw new Error('DWG 도면의 변환 데이터가 너무 큽니다.')
    const content = carry + chunk
    const records = [...content.matchAll(RECORD_START)]
    if (!header) {
      const end = content.indexOf('"OBJECTS":')
      if (end >= 0) {
        header = Object.fromEntries(
          [...content.slice(0, end).matchAll(/"(INSUNITS|EXTMIN|EXTMAX)":(\[[^\]]*\]|\d+)/g)].map(
            (entry) => [entry[1], JSON.parse(entry[2])],
          ),
        )
      }
    }
    for (let index = 0; index + 1 < records.length; index++) {
      const start = records[index]
      collect(start[1], start[2], content.slice(start.index, records[index + 1].index))
    }
    carry = records.length ? content.slice(records[records.length - 1].index) : content
    if (records.length) discarded = false
    if (carry.length > MAX_RECORD_LENGTH) {
      const start = /^\{"(entity|object)":"([^"]+)"/.exec(carry)
      if (start && !discarded) collect(start[1], start[2], carry.slice(0, MAX_RECORD_LENGTH + 1))
      discarded = true
      carry = carry.slice(-64)
    }
  }
  const last = /^\{"(entity|object)":"([^"]+)"/.exec(carry)
  if (last) collect(last[1], last[2], carry)
  if (!entityCount || !header) throw new Error('도면 원본에서 분석할 CAD 객체를 읽지 못했습니다.')
  return {
    units: header.INSUNITS === 4 ? 'mm' : header.INSUNITS === 6 ? 'm' : 'unspecified',
    bounds: { min: header.EXTMIN ?? null, max: header.EXTMAX ?? null },
    entityCount,
    skippedRecords,
    entities: Object.entries(entities)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 16),
    layouts: [...layouts],
    layers: layers.size < 40 ? [...layers] : [...layers].slice(0, 40),
    dimensions: [...dimensions].sort((a, b) => b[1] - a[1]).slice(0, 24),
    notes: [...structuralNotes, ...equipmentNotes, ...otherNotes].slice(0, 64),
  }
}

/** 선택된 원본의 재분석을 줄이는 변경 시각 및 크기 기반 캐시 적용 */
const readCadDrawing = async (file: string) => {
  if (
    typeof file !== 'string' ||
    !path.isAbsolute(file) ||
    path.extname(file).toLowerCase() !== '.dwg'
  )
    throw new Error('DWG 도면 파일을 선택하세요.')
  if (reading) throw new Error('현재 도면 분석이 끝난 뒤 다음 파일을 선택하세요.')
  reading = true
  let child
  let done
  try {
    const info = await stat(file)
    if (!info.isFile() || info.size > MAX_FILE_BYTES)
      throw new Error('DWG 파일 크기는 최대 64MB입니다.')
    const key = JSON.stringify([file, info.size, info.mtimeMs])
    if (lastDrawing?.key === key) return lastDrawing.summary
    const executable =
      process.env.TS_MGS_DWG_READER ??
      path.join(process.env.LOCALAPPDATA ?? '', 'TS_MGS', 'tools', 'LibreDWG', 'dwgread.exe')
    if (!path.isAbsolute(executable) || !(await stat(executable).catch(() => null))?.isFile())
      throw new Error('로컬 DWG 판독기 경로를 TS_MGS_DWG_READER에 지정하세요.')
    child = spawn(executable, ['-O', 'minJSON', file], {
      stdio: ['ignore', 'pipe', 'ignore'],
      windowsHide: true,
      timeout: 90000,
    })
    const reader = child
    done = new Promise<number | null>((resolve) => {
      reader.once('error', () => resolve(-1))
      reader.once('close', resolve)
    })
    child.stdout.setEncoding('utf8')
    const data = await summarizeCad(child.stdout)
    if ((await done) !== 0) throw new Error('DWG 판독을 완료하지 못했습니다.')
    const summary = { name: path.basename(file), ...data }
    lastDrawing = { key, summary }
    return summary
  } finally {
    if (child && child.exitCode === null) {
      child.kill()
      await done
    }
    reading = false
  }
}

export { readCadDrawing, summarizeCad }
