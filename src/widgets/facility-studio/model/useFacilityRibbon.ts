/**
 * 파일명: useFacilityRibbon.ts
 * 설명: 리본과 빠른 실행의 상태 및 타입별 편집 동작 구성
 * 작성자: 이희원
 * 작성일자: 2026-12-07
 */
import { computed, type Ref } from 'vue'
import {
  quickSceneCommands,
  type FacilityMenu,
} from '@/features/facility-editor/model/facilityMenu.ts'
import type { useBuildingModel, ModelMode } from './useBuildingModel.ts'
import type { useLightDesign } from './useLightDesign.ts'
import type { RibbonAction } from '@/shared/ui/ribbonAction.ts'
import type { FacilityAsset } from '@bem/map3d'
import type { Layers } from '@/entities/map/model/view.ts'
import type { useFacilityPose } from '@/widgets/facility-studio/model/useFacilityPose.ts'
import type { useFacilityModelImport } from '@/widgets/facility-studio/model/useFacilityModelImport.ts'
import type {
  FacilityTool,
  FacilityScene,
  FacilityMode,
  FacilityBuildingView,
  FacilityEditor,
  FacilityMapEditor,
} from './facilityWorkspaceTypes.ts'
import type { useFacilityFloorTools } from './useFacilityFloorTools.ts'
import type { useFacilityCatalog } from './useFacilityCatalog.ts'
import type { useFacilityBuilding } from './useFacilityBuilding.ts'

type BuildingState = ReturnType<typeof useFacilityBuilding>
type FloorState = ReturnType<typeof useFacilityFloorTools>
type CatalogState = ReturnType<typeof useFacilityCatalog>
type RibbonContext = Pick<
  BuildingState,
  'wallStart' | 'ceilingStart' | 'wallFrame' | 'ceilingFrame' | 'startCeiling'
> &
  Pick<FloorState, 'floorDraft' | 'paintPoints' | 'togglePaintTool'> &
  Pick<CatalogState, 'catalogOpen' | 'catalogCategory' | 'openCatalog' | 'openDesigner'> & {
    modeling: ReturnType<typeof useBuildingModel>
    studio: FacilityEditor
    map: FacilityMapEditor
    scene: Ref<FacilityScene | undefined>
    menu: Ref<FacilityMenu>
    workspace: Ref<FacilityMode>
    buildingView: Ref<FacilityBuildingView>
    sitePreview: Ref<boolean>
    tool: Ref<FacilityTool>
    showScene: Ref<boolean>
    showGrid: Ref<boolean>
    setLayer: (key: keyof Layers, visible: boolean) => void
    startSiteTool: (mode: 'door' | 'window' | 'opening' | 'measure') => void
    tutorialRestoring: Ref<boolean>
    tutorialChooser: Ref<boolean>
    hasSceneContent: Ref<boolean>
    toggleSitePreview: () => void
    mounting: Ref<boolean>
    lights: ReturnType<typeof useLightDesign>
    selectedLight: ReturnType<typeof useFacilityPose>['selectedLight']
    selectedModel: Ref<FacilityAsset | undefined>
    openLightSettings: ReturnType<typeof useFacilityModelImport>['openLightSettings']
    buildingLocked: Ref<boolean>
    startWallMount: () => void
    showCeilingInStructure: Ref<boolean>
    runBuildingTool: (action: () => void) => void
    switchBuildingView: (view: FacilityBuildingView) => void
    switchWorkspace: (value: FacilityMode) => void
    startWall: () => boolean
    startFloor: () => void
    layoutOpen: Ref<boolean>
  }

/** 리본과 빠른 실행의 상태 및 타입별 편집 동작 구성 */
export const useFacilityRibbon = ({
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
}: RibbonContext) => {
  // 리본과 빠른 실행 영역에 연결하는 공통 명령 구성
  const quickCommandState = computed(() => {
    const disabled = !showScene.value || sitePreview.value
    return {
      'scene.tool-select': {
        active: tool.value === 'select',
        disabled,
        run: () => {
          tool.value = 'select'
        },
      },
      'scene.scene-undo': { disabled: !studio.past.length, run: studio.undo },
      'scene.scene-redo': { disabled: !studio.future.length, run: studio.redo },
      'scene.measure-tool': {
        active: tool.value === 'measure',
        disabled,
        run: () => (tool.value === 'measure' ? (tool.value = 'select') : startSiteTool('measure')),
      },
      'scene.scene-fit': { disabled, run: () => scene.value?.fit() },
      'scene.scene-top': { disabled, run: () => scene.value?.fit(true) },
      'scene.facility-grid-toggle': {
        active: showGrid.value,
        disabled,
        run: () => setLayer('grid', !showGrid.value),
      },
    } satisfies Record<(typeof quickSceneCommands)[number]['id'], RibbonAction>
  })

  const quickActions = computed(() =>
    quickSceneCommands.map((command) => ({
      ...command,
      active: undefined,
      ...quickCommandState.value[command.id],
    })),
  )

  /** 장면 열기 요청 처리 */
  const openScene = () => studio.open()

  /** 장면 저장 요청 처리 */
  const saveScene = () => studio.save(map.projectToken)

  /** 장면 내보내기 요청 처리 */
  const exportScene = () => studio.exportRuntime(map.document.ports, map.projectToken)

  /** 선택한 객체로 시점 이동 */
  const focusSelection = () => scene.value?.focusSelected()

  const ribbonTitle = computed(() => ({
    projectName: map.document.name,
    sceneFile: studio.filename,
    sceneDirty: studio.dirty,
    mapFile: map.sourceName,
    mapDirty: map.dirty,
    mapReadOnly: map.readOnly,
  }))

  // 현재 도구와 선택 상태를 리본 표시 조건 및 사용자 동작에 연결
  const ribbonActions = computed(() => {
    const facilityTools = menu.value === 'Facility' && workspace.value === 'equipment'
    const lighting = menu.value === 'Lighting'
    const inPreview = sitePreview.value
    const locked = studio.busy || inPreview
    const structure = buildingView.value === 'structure'
    const wall = buildingView.value === 'wall'
    const canMount = buildingView.value !== 'ceiling'
    const frame = wall ? wallFrame.value : ceilingFrame.value
    const catalogActive = catalogOpen.value && (!lighting || catalogCategory.value === 'lighting')
    /** 광원 선택 여부와 작업 화면에 따른 배치 명령 구성 */
    const lightAction = (mode: Parameters<typeof lights.begin>[0]) => ({
      visible: showScene.value,
      disabled:
        !lights.canDraw.value ||
        (mode === 'aim' ? !lights.selectedLights.value.length : !lights.active.value),
      active: tool.value === 'lighting' && lights.mode.value === mode,
      run: () => lights.begin(mode),
    })
    /** 단면 편집과 배치 도구의 공통 활성 조건 */
    const modelAction = (mode: ModelMode) => ({
      disabled: locked || modeling.busy.value || (mode !== 'pick' && !modeling.editable.value),
      active: modeling.active.value && modeling.mode.value === mode,
      run: () => modeling.begin(mode),
    })
    return {
      ...quickCommandState.value,
      'scene.model-pick': modelAction('pick'),
      'scene.model-line': modelAction('line'),
      'scene.model-rectangle': modelAction('rectangle'),
      'scene.model-circle': modelAction('circle'),
      'scene.model-polygon': modelAction('polygon'),
      'scene.model-arc': modelAction('arc'),
      'scene.model-pull': modelAction('pull'),
      'scene.model-offset': modelAction('offset'),
      'scene.model-move': modelAction('move'),
      'scene.model-rotate': modelAction('rotate'),
      'scene.model-array': modelAction('array'),
      'scene.tutorial': {
        disabled:
          studio.busy ||
          tutorialRestoring.value ||
          !!floorDraft.value ||
          !!paintPoints.value.length ||
          !!wallStart.value ||
          !!ceilingStart.value,
        run: () => {
          tutorialChooser.value = true
        },
      },
      'scene.project-open': { disabled: studio.busy, run: openScene },
      'scene.project-open-folder': {
        visible: !window.desktop,
        disabled: studio.busy,
        run: studio.openFolder,
      },
      'scene.project-save': {
        disabled: studio.busy || (!hasSceneContent.value && !studio.dirty),
        run: saveScene,
      },
      'scene.export': { disabled: studio.busy || !hasSceneContent.value, run: exportScene },
      'scene.preview': {
        active: inPreview,
        label: inPreview ? '편집으로 돌아가기' : undefined,
        run: toggleSitePreview,
      },
      'scene.focus-selection': {
        disabled: !studio.selectedIds.length || !showScene.value || inPreview,
        run: focusSelection,
      },
      'scene.duplicate': { disabled: !studio.selected || inPreview, run: () => studio.duplicate() },
      'scene.remove': {
        disabled: !studio.selected || studio.frozenSelection || inPreview,
        run: studio.requestRemoval,
      },
      'scene.catalog': {
        visible: !mounting.value || !!frame,
        disabled: locked,
        active: catalogActive,
        label: lighting
          ? '조명 모델 선택'
          : menu.value === 'Building'
            ? '건축 요소 라이브러리'
            : undefined,
        run: () =>
          catalogActive
            ? (catalogOpen.value = false)
            : openCatalog(
                lighting
                  ? 'lighting'
                  : menu.value === 'Building' && structure
                    ? 'interior'
                    : undefined,
              ),
      },
      'scene.designer': { visible: facilityTools, disabled: locked, run: () => openDesigner() },
      'scene.model-edit': {
        visible: facilityTools,
        disabled: !studio.asset || !!studio.asset.glb || locked,
        run: () => openDesigner(studio.asset ?? null),
      },
      'scene.light-place': lightAction('single'),
      'scene.light-line': lightAction('line'),
      'scene.light-grid': lightAction('grid'),
      'scene.light-path': lightAction('path'),
      'scene.light-aim': lightAction('aim'),
      'scene.light-edit': {
        disabled: (!selectedLight.value && !lights.active.value) || inPreview,
        run: () => {
          const asset = selectedLight.value ? selectedModel.value : lights.active.value
          if (asset) openLightSettings(asset)
        },
      },
      'scene.wall-mount-tool': {
        visible: canMount,
        disabled: buildingLocked.value || inPreview,
        active: tool.value === 'mount',
        run: startWallMount,
      },
      'scene.ceiling-display': {
        visible: workspace.value === 'building' && structure,
        disabled: inPreview,
        active: showCeilingInStructure.value,
        run: () => {
          showCeilingInStructure.value = !showCeilingInStructure.value
        },
      },
      'scene.building-view.structure': {
        disabled: inPreview,
        active: structure,
        run: () => runBuildingTool(() => switchBuildingView('structure')),
      },
      'scene.building-view.wall': {
        disabled: inPreview,
        active: wall,
        run: () => runBuildingTool(() => switchBuildingView('wall')),
      },
      'scene.building-view.ceiling': {
        disabled: inPreview,
        active: !canMount,
        run: () => runBuildingTool(() => switchBuildingView('ceiling')),
      },
      'scene.interior-wall': {
        visible: structure,
        disabled: buildingLocked.value || inPreview,
        active: tool.value === 'wall',
        run: () =>
          runBuildingTool(() => (tool.value === 'wall' ? (tool.value = 'select') : startWall())),
      },
      'scene.floor-rectangle': {
        visible: structure,
        disabled: locked,
        active: tool.value === 'floor',
        run: () => runBuildingTool(startFloor),
      },
      'scene.floor-marking': {
        visible: structure,
        disabled: locked,
        active: tool.value === 'paint',
        run: () => runBuildingTool(togglePaintTool),
      },
      'scene.place-ceiling': {
        visible: structure,
        disabled: buildingLocked.value || inPreview,
        active: tool.value === 'ceiling',
        run: () => runBuildingTool(startCeiling),
      },
      'scene.interior-layout': {
        visible: structure,
        disabled: inPreview,
        active: layoutOpen.value,
        label: map.document.layout ? '도면 설정' : undefined,
        run: () =>
          runBuildingTool(() => {
            layoutOpen.value = !layoutOpen.value
          }),
      },
      'scene.interior-opening': {
        label: wall ? '개구부 추가' : undefined,
        visible: canMount,
        disabled: locked || (wall && !wallFrame.value),
        active: tool.value === 'opening',
        run: () => runBuildingTool(() => startSiteTool('opening')),
      },
      'scene.interior-door': {
        visible: canMount,
        disabled: inPreview || buildingLocked.value || (wall && !wallFrame.value),
        active: tool.value === 'door',
        run: () => runBuildingTool(() => startSiteTool('door')),
      },
      'scene.interior-window': {
        visible: canMount,
        disabled: inPreview || buildingLocked.value || (wall && !wallFrame.value),
        active: tool.value === 'window',
        run: () => runBuildingTool(() => startSiteTool('window')),
      },
      'scene.workspace.building': {
        visible: workspace.value !== 'building',
        run: () => switchWorkspace('building'),
      },
      'scene.workspace.equipment': {
        visible: workspace.value !== 'equipment',
        run: () => switchWorkspace('equipment'),
      },
    } satisfies Record<string, RibbonAction>
  })

  return {
    quickActions,
    openScene,
    saveScene,
    exportScene,
    focusSelection,
    ribbonTitle,
    ribbonActions,
  }
}
