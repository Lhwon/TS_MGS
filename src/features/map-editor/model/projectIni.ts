/**
 * 파일명: projectIni.ts
 * 설명: 격자와 주행선 및 차량 설정의 원본 키와 편집값 변환
 * 작성자: 이희원
 * 작성일자: 2026-12-13
 */
import type { ProjectIni } from '@/shared/desktop/bridge.d.ts'
import { DEFAULT_AES_VEHICLE, readAesVehicle } from './aes.ts'
import { nativeInteger } from './contextFiles.ts'

export const settingFiles = { agv: 'AGV_TYPE.INI', draw: 'SYSTEM.INI', grid: 'GRID.INI' }
export const settingTitles = {
  agv: 'AGV 유형 설정',
  draw: '주행 유형별 표시 설정',
  grid: '격자 설정',
}
export type SettingValues = Record<string, string>
export const vehicleSections = Array.from(
  { length: 10 },
  (_, i) => 'agv_type_' + String(i + 1).padStart(2, '0'),
)
const vehicle = DEFAULT_AES_VEHICLE
const drawTypes = ['diagonal_left', 'diagonal_right', 'orthogonal_left', 'orthogonal_right']

/** 원본 ReadInteger와 ReadDouble의 기본값 및 차량별 독립 섹션 구성 */
const defaults = (kind: ProjectIni): SettingValues => {
  if (kind === 'grid')
    return {
      'grid.start_x': '1000',
      'grid.start_y': '1000',
      'grid.len_col': '1375',
      'grid.len_row': '1375',
      'grid.num_col': '42',
      'grid.num_row': '9',
      'grid.draw_grid_width': '1375',
      'grid.draw_grid_height': '1375',
      'grid.draw_grid_col': '42',
      'grid.draw_grid_row': '9',
    }
  const result: SettingValues = {}
  if (kind === 'draw') {
    for (const type of drawTypes) {
      result['draw.' + type + '_color'] = type.startsWith('diagonal') ? '26367' : '255'
      result['draw.' + type + '_width'] = '2'
      result['draw.' + type + '_linestyle'] = '1'
    }
    for (const key of ['id', 'setting']) {
      const base = 'draw.' + key + '_font_'
      result[base + 'color'] = '0'
      result[base + 'background'] = '65535'
      result[base + 'size'] = '8'
      result[base + 'x_offset'] = key === 'id' ? '-8' : '0'
      result[base + 'y_offset'] = key === 'id' ? '5' : '0'
    }
    return result
  }
  result['common.canvas_w'] = '5000'
  for (const section of vehicleSections) {
    const fields = {
      name: '',
      width: vehicle.width,
      height: vehicle.height,
      left_width: vehicle.leftWidth,
      top_height: vehicle.topHeight,
      min_len: vehicle.sampleLength,
      detect_dist_mm: vehicle.detectionDistance,
      ratio: vehicle.searchRatio,
      color_contour: 0xff80ff,
      color_connect: 0xc0c0c0,
      color_rear_line: 0xff8000,
      color_detect_line: 255,
      poly_vhl: '',
    }
    for (const [k, v] of Object.entries(fields)) result[section + '.' + k] = String(v)
    for (let i = 1; i <= 8; i++) result[section + '.poly_carrier_0' + i] = ''
  }
  return result
}

/** 숫자 뒤의 주석과 좌표 구분 세미콜론을 구분하여 허용된 값만 조회 */
export const parseSettings = (kind: ProjectIni, text: string) => {
  const fields = defaults(kind)
  let section = ''
  const found = new Set<string>()
  for (const line of text.replace(/^\uFEFF/, '').split(/\r?\n/)) {
    const head = line.match(/^\s*\[([^\]]+)\]/)
    if (head) {
      section = head[1].toLowerCase()
      continue
    }
    const row = line.match(/^\s*(\w+)\s*=(.*)$/)
    if (!row) continue
    const key = section + '.' + row[1].toLowerCase()
    if (!Object.hasOwn(fields, key)) continue
    if (found.has(key)) throw Error('중복 설정 키입니다. ' + key)
    fields[key] = (
      key.includes('.poly_') || key.endsWith('.name') ? row[2] : row[2].split(/[;#]/)[0]
    ).trim()
    found.add(key)
  }
  if (kind === 'agv')
    for (const id of vehicleSections) {
      if (!found.has(id + '.left_width'))
        fields[id + '.left_width'] = String(Math.trunc(Number(fields[id + '.width']) / 2))
      if (!found.has(id + '.top_height'))
        fields[id + '.top_height'] = String(Math.trunc(Number(fields[id + '.height']) / 2))
    }
  return fields
}

/** 차량별 좌표 및 치수 검증 후 전체 또는 변경 키만 원본 INI 형식으로 반환 */
export const encodeSettings = (kind: ProjectIni, fields: SettingValues, before?: SettingValues) => {
  const sections = new Map<string, string[]>()
  for (const [id, raw] of Object.entries(fields)) {
    const [section, key] = id.split('.')
    const value = raw.trim()
    if (/[\t\r\n]/.test(raw)) throw Error(id + '에 줄바꿈이나 탭을 사용할 수 없습니다.')
    if (key.startsWith('poly_')) {
      if (!/^(-?\d+;-?\d+;)*$/.test(value)) throw Error(id + ' 좌표를 X;Y; 순서로 입력하세요.')
      if (value) value.slice(0, -1).split(';').forEach(nativeInteger)
    } else if (key !== 'name' && key !== 'ratio') {
      const n = nativeInteger(value)
      if (
        ((kind === 'grid' && !key.startsWith('start_')) ||
          (key.endsWith('_width') && kind === 'draw') ||
          key.endsWith('_size') ||
          key === 'canvas_w') &&
        n <= 0
      )
        throw Error(key + '는 양수여야 합니다.')
      if (key.endsWith('_linestyle') && (n < 0 || n > 4)) throw Error('선 종류는 0~4입니다.')
      if (kind === 'grid' && key.startsWith('draw_grid_') && n > 1000000)
        throw Error('표시할 격자 크기와 수를 확인하세요.')
    }
    if (before?.[id] === value) continue
    const lines = sections.get(section) ?? []
    lines.push(key + '=' + value)
    sections.set(section, lines)
  }
  if (kind === 'agv' && !before)
    for (const section of vehicleSections) {
      const rows = sections.get(section) ?? []
      readAesVehicle('[AGV_TYPE_01]\n' + rows.join('\n'))
    }
  return [...sections]
    .map(([name, rows]) => '[' + name.toUpperCase() + ']\r\n' + rows.join('\r\n') + '\r\n')
    .join('')
}

/** 같은 지도의 격자 생성 명령에 전달할 시작점 및 행렬 크기 반환 */
export const gridParameters = (fields: SettingValues) => ({
  rows: Number(fields['grid.num_row']),
  columns: Number(fields['grid.num_col']),
  x: Number(fields['grid.start_x']),
  y: Number(fields['grid.start_y']),
  spacingX: Number(fields['grid.len_col']),
  spacingY: Number(fields['grid.len_row']),
})
