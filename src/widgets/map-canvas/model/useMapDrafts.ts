/**
 * 파일명: useMapDrafts.ts
 * 설명: 노드 및 곡선 입력 초안과 도면 보정 및 반복 삽입 검증
 * 작성자: 이희원
 * 작성일자: 2026-12-12
 */
import { userMessage } from '@/shared/lib/feedback.ts'
import { computed, ref, reactive, watch, type Ref } from 'vue'
import type { Scene } from './useMapViewport.ts'
import type { MapPicking } from './useMapPicking.ts'
import type { useEditor } from '@/features/map-editor/model/editor.ts'
import { calibrateDrawingMap } from '@/features/drawing-import/model/drawing.ts'
import { calculateCurve } from '@/entities/map/model/curve.ts'
import { MAX_NODES } from '@/entities/map/model/map.ts'

/** 현재 지도에만 적용할 좌표와 편집 미리보기 관리 */
export const useMapDrafts = (
  editor: ReturnType<typeof useEditor>,
  scene: Ref<Scene | undefined>,
  { repeatRoutes }: MapPicking,
) => {
  const referenceFrom = ref<number | null>(null)
  const referenceTo = ref<number | null>(null)
  const referenceDistance = ref<number | null>(null)
  const calibrationError = ref('')
  const repeat = ref<{
    nodeId: number
    edgeId: string
    spacing: number
    origin: 'start' | 'end' | 'both'
    repeat: boolean
  }>()

  const repeatError = ref('')
  const draft = reactive({ open: false, x: 0, y: 0, connection: null as number | null })
  const drawingPoint = reactive({ x: 0, y: 0 })

  const draftCurve = computed(() => {
    try {
      return draft.open
        ? calculateCurve(editor.document, draft.connection, draft, editor.curveOptions)
        : null
    } catch {
      return null
    }
  })

  /** 선택한 두 기준점의 실제 거리를 기존 편집 이력에 반영하는 도면 축척 보정 */
  const calibrate = () => {
    try {
      if (referenceFrom.value === null || referenceTo.value === null || !referenceDistance.value)
        throw new Error('기준 노드 두 개와 실제 거리 mm를 입력하세요.')
      const calibrated = calibrateDrawingMap(
        editor.document,
        [referenceFrom.value, referenceTo.value],
        referenceDistance.value,
      )
      if (editor.editBlockReason) throw new Error(editor.editBlockReason)
      if (!editor.applyComputedMap(calibrated)) return
      calibrationError.value = ''
      editor.message = '도면 축척을 mm로 확정했습니다.'
      scene.value?.fit()
    } catch (cause) {
      calibrationError.value = userMessage(cause, '지도 입력값과 연결할 노드를 확인해 주세요.')
    }
  }
  /** 현재 선택과 마우스 위치 및 입력값을 실제 생성과 같은 계산으로 표시하는 커브 미리보기 */
  const refreshCurvePreview = () => {
    try {
      const curve = draft.open
        ? draftCurve.value
        : calculateCurve(editor.document, editor.selectedId, drawingPoint, editor.curveOptions)
      scene.value?.setCurvePreview(curve?.points)
    } catch {
      scene.value?.setCurvePreview()
    }
  }

  /** 기준 노드에서 일정 거리마다 생성할 노드를 하나의 이력으로 저장 */
  const applyRepeat = () => {
    const draft = repeat.value
    if (!draft) return
    try {
      if (editor.document.units !== 'mm')
        throw new Error('도면 축척을 확인한 뒤 mm 간격을 적용하세요.')
      const route = repeatRoutes(draft.nodeId).find(({ edge }) => edge.id === draft.edgeId)
      if (!route || !Number.isSafeInteger(Number(draft.spacing)) || Number(draft.spacing) < 1)
        throw new Error('직선 경로와 양의 정수 간격을 입력하세요.')
      const spacing = Number(draft.spacing)
      const length = Math.hypot(route.to.x - route.from.x, route.to.y - route.from.y)
      const count = draft.repeat ? Math.ceil(length / spacing) - 1 : Number(length > spacing)
      if (count < 1 || count > MAX_NODES - editor.document.nodes.length)
        throw new Error('간격을 조정해 삽입 가능한 노드 수를 확인하세요.')
      const fromStart =
        draft.origin === 'both' ? Math.ceil(count / 2) : draft.origin === 'start' ? count : 0
      const offsets = [
        ...Array.from({ length: fromStart }, (_, index) => (index + 1) * spacing),
        ...Array.from({ length: count - fromStart }, (_, index) => length - (index + 1) * spacing),
      ]
      editor.insertPathNodes(route.edge.id, draft.nodeId, offsets)
      repeat.value = undefined
    } catch (cause) {
      repeatError.value = userMessage(cause, '지도 입력값과 연결할 노드를 확인해 주세요.')
    }
  }
  /**
   * 입력 좌표와 연결 기준 노드를 사용하여 새 지도 노드를 만드는 노드 생성 적용
   */
  const add = () => {
    attempt(() => {
      editor.addNode(Number(draft.x), Number(draft.y), draft.connection)
      draft.open = false
    })
  }
  /**
   * 편집 명령의 예외를 지도 상태 메시지로 변환
   *
   * @param action 검증 범위 안에서 실행할 편집 명령
   */
  const attempt = (action: () => void) => {
    try {
      action()
    } catch (cause) {
      editor.message = userMessage(cause, '지도 입력값과 연결할 노드를 확인해 주세요.')
    }
  }
  watch(
    () => editor.mapRevision,
    () => {
      referenceFrom.value = null
      referenceTo.value = null
      calibrationError.value = ''
    },
  )
  watch(
    () => [
      editor.document,
      editor.selectedId,
      { ...editor.curveOptions },
      draft.open,
      draft.x,
      draft.y,
      draft.connection,
    ],
    refreshCurvePreview,
    { flush: 'post' },
  )

  return {
    referenceFrom,
    referenceTo,
    referenceDistance,
    calibrationError,
    calibrate,
    draft,
    draftCurve,
    repeat,
    repeatError,
    applyRepeat,
    add,
    attempt,
    drawingPoint,
    refreshCurvePreview,
  }
}
export type MapDrafts = ReturnType<typeof useMapDrafts>
