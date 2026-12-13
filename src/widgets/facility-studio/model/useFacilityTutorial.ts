/**
 * 파일명: useFacilityTutorial.ts
 * 설명: 튜토리얼 연습 장면과 카메라 및 편집 세션의 복원 관리
 * 작성자: 이희원
 * 작성일자: 2026-12-07
 */
import { userMessage } from '@/shared/lib/feedback.ts'
import { computed, nextTick, ref, shallowRef, watch, type Ref } from 'vue'
import type { FacilityMenu } from '@/features/facility-editor/model/facilityMenu.ts'
import {
  emptyFacilityDocument,
  type FacilityAsset,
  type FacilityInstance,
  type FloorPoint,
} from '@bem/map3d'
import {
  defaultTransformSnap,
  type TransformSnapStep,
} from '@/widgets/facility-studio/lib/transformSnap.ts'
import { DEFAULT_LAYERS, type Layers } from '@/entities/map/model/view.ts'
import type { useFacilityPanels } from '@/widgets/facility-studio/model/useFacilityPanels.ts'
import type { useFacilityPose } from '@/widgets/facility-studio/model/useFacilityPose.ts'
import {
  tutorialAssetId,
  type TutorialScenario,
  type TutorialState,
} from '@/widgets/facility-studio/lib/sceneTutorial.ts'
import type {
  FacilityTool,
  FacilityScene,
  FacilityMode,
  FacilityBuildingView,
  FacilityEditor,
  FacilityMapEditor,
} from './facilityWorkspaceTypes.ts'
import type { useFacilitySelection } from './useFacilitySelection.ts'
import type { useFacilityFloorTools } from './useFacilityFloorTools.ts'

type TutorialContext = Pick<
  ReturnType<typeof useFacilityFloorTools>,
  'floorId' | 'floorDraft' | 'floorMaterial'
> & {
  studio: FacilityEditor
  map: FacilityMapEditor
  layers: () => Layers | undefined
  scene: Ref<FacilityScene | undefined>
  menu: Ref<FacilityMenu>
  workspace: Ref<FacilityMode>
  buildingView: Ref<FacilityBuildingView>
  tool: Ref<FacilityTool>
  wallHostId: Ref<string>
  ceilingHostId: Ref<string>
  catalogOpen: Ref<boolean>
  catalogCategory: Ref<NonNullable<FacilityAsset['catalogCategory']>>
  sitePreview: Ref<boolean>
  ceilingHeight: Ref<number>
  wallSize: { thickness: number; height: number }
  showCeilingInStructure: Ref<boolean>
  showBuildingInEquipment: Ref<boolean>
  snapStep: Ref<TransformSnapStep>
  error: Ref<string>
  panelPreferences: ReturnType<typeof useFacilityPanels>['panelPreferences']
  pose: ReturnType<typeof useFacilityPose>['pose']
  wallStart: Ref<FloorPoint | undefined>
  ceilingStart: Ref<FloorPoint | undefined>
  cancelWallMount: () => void
  toggleSitePreview: () => void
  structures: ReturnType<typeof useFacilitySelection>['structures']
  floorAreas: ReturnType<typeof useFacilityFloorTools>['floorAreas']
  reportDirty: (value: boolean) => void
}

/** 튜토리얼 연습 장면과 카메라 및 편집 세션의 복원 관리 */
export const useFacilityTutorial = ({
  studio,
  map,
  layers,
  scene,
  menu,
  workspace,
  buildingView,
  tool,
  floorId,
  floorAreas,
  wallHostId,
  ceilingHostId,
  catalogOpen,
  catalogCategory,
  sitePreview,
  ceilingHeight,
  wallSize,
  floorMaterial,
  showCeilingInStructure,
  showBuildingInEquipment,
  snapStep,
  error,
  panelPreferences,
  pose,
  floorDraft,
  wallStart,
  ceilingStart,
  cancelWallMount,
  toggleSitePreview,
  structures,
  reportDirty,
}: TutorialContext) => {
  // 연습 상태와 시나리오 선택 화면의 표시 관리
  const tutorialChooser = ref(false)

  const tutorial = shallowRef<TutorialScenario>()

  const tutorialRestoring = ref(false)

  // 원본 이차원 문서와 분리한 연습용 삼차원 바닥 지도 구성
  const tutorialMap = computed(() =>
    tutorial.value
      ? {
          ...map.document,
          units: 'mm' as const,
          nodes: [],
          edges: [],
          ports: [],
          shapes: [],
          layout: undefined,
        }
      : map.document,
  )

  const tutorialLayers = computed(() =>
    tutorial.value
      ? { ...DEFAULT_LAYERS, nodes: false, edges: false, ports: false, grid: true }
      : (layers() ?? DEFAULT_LAYERS),
  )

  const tutorialExplorerSelected = ref(false)

  const tutorialPlacement = shallowRef<FacilityInstance>()

  const tutorialInstance = computed(() =>
    tutorial.value
      ? studio.document.instances.find(({ assetId }) => assetId === tutorialAssetId)
      : undefined,
  )

  let restoreTutorialSession: ((restoreView: boolean) => Promise<void>) | undefined

  const tutorialStarting = ref(false)

  // 연습 중에만 기존 선택 및 설계 상태를 관찰하는 완료 조건 구성
  const tutorialState = computed<TutorialState>(() => {
    const instance = tutorialInstance.value
    const initialX = tutorialPlacement.value?.position.x ?? 0
    return {
      menu: menu.value,
      catalog: catalogOpen.value,
      tool: tool.value,
      assetId: studio.selectedAssetId,
      instanceId: instance?.id ?? '',
      selectedFromExplorer: tutorialExplorerSelected.value,
      name: pose.name,
      storedName: instance?.name ?? '',
      x: Number(pose.x),
      storedX: instance?.position.x ?? 0,
      initialX,
      targetX: Math.round(initialX + 1000),
      floorCount: floorAreas.value.length,
      floorMaterial: floorAreas.value[0]?.material ?? '',
      walls: tutorial.value ? structures.value.filter(({ role }) => role === 'wall').length : 0,
      ceilings: tutorial.value
        ? structures.value.filter(({ role }) => role === 'ceiling').length
        : 0,
      ceilingVisible: showCeilingInStructure.value,
    }
  })

  /** 연습 종료 시 원래 설계와 선택 및 표시 상태 복원 */
  const finishTutorial = async (restoreView = true) => {
    const restore = restoreTutorialSession
    restoreTutorialSession = undefined
    if (!restore) return
    tutorialRestoring.value = true
    try {
      await restore(restoreView)
    } finally {
      tutorialRestoring.value = false
    }
  }

  /** 원래 설계를 보존하고 외부 파일을 변경하지 않는 연습 장면 초기화 */
  const startTutorial = async (scenario: TutorialScenario) => {
    if (
      studio.busy ||
      tutorial.value ||
      tutorialRestoring.value ||
      floorDraft.value ||
      wallStart.value ||
      ceilingStart.value
    )
      return
    const session = studio.captureSession()
    const camera = scene.value?.captureView()
    const previous = {
      menu: menu.value,
      workspace: workspace.value,
      buildingView: buildingView.value,
      tool: tool.value,
      floorId: floorId.value,
      wallHostId: wallHostId.value,
      ceilingHostId: ceilingHostId.value,
      catalogOpen: catalogOpen.value,
      catalogCategory: catalogCategory.value,
      sitePreview: sitePreview.value,
      ceilingHeight: ceilingHeight.value,
      wallSize: { ...wallSize },
      floorMaterial: floorMaterial.value,
      ceilingVisible: showCeilingInStructure.value,
      buildingVisible: showBuildingInEquipment.value,
      snap: snapStep.value,
      error: error.value,
      panels: { ...panelPreferences },
      pose: { ...pose },
    }
    restoreTutorialSession = async (restoreView) => {
      tutorial.value = undefined
      tutorialStarting.value = false
      floorDraft.value = undefined
      wallStart.value = undefined
      ceilingStart.value = undefined
      cancelWallMount()
      if (sitePreview.value) toggleSitePreview()
      studio.restoreSession(session)
      reportDirty(false)
      menu.value = previous.menu
      workspace.value = previous.workspace
      buildingView.value = previous.buildingView
      tool.value = previous.tool
      floorId.value = previous.floorId
      wallHostId.value = previous.wallHostId
      ceilingHostId.value = previous.ceilingHostId
      catalogOpen.value = previous.catalogOpen
      catalogCategory.value = previous.catalogCategory
      ceilingHeight.value = previous.ceilingHeight
      floorMaterial.value = previous.floorMaterial
      showCeilingInStructure.value = previous.ceilingVisible
      showBuildingInEquipment.value = previous.buildingVisible
      snapStep.value = previous.snap
      error.value = previous.error
      Object.assign(wallSize, previous.wallSize)
      Object.assign(panelPreferences, previous.panels)
      tutorialPlacement.value = undefined
      tutorialExplorerSelected.value = false
      if (!restoreView) return
      await nextTick()
      Object.assign(pose, previous.pose)
      await scene.value?.setDocument(session.document)
      scene.value?.retainAssets([])
      if (previous.sitePreview) toggleSitePreview()
      if (camera) scene.value?.restoreView(camera)
    }
    tutorialStarting.value = true
    tutorial.value = scenario
    tutorialChooser.value = false
    tutorialPlacement.value = undefined
    tutorialExplorerSelected.value = false
    try {
      /** 연습 문서 전환 중에도 원본 미저장 설계의 종료 확인 유지 */
      reportDirty(studio.dirty)
      error.value = ''
      scene.value?.retainAssets(session.document.assets)
      if (sitePreview.value) toggleSitePreview()
      catalogOpen.value = false
      menu.value = 'Help'
      workspace.value = 'equipment'
      buildingView.value = 'structure'
      tool.value = 'select'
      floorId.value = ''
      wallHostId.value = ''
      ceilingHostId.value = ''
      catalogCategory.value = 'equipment'
      showCeilingInStructure.value = false
      showBuildingInEquipment.value = false
      snapStep.value = defaultTransformSnap
      ceilingHeight.value = 3000
      floorMaterial.value = 'concrete'
      Object.assign(wallSize, { thickness: 150, height: 2600 })
      Object.assign(panelPreferences, { contextOpen: true, inspectorOpen: true, explorer: 220 })
      const practice = emptyFacilityDocument()
      practice.assets = [
        {
          id: tutorialAssetId,
          name: '연습용 설비',
          kind: 'equipment',
          catalogCategory: 'equipment',
          parts: [
            {
              id: 'body',
              name: '본체',
              shape: 'box',
              position: { x: 0, y: 0, z: 400 },
              size: { x: 1000, y: 600, z: 800 },
              rotation: 0,
              color: '#e49134',
            },
          ],
        },
      ]
      studio.loadDocument(practice, '튜토리얼 연습')
      await nextTick()
      scene.value?.setMap(tutorialMap.value, map.theme, tutorialLayers.value)
      await scene.value?.setDocument(practice)
      scene.value?.fit(true)
      tutorialStarting.value = false
    } catch (cause) {
      await finishTutorial()
      error.value = userMessage(cause, '연습 화면을 열 수 없습니다. 다시 시도해 주세요.')
    }
  }

  // 배치 직후 좌표를 한 번 기록하여 이동과 실행 취소 결과 대조
  watch(
    tutorialInstance,
    (instance) => {
      if (instance && !tutorialPlacement.value) tutorialPlacement.value = instance
    },
    { flush: 'sync' },
  )

  return {
    tutorialChooser,
    tutorial,
    tutorialRestoring,
    tutorialMap,
    tutorialLayers,
    tutorialExplorerSelected,
    tutorialInstance,
    tutorialStarting,
    tutorialState,
    finishTutorial,
    startTutorial,
  }
}
