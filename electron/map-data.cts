/**
 * 파일명: map-data.cts
 * 설명: 선택한 RCS의 운행 부가 자료 조회 및 동시 변경을 검사하는 원자적 저장
 * 작성자: 이희원
 * 작성일자: 2026-12-13
 */
import { createHash, randomUUID } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import { hasCode } from './file-error.cjs'
import { MAX_BYTES } from './map-files.cjs'
import { readIni, patchIni } from './map-ini.cjs'
import type { MapDataKind } from '../src/shared/desktop/bridge.d.ts' with {
  'resolution-mode': 'import',
}

// 동일 자료에 대한 여러 창의 저장 요청 직렬화
const pending = new Set<string>()

/** 프로젝트별 허용된 설정 파일 판정 */
const isIni = (kind: MapDataKind) => kind === 'grid' || kind === 'draw' || kind === 'agv'

/** 지도 파일명과 허용된 형식으로만 원본 자료 경로 구성 */
const dataPath = async (directory: string, name: string, kind: MapDataKind, agv?: string) => {
  if (
    path.basename(directory).toLowerCase() !== 'map' ||
    typeof name !== 'string' ||
    !name ||
    path.basename(name) !== name ||
    /[\\/:*?"<>|]/u.test(name) ||
    Array.from(name).some((c) => c.charCodeAt(0) < 32)
  )
    throw Error('RCS 프로젝트의 지도 파일명을 확인하세요.')
  const stem = path.parse(name).name
  const files = {
    vla: stem + '.vla',
    pof: stem + '.pof',
    fmd: stem + '.fmd',
    blk: stem + '.blk',
    scmd: 'scmd_item.dat',
    schedule: 'scmd_group.dat',
    carrier: 'contour_carrier.bem',
    contour: 'contour_vhl_and_lu.bem',
    ods: 'ods_field_area.bem',
    grid: 'GRID.INI',
    draw: 'SYSTEM.INI',
    agv: 'AGV_TYPE.INI',
  }
  if (typeof kind !== 'string' || !Object.hasOwn(files, kind))
    throw Error('지원하지 않는 운행 자료입니다.')
  if (
    (kind === 'vla' || kind === 'pof' || kind === 'fmd' || kind === 'blk') &&
    (!/\.jmapx$/i.test(name) ||
      !stem.trim() ||
      /^(\.|con$|aux$|prn$|nul$|com\d$|lpt\d$)/i.test(stem))
  )
    throw Error('먼저 프로젝트에 JMAPX 지도를 저장하세요.')
  let folder = path.dirname(directory)
  const folders = isIni(kind) ? ['SETTING'] : kind === 'pof' ? ['DATA', 'TRAFFIC'] : ['DATA']
  // ODS는 RCS가 아닌 프로젝트에서 선택한 AGV의 공용 자료
  if (kind === 'ods') {
    if (
      !agv ||
      agv !== path.basename(agv) ||
      /[\\/:*?"<>|]|[. ]$/.test(agv) ||
      path.basename(path.dirname(folder)).toUpperCase() !== 'RCS'
    )
      throw Error('프로젝트에서 AGV를 선택하세요.')
    folder = path.resolve(folder, '../..')
    folders.unshift('GS', agv)
  }
  for (const part of [...folders, files[kind]]) {
    folder = path.join(folder, part)
    try {
      const stat = await fs.lstat(folder)
      if (stat.isSymbolicLink() || (part === files[kind] ? !stat.isFile() : !stat.isDirectory()))
        throw Error('프로젝트의 실제 폴더와 파일만 사용할 수 있습니다.')
    } catch (error) {
      if (!hasCode(error, 'ENOENT')) throw error
    }
  }
  return folder
}

/** 원본 바이트의 변경 감지용 지문 반환 */
const digest = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex')

/** 파일 부재와 비어 있는 파일을 구분해 편집 기준 반환 */
export const readMapData = async (
  directory: string,
  name: string,
  kind: MapDataKind,
  agv?: string,
) => {
  const target = await dataPath(directory, name, kind, agv)
  try {
    if ((await fs.stat(target)).size > MAX_BYTES)
      throw Error('운행 자료는 32MB까지 열 수 있습니다.')
    const bytes = await fs.readFile(target)
    return {
      content: isIni(kind)
        ? readIni(bytes, kind)
        : new TextDecoder('utf-8', { fatal: true }).decode(bytes),
      version: digest(bytes),
    }
  } catch (error) {
    if (hasCode(error, 'ENOENT')) return { content: '', version: null }
    throw error
  }
}

/** 원본의 경로 연결과 동적 목록은 보존하고 수동 편집 열 이외의 변경 차단 */
const checkBlockEdit = (before: string, after: string, kind: 'fmd' | 'blk') => {
  const original = before.trimEnd().split(/\r?\n/)
  const updated = after.trimEnd().split(/\r?\n/)
  if (
    !before ||
    Number(original[0]) !== original.length ||
    original.length !== updated.length ||
    original[0] !== updated[0]
  )
    throw Error('원본 Block 개수가 일치하지 않습니다.')
  for (let row = 1; row < original.length; row++) {
    if (original[row] === updated[row]) continue
    const a = original[row].split('\t')
    const b = updated[row].split('\t')
    if (a.length !== b.length || b.length < (kind === 'blk' ? 10 : 25))
      throw Error('원본 Block 열 수가 일치하지 않습니다.')
    for (let i = 0; i < b.length; i++) {
      if (a[i] === b[i]) continue
      const allowed = kind === 'blk' ? i === 0 : i >= 9 && i <= 13
      if (
        !allowed ||
        !/^-?\d+$/.test(b[i]) ||
        Number(b[i]) < (kind === 'fmd' && i === 9 ? -1 : 0) ||
        Number(b[i]) > (kind === 'blk' ? 5 : 2147483647)
      )
        throw Error('허용되지 않은 Block 데이터 변경입니다.')
    }
  }
}

/** 조회 이후 원본이 바뀌었으면 덮어쓰지 않고 동일 폴더 내 임시 파일로 교체 */
export const writeMapData = async (
  directory: string,
  name: string,
  kind: MapDataKind,
  content: string,
  version: string | null,
  agv?: string,
) => {
  const target = await dataPath(directory, name, kind, agv)
  if (
    typeof content !== 'string' ||
    !content.trim() ||
    content.includes('\0') ||
    Buffer.byteLength(content) > MAX_BYTES
  )
    throw Error('저장할 운행 자료의 형식과 용량을 확인하세요.')
  const key = target.toLowerCase()
  if (pending.has(key)) throw Error('이미 저장 중인 자료입니다.')
  const temp = target + '.' + randomUUID() + '.tmp'
  pending.add(key)
  try {
    await fs.mkdir(path.dirname(target), { recursive: true })
    if (kind === 'blk' || kind === 'fmd') {
      const current = await readMapData(directory, name, kind, agv)
      if (!version || version !== current.version)
        throw Error('검토한 원본 Block 파일을 다시 열어 주세요.')
      checkBlockEdit(current.content, content, kind)
    }
    const bytes = isIni(kind)
      ? patchIni(version === null ? Buffer.alloc(0) : await fs.readFile(target), kind, content)
      : Buffer.from(content)
    await fs.writeFile(temp, bytes, { flag: 'wx' })
    if ((await readMapData(directory, name, kind, agv)).version !== version)
      throw Error('파일이 변경되었습니다. 다시 불러온 뒤 적용하세요.')
    await fs.rename(temp, target)
    return digest(bytes)
  } finally {
    pending.delete(key)
    await fs.rm(temp, { force: true })
  }
}
