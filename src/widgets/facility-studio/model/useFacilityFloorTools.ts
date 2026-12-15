/**
 * 파일명: useFacilityFloorTools.ts
 * 설명: 바닥 경계와 표시 도안의 초안 및 편집 기능 연결
 * 작성자: 이희원
 * 작성일자: 2026-12-07
 */
import { computed, nextTick, ref, toRef, type Ref } from 'vue'
import {
  applyFloorBoundary as writeFloorBoundary,
  moveFloorArea,
  removeFloorArea,
  updateFloorArea,
} from '@/features/facility-editor/model/floorEditing.ts'
import { resolveFloorSeams, type FloorArea, type FloorMaterial, type FloorPoint } from '@bem/map3d'
import { useFloorMarkings } from '@/widgets/facility-studio/model/useFloorMarkings.ts'
import type {
  FacilityTool,
  FacilityEditor,
  FacilityMapEditor,
  FacilityReference,
  FacilityAttempt,
} from './facilityWorkspaceTypes.ts'

type FloorToolsContext = {
  studio: FacilityEditor
  map: FacilityMapEditor
  tool: Ref<FacilityTool>
  reference: Ref<FacilityReference>
  attempt: FacilityAttempt
  isPractice: () => boolean
  preparePaintView: () => void
  fitPaintView: () => void
}

/** 바닥 경계와 표시 도안의 초안 및 편집 기능 연결 */
export const useFacilityFloorTools = ({
  studio,
  map,
  tool,
  reference,
  attempt,
  isPractice,
  preparePaintView,
  fitPaintView,
}: FloorToolsContext) => {
  const floorId = toRef(studio, 'selectedFloorId')

  const floorAreas = computed(() => studio.document.floors ?? [])

  const selectedFloor = toRef(() => studio.selectedFloor)

  const floorDraft = computed(() => tool.value === 'floor')

  const floorMaterial = ref<FloorMaterial>('concrete')
  const seamOverride = ref<boolean>()
  const floorSeams = computed({
    get: () => resolveFloorSeams({ material: floorMaterial.value, showSeams: seamOverride.value }),
    set: (value: boolean) => {
      seamOverride.value = value
    },
  })

  // 바닥 영역을 선택하고 모델 선택 및 변형 핸들을 해제
  /** 바닥 편집 대상 지정 */
  const selectFloor = (id: string) => {
    floorId.value = id
    studio.selectedId = null
    tool.value = 'select'
  }

  /** 실측 지도의 사각 바닥 드래그 시작 */
  const startFloor = () =>
    attempt(() => {
      if (!isPractice() && map.document.units !== 'mm')
        throw new Error('바닥을 배치하기 전에 2D 맵 축척을 확정하세요.')
      studio.selectedId = null
      floorId.value = ''
      seamOverride.value = undefined
      tool.value = 'floor'
    })

  const paint = useFloorMarkings(studio, () => reference.value)

  const {
    style: paintStyle,
    selectedId: paintSelection,
    points: paintPoints,
    markings,
    canFinish: canFinishPaint,
  } = paint

  /** 위에서 보며 바닥에 페인트 도형을 지정하는 도구 실행 */
  const togglePaintTool = () => {
    if (tool.value === 'paint') {
      tool.value = 'select'
      return
    }
    attempt(() => {
      if (map.document.units !== 'mm' && !isPractice())
        throw new Error('먼저 기준 맵의 실측 축척을 설정하세요.')
      studio.selectedId = null
      floorId.value = ''
      preparePaintView()
      tool.value = 'paint'
      void nextTick(fitPaintView)
    })
  }

  /** 페인트 영역 확정 */
  const finishPaint = () => {
    if (!studio.busy && paint.canFinish.value) attempt(() => paint.finish())
  }

  /** 새 사각형이나 현재 선택한 영역의 크기 변경을 설계 이력에 반영 */
  const applyFloorBoundary = (points: FloorPoint[], replaceId?: string) => {
    const showSeams = tool.value === 'floor' ? seamOverride.value : undefined
    selectFloor(
      writeFloorBoundary(
        studio,
        reference.value,
        floorMaterial.value,
        points,
        replaceId,
        showSeams,
      ),
    )
  }

  /** 바닥 속성 변경 반영 */
  const updateFloor = (area: FloorArea) => attempt(() => updateFloorArea(studio, area))

  /** 바닥 순서 이동 */
  const moveFloor = (offset: number) => attempt(() => moveFloorArea(studio, floorId.value, offset))

  /** 선택한 바닥 영역 제거 */
  const removeFloor = () => {
    attempt(() => removeFloorArea(studio, floorId.value))
    floorId.value = ''
  }

  /** 캔버스의 Enter 입력으로 작성 중인 페인트 선 확정 */
  const finishDrawingOnEnter = (event: KeyboardEvent) => {
    if (!(event.target instanceof HTMLCanvasElement) || event.isComposing) return
    if (tool.value === 'paint' && paintStyle.value.shape === 'line' && paint.canFinish.value) {
      event.preventDefault()
      finishPaint()
    }
  }

  return {
    floorId,
    floorAreas,
    selectedFloor,
    floorDraft,
    floorMaterial,
    floorSeams,
    selectFloor,
    startFloor,
    paint,
    paintStyle,
    paintSelection,
    paintPoints,
    markings,
    canFinishPaint,
    togglePaintTool,
    finishPaint,
    applyFloorBoundary,
    updateFloor,
    moveFloor,
    removeFloor,
    finishDrawingOnEnter,
  }
}
