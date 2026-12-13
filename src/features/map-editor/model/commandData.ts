/**
 * 파일명: commandData.ts
 * 설명: 반복 운송 명령 및 SCMD 항목의 원본 필드 순서와 입력 검증
 * 작성자: 이희원
 * 작성일자: 2026-12-13
 */
import { nativeInteger } from './contextFiles.ts'

// 기존 운행 명령 텍스트의 열 순서
const header = [
  'desc',
  'ts_exe_time',
  'cmd_type',
  'reserved_vhl_idx',
  'b_reverse_lu_entry_src',
  'src_port_id',
  'b_reverse_lu_entry_dest',
  'dest_port_id',
  'carrier_id',
  'priority',
]
export const commandFields = [
  '설명',
  '실행 시간',
  '명령 종류',
  '예약 차량',
  '출발 역진입',
  '출발 포트',
  '도착 역진입',
  '도착 포트',
  'Carrier ID',
  '우선순위',
]
export const itemFields = [
  '삭제 방지',
  'Move',
  'Load',
  'Unload',
  'SCMD ID',
  '명칭',
  '진행 중',
  '완료',
  'EIF 명칭',
  'EIF 진행 중',
  'EIF 완료',
  'Node',
  'Degree',
  'Distance (mm)',
  'LU Height',
  'Carrier Install',
  'Carrier Direction',
]
export const stateNames = new Map([
  [0, 'Moving'],
  [1, 'Loading'],
  [2, 'Unloading'],
  [10, 'Work Alloc'],
  [11, 'Work Cancel'],
  [12, 'Work Abort'],
  [13, 'Charge'],
  [14, 'Pushing'],
])
export const stateSize = 16
export type CommandKind = 'repeat' | 'scmd'

/** 기존 운송 명령과 신규 SCMD 항목의 입력 초기값 반환 */
export const newCommand = (kind: CommandKind) =>
  kind === 'repeat'
    ? ['', '00:00:00', 'Transfer', '-1', '0', '', '0', '', '', '50']
    : [
        ...Array<string>(4).fill('0'),
        '',
        ...Array<string>(6).fill(''),
        ...Array<string>(6 + 2 * stateSize).fill('0'),
      ]

/** 개별 명령의 고정 열 수와 원본 수치 형식 검증 */
const validateRow = (row: string[], kind: CommandKind) => {
  if (row.some((value) => /[\t\r\n]/.test(value)))
    throw Error('명령 필드에 탭과 줄바꿈은 사용할 수 없습니다.')
  if (kind === 'repeat') {
    if (
      row.length !== header.length ||
      !/^(?:\d+\.)?\d{1,2}:[0-5]\d:[0-5]\d(?:\.\d{1,7})?$/.test(row[1]) ||
      nativeInteger(row[3]) < -1 ||
      ![row[4], row[6]].every((v) => v === '1' || v === '0') ||
      nativeInteger(row[9]) < 0 ||
      nativeInteger(row[9]) > 1000
    )
      throw Error('실행 시간, 예약 차량, 역진입 또는 우선순위를 확인하세요.')
  } else {
    if (
      row.length !== itemFields.length + stateSize * 2 ||
      nativeInteger(row[4]) < 0 ||
      row.some((v, i) => (i < 4 || i >= 11) && v !== '0' && v !== '1')
    )
      throw Error('SCMD 항목 번호와 사용 상태를 확인하세요.')
  }
}

/** 구형 우선순위 생략 형식을 포함한 원본 명령 목록 해석 */
export const readCommandRows = (text: string, kind: CommandKind) => {
  if (!text) return []
  const lines = text
    .replace(/^\uFEFF/, '')
    .replace(/[\r\n]+$/, '')
    .split(/\r?\n/)
  const first = lines.shift()?.replace(/\t$/, '') ?? ''
  if (
    kind === 'scmd'
      ? nativeInteger(first) !== lines.length
      : ![header.join('\t'), header.slice(0, -1).join('\t')].includes(first)
  )
    throw Error('명령 파일의 헤더 또는 항목 수를 확인하세요.')
  const ids = new Set<number>()
  return lines.map((line) => {
    const row = (kind === 'scmd' ? line.replace(/\t$/, '') : line).split('\t')
    if (kind === 'repeat' && row.length === 9) row.push('50')
    validateRow(row, kind)
    if (kind === 'scmd') {
      const id = nativeInteger(row[4])
      if (ids.has(id)) throw Error('중복된 SCMD ID입니다. ' + id)
      ids.add(id)
    }
    return row
  })
}

/** 행 구분 문자의 유입을 차단하고 원본 명령 파일로 직렬화 */
export const writeCommandRows = (rows: string[][], kind: CommandKind) => {
  for (const row of rows) validateRow(row, kind)
  const lines = rows.map((row) => row.join('\t'))
  const content =
    kind === 'repeat'
      ? [header.join('\t'), ...lines].join('\n') + '\n\r\n'
      : [String(rows.length), ...lines].join('\t\r\n') + '\t\r\n'
  readCommandRows(content, kind)
  return content
}
