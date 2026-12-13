/**
 * 파일명: save-map.cts
 * 설명: 원본 시간 기반 파일명과 MAP 및 DATA 폴더를 사용하는 지도 묶음 저장
 * 작성자: 이희원
 * 작성일자: 2026-11-18
 */
import { hasCode } from './file-error.cjs'
import fs from 'node:fs/promises'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { prepareBundle, type SaveContext } from './map-save-settings.cjs'
import { MAX_BYTES } from './map-files.cjs'

/**
 * 로컬 시간을 원본 지도 파일명으로 변환하는 저장 이름 생성
 * @param date 저장 기준 시각
 * @returns 날짜와 시각 기반 원본 파일명
 */
const mapName = (date: Date) => {
  const parts = [
    date.getFullYear(),
    date.getMonth() + 1,
    date.getDate(),
    date.getHours(),
    date.getMinutes(),
    date.getSeconds(),
  ]
  const values = parts.map((value) => String(value).padStart(2, '0'))
  return `${values.slice(0, 3).join('')}_${values.slice(3).join('')}.jmapx`
}

/**
 * 원본 지도와 그룹 파일의 형식 및 크기를 확인하는 저장 경계 검증
 * @param content 원본 지도 문자열
 * @param groups 원본 포트 그룹 문자열
 */
const validate = (content: string, groups: string) => {
  for (const text of [content, groups])
    if (typeof text !== 'string' || Buffer.byteLength(text) > MAX_BYTES)
      throw new Error('저장 데이터는 32MB 이하 문자열이어야 합니다.')
  const lines = content.replace(/^\uFEFF/, '').split(/\r?\n/)
  if (!/^Ver\.(23|25)$/.test(lines[0])) throw new Error('원본 지도 버전을 확인하세요.')
  const counts = lines[1]?.split('\t').map(Number)
  if (
    !counts ||
    counts.length < 8 ||
    [0, 2, 3, 4].some((index) => !Number.isInteger(counts[index]) || counts[index] < 0)
  )
    throw new Error('원본 지도 헤더를 확인하세요.')
  if (lines.length < 2 + counts[0] + counts[2] + counts[3] + Math.max(0, counts[4] - 1))
    throw new Error('원본 지도 레코드가 잘렸습니다.')
}

/**
 * 임시 파일의 기록 완료 후 그룹과 지도를 순서대로 확정하는 신규 버전 저장
 * 기존 파일을 덮어쓰지 않으며 지도 확정 전 실패 시 이번 작업 파일만 제거하는 복구
 * @param directory 원본 MAP 폴더
 * @param content 검증한 JMAPX 문자열
 * @param groups 포트 그룹 문자열
 * @returns 저장을 완료한 지도 파일명
 */
const writeVersion = async (
  directory: string,
  content: string,
  groups = '',
  auxiliary: Record<string, string> = {},
  context: SaveContext = {},
) => {
  validate(content, groups)
  const { parts } = context
  if (
    parts !== undefined &&
    (!parts ||
      [parts.fmd, parts.blk, parts.pof, parts.commands, parts.portGroups].some(
        (flag) => typeof flag !== 'boolean',
      ))
  )
    throw new Error('저장할 자료 선택을 확인하세요.')
  if (!auxiliary || typeof auxiliary !== 'object' || Array.isArray(auxiliary))
    throw new Error('부가 저장 데이터 형식을 확인하세요.')
  for (const [key, value] of Object.entries(auxiliary))
    if (
      !['bay', 'bay_group', 'zone', 'bay_offset', 'limit_ports', 'path_around', 'aes'].includes(
        key,
      ) ||
      typeof value !== 'string' ||
      Buffer.byteLength(value) > MAX_BYTES
    )
      throw new Error('허용되지 않은 부가 저장 데이터입니다.')
  await fs.mkdir(directory, { recursive: true })
  const dataDirectory = path.join(directory, '..', 'DATA')
  const grid = content.split('\n', 2)[1].split('\t')[5] === '1'
  const bundle = context.mapOnly
    ? undefined
    : await prepareBundle(directory, content, context, grid)
  for (let attempt = 0; attempt < 120; attempt++) {
    const name = mapName(new Date(Date.now() + attempt * 1000))
    const stem = path.parse(name).name
    const files: { target: string; data: string | Buffer; replace?: boolean }[] = []
    if (bundle) {
      for (const file of bundle.settings)
        files.push({ ...file, replace: file.target.endsWith('.INI') })
      /** 저장 요청의 파일 내용 구성 */
      const data = (file: string, value: string) =>
        files.push({ target: path.join(dataDirectory, file), data: value })
      if (parts?.portGroups !== false && content.replace(/^\uFEFF/, '').startsWith('Ver.25'))
        data(stem + '_port_group.bem', groups)
      for (const [key, value] of Object.entries(auxiliary)) {
        if (grid && (key === 'aes' || key === 'path_around')) continue
        data(
          key === 'aes' ? path.join('TRAFFIC', stem + '.aesx') : stem + '_' + key + '.bem',
          value,
        )
      }
      if (bundle.traffic) {
        if (parts?.fmd !== false) data(stem + '.fmd', bundle.traffic.fmd)
        if (parts?.blk !== false) data(stem + '.blk', bundle.traffic.blk)
        if (parts?.pof !== false) data(path.join('TRAFFIC', stem + '.pof'), bundle.traffic.pof)
      }
    }
    files.push({ target: path.join(directory, name), data: content })
    const staged: string[] = []
    const committed: { target: string; previous?: string }[] = []
    try {
      for (const { target, data } of files) {
        if (Buffer.byteLength(data) > MAX_BYTES)
          throw new Error('저장 자료가 32MB를 초과합니다. ' + path.basename(target))
        await fs.mkdir(path.dirname(target), { recursive: true })
        const temporary = target + '.' + randomUUID() + '.tmp'
        staged.push(temporary)
        await fs.writeFile(temporary, data, { flag: 'wx' })
      }
      for (const [index, { target, replace }] of files.entries()) {
        if (replace) {
          const previous = staged[index] + '.old'
          try {
            await fs.link(target, previous)
          } catch (error) {
            if (!hasCode(error, 'ENOENT')) throw error
            await fs.link(staged[index], target)
            committed.push({ target })
            continue
          }
          committed.push({ target, previous })
          await fs.rename(staged[index], target)
        } else {
          await fs.link(staged[index], target)
          committed.push({ target })
        }
      }
      for (const { previous } of committed) if (previous) await fs.unlink(previous).catch(() => {})
      return name
    } catch (error) {
      for (const { target, previous } of committed.reverse()) {
        if (previous) await fs.rename(previous, target)
        else await fs.unlink(target)
      }
      if (!hasCode(error, 'EEXIST')) throw error
    } finally {
      for (const file of staged) await fs.unlink(file).catch(() => {})
    }
  }
  throw new Error('동일 시각의 지도 파일이 너무 많습니다. 잠시 후 저장하세요.')
}

// 공통 설정 및 명령 파일을 동시에 갱신하지 않도록 프로젝트별 저장 순서 유지
const pending = new Map<string, Promise<string>>()
/** 같은 프로젝트의 직전 저장이 끝난 뒤 현재 스냅샷 저장 */
const saveMapVersion = async (...args: Parameters<typeof writeVersion>) => {
  const key = path.resolve(args[0]).toLowerCase()
  const task = (pending.get(key) ?? Promise.resolve())
    .catch(() => {})
    .then(() => writeVersion(...args))
  pending.set(key, task)
  try {
    return await task
  } finally {
    if (pending.get(key) === task) pending.delete(key)
  }
}

/** 저장한 버전의 지도와 부가 파일을 원본 폴더 구조로 압축 */
const backupMapVersion = async (directory: string, name: string, parts?: SaveContext['parts']) => {
  if (!/^\d{8}_\d{6}\.jmapx$/.test(name)) throw new Error('백업할 지도 파일명을 확인하세요.')
  const root = path.dirname(directory)
  const data = path.join(root, 'DATA')
  const stem = path.parse(name).name
  /** 선택한 부속 파일의 저장 항목 구성 */
  const optionalEntries = (folder: string) =>
    fs.readdir(folder, { withFileTypes: true }).catch((error) => {
      if (hasCode(error, 'ENOENT')) return []
      throw error
    })
  const [entries, traffic] = await Promise.all([
    optionalEntries(data),
    optionalEntries(path.join(data, 'TRAFFIC')),
  ])
  const files = [
    path.relative(root, path.join(directory, name)),
    path.join('SETTING', 'TEMP.INI'),
    ...entries
      .filter(
        (entry) =>
          entry.isFile() &&
          (entry.name === stem + '.fmd' ||
            entry.name === stem + '.blk' ||
            (parts?.commands !== false && entry.name === 'scmd_group.dat') ||
            (entry.name.startsWith(stem + '_') && entry.name.endsWith('.bem'))),
      )
      .map((entry) => path.join('DATA', entry.name)),
    ...traffic
      .filter(
        (entry) =>
          entry.isFile() && (entry.name === stem + '.aesx' || entry.name === stem + '.pof'),
      )
      .map((entry) => path.join('DATA', 'TRAFFIC', entry.name)),
  ]
  const output = path.join(root, '!COMPRESSED')
  await fs.mkdir(output, { recursive: true })
  const temporary = path.join(output, `${stem}.${randomUUID()}.zip`)
  try {
    await promisify(execFile)(
      process.platform === 'win32' ? 'tar.exe' : 'bsdtar',
      ['-a', '-cf', temporary, '-C', root, ...files],
      { windowsHide: true, timeout: 120000 },
    )
    await fs.link(temporary, path.join(output, stem + '.zip'))
  } finally {
    await fs.unlink(temporary).catch(() => {})
  }
}
export { saveMapVersion, backupMapVersion }
