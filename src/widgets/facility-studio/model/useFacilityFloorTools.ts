/**
 * 파일명: useFacilityFloorTools.ts
 * 설명: 바닥 경계와 표시 도안의 초안 및 편집 기능 연결
 * 작성자: 이희원
 * 작성일자: 2026-12-07
 */
import { computed, nextTick, ref, shallowRef, watch, type Ref } from 'vue'
import {
  applyFloorBoundary as writeFloorBoundary,
  moveFloorArea,
  removeFloorArea,
  updateFloorArea,
} from '@/features/facility-editor/model/floorEditing.ts'
import type { FloorArea, FloorMaterial, FloorPoint } from '@bem/map3d'
import { extendFloorBoundary } from '@/entities/facility/model/floorPlacement.ts'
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
  const floorId = ref('')

  const floorAreas = computed(() => studio.document.floors ?? [])

  const selectedFloor = computed(() => floorAreas.value.find((area) => area.id === floorId.value))

  const floorDraft = shallowRef<{
    shape: 'rectangle' | 'polygon'
    points: FloorPoint[]
    replaceId?: string
  }>()

  const floorMaterial = ref<FloorMaterial>('concrete')

  const floorGuide = computed(() => {
    const draft = floorDraft.value
    if (!draft) return ''
    if (draft.shape === 'rectangle')
      return draft.points.length ? '맞은편 모서리를 클릭하세요.' : '첫 번째 모서리를 클릭하세요.'
    if (draft.points.length < 3) return '경계점을 3개 이상 클릭하세요.'
    return '첫 점 ①을 클릭하거나 Enter를 눌러 바닥을 적용하세요.'
  })

  // 바닥 영역을 선택하고 모델 선택 및 변형 핸들을 해제
  /** 바닥 편집 대상 지정 */
  const selectFloor = (id: string) => {
    floorId.value = id
    studio.selectedId = null
    tool.value = 'select'
  }

  /** 바닥 지점 입력을 시작하고 기존 경계를 다시 그리는 경우 수정 대상을 고정 */
  const startFloor = (shape: 'rectangle' | 'polygon', replaceId?: string) => {
    attempt(() => {
      if (!isPractice() && map.document.units !== 'mm')
        throw new Error('바닥을 배치하기 전에 2D 맵 축척을 확정하세요.')
      studio.selectedId = null
      floorId.value = replaceId ?? ''
      floorDraft.value = { shape, points: [], replaceId }
      tool.value = 'floor'
    })
  }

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

  /** 바닥 경계 입력 반영 */
  const applyFloorBoundary = (points: FloorPoint[], replaceId?: string) => {
    selectFloor(writeFloorBoundary(studio, reference.value, floorMaterial.value, points, replaceId))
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

  /** 마지막 점을 첫 점과 연결하여 다각형을 완성 */
  const finishFloor = () => {
    const draft = floorDraft.value
    if (draft?.shape === 'polygon' && draft.points.length >= 3)
      attempt(() => applyFloorBoundary(draft.points, draft.replaceId))
  }

  /** 캔버스의 Enter 입력으로 작성 중인 라인과 다각형 확정 */
  const finishDrawingOnEnter = (event: KeyboardEvent) => {
    if (!(event.target instanceof HTMLCanvasElement) || event.isComposing) return
    if (tool.value === 'paint') {
      if (paintStyle.value.shape === 'line' && paint.canFinish.value) {
        event.preventDefault()
        finishPaint()
      }
      return
    }
    if (!floorDraft.value) return
    if (floorDraft.value.shape !== 'polygon' || floorDraft.value.points.length < 3) return
    event.preventDefault()
    finishFloor()
  }

  /** 그리는 도중 마지막으로 찍은 꼭짓점을 제거 */
  const undoFloorPoint = () => {
    const draft = floorDraft.value
    if (draft) floorDraft.value = { ...draft, points: draft.points.slice(0, -1) }
  }

  /** 현재 바닥 경계 초안에 뷰포트의 입력 좌표 적용 */
  const appendFloorPoint = (point: FloorPoint) => {
    const draft = floorDraft.value
    if (!draft) return

    const { points, closed } = extendFloorBoundary(draft.shape, draft.points, point)
    if (closed) applyFloorBoundary(points, draft.replaceId)
    else floorDraft.value = { ...draft, points }
  }

  watch(
    () => studio.selectedIds,
    (ids) => {
      if (ids.length) floorId.value = ''
    },
  )

  return {
    floorId,
    floorAreas,
    selectedFloor,
    floorDraft,
    floorMaterial,
    floorGuide,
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
    finishFloor,
    finishDrawingOnEnter,
    undoFloorPoint,
    appendFloorPoint,
  }
}
