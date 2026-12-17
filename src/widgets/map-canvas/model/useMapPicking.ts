/**
 * 파일명: useMapPicking.ts
 * 설명: 표시 중인 문서의 노드와 경로 색인 및 포트 탐색
 * 작성자: 이희원
 * 작성일자: 2026-12-12
 */
import { computed } from 'vue'
import type { useEditor } from '@/features/map-editor/model/editor.ts'
import { pickRoute } from '@/entities/map/lib/mapPicking.ts'

/** 표시 문서에서만 탐색하고 경로 선택과 직선 삽입 범위 구분 */
export const useMapPicking = (editor: ReturnType<typeof useEditor>) => {
  /**
   * 원본 표시 순서에서 포인터와 겹치는 가장 앞 포트 그룹 조회
   * @param x 지도 가로 좌표
   * @param y 지도 세로 좌표
   * @returns 포인터 아래 포트 그룹 또는 빈 결과
   */
  const pickPortGroup = (x: number, y: number) => {
    const groups = editor.visibleDocument.portGroups ?? []
    for (let i = groups.length - 1; i >= 0; i--) {
      const group = groups[i]
      if (Math.abs(x - group.x) <= group.width / 2 && Math.abs(y - group.y) <= group.height / 2)
        return group
    }
  }
  // 그룹으로 표시 중인 개별 포트의 중복 선택 방지
  const groupedIds = computed(
    () => new Set(editor.visibleDocument.portGroups?.flatMap((group) => group.portIds)),
  )
  /** 표시 순서가 가장 앞인 포트의 식별자 반환 */
  const pickPort = (x: number, y: number) => {
    const ports = editor.visibleDocument.ports
    for (let i = ports.length - 1; i >= 0; i--) {
      const port = ports[i]
      if (groupedIds.value.has(port.id)) continue
      if (
        Math.abs(x - port.x) <= (port.width ?? 420) / 2 &&
        Math.abs(y - port.y) <= (port.height ?? 260) / 2
      )
        return port.id
    }
    return null
  }
  /** 우클릭 반경에서 노드보다 가까운 포트와 그룹 선택, 동거리에서 앞쪽 객체 우선 */
  const nearestPort = (x: number, y: number, nodeDistance: number, unitsPerPixel: number) => {
    const map = editor.visibleDocument
    let closest = nodeDistance
    let port: (typeof map.ports)[number] | undefined
    let group: NonNullable<typeof map.portGroups>[number] | undefined
    for (const item of map.ports) {
      if (groupedIds.value.has(item.id)) continue
      const distance = Math.hypot(item.x - x, item.y - y)
      if (distance <= closest && distance < unitsPerPixel * 50) {
        closest = distance
        port = item
      }
    }
    for (const item of map.portGroups ?? []) {
      const distance = Math.hypot(item.x - x, item.y - y)
      if (distance <= closest && distance < unitsPerPixel * 50) {
        closest = distance
        group = item
        port = undefined
      }
    }
    return { group, port }
  }

  const nodesById = computed(
    () => new Map(editor.visibleDocument.nodes.map((node) => [node.id, node])),
  )

  const routes = computed(() =>
    editor.visibleDocument.edges.flatMap((edge) => {
      const from = nodesById.value.get(edge.from)
      const to = nodesById.value.get(edge.to)
      return from && to ? [{ edge, from, to }] : []
    }),
  )

  const straightRoutes = computed(() =>
    routes.value.filter(
      ({ edge, from, to }) =>
        !from.curve &&
        !to.curve &&
        !from.virtual &&
        !to.virtual &&
        ![2, 3].includes(edge.drivingType ?? 1),
    ),
  )

  /** 대상 노드가 끝점인 직선 경로만 반복 삽입 대상으로 표시 */
  const repeatRoutes = (nodeId: number | null) =>
    straightRoutes.value.filter(({ from, to }) => from.id === nodeId || to.id === nodeId)
  /** 연결 설정에 필요한 진입 방향 경로가 존재하는지 확인 */
  const hasIncoming = (id: number) =>
    routes.value.some(
      ({ edge, from, to }) => to.id === id || (from.id === id && edge.direction === 1),
    )
  /** 직선 삽입 또는 순환 선택의 용도에 맞는 경로 반환 */
  const nearestRoute = (point: { x: number; y: number }, tolerance: number, selecting = false) =>
    pickRoute(
      selecting ? routes.value : straightRoutes.value,
      point,
      tolerance,
      selecting ? editor.selectedEdge?.id : undefined,
    )
  return {
    nearestPort,
    nodesById,
    routes,
    pickPortGroup,
    pickPort,
    nearestRoute,
    repeatRoutes,
    hasIncoming,
  }
}
export type MapPicking = ReturnType<typeof useMapPicking>
