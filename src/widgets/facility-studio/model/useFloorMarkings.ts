/**
 * 파일명: useFloorMarkings.ts
 * 설명: 바닥 표식 작성 상태와 입력 처리
 * 작성자: hwlee
 * 작성일자: 2026-12-02
 */
import { computed, ref, shallowRef, watch } from 'vue'
import {
  MAX_MARKING_POINTS,
  canDrawFloorMarking,
  floorMarkingPointCount,
  type FacilityDocument,
  type FloorMarkingStyle,
  type FloorPoint,
} from '@bem/map3d'
import {
  deleteFloorMarking,
  saveFloorMarking,
} from '@/features/facility-editor/model/floorMarkingEditing.ts'
import type { useFacilityEditor } from '@/features/facility-editor/model/studio.ts'

/** 바닥 클릭과 표식 스타일 및 확정 작업을 같은 작성 상태로 관리 */
export const useFloorMarkings = (
  studio: ReturnType<typeof useFacilityEditor>,
  reference: () => FacilityDocument['mapRef'],
) => {
  const style = ref<FloorMarkingStyle>({
    shape: 'line',
    color: '#ffcb28',
    widthMm: 100,
    filled: true,
  })
  const points = shallowRef<FloorPoint[]>([])
  const selectedId = ref('')
  const markings = computed(() => studio.document.floorMarkings ?? [])
  const selected = computed(() => markings.value.find(({ id }) => id === selectedId.value))
  const draft = computed(() => ({
    ...style.value,
    widthMm: style.value.shape !== 'line' && style.value.filled ? 100 : style.value.widthMm,
    points: points.value,
  }))
  const canFinish = computed(() => canDrawFloorMarking(draft.value))
  /** 작성 중인 표식 입력 초기화 */
  const reset = () => {
    points.value = []
  }

  watch(() => style.value.shape, reset)

  /** 진행 중인 작업 마무리 */
  const finish = (boundary = points.value) => {
    selectedId.value = saveFloorMarking(studio, reference(), { ...draft.value, points: boundary })
    reset()
    studio.message = '바닥 페인트를 적용했습니다.'
  }

  /** 표식 경로에 점 추가 */
  const addPoint = (point: FloorPoint) => {
    const last = points.value.at(-1)
    if (last?.x === point.x && last.y === point.y) return
    if (points.value.length >= MAX_MARKING_POINTS) throw new Error('현재 라인을 먼저 적용하세요.')
    const boundary = [...points.value, point]
    const { shape } = style.value
    if (shape !== 'line' && boundary.length === floorMarkingPointCount[shape]) finish(boundary)
    else points.value = boundary
  }

  /** 마지막 입력 좌표 취소 */
  const removeLastPoint = () => {
    points.value = points.value.slice(0, -1)
  }

  /** 바닥 표식 외형 속성 반영 */
  const applyAppearance = (appearance: FloorMarkingStyle) => {
    if (!selected.value) return
    saveFloorMarking(
      studio,
      reference(),
      {
        ...appearance,
        widthMm: appearance.filled ? selected.value.widthMm : appearance.widthMm,
        points: selected.value.points,
      },
      selectedId.value,
    )
    studio.message = '바닥 페인트 설정을 적용했습니다.'
  }

  /** 선택 항목과 연관 자원 해제 */
  const remove = () => {
    if (!selected.value) return
    deleteFloorMarking(studio, selectedId.value)
    selectedId.value = ''
    studio.message = '바닥 페인트를 삭제했습니다.'
  }

  return {
    style,
    points,
    selectedId,
    markings,
    selected,
    draft,
    canFinish,
    addPoint,
    finish,
    removeLastPoint,
    reset,
    applyAppearance,
    remove,
  }
}
