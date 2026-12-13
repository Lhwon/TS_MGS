/**
 * 파일명: objectCommands.ts
 * 설명: 단일 지도 객체와 배경 및 경로 속성 편집
 * 작성자: 이희원
 * 작성일자: 2026-12-12
 */

import { createMapPort, createMapShape } from '@/entities/map/model/editing.ts'
import type { MapEdge, MapPort, MapLayout } from '@/entities/map/model/map.ts'
import type { useMapProject } from '@/features/map-editor/model/project.ts'
import type { useMapTransaction } from '@/features/map-editor/model/transaction.ts'
import type { useMapWorkspace } from '@/features/map-editor/model/workspace.ts'
import type { useMapSelection } from '@/features/map-editor/model/editorSelection.ts'

/**
 * 포트와 도형 및 경로 속성 편집 명령 구성
 * @param project 원본 조회와 화면 안내
 * @param workspace 활성 도형 도구
 * @param selection 편집 대상 포트
 * @param applyDocumentChange 공통 문서 변경 함수
 * @returns 객체별 편집 명령
 */
export const useObjectCommands = (
  project: Pick<ReturnType<typeof useMapProject>['state'], 'document' | 'message'>,
  workspace: Pick<ReturnType<typeof useMapWorkspace>['state'], 'shapeTool'>,
  selection: Pick<ReturnType<typeof useMapSelection>['state'], 'selectedPortId'>,
  applyDocumentChange: ReturnType<typeof useMapTransaction>['applyDocumentChange'],
) => {
  const { document, message } = project
  const { selectedPortId } = selection
  const { shapeTool } = workspace
  /**
   * 기존 지도 객체를 유지하며 배경 도면을 교체하거나 제거
   * @param layout 적용할 배경 도면 또는 삭제를 나타내는 생략값
   */
  const setLayout = (layout?: MapLayout) =>
    applyDocumentChange((map) => {
      if (layout) map.layout = layout
      else delete map.layout
    })

  /**
   * 배경 도면의 표시 설정을 현재 지도 편집 이력에 반영
   * @param visible 적용할 표시 설정
   */
  const setLayoutVisible = (visible: boolean) =>
    applyDocumentChange((map) => {
      if (map.layout) map.layout.visible = visible
    })

  /**
   * 지도에서 드래그한 두 점으로 원본 도형을 추가하는 도형 작성
   * @param start 도형 시작 좌표
   * @param end 도형 끝 좌표
   */
  const addShape = (start: { x: number; y: number }, end: { x: number; y: number }) => {
    const type = shapeTool.value
    if (type === null) return
    const x1 = Math.round(start.x)
    const y1 = Math.round(start.y)
    const x2 = Math.round(end.x)
    const y2 = Math.round(end.y)
    const width = Math.abs(x2 - x1)
    const height = Math.abs(y2 - y1)
    if (!width && !height) return
    const shape = createMapShape(document.value, {
      text: type === 6 ? 'Text' : '',
      type,
      x1,
      y1,
      x2,
      y2,
      centerX: Math.round((x1 + x2) / 2),
      centerY: Math.round((y1 + y2) / 2),
      radius: Math.round(width / 2),
      width,
      height: type === 6 ? 12 : height,
      strokeWidth: 1,
      fillColor: 16777215,
      fillStyle: 9,
    })
    applyDocumentChange((map) => {
      map.shapes ??= []
      map.shapes.push(shape)
    })
    message.value = `도형 ${shape.id} 추가 완료`
  }

  /**
   * 기준 노드와 원본 표시 기본값을 사용하는 포트 생성
   * @param nodeId 연결할 노드 식별자
   * @param x 포트 중심 가로 좌표
   * @param y 포트 중심 세로 좌표
   * @param fromInspector 속성 창의 포트 선택과 입력 좌표 보존 여부
   * @returns 새 포트 식별자
   */
  const addPort = (nodeId: number, x: number, y: number, fromInspector = false) => {
    let suffix = document.value.ports.length + 1
    while (document.value.ports.some((port) => port.id === `P${suffix}`)) suffix++
    const port = createMapPort(`P${suffix}`, {
      nodeId,
      x: fromInspector ? x : Math.round(x),
      y: fromInspector ? y : Math.round(y),
      width: 1000,
      height: 1000,
      floor: 1,
      strokeColor: 16711935,
      fillColor: 16777215,
      fontColor: 0,
      fontSize: 40,
      nameDistance: 100,
      namePosition: 0,
      nameDirection: 0,
    })
    applyDocumentChange((map) => map.ports.push(port))
    if (!fromInspector) selectedPortId.value = port.id
    return port.id
  }
  /**
   * 포트와 그룹 소속 참조를 함께 제거하는 포트 삭제
   * @param id 삭제할 포트 식별자
   */
  const removePort = (id: string) => {
    applyDocumentChange((map) => {
      map.ports = map.ports.filter((port) => port.id !== id)
      for (const group of map.portGroups ?? [])
        group.portIds = group.portIds.filter((portId) => portId !== id)
    })
    selectedPortId.value = null
  }
  /**
   * 포트 표시 순서를 원본 앞뒤 정렬 명령에 맞게 변경하는 포트 정렬
   * @param id 정렬할 포트 식별자
   * @param action 맨 앞과 맨 뒤 또는 한 단계 이동 명령
   */
  const orderPort = (id: string, action: 'front' | 'back' | 'forward' | 'backward') => {
    applyDocumentChange((map) => {
      const index = map.ports.findIndex((port) => port.id === id)
      if (index < 0) return
      const [port] = map.ports.splice(index, 1)
      const target =
        action === 'front'
          ? map.ports.length
          : action === 'back'
            ? 0
            : Math.max(0, Math.min(map.ports.length, index + (action === 'forward' ? 1 : -1)))
      map.ports.splice(target, 0, port)
    })
  }
  /**
   * 원본 포트의 배치와 크기 및 표시 속성을 이력과 함께 변경하는 포트 편집
   * @param id 편집할 포트 식별자
   * @param patch 교체할 포트 속성
   */
  const updatePort = (id: string, patch: Partial<Omit<MapPort, 'id'>>) => {
    applyDocumentChange((map) => {
      const port = map.ports.find((item) => item.id === id)
      if (!port) throw new Error('편집할 포트가 없습니다.')
      Object.assign(port, patch)
    })
  }
  /**
   * 연결 경로의 방향과 거리 및 속도를 이력과 함께 변경하는 경로 편집
   * @param id 편집할 경로 식별자
   * @param patch 교체할 주행 속성
   */
  const updateEdge = (
    id: string,
    patch: Partial<Pick<MapEdge, 'direction' | 'speed' | 'distance'>>,
  ) => {
    applyDocumentChange((map) => {
      const edge = map.edges.find((item) => item.id === id)
      if (!edge) throw new Error('편집할 경로가 없습니다.')
      Object.assign(edge, patch)
    })
  }
  /**
   * 대상 경로의 통행 방향을 변경하고 영향받은 끝점의 양방향 상태를 연관 경로에서 재계산
   * @param edgeIds 영역 또는 노드 선택에서 확정된 대상 경로
   * @param direction 단방향 또는 양방향 설정
   */
  const setPathDirections = (edgeIds: ReadonlySet<string>, direction: number) =>
    applyDocumentChange((map) => {
      const endpoints = new Set<number>()
      for (const edge of map.edges) {
        if (!edgeIds.has(edge.id) || edge.direction === direction) continue
        edge.direction = direction
        endpoints.add(edge.from)
        endpoints.add(edge.to)
      }
      if (!endpoints.size) return

      const twoWayNodeIds = new Set<number>()
      for (const edge of map.edges)
        if (edge.direction === 1) {
          twoWayNodeIds.add(edge.from)
          twoWayNodeIds.add(edge.to)
        }
      for (const node of map.nodes)
        if (endpoints.has(node.id)) node.direction = twoWayNodeIds.has(node.id) ? 1 : 0
    })

  return {
    setLayout,
    setLayoutVisible,
    addPort,
    removePort,
    orderPort,
    addShape,
    updatePort,
    updateEdge,
    setPathDirections,
  }
}
