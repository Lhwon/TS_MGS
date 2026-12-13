/**
 * 파일명: map-save-settings.cts
 * 설명: ACS 운영 설정과 수동 선점 및 명령 그룹의 보존과 저장 검사
 * 작성자: 이희원
 * 작성일자: 2026-12-11
 */
import path from 'node:path'
import fs from 'node:fs/promises'
import type { MapOperation, MapSaveParts } from '../src/shared/desktop/bridge.d.ts' with {
  'resolution-mode': 'import',
}
import { readMapSettings, MAX_BYTES } from './map-files.cjs'
import { hasCode } from './file-error.cjs'
import { makeTraffic } from './map-traffic.cjs'

type Settings = Awaited<ReturnType<typeof readMapSettings>>
export interface SaveContext {
  mapOnly?: boolean
  sourceDirectory?: string
  sourceName?: string
  operation?: MapOperation
  parts?: MapSaveParts
}

/** 원본의 문자 인코딩과 주석 보존을 위한 섹션 범위 추출 */
const section = (content: string, name: string) => {
  const header = new RegExp('^[ \\t]*\\[' + name + '\\][^\\r\\n]*(?:\\r?\\n|$)', 'im').exec(content)
  if (!header) return
  const start = header.index + header[0].length
  const boundary = content.slice(start).search(/^[ \t]*\[/m)
  return { start, body: content.slice(start, boundary < 0 ? undefined : start + boundary) }
}

/** INI 숫자와 논리값 읽기 */
const numberFields = (file: Settings, name: string) => {
  const result = new Map<string, number>()
  for (const match of (section(file.content, name)?.body ?? '').matchAll(
    /^[ \t]*(\w+)[ \t]*=[ \t]*(true|false|[-\d.]+)/gim,
  )) {
    const value = match[2].toLowerCase()
    result.set(match[1].toLowerCase(), value === 'true' ? 1 : value === 'false' ? 0 : Number(value))
  }
  return result
}

/** 원본 설정의 기존 키만 갱신하고 누락된 키 추가 */
const update = (file: Settings, name: string, fields: Record<string, number>) => {
  const { content, bom, encoding, target } = file
  const current = section(content, name)
  const eol = content.includes('\n') && !content.includes('\r\n') ? '\n' : '\r\n'
  const start = current?.start ?? content.length
  let prefix = content.slice(0, start)
  if (prefix && !prefix.endsWith('\n')) prefix += eol
  if (!current) prefix += '[' + name + ']' + eol
  let body = current?.body ?? ''
  for (const [key, value] of Object.entries(fields)) {
    const re = new RegExp('^([ \\t]*' + key + '[ \\t]*=[ \\t]*)[^;#\\s]*', 'im')
    if (re.test(body)) body = body.replace(re, (_, before) => before + value)
    else body += (body && !body.endsWith('\n') ? eol : '') + key + '=' + value + eol
  }
  const next = prefix + body + content.slice(start + (current?.body.length ?? 0))
  return {
    target,
    data: Buffer.concat([bom, Buffer.from(next, encoding)]),
    changed: content !== next,
  }
}

/** 저장 대화상자에서 수정 가능한 ACS 설정 반환 */
export const readOperation = async (directory: string): Promise<MapOperation> => {
  const values = numberFields(await readMapSettings(directory), 'Operation')
  return {
    use_order_shift: !!values.get('use_order_shift'),
    agv_without_map: !!(values.get('agv_without_map') ?? 1),
    use_scmd_group: !!values.get('use_scmd_group'),
  }
}

/** 경로를 직접 입력받지 않고 선택한 프로젝트 내부의 고정 자료만 조회 */
const optional = async (target: string) => {
  try {
    const info = await fs.lstat(target)
    if (!info.isFile() || info.size > MAX_BYTES)
      throw new Error(path.basename(target) + ' 파일을 확인하세요.')
    return await fs.readFile(target, 'utf8')
  } catch (error) {
    if (!hasCode(error, 'ENOENT')) throw error
  }
}

/** SCMD 검사 사용 시 Load와 Unload 대상 포트의 명령 수 검증 */
const checkCommands = (content: string, commands: string) => {
  const lines = content.split(/\r?\n/)
  const [nodes, , ports, paths] = lines[1].split('\t').map(Number)
  const rows = commands.trimEnd().split(/\r?\n/)
  let at = 0
  for (const column of [157, 158]) {
    const sizes = new Map<number, number>()
    const count = Number(rows[at++])
    if (!Number.isSafeInteger(count) || count < 0 || count > rows.length)
      throw new Error('SCMD 그룹 형식을 확인하세요.')
    for (let i = 0; i < count; i++) {
      const [uid, size] = rows[at++]?.split('\t').map(Number) ?? []
      if (!Number.isSafeInteger(size) || size < 0 || at + size > rows.length)
        throw new Error('SCMD 명령 수를 확인하세요.')
      sizes.set(uid, size)
      at += size
    }
    for (const line of lines.slice(2 + nodes + paths, 2 + nodes + paths + ports)) {
      const port = line.split('\t')
      if (Number(port[column]) === 1 && (sizes.get(Number(port[208])) ?? 0) < 3)
        throw new Error(
          '포트 ' +
            port[4] +
            '의 ' +
            (column === 157 ? 'Load' : 'Unload') +
            ' SCMD 명령을 세 개 이상 설정하세요.',
        )
    }
  }
}

/** 프로젝트 공통 파일 및 해당 지도 버전의 교통 자료 준비 */
export const prepareBundle = async (
  directory: string,
  content: string,
  context: SaveContext,
  grid: boolean,
) => {
  const root = path.dirname(directory)
  const scmd = path.join(root, 'DATA', 'scmd_group.dat')
  const [system, temp, existing] = await Promise.all([
    readMapSettings(directory),
    readMapSettings(directory, 'TEMP.INI'),
    optional(scmd),
  ])
  const values = numberFields(system, 'Operation')
  const operation: Record<string, number> = {}
  for (const key of [
    'use_order_shift',
    'use_order_reserved',
    'use_order_chain',
    'use_order_block',
    'use_order_pick_up',
    'use_stage_cmd',
    'agv_without_map',
    'use_scmd_group',
  ]) {
    operation[key] = Number(!!(values.get(key) ?? (key === 'agv_without_map' ? 1 : 0)))
  }
  if (context.operation !== undefined) {
    for (const key of ['use_order_shift', 'agv_without_map', 'use_scmd_group'] as const) {
      if (typeof context.operation?.[key] !== 'boolean')
        throw new Error('ACS 저장 설정을 확인하세요.')
      operation[key] = Number(context.operation[key])
    }
  }
  const commands = existing ?? '0\t\r\n'.repeat(4)
  if (operation.use_scmd_group) checkCommands(content, commands)
  const settings = [
    update(system, 'Operation', operation),
    update(temp, 'Temp', { Temp_01: 0 }),
  ].filter((item) => item.changed)
  if (existing === undefined && context.parts?.commands !== false)
    settings.push({ target: scmd, data: Buffer.from(commands), changed: true })
  if (grid || (context.parts && !context.parts.fmd && !context.parts.blk && !context.parts.pof))
    return { settings }

  const source = context.sourceDirectory
  const stem =
    typeof context.sourceName === 'string' && /^\d{8}_\d{6}\.jmapx$/i.test(context.sourceName)
      ? path.parse(context.sourceName).name
      : undefined
  const data =
    source && stem && path.basename(source).toLowerCase() === 'map'
      ? path.join(source, '..', 'DATA')
      : undefined
  const [blk, pof, agv] = await Promise.all([
    data ? optional(path.join(data, stem + '.blk')) : undefined,
    data ? optional(path.join(data, 'TRAFFIC', stem + '.pof')) : undefined,
    readMapSettings(directory, 'AGV_TYPE.INI'),
  ])
  const vehicle = numberFields(agv, 'AGV_TYPE_01')
  const distance =
    2 * Math.max(vehicle.get('width') ?? 1370, vehicle.get('height') ?? 900) +
    (vehicle.get('detect_dist_mm') ?? 100)
  return { settings, traffic: makeTraffic(content, blk, pof, distance) }
}
