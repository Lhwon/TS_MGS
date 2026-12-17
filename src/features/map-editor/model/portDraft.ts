/**
 * 파일명: portDraft.ts
 * 설명: 포트와 그룹의 저장 전 편집 사본, 식별자 참조 및 배열 생성 처리
 * 작성자: 이희원
 * 작성일자: 2026-12-16
 */
import { toRaw } from 'vue'
import { createMapPort, createPortGroup, syncPortGroup } from '@/entities/map/model/editing.ts'
import type { MapDocument, MapPort, MapPortGroup } from '@/entities/map/model/map.ts'
import { PORT_SETTINGS, PORT_TAIL_FLAGS } from '@/entities/map/model/portSettings.ts'

export interface PortTarget {
  group: boolean
  nodeId: number
  id?: string
  parentGroup?: string
}

export interface PortArray {
  columns: number
  rows: number
  dx: number
  dy: number
  prefix: string
}

/** 원본 지도에서 삭제된 포트의 마지막 UID까지 포함한 다음 번호 반환 */
export const nextPortUid = (map: MapDocument, content?: string) =>
  map.ports.reduce(
    (max, port) => Math.max(max, port.uid ?? 0),
    Number(content?.split(/\r?\n/, 2)[1]?.split('\t')[7]) || 0,
  ) + 1

/** 원본 편집기의 로컬 시각 기반 신규 식별자 생성 */
const newId = () => {
  const now = new Date()
  return new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().replace(/\D/g, '')
}

/** 저장 전 원본과 공유되지 않는 편집 데이터 구성 */
export const portDraft = (
  map: MapDocument,
  target: PortTarget,
  uid: number,
): MapPort | MapPortGroup => {
  const node = map.nodes.find((item) => item.id === target.nodeId)
  if (!node) throw new Error('포트를 연결할 노드를 확인하세요.')
  if (target.id !== undefined) {
    const original = (target.group ? map.portGroups : map.ports)?.find(
      (item) => item.id === target.id,
    )
    if (!original) throw new Error('편집 대상이 지도에 없습니다.')
    return structuredClone(toRaw(original))
  }
  const shape = {
    width: 1375,
    height: 1375,
    strokeColor: 0xa9a9a9,
    fillColor: 0xffffff,
    fontColor: 0xa9a9a9,
    nameDistance: 1500,
    fontSize: 15,
    namePosition: 0,
    nameDirection: 0,
  }
  if (target.group) return { ...createPortGroup(map, node.id), ...shape, id: newId(), nameAlign: 0 }
  const parent = map.portGroups?.find((item) => item.id === target.parentGroup)
  const settings: NonNullable<MapPort['settings']> = {}
  for (const field of PORT_SETTINGS) {
    if (field.kind !== 'text') settings[field.key] = 0
  }
  for (const field of PORT_TAIL_FLAGS) settings[field.key] = 0
  Object.assign(settings, {
    handshaking: 1,
    ready_port_vhl_num: -1,
    limit_ports_idx: -1,
    ucs_setting_idx: -1,
    lu_position0: -1,
    lu_position1: -1,
    lu_position2: -1,
    lu_position3: -1,
  })
  let id = newId()
  if (parent) {
    let ordinal = parent.portIds.length + 1
    do {
      id = parent.id + '_' + ordinal++
    } while (map.ports.some((item) => item.id === id))
  }
  return createMapPort(id, {
    ...shape,
    uid,
    nodeId: node.id,
    x: node.x,
    y: node.y,
    floor: 1,
    settings,
  })
}

/** 신규 ID 중복과 그룹 참조를 검증한 후 트랜잭션 사본에 반영 */
export const savePortDraft = (
  map: MapDocument,
  target: PortTarget,
  draft: MapPort | MapPortGroup,
) => {
  if (target.id !== draft.id && !/^[a-zA-Z0-9_.]+$/.test(draft.id))
    throw new Error('ID는 영문, 숫자, 밑줄, 마침표로 입력하세요.')
  const items = 'portIds' in draft ? (map.portGroups ?? []) : map.ports
  if (items.some((item) => item.id === draft.id && draft.id !== target.id))
    throw new Error('이미 사용 중인 ID입니다.')
  const index = items.findIndex((item) => item.id === target.id)
  if (target.id !== undefined && index < 0) throw new Error('편집 대상이 삭제되었습니다.')
  if ('portIds' in draft) {
    syncPortGroup(map, draft, {})
    map.portGroups ??= []
    if (index < 0) map.portGroups.push(draft)
    else map.portGroups[index] = draft
    return
  }
  if (index < 0) {
    map.ports.push(draft)
    if (target.parentGroup) {
      const parent = map.portGroups?.find((group) => group.id === target.parentGroup)
      if (!parent) throw new Error('소속 그룹을 찾을 수 없습니다.')
      parent.portIds.push(draft.id)
    }
  } else {
    map.ports[index] = draft
    if (target.id === draft.id) return
    for (const group of map.portGroups ?? [])
      group.portIds = group.portIds.map((id) => (id === target.id ? draft.id : id))
    for (const port of map.ports)
      if (port.settings && port.settings.id_port_parent === target.id)
        port.settings.id_port_parent = draft.id
  }
}

/** 배열 전체에 대응하는 기준 노드를 먼저 확인하고 포트별 고유 번호 부여 */
export const makePortArray = (
  map: MapDocument,
  port: MapPort,
  grid: PortArray,
  firstUid: number,
) => {
  const { columns, rows, dx, dy, prefix } = grid
  if (
    ![columns, rows, dx, dy].every((n) => Number.isSafeInteger(n) && n > 0) ||
    columns * rows > map.nodes.length
  )
    throw new Error('배열 간격과 개수 및 지도 노드 수를 확인하세요.')
  const origin = map.nodes.find((node) => node.id === port.nodeId)
  if (!origin) throw new Error('기준 노드가 없습니다.')
  const ids = new Set(map.ports.map((item) => item.id))
  const buckets = new Map<string, typeof map.nodes>()
  for (const node of map.nodes) {
    const key = Math.round((node.x - origin.x) / dx) + ',' + Math.round((origin.y - node.y) / dy)
    const bucket = buckets.get(key) ?? []
    bucket.push(node)
    buckets.set(key, bucket)
  }
  let uid = firstUid
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < columns; col++) {
      const matches = buckets
        .get(col + ',' + row)
        ?.filter(
          (node) =>
            Math.abs(node.x - origin.x - col * dx) < 100 &&
            Math.abs(node.y - origin.y + row * dy) < 100,
        )
      if (matches?.length !== 1)
        throw new Error(`${row + 1}행 ${col + 1}열의 기준 노드를 하나로 식별할 수 없습니다.`)
      const node = matches[0]
      const id = prefix + String(node.realId ?? node.id).padStart(8, '0')
      if (ids.has(id)) throw new Error('중복 포트 ID · ' + id)
      ids.add(id)
      map.ports.push({
        ...structuredClone(port),
        id,
        uid: uid++,
        nodeId: node.id,
        x: node.x + port.x - origin.x,
        y: node.y + port.y - origin.y,
      })
    }
  }
}
