/**
 * 파일명: useFacilityWorkspace.ts
 * 설명: 시설 작업 화면 상태 및 렌더러와 편집 명령 조합
 * 작성자: 이희원
 * 작성일자: 2026-12-07
 */
import { applyWallSplit, type WallSplit } from '../lib/editableWall.ts'
import { userMessage, confirmAction } from '@/shared/lib/feedback.ts'
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { registerFacilityCommands } from '@/widgets/facility-studio/model/registerFacilityCommands.ts'
import { useFacilityEditor } from '@/features/facility-editor/model/studio.ts'
import { useEditor } from '@/features/map-editor/model/editor.ts'
import { useLightDesign } from './useLightDesign.ts'
import { useFacilityTools } from './useFacilityTools.ts'
import {
  mapGeometryKey,
  resolveFacilityInstance,
  wallMountFrame,
  type FloorPoint,
} from '@bem/map3d'
import { floorRectangle } from '@/entities/facility/model/floorPlacement.ts'
import { DEFAULT_LAYERS, type Layers } from '@/entities/map/model/view.ts'
import type { MapLayout } from '@/entities/map/model/map.ts'
import { useFacilityPanels } from '@/widgets/facility-studio/model/useFacilityPanels.ts'
import { useFacilityViewport } from '@/widgets/facility-studio/model/useFacilityViewport.ts'
import { useFacilityPose } from '@/widgets/facility-studio/model/useFacilityPose.ts'
import { useFacilityModelImport } from '@/widgets/facility-studio/model/useFacilityModelImport.ts'
import {
  createSceneGroups,
  type SceneExplorerEntry,
} from '@/widgets/facility-studio/model/sceneExplorer.ts'

import { useFacilitySelection } from './useFacilitySelection.ts'
import { useFacilityFloorTools } from './useFacilityFloorTools.ts'
import { useFacilityCatalog } from './useFacilityCatalog.ts'
import { useFacilityBuilding } from './useFacilityBuilding.ts'
import { useFacilityTutorial } from './useFacilityTutorial.ts'
import { useBuildingModel } from './useBuildingModel.ts'
import { useFacilityRibbon } from './useFacilityRibbon.ts'

type WorkspaceEvents = {
  layer: (key: keyof Layers, visible: boolean) => void
  draftDirty: (value: boolean) => void
}

/** 시설 화면의 수명과 공통 편집 상태 연결 */
export const useFacilityWorkspace = (layers: () => Layers | undefined, events: WorkspaceEvents) => {
  const setLayer = events.layer
  const studio = useFacilityEditor()
  const map = useEditor()
  /** 실습 세션 여부 확인 */
  const isPractice = () => !!tutorial.value

  const {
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
  } = useFacilityTools(map, layers)
  const {
    sizeLimits,
    panelPreferences,
    panelLayout,
    startPanelResize,
    movePanelResize,
    finishPanelResize,
    resizePanelByKey,
  } = useFacilityPanels(() => !!tutorial.value)

  const hasSceneContent = computed(
    () =>
      studio.document.assets.length > 0 ||
      floorAreas.value.length > 0 ||
      !!studio.document.floorMarkings?.length,
  )

  const error = ref('')

  const reference = computed(() => ({
    name: map.sourceName,
    geometryKey: mapGeometryKey(map.document.nodes),
  }))

  /**
   * 편집 명령의 예외를 화면 상태로 변환하고 정상 처리 시 이전 오류를 해제하는 작업 실행
   *
   * @param action 검증 범위 안에서 실행할 편집 명령
   * @returns 편집 명령 적용 여부
   */
  const attempt = (action: () => void) => {
    try {
      action()
      error.value = ''
      return true
    } catch (e) {
      error.value = userMessage(e, '설비 편집을 완료할 수 없습니다. 선택 항목을 확인해 주세요.')
      return false
    }
  }

  /** 기존 2D 맵의 객체를 유지하면서 3D에서 추적할 도면 배경 적용 */
  const applyDrawingLayout = (layout: MapLayout) => {
    if (attempt(() => map.setLayout(layout))) {
      floorPlanVisible.value = true
      void nextTick(() => scene.value?.fit(true))
    }
  }

  const {
    floorId,
    floorAreas,
    selectedFloor,
    floorDraft,
    floorMaterial,
    floorSeams,
    selectFloor,
    startFloor: beginFloor,
    paint,
    paintStyle,
    paintSelection,
    paintPoints,
    markings,
    togglePaintTool,
    applyFloorBoundary,
    updateFloor,
    moveFloor,
    removeFloor,
  } = useFacilityFloorTools({
    studio,
    map,
    tool,
    reference,
    attempt,
    isPractice,
    preparePaintView: () => {
      catalogOpen.value = false
      panelPreferences.contextOpen = true
      menu.value = 'Building'
    },
    fitPaintView: () => {
      scene.value?.fit(true)
      host.value?.querySelector('canvas')?.focus()
    },
  })
  const selection = useFacilitySelection({ studio, map, tool, attempt })
  const {
    selectedModel,
    attachmentTargets,
    assetById,
    structures,
    wallTargets,
    ceilingTargets,
    structureIds,
    independentInstances,
    selectedStructureRole,
    selectedWall,
    focusedOpening,
    selectedOpening,
    selectedIds,
    multiSelected,
    canResizeSelection,
    batchOffset,
    selectInstances,
    applyBatchOffset,
    attachedWall,
    linkedWallOpening,
    doorSwingAssets,
    canSwingLinkedDoor,
    canAttachSelection,
  } = selection
  const {
    appendStructurePoint,
    wallHostId,
    ceilingHostId,
    ceilingStart,
    ceilingHeight,
    mountAsset,
    mountKind,
    wallMountDimensions,
    openDoorOnPlacement,
    wallStart,
    wallMode,
    wallSize,
    applyWallDoors,
    attachOpening,
    placeWallBetweenPoints,
    wallMounts,
    toggleLinkedDoor,
    chosenOpeningWall,
    openingWallTargets,
    openingWall,
    createMountedOpening,
    wallFrame,
    ceilingFrame,
    ceilingFixtures,
    openWall,
    openCeiling,
    markAsWall,
    attachSelected,
    startCeiling,
    placeCeilingBetweenPoints,
    addOpeningToWall,
    focusWallOpening,
    selectWallOpening,
    toggleSelectedDoor,
    selectWallObject,
    cancelWallMount,
    selectWallMountAsset,
    getWallMount,
    mountWallAtPointer,
    placeMountedAsset,
    placePendingMount,
    moveWallObject,
    moveCeilingFixture,
    beginWall,
    wallPreset,
    ceilingPreset,
  } = useFacilityBuilding({
    studio,
    map,
    workspace,
    buildingView,
    tool,
    sitePreview,
    snapStep,
    floorId,
    reference,
    attempt,
    isPractice,
    fitTop,
    selection,
  })

  /** 새 벽의 입력이 시작되면 도면과 뷰포트에 작업 화면 연결 */
  const startWall = () => {
    if (!beginWall()) return false
    catalogOpen.value = false
    if (map.document.layout) floorPlanVisible.value = true
    fitTop()
    return true
  }

  /** 바닥을 그릴 때 도면 기준 평면 카메라 적용 */
  const startFloor = () => {
    if (tool.value === 'floor') {
      tool.value = 'select'
      return
    }
    if (!beginFloor()) return
    catalogOpen.value = false
    fitTop()
  }

  const showScene = computed(
    () =>
      sitePreview.value || workspace.value === 'equipment' || buildingView.value === 'structure',
  )
  const mounting = computed(
    () => workspace.value === 'building' && buildingView.value !== 'structure',
  )

  const {
    placementPort,
    draggedAsset,
    catalogDropTarget,
    catalogOpen,
    catalogCategory,
    catalogLoading,
    catalogAssets,
    registeredCatalogIds,
    placedCatalogIds,
    designerOpen,
    editingAsset,
    openDesigner,
    applyModel,
    mapCenter,
    placeCenter,
    placeAtPort,
    openCatalog,
    chooseCatalogModel,
    endCatalogDrag,
    startCatalogDrag,
    allowCatalogDrop,
    leaveCatalogDrop,
    dropCatalogModel,
    removeCatalogModels,
    registerDefaultModels,
    takeDraggedAsset,
  } = useFacilityCatalog({
    studio,
    map,
    scene,
    host,
    workspace,
    buildingView,
    tool,
    mounting,
    sitePreview,
    showScene,
    wallStart,
    floorId,
    mountAsset,
    wallPreset,
    snapStep,
    reference,
    error,
    attempt,
    isPractice,
    startWall: () => startWall(),
    selectWallMountAsset: (asset) => selectWallMountAsset(asset),
  })

  /** 실측 스케일을 사용하는 지도에서 부착이나 측정을 시작 */
  const startSiteTool = (mode: 'door' | 'window' | 'opening' | 'measure') => {
    if (mode !== 'measure' && buildingView.value === 'wall') {
      addOpeningToWall(mode)
      return
    }
    attempt(() => {
      if (!tutorial.value && map.document.units !== 'mm')
        throw new Error('먼저 2D 맵의 실측 축척을 설정하세요.')
      if (mode === 'measure') measurement.value = []
      tool.value = mode
    })
  }

  const lights = useLightDesign({
    studio,
    map,
    selection,
    tool,
    scene,
    reference,
    attempt,
    fitTop,
    showScene,
    sitePreview,
    catalogOpen,
  })
  watch(tool, (value) => {
    if (
      value === 'place' &&
      menu.value === 'Lighting' &&
      lights.active.value === studio.asset &&
      lights.canDraw.value
    ) {
      lights.begin('single')
      studio.message = '조명을 놓을 위치를 클릭하거나 리본에서 배치 방식을 선택하세요.'
    }
  })
  watch(menu, (value) => {
    if (value !== 'Building' && tool.value === 'model') tool.value = 'select'
    if (value !== 'Lighting' && tool.value === 'lighting') tool.value = 'select'
  })
  const floorStart = ref<FloorPoint>()
  watch(tool, () => {
    floorStart.value = undefined
  })

  /** 활성 도구에 따라 바닥 클릭을 벽, 설비 또는 도형 배치로 전달 */
  const handleFloorClick = (worldX: number, worldY: number) => {
    attempt(() => {
      const point = { x: worldX, y: worldY }
      if (tool.value === 'lighting') return lights.append(point)
      if (tool.value === 'floor') {
        if (!floorStart.value) floorStart.value = point
        else applyFloorBoundary(floorRectangle(floorStart.value, point))
        return
      }
      if (tool.value === 'paint') {
        if (!studio.busy && paint.addPoint(point) === 'line') tool.value = 'select'
        return
      }
      if (tool.value === 'ceiling' || tool.value === 'wall') return appendStructurePoint(point)
      studio.place(worldX, worldY)
      tool.value = 'select'
    })
  }

  const poseEditor = useFacilityPose({
    studio,
    map,
    selectedModel,
    attempt,
    linkedOpening: () => !!linkedWallOpening.value,
    wallTargets: () => wallTargets.value,
    reportError: (message) => {
      error.value = userMessage(message)
    },
  })
  const { pose, syncPose, applyPose, selectedLight } = poseEditor

  const modelImport = useFacilityModelImport({
    studio,
    catalogCategory,
    catalogLoading,
    catalogAssets: () => catalogAssets.value,
    floorAreas: () => floorAreas.value,
    selectedFloor: () => selectedFloor.value,
    reference,
    isDark: () => map.colorMode === 'dark',
    attempt,
    placementPoint: mapCenter,
    onPlace: (id) => {
      floorId.value = ''
      studio.selectedId = id
      tool.value = 'select'
    },
    onSuccess: () => {
      error.value = ''
    },
  })
  const {
    glbFile,
    glbImportOpen,
    lightEditId,
    openGlbImport,
    openLightSettings,
    importFloorModel,
  } = modelImport

  const sceneGroups = computed(() =>
    createSceneGroups(
      studio.document,
      assetById.value,
      structureIds.value,
      selectedIds.value,
      { id: floorId.value, locked: studio.busy || !!floorDraft.value },
      studio.selectedId && selectedOpening.value
        ? { wallId: studio.selectedId, openingId: selectedOpening.value.id }
        : undefined,
      studio.hiddenLevels,
    ),
  )

  /** 장면 탐색 항목을 기존 바닥과 설비 또는 개구부 선택에 연결 */
  const selectExplorerItem = (item: SceneExplorerEntry, toggle: boolean) => {
    if (tutorial.value && item.kind === 'instance' && item.id === tutorialInstance.value?.id)
      tutorialExplorerSelected.value = true
    if (item.disabled) return
    if (item.kind === 'floor') selectFloor(item.id)
    else if (item.kind === 'opening' && item.parentId) selectWallOpening(item.parentId, item.id)
    else if (item.kind === 'instance') selectInstances([item.id], toggle ? 'toggle' : 'replace')
  }

  /** 선택한 벽의 정면 편집 활성화 */
  const showWallEditor = (wallId: string) => {
    switchWorkspace('building')
    menu.value = 'Building'
    if (buildingView.value !== 'wall') switchBuildingView('wall')
    openWall(wallId)
  }

  /**
   * 확인한 원본이 그대로 있을 때만 벽체 분리 후 정면 편집 진입
   * @param id 더블클릭한 배치 식별자
   * @param split 외부 모델에 필요한 선택 부품 분리안
   */
  const editWall = async (id: string, split?: WallSplit) => {
    if (studio.busy || sitePreview.value) return
    if (!split) {
      if (wallTargets.value.some((item) => item.instance.id === id)) showWallEditor(id)
      return
    }
    const before = studio.document
    const solid = before.instances.find((item) => item.id === id)?.solid
    if (solid && (map.readOnly || studio.frozenSelection)) return
    const { x, y, z } = split.asset.parts[0].size
    const accepted = await confirmAction({
      title: solid ? '문·창용 벽체로 변환' : '편집 가능한 벽으로 분리',
      message: solid
        ? `선택한 입체를 폭 ${x} × 두께 ${y} × 높이 ${z} mm의 직선 벽체로 변환할까요?`
        : `${split.wall.name} (폭 ${x} × 두께 ${y} × 높이 ${z} mm)으로 분리하고 나머지를 편집용 부품으로 변환할까요?`,
      detail: solid
        ? '문과 창을 편집할 수 있는 벽으로 전환합니다. 원본 단면과 층 분류를 보관합니다. 표면 광택은 달라질 수 있습니다.'
        : '원본 모델은 카탈로그에 유지합니다. 형상과 기본 색상은 유지되며 반사와 광택은 달라질 수 있습니다. 실행 취소로 되돌릴 수 있습니다.',
      action: solid ? '벽체로 변환' : '벽으로 분리',
    })
    if (
      !accepted ||
      studio.busy ||
      sitePreview.value ||
      studio.document !== before ||
      (solid && (map.readOnly || studio.frozenSelection || studio.selectedId !== id)) ||
      workspace.value !== 'building'
    )
      return
    if (attempt(() => studio.commit((doc) => applyWallSplit(doc, id, split))))
      showWallEditor(split.wall.id)
  }

  /** 선택한 건물 입체를 기존 직선 벽 검사와 변환 절차로 전달 */
  const convertSolidWall = () => {
    const part = modeling.selected.value
    if (!part || !modeling.editable.value || modeling.busy.value || sitePreview.value) return
    const split = scene.value?.solidWall(part)
    if (!split) {
      error.value = '폭과 높이가 두께의 두 배 이상인 직육면체 벽체를 선택하세요.'
      return
    }
    void editWall(part.id, split)
  }

  /**
   * 사용자가 정면 편집을 누른 경우에 해당 벽과 개구부의 상세 편집 활성화
   *
   * @param wallId 상세 편집을 열 벽의 배치 식별자
   * @param openingId 편집할 개구부 식별자
   */
  const showOpeningEditor = (wallId: string, openingId: string) => {
    showWallEditor(wallId)
    focusWallOpening(openingId)
  }

  /** 선택한 부착 객체를 유지하며 벽 정면의 이동 화면 열기 */
  const showWallObjectEditor = () => {
    const id = studio.selectedId
    const wall = attachedWall.value
    if (!id || !wall || buildingLocked.value) return
    showWallEditor(wall.id)
    selectWallObject(id)
  }

  const buildingLocked = computed(() => studio.busy)

  /** 편집 작업 전환 처리 */
  const switchWorkspace = (value: typeof workspace.value) => {
    if (workspace.value === value) return
    if (sitePreview.value) toggleSitePreview()
    workspace.value = value
    switchBuildingView('structure')
    if (value === 'equipment') void nextTick(() => scene.value?.fit())
  }

  /** 건물 편집 시점 전환 */
  const switchBuildingView = (view: typeof buildingView.value) => {
    buildingView.value = view
    catalogOpen.value = false
    mountAsset.value = undefined
    endCatalogDrag()
    layoutOpen.value = false
    tool.value = 'select'
    if (view === 'structure') {
      if (workspace.value === 'building') void nextTick(() => scene.value?.fit(true))
    } else if (view === 'wall') {
      const preferred =
        selectedStructureRole.value === 'wall' ? studio.selectedId : studio.selected?.attachedTo
      const openingId = selectedOpening.value?.id ?? linkedWallOpening.value?.openingId
      openWall(
        wallTargets.value.find(({ instance }) => instance.id === preferred)?.instance.id ||
          wallTargets.value.find(({ instance }) => instance.id === wallHostId.value)?.instance.id ||
          wallTargets.value[0]?.instance.id ||
          '',
      )
      if (wallFrame.value?.instance.wallDoors?.some((opening) => opening.id === openingId))
        focusedOpening.value = openingId ?? ''
    } else {
      const preferred =
        selectedStructureRole.value === 'ceiling' ? studio.selectedId : studio.selected?.attachedTo
      openCeiling(
        ceilingTargets.value.find(({ instance }) => instance.id === preferred)?.instance.id ||
          ceilingTargets.value.find(({ instance }) => instance.id === ceilingHostId.value)?.instance
            .id ||
          ceilingTargets.value[0]?.instance.id ||
          '',
      )
    }
  }

  /** 구조 명령 실행을 선택했을 때 기존 건물 편집 모드로 전환 */
  const runBuildingTool = (action: () => void) => {
    if (workspace.value === 'building') action()
    else {
      switchWorkspace('building')
      void nextTick(action)
    }
  }

  /** 배치 객체 선택 처리 */
  const pickExistingObject = (id: string) => {
    if (id) selectInstances([id], 'replace')
  }

  /** 현재 모델을 선택한 벽면에 붙이는 도구 실행 */
  const startWallMount = () => {
    if (tool.value === 'mount') return cancelWallMount()
    runBuildingTool(() => {
      if (buildingView.value === 'ceiling') switchBuildingView('structure')
      mountKind.value = 'surface'
      mountAsset.value = undefined
      tool.value = 'mount'
      if (
        studio.asset &&
        studio.asset.id !== wallPreset.id &&
        studio.asset.id !== ceilingPreset.id
      ) {
        selectWallMountAsset(studio.asset)
        catalogOpen.value = false
      } else void openCatalog()
    })
  }

  /** 부착 모델 놓기 처리 */
  const dropMountedAsset = (event: DragEvent, point: FloorPoint) => {
    const asset = takeDraggedAsset(event)
    if (!asset || buildingLocked.value) return
    event.preventDefault()
    placeMountedAsset(asset, point, event.altKey)
  }

  // 현재 메뉴나 진행 중인 도구의 설정에 따른 작업 패널 표시
  const hasContext = computed(
    () =>
      sitePreview.value ||
      ['Facility', 'Building', 'Lighting', 'View'].includes(menu.value) ||
      [
        'wall',
        'floor',
        'paint',
        'ceiling',
        'door',
        'window',
        'opening',
        'measure',
        'mount',
      ].includes(tool.value),
  )
  const contextTitle = computed(() => {
    if (sitePreview.value) return '현장 미리보기'
    return {
      Facility: '설비 배치 설정',
      Building: '건물 편집 설정',
      Lighting: '조명 설정',
      View: '화면 표시 설정',
      File: '현재 작업 설정',
      Tools: '현재 작업 설정',
      Help: '사용 도움말',
    }[menu.value]
  })
  const contextOpen = computed(() => hasContext.value && panelPreferences.contextOpen)
  const inspectorOpen = computed(
    () => !sitePreview.value && (catalogOpen.value || panelPreferences.inspectorOpen),
  )

  const {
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
  } = useFacilityTutorial({
    studio,
    map,
    layers,
    scene,
    menu,
    workspace,
    buildingView,
    tool,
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
    reportDirty: events.draftDirty,
  })

  const modeling = useBuildingModel({
    studio,
    map,
    scene,
    reference,
    tool,
    snapStep,
    error,
    visible: () =>
      workspace.value === 'building' && buildingView.value === 'structure' && !sitePreview.value,
    prepare: () => {
      if (workspace.value !== 'building') switchWorkspace('building')
      if (buildingView.value !== 'structure') switchBuildingView('structure')
      menu.value = 'Building'
      catalogOpen.value = false
      panelPreferences.contextOpen = true
      floorId.value = ''
      focusedOpening.value = ''
      mountAsset.value = undefined
    },
  })

  const {
    quickActions,
    openScene,
    saveScene,
    exportScene,
    focusSelection,
    ribbonTitle,
    ribbonActions,
  } = useFacilityRibbon({
    modeling,
    studio,
    map,
    menu,
    workspace,
    buildingView,
    sitePreview,
    tool,
    showScene,
    showGrid,
    setLayer,
    startSiteTool,
    tutorialRestoring,
    tutorialChooser,
    floorDraft,
    paintPoints,
    wallStart,
    ceilingStart,
    hasSceneContent,
    toggleSitePreview,
    catalogOpen,
    catalogCategory,
    mounting,
    wallFrame,
    ceilingFrame,
    openCatalog,
    openDesigner,
    lights,
    selectedLight,
    selectedModel,
    openLightSettings,
    buildingLocked,
    startWallMount,
    showCeilingInStructure,
    runBuildingTool,
    switchBuildingView,
    switchWorkspace,
    startWall,
    startFloor,
    togglePaintTool,
    startCeiling,
    layoutOpen,
    scene,
  })

  /** 장면 미리보기와 실제 문서 변경을 구분하고 편집 잠금 및 무변경 시 원본 복원 */
  const commitTransform = (action: () => void) => {
    if (studio.busy) return false
    const before = studio.document
    return attempt(action) && studio.document !== before
  }
  // 정면 편집을 열지 않고도 선택한 개구부의 부모 벽과 실제 치수 연결
  const openingTarget = computed(() => {
    const wall = studio.selected
    const opening = selectedOpening.value
    if (
      !wall ||
      !opening ||
      studio.selectedIds.length !== 1 ||
      buildingLocked.value ||
      workspace.value !== 'building' ||
      !showScene.value
    )
      return
    const frame = wallMountFrame(
      resolveFacilityInstance(wall, map.document.ports),
      assetById.value.get(wall.assetId),
    )
    if (frame) return { frame, opening }
  })
  watch(openingTarget, () => scene.value?.refreshHandles())
  // 숨긴 층은 화면 투영에서만 제외하고 내보내기와 실행 이력은 원본 유지
  const sceneDocument = computed(() => {
    const doc = studio.document
    if (!studio.hiddenLevels.length || sitePreview.value) return doc
    const hidden = new Set(
      doc.instances
        .filter((i) => studio.hiddenLevels.includes(studio.levelOf(i) ?? ''))
        .map((i) => i.id),
    )
    return {
      ...doc,
      instances: doc.instances.filter(
        (i) => !hidden.has(i.id) && (!i.attachedTo || !hidden.has(i.attachedTo)),
      ),
    }
  })
  const { resetViewport } = useFacilityViewport(
    {
      host,
      map: () => [tutorialMap.value, map.theme, tutorialLayers.value],
      baseMap: () => [map.document, map.theme, layers() ?? DEFAULT_LAYERS],
      document: () => sceneDocument.value,
      selected: () => (studio.frozenSelection ? [] : studio.selectedIds),
      sceneTool,
      activeTool: tool,
      equipmentGuides,
      ceilingGuides,
      measurement,
      snapStep,
      wallDraft: () =>
        tool.value === 'lighting'
          ? [lights.start.value, 25, lights.mode.value === 'grid']
          : tool.value === 'floor' || tool.value === 'ceiling'
            ? [tool.value === 'floor' ? floorStart.value : ceilingStart.value, 25, true]
            : [wallStart.value, wallSize.thickness, wallMode.value === 'rectangle'],
      paintDraft: () => (tool.value === 'paint' ? paint.draft.value : undefined),
      floorOutline: () => [
        ceilingStart.value ? [ceilingStart.value] : (selectedFloor.value?.points ?? []),
        !ceilingStart.value && !!selectedFloor.value,
        !studio.busy && tool.value === 'select' ? selectedFloor.value : undefined,
      ],
      floorPlanVisible,
      mountAsset: () =>
        draggedAsset.value ??
        (tool.value === 'mount'
          ? mountAsset.value
          : tool.value === 'place'
            ? (studio.asset ?? undefined)
            : undefined),
      mountKind,
      callbacks: {
        error: (message) => {
          error.value = userMessage(message)
        },
        select: (ids, operation) => {
          if (operation === 'replace') floorId.value = ''
          selectInstances(ids, operation)
        },
        selectFloor,
        preview: syncPose,
        lightMode: () => lights.mode.value,
        lightPoints: lights.positions,
        finishLights: lights.finish,
        openingTarget: () => openingTarget.value,
        changeOpening: (next) => {
          const current = openingTarget.value
          if (!current || current.opening.id !== next.id) return
          const wall = current.frame.instance
          const wallDoors = wall.wallDoors?.map((item) => (item.id === next.id ? next : item))
          if (wallDoors) attempt(() => studio.updateInstance(wall.id, { wallDoors }))
        },
        finishPlan: () => {
          tool.value = 'select'
        },
        place: handleFloorClick,
        applyFloor: (points, area) => {
          if (!area && tool.value === 'lighting' && lights.mode.value === 'grid') {
            lights.fillArea(points[0], points[2])
            return
          }
          if (!area && tool.value === 'ceiling' && !studio.busy) {
            attempt(() => placeCeilingBetweenPoints(points[0], points[2]))
            return
          }
          if (studio.busy || (area ? selectedFloor.value !== area : tool.value !== 'floor')) return
          attempt(() => applyFloorBoundary(points, area?.id))
        },
        placeAtPort,
        openingGuide: (part, point, normal, free, end) =>
          tool.value === 'opening'
            ? modeling.openingGuide(part, point, normal, free, end)
            : undefined,
        sketchOpening: (id, point, normal, free, end) => {
          if (tool.value !== 'opening') {
            error.value =
              '이 입체에는 개구부 도구를 사용하세요. 문과 창문 배치는 직선 벽체에서 지원합니다.'
            return
          }
          attempt(() => modeling.startOpening(id, point, normal, free, end))
        },
        attachOpening,
        mountWall: mountWallAtPointer,
        allowSurfaceMount: () => mountKind.value === 'surface',
        preferPort: () => workspace.value === 'equipment',
        buildingMode: () => workspace.value === 'building',
        editSolid: (id) => {
          selectInstances([id], 'replace')
          if (!studio.frozenSelection && modeling.editable.value) modeling.begin('pull')
        },
        editWall,
        copyAt: (id, position) =>
          commitTransform(() => {
            if (
              studio.selected?.id !== id ||
              studio.selected.wallDoors?.length ||
              studio.document.instances.some((item) => item.attachedTo === id)
            )
              throw new Error('연결된 구조물은 Ctrl+C와 Ctrl+V로 함께 복사하세요.')
            studio.duplicate(position)
          }),
        placeSurface: (asset, hostId, position, rotation) => {
          if (studio.busy || sitePreview.value) return
          attempt(() => {
            studio.place(
              position.x,
              position.y,
              undefined,
              {
                z: position.z,
                rotation,
                ...(hostId ? { attachedTo: hostId, cutawayRole: 'independent' } : {}),
              },
              { asset, mapRef: reference.value },
            )
            floorId.value = ''
            tool.value = 'select'
            studio.message = hostId ? '구조물에 연결했습니다.' : '표면에 맞춰 독립 배치했습니다.'
          })
        },
        measurePoint: addMeasurePoint,
        moveSelection: (x, y) =>
          commitTransform(() => studio.moveSelectionXY(x, y, map.document.ports)),
        resizeSelection: (anchor, factor) =>
          commitTransform(() => studio.resizeSelection(anchor, factor, map.document.ports)),
        doorSwingAssets: (ids) => {
          doorSwingAssets.value = new Set(ids)
        },
        move: (id, position, rotation, scale) =>
          commitTransform(() =>
            studio.applyPlacementPose(id, { position, rotation, scale }, map.document.ports),
          ),
      },
      reportError: (message) => {
        error.value = userMessage(message)
      },
    },
    scene,
  )

  watch(
    () => map.mapRevision,
    () => {
      if (sitePreview.value) toggleSitePreview()
      error.value = ''
      placementPort.value = ''
      floorId.value = ''
      floorPlanVisible.value = undefined
      buildingView.value = 'structure'
      wallHostId.value = ''
      ceilingHostId.value = ''
      mountAsset.value = undefined
      layoutOpen.value = false
      designerOpen.value = false
      catalogOpen.value = false
      glbImportOpen.value = false
      lightEditId.value = ''
      glbFile.value = undefined
      endCatalogDrag()
      editingAsset.value = null
      tool.value = 'select'
      resetViewport()
    },
    { flush: 'post' },
  )

  watch(tool, (value) => {
    if (value !== 'paint') paint.reset()
  })

  watch([tool, mountAsset], ([value, asset]) => {
    if (value === 'mount' && asset && showScene.value) host.value?.querySelector('canvas')?.focus()
  })

  const unregisterCommands = registerFacilityCommands({
    studio,
    map,
    scene,
    quickActions,
    error,
    sitePreview,
    hasSceneContent,
    menu,
    workspace,
    buildingView,
    mountKind,
    snapStep,
    catalogAssets,
    showBuildingInEquipment,
    showCeilingInStructure,
    wallTargets,
    ceilingTargets,
    buildingLocked,
    wallSize,
    ceilingHeight,
    floorId,
    reference,
    pose,
    hasLinkedOpening: () => !!linkedWallOpening.value,
    switchBuildingView,
    switchWorkspace,
    openWall,
    openCeiling,
    getWallMount,
    placeMountedAsset,
    applyPose,
    selectInstances,
    openCatalog,
    chooseCatalogModel,
    placeAtPort,
    openGlbImport,
    openDesigner,
    placeCenter,
    toggleSitePreview,
    placeWallBetweenPoints,
    placeCeilingBetweenPoints,
    applyFloorBoundary,
    openScene,
    saveScene,
    exportScene,
    focusSelection,
  })

  /** 헤더와 작업 영역에서 공통 사용하는 편집 도구 취소 */
  const cancelInteraction = () => {
    if (sitePreview.value) {
      toggleSitePreview()
      return
    }
    scene.value?.cancelDirectMove()
    cancelWallMount()
    tool.value = 'select'
  }

  const ribbon = computed(() => ({
    menu: menu.value,
    setMenu,
    actions: ribbonActions.value,
    title: ribbonTitle.value,
    cancelInteraction,
  }))

  onBeforeUnmount(() => {
    void finishTutorial(false)
    unregisterCommands()
    glbFile.value = undefined
  })

  return {
    panelLayout,
    panelPreferences,
    contextOpen,
    inspectorOpen,
    catalogOpen,
    sizeLimits,
    startPanelResize,
    movePanelResize,
    finishPanelResize,
    resizePanelByKey,
    map,
    studio,
    sitePreview,
    workspace,
    selectedFloor,
    error,
    layoutOpen,
    applyDrawingLayout,
    attempt,
    modelImport,
    catalogLoading,
    designerOpen,
    editingAsset,
    applyModel,
    ribbon,
    cancelInteraction,
    selectInstances,
    toolbar: {
      hasContext,
      contextTitle,
      panelPreferences,
      workspace,
      switchWorkspace,
      menu,
      quickActions,
      sitePreview,
      toggleSitePreview,
      inspectorOpen,
      catalogOpen,
    },
    context: {
      modeling,
      ribbonActions,
      contextTitle,
      sitePreview,
      menu,
      tool,
      paintStyle,
      paintSelection,
      paintPoints,
      markings,
      studio,
      paint,
      attempt,
      workspace,
      mountAsset,
      lights,
      mounting,
      buildingView,
      snapStep,
      placementPort,
      map,
      placeAtPort,
      independentInstances,
      pickExistingObject,
      wallHostId,
      wallTargets,
      openWall,
      ceilingHostId,
      ceilingTargets,
      openCeiling,
      mountKind,
      cancelWallMount,
      layers,
      setLayer,
      structures,
      showBuildingInEquipment,
      showFloorPlan,
      floorPlanVisible,
      wallSize,
      wallMode,
      wallStart,
      ceilingHeight,
      ceilingStart,
      openDoorOnPlacement,
      measurement,
      floorDraft,
      floorMaterial,
      floorSeams,
    },
    viewport: {
      modeling,
      workspace,
      placeCenter,
      showScene,
      bindHost,
      catalogDropTarget,
      allowCatalogDrop,
      leaveCatalogDrop,
      dropCatalogModel,
      buildingView,
      wallFrame,
      focusedOpening,
      snapStep,
      buildingLocked,
      wallMounts,
      studio,
      mountAsset,
      wallMountDimensions,
      mountKind,
      focusWallOpening,
      applyWallDoors,
      selectWallObject,
      moveWallObject,
      placePendingMount,
      cancelWallMount,
      dropMountedAsset,
      ceilingFrame,
      ceilingFixtures,
      moveCeilingFixture,
      switchBuildingView,
      tool,
      sitePreview,
      map,
      floorAreas,
      markings,
      selectedStructureRole,
      selectedWall,
    },
    catalog: {
      catalogOpen,
      sitePreview,
      catalogCategory,
      tutorial,
      studio,
      catalogAssets,
      registeredCatalogIds,
      placedCatalogIds,
      catalogLoading,
      error,
      chooseCatalogModel,
      openLightSettings,
      startCatalogDrag,
      endCatalogDrag,
      removeCatalogModels,
      openGlbImport,
      reference,
      registerDefaultModels,
    },
    explorer: { catalogOpen, studio, sceneGroups, selectExplorerItem, workspace },
    inspector: {
      modeling,
      convertSolidWall,
      lights,
      catalogOpen,
      showScene,
      sitePreview,
      selectedOpening,
      studio,
      buildingLocked,
      toggleSelectedDoor,
      showOpeningEditor,
      openingWallTargets,
      openingWall,
      chosenOpeningWall,
      createMountedOpening,
      canSwingLinkedDoor,
      toggleLinkedDoor,
      linkedWallOpening,
      attachedWall,
      workspace,
      buildingView,
      wallHostId,
      showWallObjectEditor,
      selectedFloor,
      floorAreas,
      floorDraft,
      selectFloor,
      updateFloor,
      moveFloor,
      removeFloor,
      floorId,
      importFloorModel,
      canAttachSelection,
      markAsWall,
      attachmentTargets,
      attachSelected,
      multiSelected,
      applyBatchOffset,
      canResizeSelection,
      batchOffset,
      focusSelection,
      poseEditor,
      selectedModel,
      selectedStructureRole,
      selectedWall,
      map,
      openLightSettings,
      focusedOpening,
      applyWallDoors,
    },
    tutorialSettings: {
      tutorialChooser,
      tutorialStarting,
      startTutorial,
      tutorial,
      tutorialState,
      finishTutorial,
    },
  }
}

export type FacilityWorkspace = ReturnType<typeof useFacilityWorkspace>
