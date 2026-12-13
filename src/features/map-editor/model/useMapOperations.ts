/**
 * 파일명: useMapOperations.ts
 * 설명: 지도 작업의 변경 권한과 결과 처리 및 조회 기능
 * 작성자: 이희원
 * 작성일자: 2026-12-12
 */
import { userMessage } from '@/shared/lib/feedback.ts'
import { computed, ref } from 'vue'
import { useEditor } from '@/features/map-editor/model/editor.ts'
import { shortestMapPath } from '@/features/map-editor/model/operations.ts'
import { makeAroundData } from '@/features/map-editor/model/around.ts'
import { downloadJson } from '@/shared/lib/files/fileDialogs.ts'
import { findNearbyNodes } from '@/features/map-editor/model/nearby.ts'

export type RunOperation = (work: () => string | undefined) => void
/** 지도 일괄 작업의 대상 범위와 실행 결과 관리 */
export const useMapOperations = () => {
  const editor = useEditor()
  const tab = computed({
    get: () => editor.operationTab,
    set: (value) => {
      editor.operationTab = value
    },
  })
  const scope = ref('selection')
  const error = ref('')
  const result = ref('')
  const selected = computed(() => editor.selectedNodeIds)
  const ids = computed(() =>
    scope.value === 'all' ? editor.document.nodes.map((node) => node.id) : selected.value,
  )
  const aroundRadius = ref(30000)
  const nearbyRadius = ref(300)
  const start = ref(1)
  const end = ref(2)
  // 문서를 변경하지 않는 조회와 파일 추출은 읽기 전용에서도 허용
  const viewOnly = computed(() =>
    ['distance', 'nearby', 'port-audit', 'bays', 'around', 'aes'].includes(tab.value),
  )

  /** 실패한 변경을 원본에 남기지 않고 결과를 표시하는 작업 실행 */
  const run = (work: () => string | undefined) => {
    try {
      error.value = ''
      result.value = ''
      const before = editor.document
      if (!viewOnly.value) editor.requireEditable()
      const detail = work()
      if (detail === undefined) {
        result.value = '삭제 취소'
        editor.message = result.value
        return
      }
      result.value =
        !viewOnly.value && before === editor.document && tab.value !== 'approach'
          ? '변경할 내용이 없습니다.'
          : detail
      editor.message = result.value
    } catch (cause) {
      error.value = userMessage(
        cause,
        '지도 작업을 완료할 수 없습니다. 대상과 입력값을 확인해 주세요.',
      )
    }
  }
  /** 원본 검사 거리 안의 근접 노드를 목록과 지도 선택에 함께 표시하는 진단 실행 */
  const checkNearby = () =>
    run(() => {
      const output = findNearbyNodes(editor.document, Number(nearbyRadius.value))
      editor.selectedIds = output.nodes.map((node) => node.id)
      editor.selectedId = editor.selectedIds[0] ?? null
      return (
        `${output.nodes.length}개 근접 노드 · ${output.pairs}개 노드 쌍\n` +
        output.nodes
          .slice(0, 200)
          .map((node) => `N${node.id} ↔ N${node.other} · ${node.distance.toFixed(2)} mm`)
          .join('\n')
      )
    })
  /** 원본 주변 노드 형식의 파일을 실제 길이로 계산하여 추출하는 데이터 생성 */
  const exportAround = () =>
    run(() => {
      const data = makeAroundData(editor.document, Number(aroundRadius.value))
      downloadJson(
        data.content,
        editor.sourceName.replace(/\.(jmapx|tsmgs\.json|json)$/i, '') + '_path_around.bem',
      )
      return `주변 데이터 생성 · ${data.nodes}개 노드 · ${data.pairs}개 참조`
    })
  /** 경로 방향을 반영하는 출발과 도착 사이 거리 계산 */
  const distance = () =>
    run(() => {
      const path = shortestMapPath(editor.document, Number(start.value), Number(end.value))
      return `${Math.round(path.distance)} ${path.units} · ${path.nodes.join(' → ')}`
    })

  return {
    tab,
    scope,
    error,
    result,
    selected,
    ids,
    aroundRadius,
    nearbyRadius,
    start,
    end,
    viewOnly,
    run,
    checkNearby,
    exportAround,
    distance,
  }
}
