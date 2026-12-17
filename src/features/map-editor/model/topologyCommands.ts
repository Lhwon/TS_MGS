/**
 * 파일명: topologyCommands.ts
 * 설명: 노드 추가와 이동 및 경로 연결 편집
 * 작성자: 이희원
 * 작성일자: 2026-12-12
 */

import { MAX_NODES, type MapNode } from '@/entities/map/model/map.ts'
import {
  createMapNode,
  nextVirtualRealId,
  createMapEdge,
  patchMapNode,
  removeMapNode,
} from '@/entities/map/model/editing.ts'
import { calculateCurve, appendCurve, type CurveOptions } from '@/entities/map/model/curve.ts'
import {
  snapMapPoint,
  insertNodesOnPath,
  reconnectNeighbors,
} from '@/entities/map/model/pathEditing.ts'
import { expandCurveSelection } from '@/entities/map/model/curveSelection.ts'
import { repairPortGroups } from '@/entities/map/model/repairReferences.ts'
import type { useMapProject } from '@/features/map-editor/model/project.ts'
import type { useMapTransaction } from '@/features/map-editor/model/transaction.ts'
import type { useMapWorkspace } from '@/features/map-editor/model/workspace.ts'
import type { useMapSelection } from '@/features/map-editor/model/editorSelection.ts'

type NodeProperties = Partial<
  Pick<
    MapNode,
    | 'x'
    | 'y'
    | 'name'
    | 'realId'
    | 'direction'
    | 'virtual'
    | 'curveStart'
    | 'bayChange'
    | 'spinturnable'
    | 'noSendGoal'
    | 'noSendGoalLoaded'
    | 'dontRemoveCmd'
    | 'safetyDistance'
    | 'safetyViewDistance'
    | 'property'
    | 'addressType'
  >
>

interface NodeAddOptions {
  exact?: boolean
  direction?: number
  unitsPerPixel?: number
  drivingType?: number
  curve?: CurveOptions
  virtual?: boolean
  property?: number
  addressType?: number
}

interface NodeConnectionEdit {
  id: string
  direction?: number
  drivingType?: number
}

/**
 * 노드와 경로를 함께 변경하는 연결 편집 명령 구성
 * @param project 문서와 실행 제한
 * @param workspace 스냅과 곡선 작성 옵션
 * @param selection 변경 이후 선택할 노드
 * @param transaction 원본 채번과 검증을 공유하는 편집 진입점
 * @returns 노드 생성 및 삭제와 경로 연결 명령
 */
export const useTopologyCommands = (
  project: Pick<
    ReturnType<typeof useMapProject>['state'],
    'document' | 'message' | 'requireEditable'
  >,
  workspace: Pick<ReturnType<typeof useMapWorkspace>['state'], 'curveOptions' | 'drawingOptions'>,
  selection: Pick<ReturnType<typeof useMapSelection>['state'], 'selectedId'>,
  transaction: Pick<
    ReturnType<typeof useMapTransaction>,
    'applyDocumentChange' | 'getLegacyMaxNodeUid'
  >,
) => {
  const { document, message, requireEditable } = project
  const { curveOptions, drawingOptions } = workspace
  const { selectedId } = selection
  const { applyDocumentChange, getLegacyMaxNodeUid } = transaction
  /** 원본 직각과 축 자석 옵션을 노드 입력에 적용하는 좌표 보정 */
  const snapPoint = (x: number, y: number, anchor: number | null) =>
    snapMapPoint(document.value, { x, y }, anchor, drawingOptions).point

  /**
   * 선택 노드의 속성을 변경하고 연결 포트의 상대 위치를 유지하는 노드 편집
   *
   * @param id 조회하거나 편집할 대상의 고유 식별자
   * @param patch 기존 노드 식별자를 유지하면서 교체할 속성
   * @param connection 주행 설정을 바꿀 진출 경로와 변경값
   * @returns 실행 이력에 실제 변경을 기록했는지 여부
   */
  const updateNode = (id: number, patch: NodeProperties, connection?: NodeConnectionEdit) =>
    applyDocumentChange((map) => {
      const node = map.nodes.find((item) => item.id === id)
      if (!node) throw new Error('편집할 노드가 없습니다.')
      const realId = node.virtual && patch.virtual === false ? -1 : patch.realId
      if (patch.realId !== undefined && node.realId !== patch.realId) {
        if (node.changeable === false && node.realId !== -1)
          throw new Error('이 노드의 Real ID 변경이 잠겨 있습니다.')
        if (!Number.isSafeInteger(patch.realId) || patch.realId < -1)
          throw new Error('Real ID는 -1 이상의 정수여야 합니다.')
      }
      if (realId !== undefined && realId !== node.realId && realId >= 0) {
        if (map.nodes.some((item) => item.id !== id && item.realId === realId))
          throw new Error(`Real ID ${realId}이(가) 이미 사용 중입니다.`)
        if (node.realId !== undefined && node.realId >= 0)
          for (const offset of map.areas?.offsets ?? []) {
            if (offset.realId === node.realId) offset.realId = realId
          }
      }
      if (connection) {
        const edge = map.edges.find((item) => item.id === connection.id && item.from === id)
        if (!edge) throw new Error('선택한 연결 경로를 찾을 수 없습니다.')
        if (connection.direction !== undefined) {
          if (connection.direction !== 0 && connection.direction !== 1)
            throw new Error('Direction Num 값을 확인하세요.')
          edge.direction = connection.direction
          if (!map.edges.some((item) => item.from === id && item.id !== edge.id))
            node.direction = connection.direction
        }
        if (connection.drivingType !== undefined) {
          if (!Number.isInteger(connection.drivingType) || Math.abs(connection.drivingType) > 9)
            throw new Error('Driving Type 값을 확인하세요.')
          edge.drivingType = connection.drivingType
        }
      }
      const changes = realId === undefined ? patch : { ...patch, realId }
      if (changes.x !== undefined || changes.y !== undefined) patchMapNode(map, node, changes)
      else Object.assign(node, changes)
    })
  /**
   * 여러 노드를 연결 포트와 함께 이동하는 단일 실행 취소 단위의 편집
   * @param ids 이동할 노드 식별자 목록
   * @param dx 밀리미터 단위 가로 이동량
   * @param dy 밀리미터 단위 세로 이동량
   */
  const moveNodes = (ids: number[], dx: number, dy: number) => {
    if (!Number.isFinite(dx) || !Number.isFinite(dy)) throw new Error('이동량이 올바르지 않습니다.')
    applyDocumentChange((map) => {
      for (const id of expandCurveSelection(map, ids)) {
        const node = map.nodes.find((item) => item.id === id)
        if (!node) throw new Error(`노드를 찾을 수 없습니다: ${id}`)
        patchMapNode(map, node, { x: node.x + dx, y: node.y + dy })
      }
    })
  }
  /**
   * 직선 경로를 같은 주행 속성의 여러 구간으로 나누는 노드 삽입
   * @param edgeId 분할할 직선 경로 식별자
   * @param startId 반복 간격을 측정할 기준 노드 식별자
   * @param offsets 기준 노드에서 각 삽입 위치까지의 거리
   */
  const insertPathNodes = (edgeId: string, startId: number, offsets: number[]) => {
    requireEditable()
    let inserted: number | null = null
    applyDocumentChange((map) => {
      inserted = insertNodesOnPath(map, edgeId, startId, offsets)
    })
    selectedId.value = inserted
    message.value = `노드 ${offsets.length}개 삽입 완료`
  }
  /**
   * 우클릭에서 생성할 경로의 끝점을 기준으로 기존 노드를 맞춘 뒤 경로를 연결하는 편집
   * @param current 작업 시작점으로 선택한 노드
   * @param target 우클릭한 대상 노드
   * @param point 명시한 맞춤 좌표 또는 작도 포인터 위치
   * @param pointer 포인터의 직각 보정과 곡선 판별을 적용할지 여부
   * @param moveCurrent 현재 노드를 이동하는 옵션
   */
  const fitAndConnect = (
    current: number,
    target: number,
    point: { x: number; y: number },
    moveCurrent: boolean,
    pointer = false,
  ) => {
    requireEditable()
    const start = document.value.nodes.find((node) => node.id === current)
    const end = document.value.nodes.find((node) => node.id === target)
    if (
      !start ||
      !end ||
      start.id === end.id ||
      start.curve ||
      end.curve ||
      start.virtual ||
      end.virtual
    )
      throw new Error('서로 다른 일반 노드 두 개를 선택하세요.')
    if (
      document.value.edges.some(
        (edge) =>
          (edge.from === target && edge.to === current) ||
          (edge.from === current && edge.to === target && edge.direction === 1),
      )
    )
      throw new Error('이미 연결된 경로입니다.')
    // 확정된 맞춤 좌표에 자석을 다시 적용하면 이동 대상의 원래 위치로 복귀
    if (![point.x, point.y].every(Number.isFinite)) throw new Error('맞춤 좌표를 확인하세요.')
    const placement = pointer ? resolveNodePlacement(point.x, point.y, current) : undefined
    const candidate = placement?.point ?? point
    const moving = moveCurrent ? start : end
    const dx = Math.trunc(moveCurrent ? end.x - candidate.x : candidate.x - end.x)
    const dy = Math.trunc(moveCurrent ? end.y - candidate.y : candidate.y - end.y)
    const next = { x: moving.x + dx, y: moving.y + dy }
    if (
      document.value.nodes.some(
        (node) => node.id !== moving.id && node.x === next.x && node.y === next.y,
      )
    )
      throw new Error('이동할 좌표에 기존 노드가 있습니다.')
    applyDocumentChange((map) => {
      for (const id of expandCurveSelection(map, [moving.id])) {
        const node = map.nodes.find((item) => item.id === id)
        if (!node) throw new Error('이동할 노드가 없습니다.')
        patchMapNode(map, node, { x: node.x + dx, y: node.y + dy })
      }
      const endpoint = map.nodes.find((node) => node.id === target)
      if (!endpoint) throw new Error('연결할 노드가 없습니다.')
      const curve = placement?.curve
      if (curve) {
        // 현재 노드를 이동하는 경우 미리보기의 곡선을 동일한 거리만큼 평행 이동
        if (moveCurrent) curve.points = curve.points.map(({ x, y }) => ({ x: x + dx, y: y + dy }))
        const maxUid = getLegacyMaxNodeUid()
        appendCurve(map, current, curve, curveOptions.direction, maxUid, target)
      } else {
        map.edges.push({
          id: `E${target}-${current}`,
          from: target,
          to: current,
          direction: 0,
          drivingType: 1,
        })
      }
    })
    selectedId.value = target
    message.value = `N${target} → N${current} 정렬 및 연결 완료`
  }

  /**
   * 입력창과 작도 미리보기에서 사용할 좌표 및 커브 계산
   * @param x 가로 좌표
   * @param y 세로 좌표
   * @param connection 연결 기준 노드 또는 단독 작도 표시
   * @param anchor 실제 연결 여부와 독립적인 직각 보정 기준 노드
   * @param exact 직접 입력한 직선 좌표 보존 여부
   * @param unitsPerPixel 포인터 작도 시 화면 한 픽셀의 지도 거리
   * @param options 추가 창에서 지정한 곡선 또는 현재 작도 설정
   * @returns 보정된 입력점과 곡선 계산 결과
   * @throws 좌표나 연결 대상이 유효하지 않은 경우
   */
  const resolveNodePlacement = (
    x: number,
    y: number,
    connection: number | null,
    anchor = connection,
    exact = false,
    unitsPerPixel = 0,
    options = curveOptions,
  ) => {
    const map = document.value
    if (!Number.isFinite(x) || !Number.isFinite(y)) throw new Error('노드 좌표를 확인하세요.')
    if (connection !== null && !map.nodes.some((node) => node.id === connection))
      throw new Error('연결할 노드가 없습니다.')
    // 곡선은 포인터의 방향과 반경을 사용하고 직선 배치에만 축 정렬 적용
    if (!exact && map.units === 'px' && options.force)
      throw new Error('도면 축척을 mm로 확정한 뒤 커브를 추가하세요.')
    const curve =
      exact || map.units === 'px' ? null : calculateCurve(map, connection, { x, y }, options)
    const placement =
      curve || exact
        ? { point: { x, y }, guides: {} }
        : snapMapPoint(map, { x, y }, anchor, drawingOptions, unitsPerPixel)
    return { ...placement, point: curve?.points.at(-1) ?? placement.point, curve }
  }

  /**
   * 실제 확정 위치를 기준으로 중복 검사를 적용한 작도 미리보기 반환
   * @param args 배치 좌표와 연결 및 정렬 기준
   * @returns 노드 배치와 곡선 분할 결과
   */
  const previewNode = (...args: Parameters<typeof resolveNodePlacement>) => {
    const placement = resolveNodePlacement(...args)
    const { point } = placement
    if (
      drawingOptions.checkOverlap &&
      document.value.nodes.some((node) => node.x === point.x && node.y === point.y)
    )
      throw new Error('같은 좌표에 노드가 있습니다. 기존 노드 연결을 사용하세요.')
    return placement
  }

  /**
   * 사용하지 않는 식별자로 노드를 추가하고 선택적인 연결을 생성하는 지도 확장
   *
   * @param x 지도 또는 모델 기준 가로 좌표
   * @param y 지도 또는 모델 기준 세로 좌표
   * @param connection 새 노드와 연결할 기준 노드 식별자 또는 연결 생략 값
   * @param anchor 연결과 별도로 사용할 정렬 기준
   * @param input 추가 창에서 확정한 직선 좌표와 주행 방향
   */
  const addNode = (
    x: number,
    y: number,
    connection: number | null = null,
    anchor = connection,
    input?: NodeAddOptions,
  ) => {
    requireEditable()
    const { point, curve } = previewNode(
      x,
      y,
      connection,
      anchor,
      input?.exact,
      input?.unitsPerPixel,
      input?.curve,
    )
    const direction = input?.direction ?? (curve ? curveOptions.direction : 0)
    if (direction !== 0 && direction !== 1) throw new Error('경로 방향을 확인하세요.')
    const drivingType = input?.drivingType ?? curve?.drivingType ?? 1
    if (!Number.isInteger(drivingType) || drivingType < 0 || drivingType > 9)
      throw new Error('Driving Type 값을 확인하세요.')
    if (curve ? curve.drivingType !== drivingType : [2, 3].includes(drivingType))
      throw new Error('주행 유형과 커브 설정이 일치하지 않습니다.')
    const attributes: Pick<MapNode, 'property' | 'addressType' | 'virtual'> = {}
    for (const key of ['property', 'addressType'] as const) {
      const value = input?.[key]
      if (value === undefined) continue
      if (!Number.isInteger(value) || value < 0 || value > 255)
        throw new Error('노드 속성과 주소 유형은 8비트 값이어야 합니다.')
      if (value) attributes[key] = value
    }
    if (input?.virtual) attributes.virtual = true
    x = point.x
    y = point.y
    if (curve && connection !== null) {
      let endpoint = connection
      const sourceMaxUid = getLegacyMaxNodeUid()
      applyDocumentChange((map) => {
        endpoint = appendCurve(map, connection, curve, direction, sourceMaxUid)
        // 자동 생성된 분할점은 유지하고 사용자가 지정한 끝점에만 속성 적용
        const end = map.nodes.at(-1)
        if (!end || end.id !== endpoint) throw new Error('커브 끝점을 찾을 수 없습니다.')
        if (attributes.virtual) end.realId = nextVirtualRealId(map)
        Object.assign(end, attributes)
      })
      curveOptions.force = false
      selectedId.value = drawingOptions.autoPrevious ? endpoint : null
      message.value = `커브 생성 완료 · 반경 ${curve.radius}mm · 각도 ${curve.angle}° · 가상 노드 ${curve.points.length - 2}개`
      return
    }
    if (document.value.nodes.length >= MAX_NODES) throw new Error('최대 노드 수는 15,000개입니다.')
    const node = createMapNode(
      document.value,
      {
        x,
        y,
        direction,
        ...attributes,
        ...(attributes.virtual ? { realId: nextVirtualRealId(document.value) } : {}),
      },
      undefined,
      getLegacyMaxNodeUid(),
    )
    const { id } = node
    applyDocumentChange((map) => {
      map.nodes.push(node)
      if (connection !== null)
        map.edges.push(
          createMapEdge(`E${id}-${connection}`, {
            from: id,
            to: connection,
            direction,
            drivingType,
          }),
        )
    })
    selectedId.value = drawingOptions.autoPrevious ? id : null
  }
  /**
   * 자기 자신과의 연결 및 기존 연결의 중복을 방지하는 방향 경로 추가
   *
   * @param from 연결 출발 노드 또는 의존성 검사 출발 경로
   * @param to 연결 도착 노드 또는 의존성 검사 대상 경로
   */
  const connect = (from: number, to: number) => {
    requireEditable()
    if (from === to) throw new Error('서로 다른 연결 노드를 지정하세요.')
    if (document.value.edges.some((edge) => edge.from === from && edge.to === to)) {
      message.value = 'This Node is already connected'
      return
    }
    const endpoint = document.value.nodes.find((node) => node.id === from)
    if (
      !endpoint ||
      endpoint.curve ||
      !document.value.nodes.some((node) => node.id === to && !node.curve)
    )
      throw new Error('연결할 일반 노드가 없습니다.')
    const curve = resolveNodePlacement(endpoint.x, endpoint.y, to).curve
    if (curve) {
      const sourceMaxUid = getLegacyMaxNodeUid()
      applyDocumentChange((map) => {
        appendCurve(map, to, curve, curveOptions.direction, sourceMaxUid, from)
      })
      selectedId.value = null
      message.value = `커브 연결 완료 · N${from} → N${to}`
      return
    }
    applyDocumentChange((map) =>
      map.edges.push(createMapEdge(`E${from}-${to}`, { from, to, direction: 0 })),
    )
    selectedId.value = null
    message.value = `경로 연결: N${from} → N${to}`
  }
  /**
   * 현재 선택 노드와 클릭 노드를 연결하고 다음 연결 대상을 갱신하는 연결 도구 처리
   *
   * @param id 조회하거나 편집할 대상의 고유 식별자
   */
  const connectNode = (id: number) => {
    requireEditable()
    // 원본 Connect와 동일하게 새로 짚은 노드에서 기존 선택 노드로 연결
    const connection = selectedId.value
    if (connection !== null && connection !== id) connect(id, connection)
    selectedId.value = id
  }
  /**
   * 선택 노드와 해당 노드를 참조하는 경로 및 포트를 함께 제거하는 연쇄 삭제
   */
  const removeSelected = () => {
    requireEditable()
    if (selectedId.value === null) return
    const id = selectedId.value
    applyDocumentChange((map) => {
      const targetNode = map.nodes.find((node) => node.id === id)
      if (!targetNode) return
      removeMapNode(
        map,
        targetNode,
        () => {
          if (drawingOptions.autoConnectDelete) reconnectNeighbors(map, id)
        },
        drawingOptions.forceDeleteCurveStart,
      )
      repairPortGroups(map)
    })
    selectedId.value = null
    message.value = `노드 ${id}와 연결 경로·포트를 삭제했습니다.`
  }
  return {
    snapPoint,
    resolveNodePlacement,
    previewNode,
    updateNode,
    moveNodes,
    insertPathNodes,
    fitAndConnect,
    addNode,
    connect,
    connectNode,
    removeSelected,
  }
}
