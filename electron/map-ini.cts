/**
 * 파일명: map-ini.cts
 * 설명: 원본 프로젝트 설정의 허용된 키만 조회하고 기존 인코딩과 다른 섹션 보존
 * 작성자: 이희원
 * 작성일자: 2026-12-13
 */
import type { ProjectIni } from '../src/shared/desktop/bridge.d.ts' with {
  'resolution-mode': 'import',
}

// 렌더러에서 지정할 수 있는 파일별 섹션과 키 범위
const allowed = (kind: ProjectIni, section: string, key: string) => {
  if (kind === 'grid')
    return (
      section === 'grid' &&
      /^(start_[xy]|len_(col|row)|num_(col|row)|draw_grid_(height|width|col|row))$/.test(key)
    )
  if (kind === 'draw')
    return (
      section === 'draw' &&
      /^((orthogonal|diagonal)_(left|right)_(color|width|linestyle)|(id|setting)_font_(color|background|size|[xy]_offset))$/.test(
        key,
      )
    )
  return section === 'common'
    ? key === 'canvas_w'
    : /^agv_type_(0[1-9]|10)$/.test(section) &&
        /^(name|width|height|left_width|top_height|min_len|detect_dist_mm|ratio|color_(contour|connect|rear_line|detect_line)|poly_(vhl|carrier_0[1-8]))$/.test(
          key,
        )
}

/** 기존 UTF-16 및 UTF-8 표시와 원본 ANSI 바이트 유지 */
const decode = (bytes: Buffer) => {
  if (bytes.length > 1024 * 1024) throw Error('설정 파일은 1MB까지 지원합니다.')
  if (bytes[0] === 255 && bytes[1] === 254)
    return {
      text: bytes.subarray(2).toString('utf16le'),
      encoding: 'utf16le' as const,
      bom: bytes.subarray(0, 2),
    }
  const start = bytes.subarray(0, 3).equals(Buffer.from([239, 187, 191])) ? 3 : 0
  const data = bytes.subarray(start)
  const encoding: BufferEncoding = Buffer.from(data.toString('utf8')).equals(data)
    ? 'utf8'
    : 'latin1'
  return { text: data.toString(encoding), encoding, bom: bytes.subarray(0, start) }
}

const header = /^\s*\[([^\]]+)\]\s*(?:[;#].*)?$/
const entry = /^(\s*([\w]+)\s*=\s*)(.*)$/

/** 설정 외의 시스템 정보가 IPC로 전달되지 않도록 필요한 필드만 추출 */
export const readIni = (bytes: Buffer, kind: ProjectIni) => {
  const { text, encoding } = decode(bytes)
  const output: string[] = []
  let section = ''
  let written = false
  for (const line of text.split(/\r?\n/)) {
    const match = line.match(header)
    if (match) {
      section = match[1].toLowerCase()
      written = false
      continue
    }
    const row = line.match(entry)
    if (!row || !allowed(kind, section, row[2].toLowerCase())) continue
    if (!written) output.push('[' + section + ']')
    written = true
    output.push(
      encoding === 'latin1' ? new TextDecoder('euc-kr').decode(Buffer.from(line, 'latin1')) : line,
    )
  }
  return output.join('\r\n')
}

/** 변경 요청의 형식과 키를 검증하고 기존 행의 표기와 줄바꿈 보존 */
export const patchIni = (bytes: Buffer, kind: ProjectIni, changes: string) => {
  const { text, encoding, bom } = decode(bytes)
  const updates = new Map<string, Map<string, string>>()
  let section = ''
  for (const line of changes.split(/\r?\n/)) {
    if (!line.trim()) continue
    const match = line.match(header)
    if (match) {
      section = match[1].toLowerCase()
      continue
    }
    const row = line.match(entry)
    const key = row?.[2].toLowerCase()
    if (!row || !key || !allowed(kind, section, key)) throw Error('저장할 수 없는 설정 항목입니다.')
    const value = row[3].trim()
    if (/[\r\n\t]/.test(value) || value.length > 8192)
      throw Error('설정값 길이와 줄바꿈을 확인하세요.')
    if (key.startsWith('poly_')) {
      if (!/^(-?\d+;-?\d+;)*$/.test(value)) throw Error('외곽선 좌표를 확인하세요.')
    } else if (
      key !== 'name' &&
      (!/^-?\d+(\.\d+)?$/.test(value) || !Number.isFinite(Number(value)))
    )
      throw Error('설정 숫자를 확인하세요.')
    if (encoding === 'latin1' && /[^\p{ASCII}]/u.test(value))
      throw Error('한글 이름을 변경하려면 설정 파일을 UTF-8로 변환하세요.')
    const fields = updates.get(section) ?? new Map<string, string>()
    fields.set(key, value)
    updates.set(section, fields)
  }
  const eol = text.includes('\r\n') || !text.includes('\n') ? '\r\n' : '\n'
  const lines = text.split(eol)
  section = ''
  const positions = new Map<string, number>()
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    const match = line.match(header)
    if (match) {
      section = match[1].toLowerCase()
      if (positions.has(section) && updates.has(section))
        throw Error('설정 섹션이 중복되었습니다. ' + section)
      positions.set(section, i + 1)
      continue
    }
    const row = line.match(entry)
    const key = row?.[2].toLowerCase()
    const fields = updates.get(section)
    if (!row || !key || !fields?.has(key)) continue
    const suffix =
      key.startsWith('poly_') || key === 'name' ? '' : (row[3].match(/\s*[;#].*$/)?.[0] ?? '')
    lines[i] = row[1] + fields.get(key) + suffix
    fields.delete(key)
  }
  for (const [name, position] of [...positions].reverse()) {
    const fields = updates.get(name)
    if (!fields) continue
    lines.splice(position, 0, ...[...fields].map(([k, v]) => k + '=' + v))
    updates.delete(name)
  }
  for (const [name, fields] of updates) {
    if (lines.at(-1) === '') lines.pop()
    lines.push('[' + name.toUpperCase() + ']', ...[...fields].map(([k, v]) => k + '=' + v), '')
  }
  const result = Buffer.concat([bom, Buffer.from(lines.join(eol), encoding)])
  if (result.length > 1024 * 1024) throw Error('설정 파일이 1MB를 초과합니다.')
  return result
}
