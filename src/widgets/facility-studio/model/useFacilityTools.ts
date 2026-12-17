/**
 * 파일명: useFacilityTools.ts
 * 설명: 작업 화면의 도구 선택과 투영 모드 및 측정 초안 수명 관리
 * 작성자: 이희원
 * 작성일자: 2026-12-12
 */

import { computed, nextTick, ref, shallowRef, watch } from 'vue'
import type {
  FacilityMapEditor,
  FacilityScene,
  FacilityTool,
  FacilityMode,
  FacilityBuildingView,
} from './facilityWorkspaceTypes.ts'
import type { Point3 } from '@bem/map3d'
import type { FacilityMenu } from '@/features/facility-editor/model/facilityMenu.ts'
import {
  defaultTransformSnap,
  type TransformSnapStep,
} from '@/widgets/facility-studio/lib/transformSnap.ts'
import { DEFAULT_LAYERS, type Layers } from '@/entities/map/model/view.ts'

/**
 * 지도 세션의 표시 상태 및 입력 도구 구성
 * @param map 현재 지도와 배경 정보
 * @param layers 지도 레이어 표시 여부
 * @returns 장면 참조와 도구 전환 및 측정 명령
 */
export const useFacilityTools = (map: FacilityMapEditor, layers: () => Layers | undefined) => {
  const host = ref<HTMLElement>()
  const scene = shallowRef<FacilityScene>()
  /** 캔버스 호스트를 연결하고 해제 시 참조 정리 */
  const bindHost = (element: unknown) => {
    host.value = element instanceof HTMLElement ? element : undefined
  }

  // 편집 모드와 독립적으로 리본에 표시할 작업 메뉴 정의
  const menu = ref<FacilityMenu>('Facility')
  /** 설비 메뉴 전환에 따른 도구 상태 갱신 */
  const setMenu = (value: FacilityMenu) => {
    menu.value = value
  }

  const workspace = ref<FacilityMode>('equipment')
  const showBuildingInEquipment = ref(false)
  const equipmentGuides = computed(
    () => workspace.value === 'equipment' && !showBuildingInEquipment.value,
  )
  const buildingView = ref<FacilityBuildingView>('structure')
  // 구조 배치 중 천장과 부착 모델의 가림을 해제하는 화면 표시 상태 관리
  const showCeilingInStructure = ref(false)
  const ceilingGuides = computed(
    () =>
      workspace.value === 'building' &&
      buildingView.value === 'structure' &&
      !showCeilingInStructure.value,
  )
  const layoutOpen = ref(false)
  const floorPlanVisible = ref<boolean>()
  const showFloorPlan = computed(() => floorPlanVisible.value ?? !!map.document.layout?.visible)
  const showGrid = computed(() => layers()?.grid ?? DEFAULT_LAYERS.grid)
  const snapStep = ref<TransformSnapStep>(defaultTransformSnap)
  const tool = ref<FacilityTool>('select')
  const sceneTool = computed(() => {
    if (tool.value === 'ceiling') return 'place'
    if (tool.value === 'opening' || tool.value === 'door' || tool.value === 'window')
      return 'attach'
    return tool.value
  })

  const sitePreview = ref(false)
  const measurement = shallowRef<Point3[]>([])
  /** 지도 편집 위치를 보존한 채 현장 눈높이 미리보기로 전환 */
  const toggleSitePreview = () => {
    if (!scene.value) return
    if (
      tool.value === 'wall' ||
      tool.value === 'ceiling' ||
      tool.value === 'paint' ||
      tool.value === 'floor'
    )
      tool.value = 'select'
    layoutOpen.value = false
    sitePreview.value = !sitePreview.value
    scene.value.setSitePreview(sitePreview.value)
  }
  /** 다음 레이아웃 갱신 후 구조 도구에 평면 카메라 적용 */
  const fitTop = () => {
    void nextTick(() => scene.value?.fit(true))
  }
  /** 처음 두 점으로 치수를 읽고 다음 클릭에서 새 측정 시작 */
  const addMeasurePoint = (point: Point3) => {
    measurement.value = measurement.value.length === 1 ? [...measurement.value, point] : [point]
  }

  watch(tool, (value) => {
    if (value !== 'measure') measurement.value = []
  })
  return {
    host,
    scene,
    bindHost,
    menu,
    setMenu,
    workspace,
    showBuildingInEquipment,
    equipmentGuides,
    buildingView,
    showCeilingInStructure,
    ceilingGuides,
    layoutOpen,
    floorPlanVisible,
    showFloorPlan,
    showGrid,
    snapStep,
    tool,
    sceneTool,
    sitePreview,
    measurement,
    toggleSitePreview,
    fitTop,
    addMeasurePoint,
  }
}
