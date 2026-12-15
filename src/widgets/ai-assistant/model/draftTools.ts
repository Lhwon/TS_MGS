/**
 * 파일명: draftTools.ts
 * 설명: 도면 좌표와 대상 ID를 검증하고 화면의 지도 작도 명령으로 전달
 * 작성자: 이희원
 * 작성일자: 2026-12-13
 */
import type { useEditor } from '@/features/map-editor/model/editor.ts'
import type { MapDocument } from '@/entities/map/model/map.ts'

/**
 * 모델이 선택한 좌표와 순서를 기존 일괄 편집 명령으로 변환
 * @param map 좌표 단위와 노드 번호를 확인할 원본 지도
 * @param args 연결할 점, 폐합 여부 및 방향
 * @returns 단일 트랜잭션에 전달할 노드와 경로 목록
 * @throws 단위 불일치, 중복 지점 또는 불완전한 연결 조건
 */
export const pathEdits = (map: MapDocument, args: Record<string, unknown>) => {
  const { points, unit, closed, direction } = args
  if (unit !== map.units) throw Error(`좌표 단위가 현재 지도(${map.units})와 다릅니다.`)
  if (
    typeof closed !== 'boolean' ||
    (direction !== 0 && direction !== 1) ||
    Object.keys(args).some(
      (k) => !['operation', 'points', 'unit', 'closed', 'direction'].includes(k),
    )
  )
    throw Error('연속 경로의 폐합 여부와 방향 및 입력 항목을 확인하세요.')
  if (!Array.isArray(points) || points.length < (closed ? 3 : 2) || points.length > 100)
    throw Error('경로는 두 점 이상, 폐루프는 세 점 이상이며 최대 100점입니다.')
  // 기존 노드와 겹치는 위치에 분리된 새 노드가 생기지 않도록 명시적인 참조 방식으로 재계획 유도
  const occupied = new Set(map.nodes.map((n) => [n.x, n.y].join(',')))
  let nextId = map.nodes.reduce((max, n) => Math.max(max, n.id), 0)
  const nodes = points.map((point: unknown) => {
    if (
      !point ||
      typeof point !== 'object' ||
      !('x' in point) ||
      !('y' in point) ||
      Object.keys(point).length !== 2 ||
      typeof point.x !== 'number' ||
      typeof point.y !== 'number' ||
      !Number.isFinite(point.x) ||
      !Number.isFinite(point.y)
    )
      throw Error('경로의 각 점에 유효한 x, y 좌표가 필요합니다.')
    const key = [point.x, point.y].join(',')
    if (occupied.has(key))
      throw Error('중복 좌표입니다. 기존 노드는 ID로 연결하고 폐합할 때 시작점을 반복하지 마세요.')
    occupied.add(key)
    return {
      entity: 'node',
      operation: 'create',
      id: String(++nextId),
      value: { x: point.x, y: point.y },
    }
  })
  const edges = nodes.slice(0, closed ? nodes.length : -1).map(({ id }, i) => ({
    entity: 'edge',
    operation: 'create',
    value: { from: Number(id), to: Number(nodes[(i + 1) % nodes.length].id), direction },
  }))
  return [...nodes, ...edges]
}

// 일반 편집 도구에서 직접 수정할 수 있는 값. 내부 연결과 관제 제어값은 전용 명령에서 검증
const numericFields = new Set([
  'x',
  'y',
  'from',
  'to',
  'nodeId',
  'direction',
  'width',
  'height',
  'x1',
  'y1',
  'x2',
  'y2',
  'type',
  'strokeColor',
  'fillColor',
  'fontColor',
])
const textFields = new Set(['text', 'name'])

/**
 * 일반 편집기의 확장 속성으로 도구 계약을 우회하는 입력 차단
 * @param operations 한 트랜잭션에서 처리할 편집 목록
 * @throws 노출되지 않은 속성이나 자료형이 전달된 경우
 */
export const validateEditFields = (operations: unknown) => {
  if (!Array.isArray(operations) || !operations.length || operations.length > 200)
    throw new Error('지도 편집 명령은 한 번에 1~200개까지 지정하세요.')
  for (const operation of operations) {
    if (!operation || typeof operation !== 'object' || Array.isArray(operation))
      throw new Error('지도 편집 명령을 확인하세요.')
    if (operation.operation === 'delete' && operation.value === undefined) continue
    const value: unknown = operation.value
    if (!value || typeof value !== 'object' || Array.isArray(value))
      throw new Error('객체 속성을 확인하세요.')
    for (const [key, input] of Object.entries(value)) {
      if (numericFields.has(key) && typeof input === 'number' && Number.isFinite(input)) continue
      if (textFields.has(key) && typeof input === 'string') continue
      throw new Error(
        '일반 편집 속성이나 자료형을 확인하세요. 추가 속성은 map.fields에서 조회하세요. ' + key,
      )
    }
  }
}

/**
 * 지도 편집기의 현재 옵션으로 한 번의 작도를 수행하고 실제 변경점 반환
 * @param editor 활성 지도 편집기
 * @param args 모델이 선택한 작업과 대상
 * @returns 보정 좌표 미리보기 또는 변경한 노드와 경로
 * @throws 조작에 필요한 좌표와 참조가 불명확하거나 편집이 거부된 경우
 */
export const executeDraft = (
  editor: ReturnType<typeof useEditor>,
  args: Record<string, unknown>,
) => {
  const before = editor.document
  const nodes = new Map(before.nodes.map((node) => [node.id, node]))
  /** 현재 지도에 존재하는 노드 확인 */
  const target = (value: unknown) => {
    const node = typeof value === 'number' ? nodes.get(value) : undefined
    if (!node) throw new Error('작도 대상 노드 번호를 확인하세요.')
    return node
  }
  /** 숫자 변환에 따른 빈 좌표의 원점 적용 방지 */
  const coordinate = (value: unknown) => {
    if (typeof value !== 'number' || !Number.isFinite(value))
      throw new Error('작도 좌표가 필요합니다.')
    return value
  }

  if (args.preview !== undefined && (typeof args.preview !== 'boolean' || args.operation !== 'add'))
    throw new Error('미리보기는 노드 추가 좌표에만 지원합니다.')
  if (!args.preview) editor.requireEditable()

  switch (args.operation) {
    case 'add': {
      const x = coordinate(args.x)
      const y = coordinate(args.y)
      const connection = args.connection === undefined ? null : target(args.connection).id
      const direction = args.direction
      if (direction !== undefined && direction !== 0 && direction !== 1)
        throw new Error('노드 주행 방향은 단방향 또는 양방향으로 지정하세요.')
      if (args.preview) {
        const { point, curve } = editor.previewNode(x, y, connection)
        return {
          preview: true,
          direction: direction ?? (curve ? editor.curveOptions.direction : 0),
          point,
          radius: curve?.radius,
          angle: curve?.angle,
          units: before.units,
        }
      }
      editor.addNode(
        x,
        y,
        connection,
        connection,
        direction === undefined ? undefined : { exact: false, direction },
      )
      break
    }
    case 'connect':
    case 'fit': {
      const from = target(args.from).id
      const to = target(args.to).id
      if (from === to) throw new Error('서로 다른 연결 노드를 지정하세요.')
      if (args.operation === 'connect') editor.connect(from, to)
      else {
        if (typeof args.moveCurrent !== 'boolean') throw new Error('이동할 기준점을 지정하세요.')
        editor.fitAndConnect(
          to,
          from,
          { x: coordinate(args.x), y: coordinate(args.y) },
          args.moveCurrent,
          true,
        )
      }
      break
    }
    case 'insert': {
      const offsets = args.offsets
      if (
        typeof args.edgeId !== 'string' ||
        !Array.isArray(offsets) ||
        !offsets.length ||
        offsets.length > 200
      )
        throw new Error('분할할 경로와 삽입 거리를 확인하세요.')
      editor.insertPathNodes(args.edgeId, target(args.startId).id, offsets.map(coordinate))
      break
    }
    case 'align': {
      const anchor = target(args.anchor)
      const axis = args.axis
      if (
        (axis !== 'x' && axis !== 'y') ||
        !Array.isArray(args.nodeIds) ||
        !args.nodeIds.length ||
        args.nodeIds.length > 200 ||
        new Set(args.nodeIds).size !== args.nodeIds.length
      )
        throw new Error('정렬할 축과 노드 목록을 확인하세요.')
      editor.alignNodes(
        args.nodeIds.map((value) => target(value).id),
        axis,
        anchor[axis],
      )
      break
    }
    default:
      throw new Error('지원하지 않는 작도 작업입니다.')
  }

  const after = editor.document
  if (after === before) return { status: 'noop', message: '작도 결과에 변경이 없습니다.' }
  const edges = new Map(before.edges.map((edge) => [edge.id, edge]))
  const moved = after.nodes.filter((node) => {
    const previous = nodes.get(node.id)
    return !previous || previous.x !== node.x || previous.y !== node.y
  })
  const changed = after.edges.filter((edge) => {
    const previous = edges.get(edge.id)
    return (
      !previous ||
      previous.from !== edge.from ||
      previous.to !== edge.to ||
      previous.distance !== edge.distance
    )
  })
  return {
    units: after.units,
    nodes: moved.slice(0, 40),
    edges: changed.slice(0, 40),
    nodeCount: moved.length,
    edgeCount: changed.length,
    truncated: moved.length > 40 || changed.length > 40,
  }
}
