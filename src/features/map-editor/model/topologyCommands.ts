/**
 * 파일명: topologyCommands.ts
 * 설명: 노드 추가와 이동 및 경로 연결 편집
 * 작성자: 이희원
 * 작성일자: 2026-12-12
 */

import { MAX_NODES, type MapNode } from '@/entities/map/model/map.ts'
import {
  createMapNode,
  createMapEdge,
  patchMapNode,
  removeMapNode,
} from '@/entities/map/model/editing.ts'
import { calculateCurve, appendCurve } from '@/entities/map/model/curve.ts'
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
  const snapPoint = (x: number, y: number, connection: number | null) =>
    snapMapPoint(document.value, { x, y }, connection, drawingOptions)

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
   * @param point 마그넷 적용 전 우클릭 좌표
   * @param moveCurrent 현재 노드를 이동하는 옵션
   */
  const fitAndConnect = (
    current: number,
    target: number,
    point: { x: number; y: number },
    moveCurrent: boolean,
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
    const candidate = snapPoint(point.x, point.y, current)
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
      const curve = calculateCurve(map, current, endpoint, curveOptions)
      if (curve) {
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
   * 화면 작도와 좌표 미리보기에 동일한 보정 및 중복 규칙 적용
   * @param x 가로 좌표
   * @param y 세로 좌표
   * @param connection 연결 기준 노드 또는 단독 작도 표시
   * @returns 보정된 입력점과 곡선 계산 결과
   * @throws 좌표나 연결 대상이 유효하지 않거나 중복 검사에 걸린 경우
   */
  const previewNode = (x: number, y: number, connection: number | null) => {
    const map = document.value
    if (!Number.isFinite(x) || !Number.isFinite(y)) throw new Error('노드 좌표를 확인하세요.')
    if (connection !== null && !map.nodes.some((node) => node.id === connection))
      throw new Error('연결할 노드가 없습니다.')
    const point = snapPoint(x, y, connection)
    if (
      drawingOptions.checkOverlap &&
      map.nodes.some((node) => node.x === point.x && node.y === point.y)
    )
      throw new Error('같은 좌표에 노드가 있습니다. 기존 노드 연결을 사용하세요.')
    return { point, curve: calculateCurve(map, connection, point, curveOptions) }
  }

  /**
   * 사용하지 않는 식별자로 노드를 추가하고 선택적인 연결을 생성하는 지도 확장
   *
   * @param x 지도 또는 모델 기준 가로 좌표
   * @param y 지도 또는 모델 기준 세로 좌표
   * @param connection 새 노드와 연결할 기준 노드 식별자 또는 연결 생략 값
   */
  const addNode = (x: number, y: number, connection: number | null = null) => {
    requireEditable()
    const { point, curve } = previewNode(x, y, connection)
    x = point.x
    y = point.y
    if (curve && connection !== null) {
      let endpoint = connection
      const sourceMaxUid = getLegacyMaxNodeUid()
      applyDocumentChange((map) => {
        endpoint = appendCurve(map, connection, curve, curveOptions.direction, sourceMaxUid)
      })
      selectedId.value = endpoint
      message.value = `커브 생성 완료 · 반경 ${curve.radius}mm · 각도 ${curve.angle}° · 가상 노드 ${curve.points.length - 2}개`
      return
    }
    if (document.value.nodes.length >= MAX_NODES) throw new Error('최대 노드 수는 15,000개입니다.')
    const node = createMapNode(
      document.value,
      { x, y, direction: 0 },
      undefined,
      getLegacyMaxNodeUid(),
    )
    const { id } = node
    applyDocumentChange((map) => {
      map.nodes.push(node)
      if (connection !== null)
        map.edges.push(
          createMapEdge(`E${id}-${connection}`, { from: id, to: connection, direction: 0 }),
        )
    })
    if (drawingOptions.autoPrevious) selectedId.value = id
  }
  /**
   * 자기 자신과의 연결 및 기존 연결의 중복을 방지하는 방향 경로 추가
   *
   * @param from 연결 출발 노드 또는 의존성 검사 출발 경로
   * @param to 연결 도착 노드 또는 의존성 검사 대상 경로
   */
  const connect = (from: number, to: number) => {
    requireEditable()
    if (from === to) return
    if (document.value.edges.some((edge) => edge.from === from && edge.to === to)) {
      message.value = 'This Node is already connected'
      return
    }
    const endpoint = document.value.nodes.find((node) => node.id === from)
    const curve = endpoint ? calculateCurve(document.value, to, endpoint, curveOptions) : null
    if (curve) {
      const sourceMaxUid = getLegacyMaxNodeUid()
      applyDocumentChange((map) => {
        appendCurve(map, to, curve, curveOptions.direction, sourceMaxUid, from)
      })
      selectedId.value = from
      message.value = `커브 연결 완료 · N${to} → N${from}`
      return
    }
    applyDocumentChange((map) =>
      map.edges.push(createMapEdge(`E${from}-${to}`, { from, to, direction: 0 })),
    )
    selectedId.value = null
  }
  /**
   * 현재 선택 노드와 클릭 노드를 연결하고 다음 연결 대상을 갱신하는 연결 도구 처리
   *
   * @param id 조회하거나 편집할 대상의 고유 식별자
   */
  const connectNode = (id: number) => {
    requireEditable()
    const from = selectedId.value
    if (from !== null && from !== id && (curveOptions.force || curveOptions.autoSelect)) {
      connect(id, from)
      selectedId.value = id
      return
    }
    if (from !== null && from !== id) {
      if (!document.value.edges.some((edge) => edge.from === from && edge.to === id)) {
        applyDocumentChange((map) => {
          map.edges.push(
            createMapEdge(`E${from}-${id}`, {
              from,
              to: id,
              direction: undefined,
              drivingType: undefined,
            }),
          )
        })
        message.value = `경로 연결: N${from} → N${id}`
      }
    }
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
