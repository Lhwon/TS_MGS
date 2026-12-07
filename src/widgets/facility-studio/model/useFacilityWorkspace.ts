/**
 * 파일명: useFacilityWorkspace.ts
 * 설명: 시설 작업 화면 상태 및 렌더러와 편집 명령 조합
 * 작성자: 이희원
 * 작성일자: 2026-12-07
 */
import { computed, nextTick, onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import { registerFacilityCommands } from '@/widgets/facility-studio/model/registerFacilityCommands.ts'
import { useFacilityEditor } from '@/features/facility-editor/model/studio.ts'
import { useEditor } from '@/features/map-editor/model/editor.ts'
import type { FacilityMenu } from '@/features/facility-editor/model/facilityMenu.ts'
import { mapGeometryKey, facilityLight, type FloorPoint, type Point3 } from '@bem/map3d'
import {
  defaultTransformSnap,
  type TransformSnapStep,
} from '@/widgets/facility-studio/lib/transformSnap.ts'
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
import type { FacilityTool, FacilityScene } from './facilityWorkspaceTypes.ts'
import { useFacilitySelection } from './useFacilitySelection.ts'
import { useFacilityFloorTools } from './useFacilityFloorTools.ts'
import { useFacilityCatalog } from './useFacilityCatalog.ts'
import { useFacilityBuilding } from './useFacilityBuilding.ts'
import { useFacilityTutorial } from './useFacilityTutorial.ts'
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
  const isPractice = () => !!tutorial.value

  const host = ref<HTMLElement>()
  const scene = shallowRef<FacilityScene>()
  /** 캔버스 호스트를 연결하고 해제 시 참조 정리 */
  const bindHost = (element: unknown) => {
    host.value = element instanceof HTMLElement ? element : undefined
  }

  /** 편집 모드와 독립적으로 리본에 표시할 작업 메뉴 정의 */
  const menu = ref<FacilityMenu>('Facility')
  const setMenu = (value: FacilityMenu) => {
    menu.value = value
  }

  const {
    sizeLimits,
    panelPreferences,
    panelLayout,
    startPanelResize,
    movePanelResize,
    finishPanelResize,
    resizePanelByKey,
  } = useFacilityPanels(() => !!tutorial.value)

  const workspace = ref<'equipment' | 'building'>('equipment')
  const showBuildingInEquipment = ref(false)
  const equipmentGuides = computed(
    () => workspace.value === 'equipment' && !showBuildingInEquipment.value,
  )
  const buildingView = ref<'structure' | 'wall' | 'ceiling'>('structure')
  /** 구조 배치 중 천장과 부착 모델의 가림을 해제하는 화면 표시 상태 관리 */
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
    if (tool.value === 'floor' || tool.value === 'ceiling') return 'place'
    if (tool.value === 'door' || tool.value === 'window') return 'attach'
    return tool.value
  })

  const sitePreview = ref(false)
  const measurement = shallowRef<Point3[]>([])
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
  /** 지도 편집 위치를 보존한 채 현장 눈높이 미리보기로 전환 */
  const toggleSitePreview = () => {
    if (!scene.value) return
    if (tool.value === 'wall' || tool.value === 'ceiling' || tool.value === 'paint')
      tool.value = 'select'
    layoutOpen.value = false
    sitePreview.value = !sitePreview.value
    scene.value.setSitePreview(sitePreview.value)
  }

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
      error.value = e instanceof Error ? e.message : String(e)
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

  /** 다음 레이아웃 갱신 후 구조 도구에 평면 카메라 적용 */
  const fitTop = () => {
    void nextTick(() => scene.value?.fit(true))
  }

  const {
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
    wallHostId,
    ceilingHostId,
    ceilingStart,
    ceilingHeight,
    mountAsset,
    mountKind,
    wallMountDimensions,
    openDoorOnPlacement,
    wallStart,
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

  const showScene = computed(
    () =>
      sitePreview.value || workspace.value === 'equipment' || buildingView.value === 'structure',
  )
  const mounting = computed(
    () => workspace.value === 'building' && buildingView.value !== 'structure',
  )

  const {
    placementPort,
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
  const startSiteTool = (mode: 'door' | 'window' | 'measure') => {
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

  /** 처음 두 점으로 치수를 읽고 다음 클릭에서 새 측정 시작 */
  const addMeasurePoint = (point: Point3) => {
    measurement.value = measurement.value.length === 1 ? [...measurement.value, point] : [point]
  }

  /** 활성 도구에 따라 바닥 클릭을 경계 입력이나 벽 및 모델 배치로 전달 */
  const handleFloorClick = (worldX: number, worldY: number) => {
    attempt(() => {
      const point = { x: worldX, y: worldY }
      if (tool.value === 'paint') {
        if (!studio.busy) paint.addPoint(point)
        return
      }
      if (tool.value === 'floor' && floorDraft.value) {
        appendFloorPoint(point)
        return
      }
      if (tool.value === 'ceiling') {
        if (ceilingStart.value) placeCeilingBetweenPoints(ceilingStart.value, point)
        else ceilingStart.value = point
        return
      }
      if (tool.value === 'wall') {
        const start = wallStart.value
        if (!start) {
          wallStart.value = point
          return
        }
        placeWallBetweenPoints(start, point)
        wallStart.value = undefined
        studio.message = '벽을 생성했습니다.'
        return
      }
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
      error.value = message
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
    ),
  )

  /** 장면 탐색 항목을 기존 바닥과 설비 또는 개구부 선택에 연결 */
  const selectExplorerItem = (item: SceneExplorerEntry, toggle: boolean) => {
    if (tutorial.value && item.kind === 'instance' && item.id === tutorialInstance.value?.id)
      tutorialExplorerSelected.value = true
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

  const placementLight = computed(() => studio.asset && facilityLight(studio.asset))

  const buildingLocked = computed(() => studio.busy)

  const switchWorkspace = (value: typeof workspace.value) => {
    if (workspace.value === value) return
    if (sitePreview.value) toggleSitePreview()
    workspace.value = value
    switchBuildingView('structure')
    if (value === 'equipment') void nextTick(() => scene.value?.fit())
  }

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

  const dropMountedAsset = (event: DragEvent, point: FloorPoint) => {
    const asset = takeDraggedAsset(event)
    if (!asset || buildingLocked.value) return
    event.preventDefault()
    placeMountedAsset(asset, point, event.altKey)
  }

  /** 현재 메뉴나 진행 중인 도구의 설정에 따른 작업 패널 표시 */
  const hasContext = computed(
    () =>
      sitePreview.value ||
      ['Facility', 'Building', 'Lighting', 'View'].includes(menu.value) ||
      ['wall', 'floor', 'paint', 'ceiling', 'door', 'window', 'measure', 'mount'].includes(
        tool.value,
      ),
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
    reportDirty: events.draftDirty,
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
    placementLight,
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
    placeCenter,
    scene,
  })

  const { resetViewport } = useFacilityViewport(
    {
      host,
      map: () => [tutorialMap.value, map.theme, tutorialLayers.value],
      baseMap: () => [map.document, map.theme, layers() ?? DEFAULT_LAYERS],
      document: () => studio.document,
      selected: () => studio.selectedIds,
      sceneTool,
      activeTool: tool,
      equipmentGuides,
      ceilingGuides,
      measurement,
      snapStep,
      wallDraft: () => [wallStart.value, wallSize.thickness],
      paintDraft: () => (tool.value === 'paint' ? paint.draft.value : undefined),
      floorOutline: () => [
        ceilingStart.value
          ? [ceilingStart.value]
          : (floorDraft.value?.points ?? selectedFloor.value?.points ?? []),
        !floorDraft.value && !!selectedFloor.value,
        floorDraft.value?.shape === 'polygon',
      ],
      floorPlanVisible,
      mountAsset: () => (tool.value === 'mount' ? mountAsset.value : undefined),
      mountKind,
      callbacks: {
        error: (message) => {
          error.value = message
        },
        select: selectInstances,
        preview: syncPose,
        place: handleFloorClick,
        finishFloor,
        placeAtPort,
        attachOpening,
        mountWall: mountWallAtPointer,
        measurePoint: addMeasurePoint,
        moveSelection: (x, y) => attempt(() => studio.moveSelectionXY(x, y, map.document.ports)),
        resizeSelection: (anchor, factor) =>
          attempt(() => studio.resizeSelection(anchor, factor, map.document.ports)),
        doorSwingAssets: (ids) => {
          doorSwingAssets.value = new Set(ids)
        },
        move: (id, position, rotation, scale) =>
          attempt(() =>
            studio.applyPlacementPose(id, { position, rotation, scale }, map.document.ports),
          ),
      },
      reportError: (message) => {
        error.value = message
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

  watch(tool, (value, previous) => {
    if (previous === 'mount' && value !== 'mount') mountAsset.value = undefined
    if (value !== 'wall') wallStart.value = undefined
    if (value !== 'ceiling') ceilingStart.value = undefined
    if (value !== 'floor') floorDraft.value = undefined
    if (value !== 'paint') paint.reset()
    if (value !== 'measure') measurement.value = []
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
      contextTitle,
      sitePreview,
      menu,
      tool,
      paintStyle,
      paintSelection,
      paintPoints,
      canFinishPaint,
      markings,
      studio,
      finishPaint,
      paint,
      attempt,
      workspace,
      mountAsset,
      placementLight,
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
      wallStart,
      ceilingHeight,
      ceilingStart,
      openDoorOnPlacement,
      measurement,
      floorDraft,
      floorGuide,
      floorMaterial,
      finishFloor,
      undoFloorPoint,
    },
    viewport: {
      showScene,
      bindHost,
      catalogDropTarget,
      finishDrawingOnEnter,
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
    explorer: { catalogOpen, studio, sceneGroups, selectExplorerItem },
    inspector: {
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
      startFloor,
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
