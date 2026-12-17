/**
 * 파일명: useFloorMarkings.ts
 * 설명: 도형 작성 상태와 입력 처리
 * 작성자: hwlee
 * 작성일자: 2026-12-02
 */
import { computed, ref, shallowRef, watch } from 'vue'
import {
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

/** 바닥 클릭과 도형 스타일 및 확정 작업을 같은 작성 상태로 관리 */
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

  /** 작성 중인 도형 입력 초기화 */
  const reset = () => {
    points.value = []
  }

  /**
   * 마지막 점을 지정하면 도형을 하나의 편집 이력으로 저장
   * @param point 스냅을 반영한 바닥 좌표
   * @returns 저장된 도형 종류 또는 추가 입력 대기 시 undefined 반환
   */
  const addPoint = (point: FloorPoint) => {
    const last = points.value.at(-1)
    if (last?.x === point.x && last.y === point.y) return

    const boundary = [...points.value, point]
    const { shape } = style.value

    if (boundary.length < floorMarkingPointCount[shape]) {
      points.value = boundary
      return
    }

    // 검증 실패 시 시작점을 유지하여 끝점 재지정 허용
    selectedId.value = saveFloorMarking(studio, reference(), { ...draft.value, points: boundary })
    reset()
    studio.message = '도형을 추가했습니다.'
    return shape
  }

  /** 마지막 입력 좌표 취소 */
  const removeLastPoint = () => {
    points.value = points.value.slice(0, -1)
  }

  /** 도형 외형 속성 반영 */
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
    studio.message = '도형 설정을 적용했습니다.'
  }

  /** 선택 항목과 연관 자원 해제 */
  const remove = () => {
    if (!selected.value) return
    deleteFloorMarking(studio, selectedId.value)
    selectedId.value = ''
    studio.message = '도형을 삭제했습니다.'
  }

  watch(() => style.value.shape, reset)

  return {
    style,
    points,
    selectedId,
    markings,
    selected,
    draft,
    addPoint,
    removeLastPoint,
    reset,
    applyAppearance,
    remove,
  }
}
