/**
 * 파일명: editorSelection.ts
 * 설명: 지도 선택 범위와 편집 대상의 동기화
 * 작성자: 이희원
 * 작성일자: 2026-12-12
 */

import { computed, ref, watch, type Ref } from 'vue'
import type { MapDocument } from '@/entities/map/model/map.ts'
import { mgsAreaSelection } from '@/entities/map/model/interaction.ts'
import type { useMapWorkspace } from '@/features/map-editor/model/workspace.ts'

type SelectionView = Pick<
  ReturnType<typeof useMapWorkspace>['state'],
  'visibleDocument' | 'tool' | 'shapeTool'
>

/**
 * 직접 선택한 경로와 노드 기반 편집 범위 관리
 * @param document 현재 선택을 검증할 지도
 * @param view 실제 표시 중인 지도와 선택 시 해제할 도구
 * @param message 영역 선택 결과 안내
 * @returns 선택 상태와 문서 교체 후 선택 정리 함수
 */
export const useMapSelection = (
  document: Readonly<Ref<MapDocument>>,
  view: SelectionView,
  message: Ref<string>,
) => {
  const { visibleDocument, tool, shapeTool } = view
  const selectedId = ref<number | null>(null)
  // 경로와 노드 집합을 구분하고 기존 selectedIds 조회에는 경로 끝점 제공
  const range = ref<{ kind: 'nodes'; ids: number[] } | { kind: 'edge'; id: string }>({
    kind: 'nodes',
    ids: [],
  })
  const selectedEdge = computed(() => {
    const target = range.value
    return target.kind === 'edge'
      ? document.value.edges.find((edge) => edge.id === target.id)
      : undefined
  })
  const selectedIds = computed({
    get: () => {
      if (range.value.kind === 'nodes') return range.value.ids
      const edge = selectedEdge.value
      return edge ? [edge.from, edge.to] : []
    },
    set: (ids: number[]) => {
      range.value = { kind: 'nodes', ids }
    },
  })
  const selectedNodeIds = computed(() => {
    if (range.value.kind === 'edge') return []
    const ids = new Set(range.value.ids)
    if (selectedId.value !== null) ids.add(selectedId.value)
    return [...ids]
  })
  const selectedEdges = computed(() => {
    if (selectedEdge.value) return [selectedEdge.value]
    const ids = new Set(selectedNodeIds.value)
    if (ids.size < 2) return []
    return document.value.edges.filter((edge) => ids.has(edge.from) && ids.has(edge.to))
  })

  const selectedPortId = ref<string | null>(null)
  // 단일 노드 또는 포트로 전환할 때 이전 경로 대상 해제
  watch(
    [selectedId, selectedPortId],
    ([node, port]) => {
      if (range.value.kind === 'edge' && (node !== null || port !== null)) selectedIds.value = []
    },
    { flush: 'sync' },
  )

  const selectedNode = computed(() =>
    document.value.nodes.find((node) => node.id === selectedId.value),
  )

  /** 문서 교체와 이력 이동 이후 존재하지 않는 선택 대상 해제 */
  const reconcileSelection = (references?: { before: number; after: number }[]) => {
    if (references) {
      const replacementIds = new Map(references.map(({ before, after }) => [before, after]))
      if (range.value.kind === 'nodes')
        selectedIds.value = range.value.ids.flatMap((id) => {
          const replacementId = replacementIds.get(id)
          return replacementId === undefined ? [] : [replacementId]
        })
      if (selectedId.value !== null) selectedId.value = replacementIds.get(selectedId.value) ?? null
    }
    const map = document.value
    if (range.value.kind === 'edge') {
      if (!selectedEdge.value) selectedIds.value = []
    } else if (range.value.ids.length) {
      const ids = new Set(map.nodes.map((node) => node.id))
      selectedIds.value = range.value.ids.filter((id) => ids.has(id))
    }
    if (selectedId.value !== null && !map.nodes.some((node) => node.id === selectedId.value))
      selectedId.value = null
    if (
      selectedPortId.value !== null &&
      !map.ports.some((port) => port.id === selectedPortId.value)
    )
      selectedPortId.value = null
  }

  /**
   * 드래그 영역 선택 결과를 저장소에 반영하는 선택 상태 갱신
   *
   * @param start 영역 선택 또는 눈금의 시작 위치
   * @param end 영역 선택 또는 눈금의 종료 위치
   * @param adding 화면에서 오른쪽으로 드래그한 선택 추가 여부
   */
  const selectArea = (
    start: {
      x: number
      y: number
    },
    end: {
      x: number
      y: number
    },
    adding = start.x < end.x,
  ) => {
    selectedIds.value = mgsAreaSelection(
      visibleDocument.value.nodes,
      range.value.kind === 'nodes' ? range.value.ids : [],
      start,
      end,
      adding,
    )
    if (adding && selectedIds.value.length) selectedId.value = null
    message.value = `선택 노드: ${selectedIds.value.length}개`
  }
  /**
   * 단일 선택과 영역 선택을 함께 해제하는 선택 초기화
   */
  const clearSelection = () => {
    selectedPortId.value = null
    selectedId.value = null
    selectedIds.value = []
    tool.value = 'select'
    shapeTool.value = null
  }
  /**
   * 단일 경로의 실제 식별자를 기준으로 선택 전환
   * @param id 현재 문서의 경로 식별자
   * @returns 유효한 경로 선택 여부
   */
  const selectEdge = (id: string) => {
    clearSelection()
    if (!document.value.edges.some((edge) => edge.id === id)) return false
    range.value = { kind: 'edge', id }
    return true
  }
  return {
    state: {
      selectedId,
      selectedIds,
      selectedEdge,
      selectedEdges,
      selectedNodeIds,
      selectedNode,
      selectedPortId,
      selectArea,
      selectEdge,
      clearSelection,
    },
    reconcileSelection,
  }
}
