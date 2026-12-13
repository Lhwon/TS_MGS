/**
 * 파일명: selectionFields.ts
 * 설명: 일괄 입력 필드 검증과 편집 사본의 방향별 변경 규칙
 * 작성자: 이희원
 * 작성일자: 2026-12-12
 */
import { legacyColor } from '@/entities/map/model/view.ts'
import { NODE_FLAGS, PATH_CONTROLS } from '@/entities/map/model/controls.ts'
import { PORT_SETTINGS, PORT_TAIL_FLAGS } from '@/entities/map/model/portSettings.ts'

import type { MapDocument } from '@/entities/map/model/map.ts'
export type Side = 'all' | 'forward' | 'backward'
export type FieldAction = 'set' | 'add' | 'remove' | 'clear'
export type Mode = 'node' | 'path' | 'port'
export type Field = {
  key: string
  label: string
  kind?: 'text' | 'flag' | 'color'
  additive?: boolean
}
const pathFields: Field[] = PATH_CONTROLS.map((field) => ({
  key: field.key,
  label: field.key === 'controlSpeed' ? 'Speed cm/sec' : field.label,
  ...('flag' in field && field.flag ? { kind: 'flag' as const } : {}),
}))
const mainPath = new Set(['vehicleDegree', 'reverse', 'controlSpeed', 'manualDegree', 'pathWeight'])
const mainPort = new Set([
  'report_id',
  'orientation',
  'lu_dir',
  'lu_shift',
  'lu_height0',
  'lu_height1',
  'handshaking',
  'ready_port_vhl_num',
  'limit_ports_idx',
  'ucs_setting_idx',
  'id_port_parent',
])
const portSettings: Field[] = [
  ...PORT_SETTINGS,
  ...PORT_TAIL_FLAGS.map((field) => ({ ...field, kind: 'flag' as const })),
].map((field) => ({
  key: field.key,
  label: field.label,
  kind: field.kind === 'number' ? undefined : field.kind,
}))
const bayField: Field = {
  key: 'bays',
  label: 'Bay 번호 · 쉼표로 구분',
  kind: 'text',
  additive: true,
}

/** 현재 편집 대상과 설정 탭에 적용할 필드 목록 반환 */
export const selectionFields = (mode: Mode, tab: string, portSetting: string): Field[] => {
  if (mode === 'node')
    return tab === 'Node Shift'
      ? []
      : [
          { key: 'direction', label: 'Direction Num' },
          { key: 'drivingType', label: 'Driving Type · 1–9' },
          { key: 'virtual', label: 'Virtual Node', kind: 'flag' },
          ...NODE_FLAGS.map(({ key, label }) => ({ key, label, kind: 'flag' as const })),
          { key: 'safetyViewDistance', label: 'View Safety Distance mm' },
          { key: 'safetyDistance', label: 'Safety Distance mm' },
          { key: 'property', label: 'Property · 비트 값' },
          { key: 'addressType', label: 'Address Type · 비트 값' },
        ]
  if (mode === 'path') {
    if (tab === 'ODS Field') return pathFields.filter((field) => field.key.startsWith('odsField'))
    if (tab === 'Main') return [...pathFields.filter((field) => mainPath.has(field.key)), bayField]
    return pathFields.filter(
      (field) => !mainPath.has(field.key) && !field.key.startsWith('odsField'),
    )
  }
  if (tab === 'Bay') return [bayField]
  if (tab === 'Shape')
    return [
      { key: 'offsetX', label: 'X Offset mm', additive: true },
      { key: 'offsetY', label: 'Y Offset mm', additive: true },
      { key: 'width', label: 'Port Width mm', additive: true },
      { key: 'height', label: 'Port Height mm', additive: true },
      { key: 'strokeColor', label: 'Pen Color', kind: 'color' },
      { key: 'fillColor', label: 'Brush Color', kind: 'color' },
      { key: 'fontColor', label: 'Font Color', kind: 'color' },
      { key: 'fontSize', label: 'Font Height' },
      { key: 'nameDistance', label: 'Text Offset' },
      { key: 'namePosition', label: 'Text Position · 0–4' },
      { key: 'nameDirection', label: 'Text Direction · 0–1' },
      ...portSettings.filter((field) => field.key === 'name_align'),
    ]
  if (tab === 'Main')
    return [
      { key: 'name', label: 'Caption', kind: 'text' },
      { key: 'floor', label: 'Floor' },
      ...portSettings.filter((field) => mainPort.has(field.key) || field.kind === 'flag'),
    ]
  return portSettings.filter((field) => {
    if (field.kind === 'flag' || field.key === 'name_align') return false
    if (portSetting === 'Height') return field.key.startsWith('lu_height')
    if (portSetting === 'Depth') return field.key.startsWith('lu_depth')
    const command = /_cmd_limit$|_delay_sec$|^lu_position/.test(field.key)
    if (portSetting === 'CMD') return command
    return !command && !mainPort.has(field.key) && !/^lu_(height|depth)/.test(field.key)
  })
}
/** 텍스트와 원본 수치의 유효 범위를 검사한 입력값 반환 */
export const fieldValue = (field: Field, raw: string | number | null | undefined) => {
  if (raw === undefined || raw === null) throw new Error('적용할 값을 입력하세요.')
  if (field.kind === 'text') return String(raw)
  if (field.kind === 'color') {
    if (!/^#[0-9a-f]{6}$/i.test(String(raw))) throw new Error('색상 값을 확인하세요.')
    return legacyColor(Number.parseInt(String(raw).slice(1), 16))
  }
  if (String(raw).trim() === '' || !Number.isSafeInteger(Number(raw)))
    throw new Error('정수 값을 입력하세요.')
  const number = Number(raw)
  if (
    (field.kind === 'flag' || ['direction', 'nameDirection'].includes(field.key)) &&
    ![0, 1].includes(number)
  )
    throw new Error('0 또는 1을 입력하세요.')
  if (field.key === 'drivingType' && (number < 1 || number > 9))
    throw new Error('주행 타입 범위는 1–9입니다.')
  if (field.key === 'vehicleDegree' && (number < 0 || number >= 360000))
    throw new Error('차량 각도 범위는 0–359999입니다.')
  if (
    (field.key.startsWith('odsField') || field.key === 'controlSpeed') &&
    (number < 0 || number > 255)
  )
    throw new Error('설정 범위는 0–255입니다.')
  return number
}

interface SelectionPatch {
  mode: Mode
  keys: Set<string>
  field: Field
  action: FieldAction
  side: Side
  value: string | number
}
/**
 * 선택한 식별자와 방향에 해당하는 속성만 트랜잭션 사본에 반영
 * @param map 편집 이력이 관리하는 작업용 사본
 * @param patch 필드와 검증된 값 및 대상 식별자
 */
export const patchSelection = (
  map: MapDocument,
  { mode, keys, field, action, side, value }: SelectionPatch,
) => {
  const append = action === 'add'
  const bayIds =
    field.key === 'bays'
      ? String(value)
          .split(',')
          .map((part) => part.trim())
          .filter(Boolean)
          .map(Number)
      : []
  if (bayIds.some((id) => !Number.isSafeInteger(id) || id < 1))
    throw new Error('Bay 번호를 확인하세요.')
  if (mode === 'path' && field.key === 'bays' && side !== 'all')
    throw new Error('경로 Bay는 연결 전체에 적용됩니다. 적용 방향을 ALL로 지정하세요.')
  /** 선택한 Bay를 기존 목록과 교체하거나 추가 및 제거하는 집합 편집 */
  const editBays = (current: number[] = []) =>
    action === 'remove'
      ? current.filter((id) => !bayIds.includes(id))
      : [...new Set([...(append ? current : []), ...bayIds])]
  if (
    mode === 'path' &&
    field.key !== 'bays' &&
    side === 'backward' &&
    !map.edges.some((edge) => keys.has(edge.id) && edge.direction === 1)
  )
    throw new Error('선택된 경로에 OPPOSITE 방향이 없습니다.')

  if (mode === 'node') {
    for (const node of map.nodes)
      if (keys.has(String(node.id)) && field.key !== 'drivingType')
        Object.assign(node, { [field.key]: field.kind === 'flag' ? Boolean(value) : value })
    if (field.key === 'direction' || field.key === 'drivingType')
      for (const edge of map.edges)
        if (keys.has(String(edge.from))) Object.assign(edge, { [field.key]: value })
    return
  }
  if (mode === 'path') {
    for (const edge of map.edges)
      if (keys.has(edge.id)) {
        if (field.key === 'bays') {
          edge.bays = editBays(edge.bays)
          continue
        }
        const controls = (edge.controls ??= {})
        for (const direction of ['forward', 'backward'] as const) {
          if (
            (side !== 'all' && side !== direction) ||
            (direction === 'backward' && edge.direction !== 1)
          )
            continue
          const changes = (controls[direction] ??= {})
          changes[field.key] = Number(value)
          if (field.key === 'vehicleDegree') changes.manualDegree = 1
        }
      }
    return
  }
  const anchors = new Map(map.nodes.map((node) => [node.id, node]))
  for (const port of map.ports)
    if (keys.has(port.id)) {
      if (field.key === 'offsetX' || field.key === 'offsetY') {
        const axis = field.key === 'offsetX' ? 'x' : 'y'
        const anchor = anchors.get(port.nodeId)
        if (!anchor) throw new Error('포트의 연결 노드를 찾을 수 없습니다.')
        port[axis] = (append ? port[axis] : anchor[axis]) + Number(value)
      } else if (field.key === 'width' || field.key === 'height') {
        port[field.key] = (append ? (port[field.key] ?? 0) : 0) + Number(value)
      } else if (field.key === 'bays') port.bays = editBays(port.bays)
      else if (portSettings.some((item) => item.key === field.key))
        (port.settings ??= {})[field.key] = value
      else Object.assign(port, { [field.key]: value })
    }
}
/** 방향별 제어와 연결 노드 기준 오프셋을 포함한 서로 다른 값 판정 */
export const hasMixedValues = (
  map: MapDocument,
  mode: Mode,
  keys: Set<string>,
  side: Side,
  key: string,
) => {
  const values = new Set<unknown>()
  /** 선택 항목의 편집 필드 수집 */
  const collect = (item: object | undefined) =>
    values.add(item ? Object.getOwnPropertyDescriptor(item, key)?.value : undefined)
  if (mode === 'node') {
    if (key === 'drivingType' || key === 'direction') {
      for (const edge of map.edges) if (keys.has(String(edge.from))) collect(edge)
    }
    if (key !== 'drivingType')
      for (const node of map.nodes) if (keys.has(String(node.id))) collect(node)
  } else if (mode === 'path') {
    for (const edge of map.edges)
      if (keys.has(edge.id)) {
        if (key === 'bays') values.add(edge.bays?.join(','))
        else {
          if (side !== 'backward') collect(edge.controls?.forward)
          if (side !== 'forward' && edge.direction === 1) collect(edge.controls?.backward)
        }
      }
  } else {
    const axis = key === 'offsetX' ? 'x' : key === 'offsetY' ? 'y' : null
    const anchors = axis ? new Map(map.nodes.map((n) => [n.id, n[axis]])) : undefined
    const setting = portSettings.some((f) => f.key === key)
    for (const port of map.ports)
      if (keys.has(port.id)) {
        if (axis) values.add(port[axis] - (anchors?.get(port.nodeId) ?? 0))
        else if (key === 'bays') values.add(port.bays?.join(','))
        else collect(setting ? port.settings : port)
      }
  }
  return values.size > 1
}
