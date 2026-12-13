/**
 * 파일명: mapCopy.ts
 * 설명: 선택 노드와 내부 연결 및 포트를 원본 MGS 클립보드 형식으로 교환
 * 작성자: 이희원
 * 작성일자: 2026-12-13
 */
import {
  emptyDocument,
  MAX_FILE_BYTES,
  MAX_NODES,
  MAX_PORTS,
  type MapDocument,
} from '@/entities/map/model/map.ts'
import { remapLegacyRecords } from '@/entities/map/model/remapLegacy.ts'
import { serializeLegacy } from '@/entities/map/model/legacyWriter.ts'
import { previewLegacy } from '@/entities/map/model/legacy.ts'
import { renumberMap } from './operations.ts'
import { nativeInteger } from './contextFiles.ts'
import { PORT_RESERVATIONS } from '@/entities/map/model/portSettings.ts'

/** 선택 범위 외의 연결을 제외하고 선택한 노드에 상대 번호를 부여한 탭 구분 자료 반환 */
export const copyMapSelection = (map: MapDocument, selection: number[]) => {
  const ids = new Set(selection)
  if (!ids.size || map.units !== 'mm') throw Error('mm 지도에서 복사할 노드를 선택하세요.')
  const part = emptyDocument()
  part.nodes = map.nodes.filter((n) => ids.has(n.id)).sort((a, b) => a.id - b.id)
  if (part.nodes.length !== ids.size) throw Error('선택한 노드를 다시 확인하세요.')
  part.edges = map.edges.filter((e) => ids.has(e.from) && ids.has(e.to))
  if (
    part.edges.some(
      (edge) =>
        edge.realConnection !== undefined &&
        edge.realConnection > 0 &&
        !ids.has(edge.realConnection),
    )
  )
    throw Error('곡선의 실제 연결 노드까지 선택하세요.')
  part.ports = map.ports.filter((p) => ids.has(p.nodeId))
  const { content } = serializeLegacy(renumberMap(part).map)
  const [, header, ...rows] = remapLegacyRecords(content, (id) => (id > 0 ? id - 1 : id))
    .replace(/[\r\n]+$/, '')
    .split(/\r?\n/)
  const fields = header.split('\t')
  return [[fields[0], fields[3], part.nodes[0].id, fields[2]].join('\t'), ...rows].join('\n')
}

/** 원본 클립보드의 개수와 상대 참조를 검증하고 JMAPX 파서로 해석 */
export const readMapSelection = (text: string) => {
  if (new TextEncoder().encode(text).length > MAX_FILE_BYTES)
    throw Error('복사 자료가 너무 큽니다.')
  const [head, ...rows] = text.replace(/[\r\n]+$/, '').split(/\r?\n/)
  const counts = head.split('\t').map(nativeInteger)
  const [n, p, min, ports] = counts
  if (
    counts.length !== 4 ||
    min < 1 ||
    n < 1 ||
    n > MAX_NODES * 10 ||
    p < 1 ||
    p > MAX_NODES ||
    ports < 0 ||
    ports > MAX_PORTS ||
    rows.length !== n + p + ports
  )
    throw Error('MGS에서 복사한 노드와 경로 및 포트 자료를 확인하세요.')
  const header = [n, 0, ports, p, 1, 0, 0, 0, ''].join('\t')
  const content = remapLegacyRecords(['Ver.25', header, ...rows, ''].join('\n'), (id) =>
    id >= 0 ? id + 1 : id,
  )
  const map = previewLegacy(content, 'Map Copy')
  if (map.nodes.length !== p || map.nodes.some((node) => node.id < 1 || node.id > p))
    throw Error('복사한 노드와 경로의 번호가 일치하지 않습니다.')
  return map
}

/** 포트 ID 충돌을 검사하고 새 로컬 번호와 UID 및 사용 가능한 Real ID로 편집 사본에 병합 */
export const pasteMapSelection = (
  map: MapDocument,
  clip: MapDocument,
  dx: number,
  dy: number,
  prefix: string,
  lastPortUid = 0,
) => {
  if (map.units !== 'mm' || !Number.isSafeInteger(dx) || !Number.isSafeInteger(dy))
    throw Error('이동량을 정수 mm로 입력하세요.')
  const offset = Math.max(0, ...map.nodes.map((n) => n.id))
  const realIds = new Set(map.nodes.map((n) => n.realId ?? n.id))
  const portIds = new Set(map.ports.map((p) => p.id))
  const edgeIds = new Set(map.edges.map((edge) => edge.id))
  const uidMap = new Map<number, number>()
  let uid = Math.max(0, ...map.nodes.map((n) => n.uid ?? n.id))
  let portUid = Math.max(lastPortUid, ...map.ports.map((p) => p.uid ?? 0))
  // 포트 참조가 목록 뒤를 가리키는 경우도 같은 복사본 안에서 연결
  const remappedPorts = new Map<number, number>()
  const parents = new Set(clip.ports.map((port) => port.id))
  for (const port of clip.ports) {
    if (!port.uid || port.uid < 0 || remappedPorts.has(port.uid))
      throw Error('복사할 포트 UID의 누락 또는 중복을 확인하세요.')
    remappedPorts.set(port.uid, ++portUid)
  }
  let real = 1
  const added: number[] = []
  for (const node of clip.nodes) {
    const id = node.id + offset
    const copy = { ...node, id, name: 'N' + id, x: node.x + dx, y: node.y + dy, uid: ++uid }
    if (!node.virtual && !node.curve) {
      while (realIds.has(real)) real++
      copy.realId = real++
    } else copy.realId = -1
    uidMap.set(node.uid ?? node.id, uid)
    map.nodes.push(copy)
    added.push(id)
  }
  for (const edge of clip.edges) {
    const from = edge.from + offset
    const to = edge.to + offset
    let id = from + '-' + to
    while (edgeIds.has(id)) id += '-copy'
    edgeIds.add(id)
    const target = edge.realConnection
    map.edges.push({
      ...edge,
      id,
      from,
      to,
      realConnection: target && target > 0 ? target + offset : target,
    })
  }
  for (const port of clip.ports) {
    const id = prefix + port.id
    if (portIds.has(id)) throw Error('중복 포트 ID입니다. 접두어를 입력하세요. ' + id)
    portIds.add(id)
    const copy = {
      ...port,
      id,
      nodeId: port.nodeId + offset,
      uid: port.uid === undefined ? undefined : remappedPorts.get(port.uid),
      x: port.x + dx,
      y: port.y + dy,
    }
    delete copy.anchorIssue
    if (port.reservations) {
      copy.reservations = {}
      for (const { key } of PORT_RESERVATIONS) {
        const references = port.reservations[key]
        if (!references) continue
        copy.reservations[key] = references.map((value) => {
          const replacement = remappedPorts.get(value)
          if (!replacement) throw Error('예약 대상 포트도 함께 선택하세요. UID ' + value)
          return replacement
        })
      }
    }
    if (port.settings) {
      copy.settings = { ...port.settings }
      const parent = String(port.settings.id_port_parent ?? '').trim()
      if (parent === '0' && !parents.has(parent)) copy.settings.id_port_parent = ''
      else if (parent && parent !== '(null)') {
        if (!parents.has(parent)) throw Error('부모 포트도 함께 선택하세요. ' + parent)
        copy.settings.id_port_parent = prefix + parent
      }
      for (const [key, value] of Object.entries(copy.settings)) {
        if (/^standby_node_uid\d+$/.test(key) && typeof value === 'number' && value > 0)
          copy.settings[key] = uidMap.get(value) ?? -1
      }
    }
    map.ports.push(copy)
  }
  return added
}
