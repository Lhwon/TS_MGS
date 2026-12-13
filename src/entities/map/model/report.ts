/**
 * 파일명: report.ts
 * 설명: 보고 자료 구성
 * 작성자: hwlee
 * 작성일자: 2026-12-02
 */
import { parseDocument, type MapDocument } from '@/entities/map/model/map.ts'

/** 지도 노드 식별자의 누락 구간 계산 */
export const nodeIdGaps = (map: MapDocument) => {
  const ids = map.nodes.map((node) => node.id).sort((a, b) => a - b)
  return ids.flatMap((id, index) => {
    const start = (ids[index - 1] ?? 0) + 1
    return start < id ? [{ start, end: id - 1 }] : []
  })
}

/** 보고서와 지도 포커스가 공유하는 검증 대상 반환 */
export const mapIssues = (map: MapDocument) => {
  const positions = new Set<string>()

  const duplicatePositions = map.nodes.filter(({ x, y }) => {
    const key = `${x},${y}`
    const repeated = positions.has(key)
    positions.add(key)
    return repeated
  })

  const linked = new Set(map.edges.flatMap((edge) => [edge.from, edge.to]))
  const isolated = map.nodes.filter((node) => !linked.has(node.id))
  const noRealId = map.nodes.filter(
    (node) => !node.virtual && !node.curve && (node.realId ?? -1) < 0,
  )
  const pathDirections = new Set<string>()
  const repeatedPaths = map.edges.filter((edge) => {
    const key = `${edge.from}:${edge.to}`
    const reverse = `${edge.to}:${edge.from}`
    const repeated =
      pathDirections.has(key) || ((edge.direction ?? 1) === 1 && pathDirections.has(reverse))
    pathDirections.add(key)
    if ((edge.direction ?? 1) === 1) pathDirections.add(reverse)
    return repeated
  })

  return { duplicatePositions, isolated, noRealId, repeatedPaths }
}

/** 지도 무결성 검증과 원본 형식의 작업 통계 생성 */
export const buildMapReport = (
  map: MapDocument,
  sourceName: string,
  selectionCount: number,
  title: string,
) => {
  parseDocument(JSON.stringify(map))

  if (title === 'Check Illegal Node') {
    const gaps = nodeIdGaps(map).map(({ start, end }) =>
      start === end ? String(start) : `${start}–${end}`,
    )

    return gaps.length ? 'Blank Node ID\n' + gaps.join(', ') : 'Blank Node ID · None'
  }

  const { duplicatePositions, isolated, noRealId, repeatedPaths } = mapIssues(map)
  const nodeDetails = [
    `Duplicate Position : ${duplicatePositions.map((node) => node.id).join(', ') || 'None'}`,
    `Unconnected Node : ${isolated.map((node) => node.id).join(', ') || 'None'}`,
    `Missing Real ID : ${noRealId.map((node) => node.id).join(', ') || 'None'}`,
  ]

  const pathDetails = [
    `Duplicate Direction : ${repeatedPaths.map((edge) => `N${edge.from} → N${edge.to}`).join(', ') || 'None'}`,
  ]

  return [
    `Map : ${sourceName}`,
    `Version : ${map.legacy?.version ?? 25}`,
    `Node : ${map.nodes.length}`,
    `Path : ${map.edges.length}`,
    `Port : ${map.ports.length}`,
    `Shape : ${map.shapes?.length ?? 0}`,
    `Port Group : ${map.portGroups?.length ?? 0}`,
    `Selected Node : ${selectionCount}`,
    ...(title === 'Verify Path'
      ? pathDetails
      : title === 'Verify Node'
        ? nodeDetails
        : [...nodeDetails, ...pathDetails]),
  ].join('\n')
}
