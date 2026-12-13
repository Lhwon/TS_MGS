/**
 * 파일명: usePortOperations.ts
 * 설명: 포트 참조 점검과 진입 방향 선택 및 적용
 * 작성자: 이희원
 * 작성일자: 2026-12-12
 */
import { computed, ref, watch } from 'vue'
import type { RunOperation } from './useMapOperations.ts'
import { useEditor } from '@/features/map-editor/model/editor.ts'
import { inspectPortPositions, matchPortPositions } from '@/features/map-editor/model/portAudit.ts'
import { inspectPortApproach } from '@/features/map-editor/model/portApproach.ts'

/** 포트 검토 결과, 이동 대상 및 선택 경로의 후진 설정 동기화 */
export const usePortOperations = (run: RunOperation, focus: (id: number) => void) => {
  const editor = useEditor()
  const tab = computed(() => editor.operationTab)
  const approachPort = ref('')
  const approachEdge = ref('')
  const approachReverse = ref(false)
  const portAudit = computed(() =>
    tab.value === 'port-audit' && editor.operationsOpen
      ? inspectPortPositions(editor.document)
      : null,
  )
  const auditPage = ref(0)
  const approach = computed(() =>
    editor.document.ports.some((port) => port.id === approachPort.value)
      ? inspectPortApproach(editor.document, approachPort.value)
      : null,
  )
  const approachRoute = computed(() =>
    approach.value?.approaches.find((row) => row.edgeId === approachEdge.value),
  )
  const floor = ref<number | null>(1)
  const floorPorts = computed(() =>
    tab.value === 'port-audit' && editor.operationsOpen
      ? editor.document.ports.filter((port) => port.floor === floor.value)
      : [],
  )
  /** 선택한 포트 또는 일괄 복구를 실행 취소 가능한 단일 변경으로 처리 */
  const match = (id?: string) =>
    run(() => {
      let count = 0
      const changed = editor.commit((map) => {
        count = matchPortPositions(map, id)
      })
      return changed ? '포트 위치 ' + count + '건 복구' : '복구 가능한 포트가 없습니다.'
    })
  /** 검토 대상 포트를 현재 선택으로 연결하는 지도 탐색 */
  const focusPortIssue = (portId: string, nodeId: number) => {
    editor.selectedPortId = portId
    editor.selectedId = nodeId
    editor.selectedIds = [nodeId]
    editor.operationsOpen = false
    focus(nodeId)
  }
  /** 확인한 진입 방향의 후진 플래그만 변경하는 포트 경로 적용 */
  const applyApproach = () =>
    run(() => {
      if (!approachRoute.value) throw new Error('포트와 진입 경로를 선택하세요.')
      const { changed } = editor.applyPortApproachReverse(
        approachPort.value,
        approachEdge.value,
        approachReverse.value,
      )
      if (!changed) return '현재 설정과 같습니다.'
      return `${approachPort.value} 진입 · ${approachReverse.value ? '후진' : '기본 차량 방향'} 적용`
    })
  watch(portAudit, () => {
    auditPage.value = 0
  })
  watch(
    () => [editor.operationsOpen, tab.value] as const,
    ([open, current]) => {
      if (open && current === 'approach') {
        approachPort.value = editor.selectedPortId ?? ''
        approachEdge.value = ''
      }
    },
  )
  watch(approach, (current) => {
    if (!current?.approaches.some((row) => row.edgeId === approachEdge.value))
      approachEdge.value = current?.approaches.length === 1 ? current.approaches[0].edgeId : ''
  })
  watch(approachRoute, (row) => {
    approachReverse.value = row?.reverse ?? false
  })

  return {
    portAudit,
    match,
    floor,
    floorPorts,
    auditPage,
    approachPort,
    approachEdge,
    approachReverse,
    approach,
    approachRoute,
    focusPortIssue,
    applyApproach,
  }
}
