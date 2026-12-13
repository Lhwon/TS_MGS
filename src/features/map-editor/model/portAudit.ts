/**
 * 파일명: portAudit.ts
 * 설명: 원본 불법 포트 검사 기준과 현재 맵의 포트 및 노드 참조 진단
 * 작성자: 이희원
 * 작성일자: 2026-11-18
 */
import { PORT_RESERVATIONS } from '@/entities/map/model/portSettings.ts'
import type { MapDocument, MapNode } from '@/entities/map/model/map.ts'

/** 부모 포트와 대기 노드 및 예약 포트의 누락 참조를 조회하는 진단 */
export const auditPortReferences = (map: MapDocument, portId?: string) => {
  const portIds = new Set(map.ports.map((port) => port.id))
  if (portId && !portIds.has(portId)) throw new Error('검사할 Port ID를 확인하세요.')
  const portUids = new Set(
    map.ports.map((port) => port.uid).filter((uid) => uid !== undefined && uid >= 0),
  )
  const nodeUids = new Set(
    map.nodes.map((node) => node.uid).filter((uid) => uid !== undefined && uid > 0),
  )
  const issues: { portId: string; nodeId: number; field: string; reference: string | number }[] = []
  let checked = 0
  for (const port of map.ports) {
    if (portId && port.id !== portId) continue
    checked++
    const parent = String(port.settings?.id_port_parent ?? '').trim()
    if (parent && parent !== '(null)' && !portIds.has(parent))
      issues.push({ portId: port.id, nodeId: port.nodeId, field: '부모 포트', reference: parent })
    for (let index = 0; index < 10; index++) {
      const uid = port.settings?.['standby_node_uid' + index]
      if (typeof uid === 'number' && uid > 0 && !nodeUids.has(uid))
        issues.push({
          portId: port.id,
          nodeId: port.nodeId,
          field: `대기 노드 UID ${index + 1}`,
          reference: uid,
        })
    }
    for (const { key, label } of PORT_RESERVATIONS) {
      const missing = new Set((port.reservations?.[key] ?? []).filter((uid) => !portUids.has(uid)))
      for (const uid of missing)
        issues.push({ portId: port.id, nodeId: port.nodeId, field: label, reference: uid })
    }
  }
  return { checked, issues }
}

/** 중복 UID를 임의의 한 노드로 연결하지 않고 복구 가능 대상에서 제외 */
const uniqueAnchors = (map: MapDocument) => {
  const anchors = new Map<number, MapNode | null>()
  for (const node of map.nodes) {
    if (node.uid !== undefined && node.uid > 0)
      anchors.set(node.uid, anchors.has(node.uid) ? null : node)
  }
  return anchors
}

/** 기존 저장 차단 항목과 원본 포트 위치 진단을 구분하여 화면 표시 자료 반환 */
export const inspectPortPositions = (map: MapDocument) => {
  const audit = auditPortReferences(map)
  const anchors = uniqueAnchors(map)
  const issues: Array<(typeof audit.issues)[number] & { canMatch?: boolean }> = [...audit.issues]
  for (const port of map.ports) {
    const anchor = port.anchorIssue
    const portId = port.id
    const nodeId = port.nodeId
    if (port.uid === -1) issues.push({ portId, nodeId, field: '포트 UID', reference: -1 })
    if (!anchor) continue
    const node = anchors.get(anchor.uid)
    if (!node) {
      issues.push({
        portId,
        nodeId,
        field: node === null ? '중복 노드 UID' : '누락 노드 UID',
        reference: anchor.uid,
      })
      continue
    }
    const mismatch = nodeId !== node.id || anchor.nodeX !== node.x || anchor.nodeY !== node.y
    issues.push({
      portId,
      nodeId,
      field: mismatch ? '연결 노드 위치' : '포트 위치',
      reference:
        'UID ' +
        anchor.uid +
        ' → N' +
        node.id +
        ' (' +
        (node.x + anchor.offsetX) +
        ', ' +
        (node.y + anchor.offsetY) +
        ')',
      canMatch: true,
    })
  }
  return { checked: audit.checked, issues }
}

/** 지정 포트 또는 전체의 원본 연결 UID와 오프셋으로 복구한 포트 수 반환 */
export const matchPortPositions = (map: MapDocument, id?: string) => {
  const anchors = uniqueAnchors(map)
  let count = 0
  for (const port of map.ports) {
    if (id !== undefined && id !== port.id) continue
    const anchor = port.anchorIssue
    if (!anchor) continue
    const node = anchors.get(anchor.uid)
    if (!node) continue
    port.nodeId = node.id
    port.x = node.x + anchor.offsetX
    port.y = node.y + anchor.offsetY
    delete port.anchorIssue
    count++
  }
  return count
}
