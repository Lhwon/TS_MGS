<!--
   ● 파일명: FacilityStudio.vue
   ● 설명: 설비 모델 제작과 포트 배치 및 실행 데이터 추출을 제공하는 설비 편집 화면
   ● 작성자: 이희원
  ● 작성일자: 2026-11-04
-->
<script setup lang="ts">
import FormField from '@/shared/ui/FormField.vue'
import AppDialog from '@/shared/ui/AppDialog.vue'
import { computed, nextTick, onBeforeUnmount, reactive, ref, shallowRef, watch } from 'vue'
import { registerFacilityCommands } from '@/widgets/facility-studio/model/registerFacilityCommands.ts'
import { applyFloorBoundary as writeFloorBoundary, moveFloorArea, removeFloorArea, updateFloorArea } from '@/features/facility-editor/model/floorEditing.ts'
import { ceilingPlacement, defaultWallMountKind, wallMountPlacement, wallPlacement, type WallMountKind } from '@/entities/facility/model/buildingPlacement.ts'
import { useFacilityEditor } from '@/features/facility-editor/model/studio.ts'
import { selectionResizeTargets } from '@/features/facility-editor/model/selectionResize.ts'
import { useEditor } from '@/features/map-editor/model/editor.ts'
import { quickSceneCommands, type FacilityMenu } from '@/features/facility-editor/model/facilityMenu.ts'
import type { RibbonAction } from '@/shared/ui/ribbonAction.ts'
import DrawingLayout from '@/features/drawing-import/ui/DrawingLayout.vue'
import { mapGeometryKey, resolveFacilityInstance, facilityCutawayRole, facilityLight, floorMaterials, MAX_FLOOR_POINTS, wallBody, wallLocalPoint, wallMountFrame, wallOpeningPose, wallWorldPoint, emptyFacilityDocument } from '@bem/map3d'
import { loadDefaultCatalog } from '@/entities/facility/model/catalog.ts'
import { facilityModelBounds, facilityModelSize } from '@/entities/facility/facilityDimensions.ts'
import { createInteriorModel, interiorModels } from '@/entities/facility/interiorModels.ts'
import type { FacilityAsset, FacilityInstance, FloorArea, FloorMaterial, FloorPoint, Point3, WallDoor } from '@bem/map3d'
import type { WallMountPreview } from '@/widgets/facility-studio/lib/FacilityScene.ts'
import { defaultTransformSnap, snapToStep, transformSnapSteps, type TransformSnapStep } from '@/widgets/facility-studio/lib/transformSnap.ts'
import { DEFAULT_LAYERS, type Layers } from '@/entities/map/model/view.ts'
import { type MapLayout } from '@/entities/map/model/map.ts'
import { useFacilityPanels } from '@/widgets/facility-studio/model/useFacilityPanels.ts'
import { useFacilityViewport } from '@/widgets/facility-studio/model/useFacilityViewport.ts'
import ModelDesigner from '@/widgets/facility-studio/ui/ModelDesigner.vue'
import { useFloorMarkings } from '@/widgets/facility-studio/model/useFloorMarkings.ts'
import FloorMarkingEditor from '@/widgets/facility-studio/ui/FloorMarkingEditor.vue'
import FloorAreaEditor from '@/widgets/facility-studio/ui/FloorAreaEditor.vue'
import ModelCatalog from '@/widgets/facility-studio/ui/ModelCatalog.vue'
import FacilityPlacementForm from '@/widgets/facility-studio/ui/FacilityPlacementForm.vue'
import { useFacilityPose } from '@/widgets/facility-studio/model/useFacilityPose.ts'
import FacilityStatus from '@/widgets/facility-studio/ui/FacilityStatus.vue'
import FacilityModelDialogs from '@/widgets/facility-studio/ui/FacilityModelDialogs.vue'
import { useFacilityModelImport } from '@/widgets/facility-studio/model/useFacilityModelImport.ts'
import WallDoorEditor from '@/widgets/facility-studio/ui/WallDoorEditor.vue'
import WallElevation from '@/widgets/facility-studio/ui/WallElevation.vue'
import CeilingPlan from '@/widgets/facility-studio/ui/CeilingPlan.vue'
import { createSceneGroups, displaySize, type SceneExplorerEntry } from '@/widgets/facility-studio/model/sceneExplorer.ts'
import SceneExplorerBranch from '@/widgets/facility-studio/ui/SceneExplorerBranch.vue'
import SceneTutorial from '@/widgets/facility-studio/ui/SceneTutorial.vue'
import { sceneTutorials, tutorialAssetId, type TutorialScenario, type TutorialState } from '@/widgets/facility-studio/lib/sceneTutorial.ts'

const emit = defineEmits<{
  draftDirty: [value: boolean];
  layer: [key: keyof Layers, visible: boolean]
}>()

const props = defineProps<{ layers?: Layers }>()

const placementPort = ref('')

// 카테고리
const catalogDragType = 'application/x-ts-mgs-catalog-model'
const draggingModelId = ref('')
const catalogDropTarget = ref(false)
const catalogOpen = ref(false)
const catalogCategory = ref<NonNullable<FacilityAsset['catalogCategory']>>('equipment')
const catalogLoading = ref(false)
const defaultCatalog = shallowRef<FacilityAsset[]>()
const interiorCatalog = (Object.keys(interiorModels) as (keyof typeof interiorModels)[]).map(createInteriorModel)
const studio = useFacilityEditor(),
  map = useEditor()

const host = ref<HTMLElement>()

/** 편집 모드와 독립적으로 리본에 표시할 작업 메뉴 정의 */
const menu = ref<FacilityMenu>('Facility')
const setMenu = (value: FacilityMenu) => { menu.value = value }

/** 연습 상태와 시나리오 선택 화면의 표시 관리 */
const tutorialChooser = ref(false)
const tutorial = shallowRef<TutorialScenario>()
const tutorialRestoring = ref(false)

const { sizeLimits, panelPreferences, panelLayout, startPanelResize, movePanelResize, finishPanelResize, resizePanelByKey } = useFacilityPanels(() => !!tutorial.value)

const workspace = ref<'equipment' | 'building'>('equipment')
const showBuildingInEquipment = ref(false)
const equipmentGuides = computed(() => workspace.value === 'equipment' && !showBuildingInEquipment.value)
const buildingView = ref<'structure' | 'wall' | 'ceiling'>('structure')
/** 구조 배치 중 천장과 부착 모델의 가림을 해제하는 화면 표시 상태 관리 */
const showCeilingInStructure = ref(false)
const ceilingGuides = computed(() => workspace.value === 'building' && buildingView.value === 'structure' && !showCeilingInStructure.value)
const wallHostId = ref('')
const ceilingHostId = ref('')
const ceilingStart = shallowRef<FloorPoint>()
const ceilingHeight = ref(4000)
const mountAsset = shallowRef<FacilityAsset>()
/** 벽 표면 부착과 GLB 개구부 배치 구분 */
const mountKind = ref<WallMountKind>('surface')
const mountBounds = computed(() => mountAsset.value && facilityModelBounds(mountAsset.value))
const wallMountDimensions = computed(() => {
  const bounds = mountBounds.value
  return bounds && !bounds.isEmpty() ? { x: bounds.max.x - bounds.min.x, y: bounds.max.z - bounds.min.z } : undefined
})

// 선택 모델 참조
const selectedModel = computed(() => studio.document.assets.find((asset) => asset.id === studio.selected?.assetId))

// 컷어웨이 역할 옵션
const attachmentTargets = computed(() => {
  const options = [{ title: '부착 안 함', value: '' }]

  for (const { instance, role } of structures.value) {
    if (instance.id === studio.selectedId) continue

    const { x, y } = resolveFacilityInstance(instance, map.document.ports).position

    options.push({
      value: instance.id,
      title: `${role === 'wall' ? '벽' : '천장'} · ${instance.name} (${Math.round(x)}, ${Math.round(y)} mm)`,
    })
  }

  return options
})

/**
 * 내장 모델 목록
 */
const builtInModels = computed(() =>
  new Map([...interiorCatalog, ...(defaultCatalog.value ?? [])].map((asset) => [asset.id, asset])),
)

const catalogAssets = computed(() => {
  const entries = new Map(builtInModels.value)

  for (const asset of studio.document.assets) {
    entries.set(asset.id, asset)
  }

  return [...entries.values()]
})

const registeredCatalogIds = computed(() => new Set(
  studio.document.assets.filter((asset) => !builtInModels.value.has(asset.id)).map((asset) => asset.id),
))

const placedCatalogIds = computed(() => new Set(studio.document.instances.map((instance) => instance.assetId)))
// 선택한 내장 문을 만들 때 적용할 문짝 열림 상태
const openDoorOnPlacement = ref(false)

// 화면 전환과 독립적으로 현재 선택한 개구부의 식별자
const focusedOpening = ref('')

// 선택한 벽에서 포커스와 일치하는 개구부 조회
const selectedOpening = computed(() =>
  studio.selected?.wallDoors?.find((opening) => opening.id === focusedOpening.value),
)

const selectedWall = computed(() => wallBody(selectedModel.value))
const wallStart = shallowRef<FloorPoint>()
const wallPreset = createInteriorModel('wall')
const ceilingPreset = createInteriorModel('ceiling')
const wallSize = reactive({ thickness: 150, height: 2600 })
const layoutOpen = ref(false)
const floorPlanVisible = ref<boolean>()
const showFloorPlan = computed(() => floorPlanVisible.value ?? !!map.document.layout?.visible)
const showGrid = computed(() => props.layers?.grid ?? DEFAULT_LAYERS.grid)
const snapStep = ref<TransformSnapStep>(defaultTransformSnap)
const tool = ref<'paint' | 'select' | 'place' | 'wall' | 'floor' | 'ceiling' | 'port' | 'door' | 'window' | 'measure' | 'mount'>('select')
const sceneTool = computed(() => {
  if (tool.value === 'floor' || tool.value === 'ceiling') return 'place'
  if (tool.value === 'door' || tool.value === 'window') return 'attach'
  return tool.value
})

const sitePreview = ref(false)
const measurement = shallowRef<Point3[]>([])
const floorId = ref('')
const floorAreas = computed(() => studio.document.floors ?? [])
const hasSceneContent = computed(() => studio.document.assets.length > 0 || floorAreas.value.length > 0 || !!studio.document.floorMarkings?.length)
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
const selectFloor = (id: string) => {
  floorId.value = id
  studio.selectedId = null
  tool.value = 'select'
}

const selectedIds = computed(() => new Set(studio.selectedIds))
const multiSelected = computed(() => studio.selectedIds.length > 1)
// 선택한 부착물의 기준 구조물이 포함되어 일괄 크기 조절이 가능한 상태
const canResizeSelection = computed(() => !!selectionResizeTargets(
  studio.document.instances,
  studio.document.assets,
  studio.selectedIds,
))
const batchOffset = reactive({ x: 0, y: 0 })

/**
 * 작업 화면을 유지하며 클릭과 드래그로 선택한 객체 반영
 *
 * @param ids 새로 선택하거나 기존 선택에 추가할 객체 식별자
 * @param operation 교체, 추가 또는 개별 선택 전환 방식
 */
const selectInstances = (ids: string[], operation: 'replace' | 'add' | 'toggle' = 'replace') => {
  if (operation !== 'replace' && !ids.length) return
  const next = new Set(operation === 'replace' ? [] : studio.selectedIds)
  for (const id of ids) {
    if (operation === 'toggle' && next.has(id)) next.delete(id)
    else next.add(id)
  }
  // 일반 객체 선택 시 이전 개구부의 빠른 편집 상태 해제
  focusedOpening.value = ''
  studio.selectedIds = [...next]
  tool.value = 'select'
}

const error = ref('')

const reference = computed(() => ({
  name: map.sourceName,
  geometryKey: mapGeometryKey(map.document.nodes),
}))

const designerOpen = ref(false)
const editingAsset = shallowRef<FacilityAsset | null>(null)
/** 지도 편집 위치를 보존한 채 현장 눈높이 미리보기로 전환 */
const toggleSitePreview = () => {
  if (!scene.value) return
  if (tool.value === 'wall' || tool.value === 'ceiling' || tool.value === 'paint') tool.value = 'select'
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

/** 현재 벽의 상대 위치에 문이나 창을 부착하고 기존 개구부의 치수를 변경 */
const applyWallDoors = (wallDoors: WallDoor[], focus: string) => {
  const id = wallFrame.value?.instance.id
  if (!id || buildingLocked.value) return
  if (attempt(() => studio.updateInstance(id, { wallDoors }))) focusWallOpening(focus)
}

/** 실측 스케일을 사용하는 지도에서 부착이나 측정을 시작 */
const startSiteTool = (mode: 'door' | 'window' | 'measure') => {
  if (mode !== 'measure' && buildingView.value === 'wall') {
    addOpeningToWall(mode)
    return
  }
  attempt(() => {
    if (!tutorial.value && map.document.units !== 'mm') throw new Error('먼저 2D 맵의 실측 축척을 설정하세요.')
    if (mode === 'measure') measurement.value = []
    tool.value = mode
  })
}

/**
 * 3D에서 선택한 벽에 문 또는 창문을 추가하고 현재 화면의 선택 유지
 *
 * @param id 포인터에 닿은 벽의 배치 식별자
 * @param point 실제 지도 단위로 환산한 클릭 위치
 * @param free 격자 스냅을 해제할지 여부
 */
const attachOpening = (id: string | undefined, point: Point3, free: boolean) => {
  const window = tool.value === 'window'
  const instance = studio.document.instances.find((item) => item.id === id)
  const body = wallBody(studio.document.assets.find((asset) => asset.id === instance?.assetId))
  const applied = attempt(() => {
    if (!instance || !body) throw new Error('문이나 창문을 붙일 단일 직선 벽을 클릭하세요.')
    const placed = resolveFacilityInstance(instance, map.document.ports)
    const sx = placed.scale?.x ?? 1
    const sz = placed.scale?.z ?? 1
    const width = body.size.x * sx
    const height = body.size.z * sz
    if (width < 100 || height < 200) throw new Error('벽이 너무 작아 문이나 창문을 붙일 수 없습니다.')
    const rotation = placed.rotation * Math.PI / 180
    const clickedX =
      (point.x - placed.position.x) * Math.cos(rotation) +
      (point.y - placed.position.y) * Math.sin(rotation) - body.position.x * sx
    const clickedHeight = point.z - placed.position.z - (body.position.z - body.size.z / 2) * sz
    const openingWidth = Math.min(width, window ? 1200 : 1040)
    const openingHeight = Math.min(height, window ? 1000 : 2160)
    const limit = (width - openingWidth) / 2
    const offset = free ? clickedX : snapToStep(clickedX, snapStep.value)
    const sill = clickedHeight - openingHeight / 2
    const opening: WallDoor = {
      id: crypto.randomUUID(),
      offset: Math.max(-limit, Math.min(limit, offset)),
      width: openingWidth,
      height: openingHeight,
      ...(window
        ? { kind: 'window', sill: Math.max(0, Math.min(height - openingHeight, free ? sill : snapToStep(sill, snapStep.value))) }
        : openDoorOnPlacement.value ? { open: true } : {}),
    }
    studio.updateInstance(instance.id, { wallDoors: [...(instance.wallDoors ?? []), opening] })
    selectWallOpening(instance.id, opening.id)
    studio.message = window ? '창문을 붙였습니다.' : '문을 붙였습니다.'
  })
  if (!applied) return
  tool.value = 'select'
}

/** 처음 두 점으로 치수를 읽고 다음 클릭에서 새 측정 시작 */
const addMeasurePoint = (point: Point3) => {
  measurement.value = measurement.value.length === 1 ? [...measurement.value, point] : [point]
}

/** 선택 객체의 상대 배치를 유지하며 입력한 X와 Y 이동량을 한 번에 적용 */
const applyBatchOffset = () => {
  attempt(() => {
    studio.moveSelectionXY(Number(batchOffset.x), Number(batchOffset.y), map.document.ports)
    Object.assign(batchOffset, { x: 0, y: 0 })
  })
}

/**
 * 새 모델 또는 기존 모델을 자유 부품 편집기로 여는 제작 화면 진입
 * @param asset 편집할 기존 모델 또는 빈 모델을 나타내는 값
 */
const openDesigner = (asset: FacilityAsset | null = null) => {
  editingAsset.value = asset
  designerOpen.value = true
}

/**
 * 자유 편집한 부품 모델을 라이브러리와 기존 배치에 함께 적용하는 모델 저장
 * @param asset 공유 계약 검증을 통과한 사용자 모델
 */
const applyModel = (asset: FacilityAsset) => {
  studio.setAsset(asset, reference.value)
  error.value = ''
  studio.message =
    '사용자 모델을 적용했습니다. 포트를 선택해 배치할 수 있으며 같은 모델의 기존 배치에도 변경이 반영됩니다.'
}

/** 바닥 지점 입력을 시작하고 기존 경계를 다시 그리는 경우 수정 대상을 고정 */
const startFloor = (shape: 'rectangle' | 'polygon', replaceId?: string) => {
  attempt(() => {
    if (!tutorial.value && map.document.units !== 'mm') throw new Error('바닥을 배치하기 전에 2D 맵 축척을 확정하세요.')
    studio.selectedId = null
    floorId.value = replaceId ?? ''
    floorDraft.value = { shape, points: [], replaceId }
    tool.value = 'floor'
  })
}

const paint = useFloorMarkings(studio, () => reference.value)
const { style: paintStyle, selectedId: paintSelection, points: paintPoints, markings, canFinish: canFinishPaint } = paint

/** 위에서 보며 바닥에 페인트 도형을 지정하는 도구 실행 */
const togglePaintTool = () => {
  if (tool.value === 'paint') {
    tool.value = 'select'
    return
  }
  attempt(() => {
    if (map.document.units !== 'mm' && !tutorial.value) throw new Error('먼저 기준 맵의 실측 축척을 설정하세요.')
    studio.selectedId = null
    floorId.value = ''
    catalogOpen.value = false
    panelPreferences.contextOpen = true
    menu.value = 'Building'
    tool.value = 'paint'
    void nextTick(() => {
      scene.value?.fit(true)
      host.value?.querySelector('canvas')?.focus()
    })
  })
}

const finishPaint = () => {
  if (!studio.busy && paint.canFinish.value) attempt(() => paint.finish())
}

const applyFloorBoundary = (points: FloorPoint[], replaceId?: string) => {
  selectFloor(writeFloorBoundary(studio, reference.value, floorMaterial.value, points, replaceId))
}

const updateFloor = (area: FloorArea) => attempt(() => updateFloorArea(studio, area))
const moveFloor = (offset: number) => attempt(() => moveFloorArea(studio, floorId.value, offset))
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

/** 사각형의 맞은편 모서리를 확정하거나 다각형 꼭짓점을 추가 */
const addFloorBoundaryPoint = (draft: NonNullable<typeof floorDraft.value>, point: FloorPoint) => {
  const firstPoint = draft.points[0]
  if (draft.shape === 'rectangle' && firstPoint) {
    const { x, y } = point
    applyFloorBoundary([
      firstPoint, { x, y: firstPoint.y }, point, { x: firstPoint.x, y },
    ], draft.replaceId)
    return
  }
  if (draft.points.length >= MAX_FLOOR_POINTS) throw new Error('최대 꼭짓점 수에 도달했습니다.')
  floorDraft.value = { ...draft, points: [...draft.points, point] }
}

/** 기준 도면을 위에서 보며 벽의 중심선을 입력하는 전용 도구 시작 */
const startWall = () => {
  attempt(() => {
    if (!tutorial.value && map.document.units !== 'mm') throw new Error('먼저 2D 맵의 실측 축척을 설정하세요.')
    catalogOpen.value = false
    studio.selectedId = null
    floorId.value = ''
    wallStart.value = undefined
    if (map.document.layout) floorPlanVisible.value = true
    tool.value = 'wall'
    void nextTick(() => scene.value?.fit(true))
  })
}

const placeWallBetweenPoints = (start: FloorPoint, end: FloorPoint) => {
  const asset = studio.document.assets.find((entry) => entry.id === wallPreset.id) ?? wallPreset
  const { x, y, transform } = wallPlacement(asset, start, end, wallSize)
  return studio.place(x, y, undefined, transform, { asset, mapRef: reference.value })
}

/** 활성 도구에 따라 바닥 클릭을 경계 입력이나 벽 및 모델 배치로 전달 */
const handleFloorClick = (worldX: number, worldY: number) => {
  attempt(() => {
    const draft = floorDraft.value
    const point = { x: worldX, y: worldY }
    if (tool.value === 'paint') {
      if (!studio.busy) paint.addPoint(point)
      return
    }
    if (tool.value === 'floor' && draft) {
      addFloorBoundaryPoint(draft, point)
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

/**
 * 기준 지도 노드의 중심 좌표에 선택 모델을 추가하고 시점을 맞추는 중앙 배치
 */
const placeCenter = (event: Pick<MouseEvent, 'altKey'> = { altKey: false }) => {
  attempt(() => {
    const nodes = map.document.nodes
    const x = nodes.length ? nodes.reduce((sum, n) => sum + n.x, 0) / nodes.length : 0
    const y = nodes.length ? nodes.reduce((sum, n) => sum + n.y, 0) / nodes.length : 0
    studio.place(
      event.altKey ? x : snapToStep(x, snapStep.value),
      event.altKey ? y : snapToStep(y, snapStep.value),
    )
    tool.value = 'select'
    requestAnimationFrame(() => scene.value?.fit())
  })
}

/**
 * 현재 기준 맵에서 포트 식별자를 찾아 상대 오프셋이 없는 설비 한 개를 추가하는 포트 배치
 *
 * @param id 조회하거나 편집할 대상의 고유 식별자
 */
const placeAtPort = (id: string) => {
  attempt(() => {
    const port = map.document.ports.find((p) => p.id === id)
    if (!port) throw new Error('배치할 포트를 선택하세요.')
    studio.place(port.x, port.y, port.id)
    placementPort.value = port.id
    tool.value = 'select'
  })
}

const poseEditor = useFacilityPose({
  studio, map, selectedModel, attempt,
  linkedOpening: () => !!linkedWallOpening.value,
  wallTargets: () => wallTargets.value,
  reportError: (message) => { error.value = message },
})
const { pose, syncPose, applyPose, selectedLight } = poseEditor

const modelImport = useFacilityModelImport({
  studio, catalogCategory, catalogLoading,
  catalogAssets: () => catalogAssets.value,
  floorAreas: () => floorAreas.value,
  selectedFloor: () => selectedFloor.value,
  reference,
  isDark: () => map.colorMode === 'dark',
  attempt,
  onPlace: (id) => { floorId.value = ''; studio.selectedId = id; tool.value = 'select' },
  onSuccess: () => { error.value = '' },
})
const { glbFile, glbImportOpen, lightEditId, openGlbImport, openLightSettings, importFloorModel } = modelImport

const assetById = computed(() => new Map(studio.document.assets.map((asset) => [asset.id, asset])))
const structures = computed(() => studio.document.instances.flatMap((instance) => {
  const asset = assetById.value.get(instance.assetId)
  if (!asset) return []
  const role = facilityCutawayRole(instance, asset)
  return role ? [{ instance, asset, role }] : []
}))

const wallTargets = computed(() => structures.value.filter(({ role, asset }) => role === 'wall' && wallBody(asset)))

const ceilingTargets = computed(() => structures.value.filter(({ role }) => role === 'ceiling'))

const structureIds = computed(() => new Set(structures.value.map(({ instance }) => instance.id)))

const wallMounts = computed(() => {
  const frame = wallFrame.value

  if (!frame) return []

  const openingModels = new Set(frame.instance.wallDoors?.map(({ modelId }) => modelId))

  return studio.document.instances.flatMap((instance) => {
    if (instance.attachedTo !== frame.instance.id || openingModels.has(instance.id)) return []

    const asset = assetById.value.get(instance.assetId)

    if (!asset) return []

    const placed = resolveFacilityInstance(instance, map.document.ports)
    const bounds = facilityModelBounds(asset)
    if (bounds.isEmpty()) return []

    const sx = placed.scale?.x ?? 1
    const sy = placed.scale?.y ?? 1
    const sz = placed.scale?.z ?? 1
    const rotation = placed.rotation - frame.instance.rotation
    const assetCenter = transformPlanPoint({
      x: (bounds.min.x + bounds.max.x) * sx / 2, y: (bounds.min.y + bounds.max.y) * sy / 2,
    }, rotation)
    const axis = transformPlanPoint({ x: 1, y: 0 }, rotation)
    const point = wallLocalPoint(frame.instance, placed.position)

    return [{
      id: placed.id, name: placed.name, x: point.x - frame.center.x + assetCenter.x,
      y: point.z - frame.center.z + (bounds.min.z + bounds.max.z) * sz / 2,
      width: Math.abs(axis.x) * (bounds.max.x - bounds.min.x) * sx +
        Math.abs(axis.y) * (bounds.max.y - bounds.min.y) * sy,
      height: (bounds.max.z - bounds.min.z) * sz,
    }]
  })
})

const independentInstances = computed(() => studio.document.instances.filter(({ id }) => !structureIds.value.has(id)))
const selectedStructureRole = computed(() => studio.selected && facilityCutawayRole(studio.selected, selectedModel.value))

const sceneGroups = computed(() => createSceneGroups(
  studio.document, assetById.value, structureIds.value, selectedIds.value,
  { id: floorId.value, locked: studio.busy || !!floorDraft.value },
  studio.selectedId && selectedOpening.value
    ? { wallId: studio.selectedId, openingId: selectedOpening.value.id } : undefined,
))
const explorer = ref<HTMLElement>()
/** 뷰포트와 편집기에서 선택한 객체의 접힌 상위 경로 펼치기 */
watch([() => studio.selectedIds, floorId, focusedOpening, () => studio.document], () => {
  for (const row of explorer.value?.querySelectorAll('[aria-pressed="true"]') ?? []) {
    let branch = row.closest('details')
    while (branch) {
      branch.open = true
      branch = branch.parentElement?.closest('details') ?? null
    }
  }
}, { flush: 'post' })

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

const attachedWall = computed(() => wallTargets.value.find(({ instance }) => instance.id === studio.selected?.attachedTo)?.instance)

/** 선택된 모델과 함께 편집할 벽 개구부 조회 */
const linkedWallOpening = computed(() => {
  const wall = attachedWall.value
  const opening = wall?.wallDoors?.find(({ modelId }) => modelId === studio.selected?.id)
  if (wall && opening) return { wallId: wall.id, openingId: opening.id, kind: opening.kind ?? 'door' }
})

// 뷰포트에서 경첩 구조를 확인한 GLB 모델 식별자 목록
const doorSwingAssets = shallowRef<ReadonlySet<string>>(new Set())

// 벽에 연결된 문 개구부와 모델의 실제 경첩 구조를 모두 확인한 경우에만 조작 허용
const canSwingLinkedDoor = computed(() =>
  linkedWallOpening.value?.kind === 'door' && !!studio.selected &&
  doorSwingAssets.value.has(studio.selected.assetId),
)

/** 연결된 GLB 문짝만 회전하고 배치와 벽 개구부의 위치 및 치수 유지 */
const toggleLinkedDoor = () => {
  const instance = studio.selected
  if (!instance || !canSwingLinkedDoor.value || buildingLocked.value || sitePreview.value) return

  attempt(() => studio.updateInstance(instance.id, { doorOpen: !instance.doorOpen }))
}

/** 선택한 부착 객체를 유지하며 벽 정면의 이동 화면 열기 */
const showWallObjectEditor = () => {
  const id = studio.selectedId
  const wall = attachedWall.value
  if (!id || !wall || buildingLocked.value) return
  showWallEditor(wall.id)
  selectWallObject(id)
}

const chosenOpeningWall = ref<string>()
const openingWallTargets = computed(() => {
  if (!selectedModel.value?.glb || selectedStructureRole.value || linkedWallOpening.value) return
  const straightWalls = new Set(wallTargets.value.map(({ instance }) => instance.id))
  return attachmentTargets.value.filter(({ value }) => straightWalls.has(value))
})
const openingWall = computed(() => {
  const targets = openingWallTargets.value ?? []
  return targets.find(({ value }) => value === chosenOpeningWall.value)?.value ??
    targets.find(({ value }) => value === studio.selected?.attachedTo)?.value ??
    (targets.length === 1 ? targets[0]?.value : undefined)
})

/** 선택한 벽에 GLB와 개구부를 연결하고 기존 3D 화면에서 연결 결과 유지 */
const createMountedOpening = () => {
  const selection = studio.selected
  const wallId = openingWall.value
  if (!selection || !wallId || studio.busy) return
  attempt(() => {
    const { openingId } = studio.createMountedWallOpening(selection.id, wallId, map.document.ports)

    // 이미 열려 있는 정면에서는 새 개구부의 벽을 표시하고 3D 화면에서는 모델 선택 유지
    if (workspace.value === 'building' && buildingView.value === 'wall') {
      selectWallOpening(wallId, openingId)
    }
    studio.message = '벽에 문 개구부를 만들었습니다.'
  })
}

const placementLight = computed(() => studio.asset && facilityLight(studio.asset))
const wallFrame = computed(() => {
  const target = wallTargets.value.find(({ instance }) => instance.id === wallHostId.value)
  if (!target) return
  return wallMountFrame(resolveFacilityInstance(target.instance, map.document.ports), target.asset)
})

const ceilingFrame = computed(() => {
  const target = ceilingTargets.value.find(({ instance }) => instance.id === ceilingHostId.value)

  if (!target) return
  const bounds = facilityModelBounds(target.asset)

  if (bounds.isEmpty()) return

  const instance = resolveFacilityInstance(target.instance, map.document.ports)
  const sx = instance.scale?.x ?? 1
  const sy = instance.scale?.y ?? 1
  const sz = instance.scale?.z ?? 1
  const width = (bounds.max.x - bounds.min.x) * sx
  const depth = (bounds.max.y - bounds.min.y) * sy

  if (width <= 0 || depth <= 0) return

  return {
    instance, width, depth,
    center: { x: (bounds.min.x + bounds.max.x) * sx / 2, y: (bounds.min.y + bounds.max.y) * sy / 2 },
    underside: instance.position.z + bounds.min.z * sz,
  }
})
const ceilingFixtures = computed(() => {
  const frame = ceilingFrame.value
  if (!frame) return []
  return studio.document.instances.flatMap((fixture) => {
    if (fixture.attachedTo !== frame.instance.id) return []
    const asset = assetById.value.get(fixture.assetId)
    if (!asset) return []
    const placed = resolveFacilityInstance(fixture, map.document.ports)
    const bounds = facilityModelBounds(asset)
    const size = facilityModelSize(asset)
    const rotation = placed.rotation - frame.instance.rotation
    const assetCenter = transformPlanPoint({
      x: (bounds.min.x + bounds.max.x) * (placed.scale?.x ?? 1) / 2,
      y: (bounds.min.y + bounds.max.y) * (placed.scale?.y ?? 1) / 2,
    }, rotation)
    const local = transformPlanPoint({
      x: placed.position.x - frame.instance.position.x,
      y: placed.position.y - frame.instance.position.y,
    }, -frame.instance.rotation)
    return [{
      id: fixture.id, name: fixture.name, x: local.x - frame.center.x + assetCenter.x, y: local.y - frame.center.y + assetCenter.y,
      width: size.x * (fixture.scale?.x ?? 1), depth: size.y * (fixture.scale?.y ?? 1),
      rotation,
    }]
  })
})

const buildingLocked = computed(() => studio.busy)
const showScene = computed(() => sitePreview.value || workspace.value === 'equipment' || buildingView.value === 'structure')
const mounting = computed(() => workspace.value === 'building' && buildingView.value !== 'structure')
const canAttachSelection = computed(() => studio.selectedIds.length > 0 &&
  studio.selectedIds.every((id) => !structureIds.value.has(id)))

const transformPlanPoint = ({ x, y }: FloorPoint, rotation: number): FloorPoint => {
  const angle = rotation * Math.PI / 180
  const cos = Math.cos(angle)
  const sin = Math.sin(angle)
  return { x: x * cos - y * sin, y: x * sin + y * cos }
}

const localToMap = (instance: FacilityInstance, point: FloorPoint): FloorPoint => {
  const rotated = transformPlanPoint(point, instance.rotation)
  return { x: instance.position.x + rotated.x, y: instance.position.y + rotated.y }
}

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
    const preferred = selectedStructureRole.value === 'wall' ? studio.selectedId : studio.selected?.attachedTo
    const openingId = selectedOpening.value?.id ?? linkedWallOpening.value?.openingId
    openWall(wallTargets.value.find(({ instance }) => instance.id === preferred)?.instance.id ||
      wallTargets.value.find(({ instance }) => instance.id === wallHostId.value)?.instance.id ||
      wallTargets.value[0]?.instance.id || '')
    if (wallFrame.value?.instance.wallDoors?.some((opening) => opening.id === openingId))
      focusedOpening.value = openingId ?? ''
  } else {
    const preferred = selectedStructureRole.value === 'ceiling' ? studio.selectedId : studio.selected?.attachedTo
    openCeiling(ceilingTargets.value.find(({ instance }) => instance.id === preferred)?.instance.id ||
      ceilingTargets.value.find(({ instance }) => instance.id === ceilingHostId.value)?.instance.id ||
      ceilingTargets.value[0]?.instance.id || '')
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

const openWall = (id: string) => {
  wallHostId.value = id
  studio.selectedId = id || null
  focusedOpening.value = ''
}

const openCeiling = (id: string) => {
  ceilingHostId.value = id
  studio.selectedId = id || null
}

const markAsWall = () => {
  if (!studio.selected || buildingLocked.value) return
  attempt(() => studio.updateInstance(studio.selected!.id, { cutawayRole: 'wall', attachedTo: undefined }))
}

const pickExistingObject = (id: string) => {
  if (id) selectInstances([id], 'replace')
}

const attachSelected = (target: string) => {
  if (!canAttachSelection.value || buildingLocked.value) return
  if (attempt(() => studio.attachInstances(studio.selectedIds, target || undefined)))
    studio.message = target ? '선택한 객체를 구조물에 연결했습니다.' : '선택한 객체의 연결을 해제했습니다.'
}

const startCeiling = () => {
  attempt(() => {
    if (map.document.units !== 'mm') throw new Error('실측 축척이 있는 기준 맵이 필요합니다.')
    studio.selectedId = null
    floorId.value = ''
    ceilingStart.value = undefined
    tool.value = 'ceiling'
    void nextTick(() => scene.value?.fit(true))
  })
}

const placeCeilingBetweenPoints = (start: FloorPoint, end: FloorPoint) => {
  const asset = studio.document.assets.find(({ id }) => id === ceilingPreset.id) ?? ceilingPreset
  const { x, y, transform } = ceilingPlacement(asset, start, end, ceilingHeight.value)
  studio.place(x, y, undefined, transform, { asset, mapRef: reference.value })
  studio.message = '천장 패널을 추가했습니다.'
  tool.value = 'select'
}

const addOpeningToWall = (kind: 'door' | 'window') => {
  const frame = wallFrame.value
  if (!frame || buildingLocked.value) return
  const doors = frame.instance.wallDoors ?? []
  const window = kind === 'window'
  attempt(() => {
    const { width, height } = frame
    let best = { left: -width / 2, width: 0 }
    let left = -width / 2
    for (const door of doors) {
      const gap = door.offset - door.width / 2 - left
      if (gap > best.width) best = { left, width: gap }
      left = door.offset + door.width / 2
    }
    const gap = width / 2 - left
    if (gap > best.width) best = { left, width: gap }
    if (best.width < 100 || height < 200) throw new Error('벽에 문이나 창문을 추가할 공간이 없습니다.')
    const openingWidth = Math.min(best.width, window ? 1200 : 1040)
    const openingHeight = Math.min(height, window ? 1000 : 2160)
    const center = snapToStep(best.left + best.width / 2, snapStep.value)
    const offset = Math.max(best.left + openingWidth / 2, Math.min(best.left + best.width - openingWidth / 2, center))
    const opening: WallDoor = {
      id: crypto.randomUUID(), offset, width: openingWidth, height: openingHeight,
      ...(window
        ? { kind: 'window', sill: Math.min(900, height - openingHeight) }
        : openDoorOnPlacement.value ? { open: true } : {}),
    }
    studio.updateInstance(frame.instance.id, { wallDoors: [...doors, opening] })
    focusWallOpening(opening.id)
  })
}

const focusWallOpening = (id: string) => {
  if (!wallFrame.value) return
  selectWallOpening(wallFrame.value.instance.id, id)
}

/**
 * 현재 화면의 모드를 유지하며 벽과 개구부 선택 반영
 *
 * @param wallId 개구부가 있는 벽의 배치 식별자
 * @param openingId 현재 표시할 개구부 식별자
 */
const selectWallOpening = (wallId: string, openingId: string) => {
  if (workspace.value === 'building' && buildingView.value === 'wall' && wallHostId.value !== wallId) {
    openWall(wallId)
  }
  studio.selectedId = wallId
  focusedOpening.value = openingId
}

/** 현재 선택한 내장 문짝의 열림 상태만 변경하고 벽 개구부 유지 */
const toggleSelectedDoor = () => {
  const wall = studio.selected
  const opening = selectedOpening.value
  if (!wall || !opening || opening.kind === 'window' || opening.modelId || buildingLocked.value) return

  attempt(() => studio.updateInstance(wall.id, {
    wallDoors: wall.wallDoors?.map((door) => door.id === opening.id
      ? { ...door, open: !door.open }
      : door),
  }))
}
const selectWallObject = (id: string) => {
  focusedOpening.value = ''
  studio.selectedId = id
}

/** 벽면 도구의 대기 모델과 화면 상태 초기화 */
const cancelWallMount = () => {
  mountAsset.value = undefined
  if (tool.value === 'mount') tool.value = 'select'
}

/** 모델을 바꿀 때 기본 부착 방식을 적용하고 같은 모델의 사용자 선택은 유지 */
const selectWallMountAsset = (asset: FacilityAsset) => {
  if (mountAsset.value?.id !== asset.id) mountKind.value = defaultWallMountKind(asset)
  mountAsset.value = asset
}

/** 현재 모델을 선택한 벽면에 붙이는 도구 실행 */
const startWallMount = () => {
  if (tool.value === 'mount') return cancelWallMount()
  runBuildingTool(() => {
    if (buildingView.value === 'ceiling') switchBuildingView('structure')
    mountKind.value = 'surface'
    mountAsset.value = undefined
    tool.value = 'mount'
    if (studio.asset && studio.asset.id !== wallPreset.id && studio.asset.id !== ceilingPreset.id) {
      selectWallMountAsset(studio.asset)
      catalogOpen.value = false
    } else void openCatalog()
  })
}

/** 보이는 면과 스냅 위치를 기준으로 미리보기와 확정에 같은 벽 부착 변환 사용 */
const getWallMount = (
  asset: FacilityAsset,
  frame: NonNullable<ReturnType<typeof wallMountFrame>>,
  point: FloorPoint,
  rear: boolean,
  free: boolean,
  commit: boolean,
): WallMountPreview | undefined => {
  const bounds = asset === mountAsset.value ? mountBounds.value : facilityModelBounds(asset)
  const placement = wallMountPlacement(asset, bounds, frame, point, {
    rear, kind: mountKind.value,
    snap: (value) => free ? value : snapToStep(value, snapStep.value),
    openingId: commit ? crypto.randomUUID() : '',
  })
  if (!placement) return
  const { preview, opening, pose } = placement
  const { position, rotation } = pose
  if (commit) {
    validateCatalogPlacement(asset)
    if (opening) studio.placeWallOpening(asset, reference.value, frame.instance.id, opening, pose)
    else studio.place(position.x, position.y, undefined, {
      z: position.z, rotation, attachedTo: frame.instance.id, cutawayRole: 'independent',
    }, { asset, mapRef: reference.value })
    cancelWallMount()
    studio.message = `${asset.name} · ${frame.instance.name}에 부착했습니다.`
  }
  return preview
}

/** 삼차원 포인터에 닿은 벽의 면을 판별하고 부착 작업 실행 */
const mountWallAtPointer = (id: string, point: Point3, free: boolean, commit: boolean) => {
  const asset = mountAsset.value
  const target = wallTargets.value.find(({ instance }) => instance.id === id)
  if (!asset || !target || buildingLocked.value) return
  const frame = wallMountFrame(resolveFacilityInstance(target.instance, map.document.ports), target.asset)
  if (!frame) return
  const local = wallLocalPoint(frame.instance, point)
  const wallPoint = { x: local.x - frame.center.x, y: local.z - frame.center.z }
  const rear = local.y > frame.center.y
  if (!commit) return getWallMount(asset, frame, wallPoint, rear, free, false)
  attempt(() => {
    if (!getWallMount(asset, frame, wallPoint, rear, free, true))
      throw new Error('모델의 폭과 높이 및 기존 개구부와의 간격을 확인하세요.')
  })
}

const placeMountedAsset = (asset: FacilityAsset, point: FloorPoint, free = false) => {
  if (buildingLocked.value) return
  attempt(() => {
    validateCatalogPlacement(asset)
    const roof = buildingView.value === 'ceiling' ? ceilingFrame.value : undefined
    const wall = buildingView.value === 'wall' ? wallFrame.value : undefined
    if (wall) {
      if (!getWallMount(asset, wall, point, false, free, true))
        throw new Error('모델의 폭과 높이 및 기존 개구부와의 간격을 확인하세요.')
      return
    }
    const frame = roof
    if (!frame) throw new Error('부착할 벽이나 천장을 먼저 선택하세요.')
    const bounds = facilityModelBounds(asset)
    if (bounds.isEmpty()) throw new Error('이 모델의 배치 치수를 확인하세요.')
    const position = localToMap(frame.instance, {
      x: frame.center.x + point.x - (bounds.min.x + bounds.max.x) / 2,
      y: frame.center.y + point.y - (bounds.min.y + bounds.max.y) / 2,
    })
    const z = roof.underside - bounds.max.z
    studio.place(position.x, position.y, undefined, {
      z, cutawayRole: 'independent', attachedTo: frame.instance.id, rotation: frame.instance.rotation,
    }, { asset, mapRef: reference.value })
    mountAsset.value = undefined
    studio.message = `${asset.name} · ${frame.instance.name}에 연결했습니다.`
  })
}

const placePendingMount = (point: FloorPoint, free = false) => {
  if (mountAsset.value) placeMountedAsset(mountAsset.value, point, free)
}

const dropMountedAsset = (event: DragEvent, point: FloorPoint) => {
  const id = event.dataTransfer?.getData(catalogDragType)
  const asset = id && id === draggingModelId.value ? catalogAssets.value.find((item) => item.id === id) : undefined
  endCatalogDrag()
  if (!asset || buildingLocked.value) return
  event.preventDefault()
  placeMountedAsset(asset, point, event.altKey)
}

/** 벽에서 떨어진 거리를 유지하며 벽면 좌표를 따라 연결 객체 이동 */
const moveWallObject = (id: string, delta: FloorPoint) => {
  const frame = wallFrame.value
  const instance = studio.document.instances.find((item) => item.id === id)
  if (!frame || !instance || instance.attachedTo !== frame.instance.id || buildingLocked.value) return

  const ports = map.document.ports
  const local = wallLocalPoint(frame.instance, resolveFacilityInstance(instance, ports).position)
  const position = wallWorldPoint(frame.instance, { x: local.x + delta.x, y: local.y, z: local.z + delta.y })
  attempt(() => studio.applyPlacementPose(id, { position }, ports))
}

const moveCeilingFixture = (fixture: Pick<FacilityInstance, 'id' | 'rotation'> & FloorPoint) => {
  const frame = ceilingFrame.value
  const instance = studio.document.instances.find(({ id }) => id === fixture.id)
  const asset = instance && assetById.value.get(instance.assetId)
  if (!frame || !instance || !asset || instance.attachedTo !== frame.instance.id || buildingLocked.value) return
  const bounds = facilityModelBounds(asset)
  const offset = transformPlanPoint({
    x: (bounds.min.x + bounds.max.x) * (instance.scale?.x ?? 1) / 2,
    y: (bounds.min.y + bounds.max.y) * (instance.scale?.y ?? 1) / 2,
  }, fixture.rotation)
  const position = localToMap(frame.instance, {
    x: frame.center.x + fixture.x - offset.x, y: frame.center.y + fixture.y - offset.y,
  })
  const z = resolveFacilityInstance(instance, map.document.ports).position.z
  attempt(() => studio.applyPlacementPose(instance.id, {
    position: { ...position, z }, rotation: (frame.instance.rotation + fixture.rotation) % 360,
  }, map.document.ports))
}

/** 우측 카탈로그를 열고 기본 모델을 한 번만 조회 */
const openCatalog = async (category?: typeof catalogCategory.value) => {
  error.value = ''
  if (category) catalogCategory.value = category
  else if (workspace.value === 'building') catalogCategory.value = buildingView.value === 'ceiling' ? 'lighting' : 'interior'
  catalogOpen.value = true
  if (tutorial.value) return
  if (defaultCatalog.value || catalogLoading.value) return
  catalogLoading.value = true
  try {
    defaultCatalog.value = (await loadDefaultCatalog()).assets
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : String(cause)
  } finally {
    catalogLoading.value = false
  }
}

/** 기본 인테리어 배치에 필요한 기준 지도의 실측 축척 검증 */
const validateCatalogPlacement = (asset: FacilityAsset) => {
  if (map.document.units !== 'mm' && interiorCatalog.some((model) => model.id === asset.id))
    throw new Error('인테리어를 배치하기 전에 2D 맵 축척을 확정하세요.')
}

/** 카탈로그에서 모델을 선택하고 벽 그리기 또는 바닥 배치로 전환 */
const chooseCatalogModel = (asset: FacilityAsset) => {
  if (mounting.value || tool.value === 'mount') {
    if (buildingView.value === 'ceiling') mountAsset.value = asset
    else selectWallMountAsset(asset)
    catalogOpen.value = false
    return
  }
  if (asset.id === wallPreset.id && workspace.value === 'building') {
    startWall()
    return
  }
  attempt(() => {
    validateCatalogPlacement(asset)
    if (studio.document.assets.some((item) => item.id === asset.id)) studio.selectedAssetId = asset.id
    else studio.setAsset(asset, reference.value)
    catalogOpen.value = false
    wallStart.value = undefined
    floorId.value = ''
    tool.value = 'place'
    studio.message = `${asset.name} · 배치할 바닥 위치를 클릭하세요.`
  })
}

/** 카탈로그 드래그 상태와 캔버스 강조를 함께 정리 */
const endCatalogDrag = () => {
  draggingModelId.value = ''
  catalogDropTarget.value = false
}

/** 현재 패널에서 끌기 시작한 모델 식별자를 브라우저 드래그 데이터에 등록 */
const startCatalogDrag = (event: DragEvent, asset: FacilityAsset) => {
  if (!event.dataTransfer) return
  draggingModelId.value = asset.id
  if (tool.value === 'mount' || (mounting.value && buildingView.value === 'wall'))
    selectWallMountAsset(asset)
  event.dataTransfer.effectAllowed = 'copy'
  event.dataTransfer.setData(catalogDragType, asset.id)
}

/** 편집 가능한 맵에서 현재 카탈로그 드래그만 모델 복사로 허용 */
const allowCatalogDrop = (event: DragEvent) => {
  if (!draggingModelId.value || sitePreview.value || studio.busy ||
      !event.dataTransfer?.types.includes(catalogDragType)) return
  event.preventDefault()
  event.dataTransfer.dropEffect = 'copy'
  catalogDropTarget.value = true
  if (tool.value === 'mount' && showScene.value) scene.value?.moveMountPointer(event)
}

/** Three.js 캔버스 내부 요소를 지나갈 때 강조를 유지하고 영역을 벗어날 때 해제 */
const leaveCatalogDrop = (event: DragEvent) => {
  if (!(event.relatedTarget instanceof Node) || !host.value?.contains(event.relatedTarget)) {
    catalogDropTarget.value = false
    if (tool.value === 'mount') scene.value?.moveMountPointer()
  }
}

/** 포트 또는 바닥의 드롭 좌표에 모델 한 개를 추가하고 배열 및 선택 상태를 갱신 */
const dropCatalogModel = (event: DragEvent) => {
  const id = event.dataTransfer?.getData(catalogDragType)
  const isCatalogModel = !!id && id === draggingModelId.value
  endCatalogDrag()
  if (!isCatalogModel) return
  event.preventDefault()
  if (sitePreview.value || studio.busy) return

  const asset = catalogAssets.value.find((model) => model.id === id)
  if (!asset) return
  if (tool.value === 'mount') {
    scene.value?.commitWallMount(event)
    return
  }
  attempt(() => {
    validateCatalogPlacement(asset)
    const target = scene.value?.pickCatalogPlacement(event, workspace.value === 'building')
    if (!target) throw new Error('설비를 놓을 바닥이나 포트를 찾을 수 없습니다.')
    const portId = 'portId' in target ? target.portId : undefined
    studio.place(target.x, target.y, portId, undefined, { asset, mapRef: reference.value })
    placementPort.value = portId ?? ''
    floorId.value = ''
    tool.value = 'select'
    studio.message = `${asset.name} 모델을 ${portId ? `포트 ${portId}에` : '바닥에'} 배치했습니다.`
  })
}

/** 삭제할 수 있는 현재 설계의 사용자 모델을 검증하고 일괄 삭제 */
const removeCatalogModels = (ids: string[]) => {
  if (studio.busy || !ids.length) return
  if (attempt(() => {
    if (ids.some((id) => !registeredCatalogIds.value.has(id)))
      throw new Error('등록한 사용자 모델을 선택하세요.')
    studio.removeAssets(ids)
  })) studio.message = `모델 ${ids.length}개를 카탈로그에서 삭제했습니다.`
}

/** 기존 일괄 등록 동작으로 공급 모델을 라이브러리에 추가 */
const registerDefaultModels = () => {
  attempt(() => {
    const assets = defaultCatalog.value
    if (!assets?.length) throw new Error('기본 모델을 불러온 뒤 등록하세요.')
    studio.addAssets(assets, reference.value, assets.map((asset) => asset.id))
    catalogOpen.value = false
  })
}

/** 리본과 빠른 실행 영역에 연결하는 공통 명령 구성 */
const quickCommandState = computed(() => {
  const disabled = !showScene.value || sitePreview.value
  return {
    'scene.tool-select': { active: tool.value === 'select', disabled, run: () => { tool.value = 'select' } },
    'scene.scene-undo': { disabled: !studio.past.length, run: studio.undo },
    'scene.scene-redo': { disabled: !studio.future.length, run: studio.redo },
    'scene.measure-tool': { active: tool.value === 'measure', disabled, run: () => tool.value === 'measure' ? (tool.value = 'select') : startSiteTool('measure') },
    'scene.scene-fit': { disabled, run: () => scene.value?.fit() },
    'scene.scene-top': { disabled, run: () => scene.value?.fit(true) },
    'scene.facility-grid-toggle': { active: showGrid.value, disabled, run: () => emit('layer', 'grid', !showGrid.value) },
  } satisfies Record<(typeof quickSceneCommands)[number]['id'], RibbonAction>
})
const quickActions = computed(() => quickSceneCommands.map((command) => ({
  ...command, active: undefined, ...quickCommandState.value[command.id],
})))

const openScene = () => studio.open()
const saveScene = () => studio.save(map.projectToken)
const exportScene = () => studio.exportRuntime(map.document.ports, map.projectToken)
const focusSelection = () => scene.value?.focusSelected()

const ribbonTitle = computed(() => ({
  projectName: map.document.name, sceneFile: studio.filename, sceneDirty: studio.dirty,
  mapFile: map.sourceName, mapDirty: map.dirty, mapReadOnly: map.readOnly,
}))

/** 현재 도구와 선택 상태를 리본 표시 조건 및 사용자 동작에 연결 */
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
  return {
    ...quickCommandState.value,
    'scene.tutorial': { disabled: studio.busy || tutorialRestoring.value || !!floorDraft.value || !!paintPoints.value.length || !!wallStart.value || !!ceilingStart.value, run: () => { tutorialChooser.value = true } },
    'scene.project-open': { disabled: studio.busy, run: openScene },
    'scene.project-open-folder': { visible: !window.desktop, disabled: studio.busy, run: studio.openFolder },
    'scene.project-save': { disabled: studio.busy || (!hasSceneContent.value && !studio.dirty), run: saveScene },
    'scene.export': { disabled: studio.busy || !hasSceneContent.value, run: exportScene },
    'scene.preview': { active: inPreview, label: inPreview ? '편집으로 돌아가기' : undefined, run: toggleSitePreview },
    'scene.focus-selection': { disabled: !studio.selectedIds.length || !showScene.value || inPreview, run: focusSelection },
    'scene.duplicate': { disabled: !studio.selected || inPreview, run: () => studio.duplicate() },
    'scene.remove': { disabled: !studio.selected || inPreview, run: studio.remove },
    'scene.catalog': { visible: !mounting.value || !!frame, disabled: locked, active: catalogActive, label: lighting ? '조명 모델 선택' : undefined, run: () => catalogActive ? (catalogOpen.value = false) : openCatalog(lighting ? 'lighting' : undefined) },
    'scene.designer': { visible: facilityTools, disabled: locked, run: () => openDesigner() },
    'scene.model-edit': { visible: facilityTools, disabled: !studio.asset || !!studio.asset.glb || locked, run: () => openDesigner(studio.asset ?? null) },
    'scene.tool-place': { visible: facilityTools, disabled: !studio.asset || inPreview, active: tool.value === 'place', run: () => { tool.value = 'place' } },
    'scene.tool-port': { visible: facilityTools, disabled: !studio.asset || inPreview, active: tool.value === 'port', run: () => { tool.value = 'port' } },
    'scene.place-center': { visible: facilityTools, disabled: !studio.asset || inPreview, run: placeCenter },
    'scene.light-place': { visible: showScene.value, disabled: !placementLight.value || inPreview, active: !!placementLight.value && tool.value === 'place', run: () => { tool.value = 'place' } },
    'scene.light-edit': { disabled: (!selectedLight.value && !placementLight.value) || inPreview, run: () => { const asset = selectedLight.value ? selectedModel.value : studio.asset; if (asset) openLightSettings(asset) } },
    'scene.wall-mount-tool': { visible: canMount, disabled: buildingLocked.value || inPreview, active: tool.value === 'mount', run: startWallMount },
    'scene.ceiling-display': { visible: workspace.value === 'building' && structure, disabled: inPreview, active: showCeilingInStructure.value, run: () => { showCeilingInStructure.value = !showCeilingInStructure.value } },
    'scene.building-view.structure': { disabled: inPreview, active: structure, run: () => runBuildingTool(() => switchBuildingView('structure')) },
    'scene.building-view.wall': { disabled: inPreview, active: wall, run: () => runBuildingTool(() => switchBuildingView('wall')) },
    'scene.building-view.ceiling': { disabled: inPreview, active: !canMount, run: () => runBuildingTool(() => switchBuildingView('ceiling')) },
    'scene.interior-wall': { visible: structure, disabled: buildingLocked.value || inPreview, active: tool.value === 'wall', run: () => runBuildingTool(() => tool.value === 'wall' ? (tool.value = 'select') : startWall()) },
    'scene.floor-rectangle': { visible: structure, disabled: locked, active: tool.value === 'floor' && floorDraft.value?.shape === 'rectangle', run: () => runBuildingTool(() => startFloor('rectangle')) },
    'scene.floor-marking': { visible: structure, disabled: locked, active: tool.value === 'paint', run: () => runBuildingTool(togglePaintTool) },
    'scene.floor-polygon': { visible: structure, disabled: locked, active: tool.value === 'floor' && floorDraft.value?.shape === 'polygon', run: () => runBuildingTool(() => startFloor('polygon')) },
    'scene.place-ceiling': { visible: structure, disabled: buildingLocked.value || inPreview, active: tool.value === 'ceiling', run: () => runBuildingTool(startCeiling) },
    'scene.interior-layout': { visible: structure, disabled: inPreview, active: layoutOpen.value, label: map.document.layout ? '도면 설정' : undefined, run: () => runBuildingTool(() => { layoutOpen.value = !layoutOpen.value }) },
    'scene.interior-door': { visible: canMount, disabled: inPreview || buildingLocked.value || (wall && !wallFrame.value), active: tool.value === 'door', run: () => runBuildingTool(() => startSiteTool('door')) },
    'scene.interior-window': { visible: canMount, disabled: inPreview || buildingLocked.value || (wall && !wallFrame.value), active: tool.value === 'window', run: () => runBuildingTool(() => startSiteTool('window')) },
    'scene.workspace.building': { visible: workspace.value !== 'building', run: () => switchWorkspace('building') },
    'scene.workspace.equipment': { visible: workspace.value !== 'equipment', run: () => switchWorkspace('equipment') },
  } satisfies Record<string, RibbonAction>
})

/** 현재 메뉴나 진행 중인 도구의 설정에 따른 작업 패널 표시 */
const hasContext = computed(() => sitePreview.value || ['Facility', 'Building', 'Lighting', 'View'].includes(menu.value) ||
  ['wall', 'floor', 'paint', 'ceiling', 'door', 'window', 'measure', 'mount'].includes(tool.value))
const contextTitle = computed(() => {
  if (sitePreview.value) return '현장 미리보기'
  return { Facility: '설비 배치 설정', Building: '건물 편집 설정', Lighting: '조명 설정', View: '화면 표시 설정', File: '현재 작업 설정', Tools: '현재 작업 설정', Help: '사용 도움말' }[menu.value]
})
const contextOpen = computed(() => hasContext.value && panelPreferences.contextOpen)
const inspectorOpen = computed(() => !sitePreview.value && (catalogOpen.value || panelPreferences.inspectorOpen))

/** 장면에서 이미 지원하는 지도 객체 표시 항목 정의 */
const mapVisibility = [['nodes', 'Node'], ['edges', 'Path'], ['ports', 'Port']] as const

/** 원본 이차원 문서와 분리한 연습용 삼차원 바닥 지도 구성 */
const tutorialMap = computed(() => tutorial.value
  ? { ...map.document, units: 'mm' as const, nodes: [], edges: [], ports: [], shapes: [], layout: undefined }
  : map.document)
const tutorialLayers = computed(() => tutorial.value
  ? { ...DEFAULT_LAYERS, nodes: false, edges: false, ports: false, grid: true }
  : props.layers ?? DEFAULT_LAYERS)
const tutorialExplorerSelected = ref(false)
const tutorialPlacement = shallowRef<FacilityInstance>()
const tutorialInstance = computed(() => tutorial.value
  ? studio.document.instances.find(({ assetId }) => assetId === tutorialAssetId) : undefined)
let restoreTutorialSession: ((restoreView: boolean) => Promise<void>) | undefined
const tutorialStarting = ref(false)

/** 배치 직후 좌표를 한 번 기록하여 이동과 실행 취소 결과 대조 */
watch(tutorialInstance, (instance) => {
  if (instance && !tutorialPlacement.value) tutorialPlacement.value = instance
}, { flush: 'sync' })

/** 연습 중에만 기존 선택 및 설계 상태를 관찰하는 완료 조건 구성 */
const tutorialState = computed<TutorialState>(() => {
  const instance = tutorialInstance.value
  const initialX = tutorialPlacement.value?.position.x ?? 0
  return {
    menu: menu.value, catalog: catalogOpen.value, tool: tool.value, assetId: studio.selectedAssetId,
    instanceId: instance?.id ?? '', selectedFromExplorer: tutorialExplorerSelected.value,
    name: pose.name, storedName: instance?.name ?? '', x: Number(pose.x), storedX: instance?.position.x ?? 0,
    initialX, targetX: Math.round(initialX + 1000), floorCount: floorAreas.value.length,
    floorMaterial: floorAreas.value[0]?.material ?? '', walls: tutorial.value ? structures.value.filter(({ role }) => role === 'wall').length : 0,
    ceilings: tutorial.value ? structures.value.filter(({ role }) => role === 'ceiling').length : 0,
    ceilingVisible: showCeilingInStructure.value,
  }
})

/** 연습 종료 시 원래 설계와 선택 및 표시 상태 복원 */
const finishTutorial = async (restoreView = true) => {
  const restore = restoreTutorialSession
  restoreTutorialSession = undefined
  if (!restore) return
  tutorialRestoring.value = true
  try { await restore(restoreView) }
  finally { tutorialRestoring.value = false }
}

/** 원래 설계를 보존하고 외부 파일을 변경하지 않는 연습 장면 초기화 */
const startTutorial = async (scenario: TutorialScenario) => {
  if (studio.busy || tutorial.value || tutorialRestoring.value || floorDraft.value || wallStart.value || ceilingStart.value) return
  const session = studio.captureSession()
  const camera = scene.value?.captureView()
  const previous = {
    menu: menu.value, workspace: workspace.value, buildingView: buildingView.value, tool: tool.value,
    floorId: floorId.value, wallHostId: wallHostId.value, ceilingHostId: ceilingHostId.value,
    catalogOpen: catalogOpen.value, catalogCategory: catalogCategory.value, sitePreview: sitePreview.value,
    ceilingHeight: ceilingHeight.value, wallSize: { ...wallSize }, floorMaterial: floorMaterial.value,
    ceilingVisible: showCeilingInStructure.value, buildingVisible: showBuildingInEquipment.value,
    snap: snapStep.value, error: error.value, panels: { ...panelPreferences }, pose: { ...pose },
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
    emit('draftDirty', false)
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
    emit('draftDirty', studio.dirty)
    error.value = ''
    scene.value?.retainAssets(session.document.assets)
    if (sitePreview.value) toggleSitePreview()
    catalogOpen.value = false
    menu.value = 'Help'
    workspace.value = 'equipment'
    buildingView.value = 'structure'
    tool.value = 'select'
    floorId.value = wallHostId.value = ceilingHostId.value = ''
    catalogCategory.value = 'equipment'
    showCeilingInStructure.value = false
    showBuildingInEquipment.value = false
    snapStep.value = defaultTransformSnap
    ceilingHeight.value = 3000
    floorMaterial.value = 'concrete'
    Object.assign(wallSize, { thickness: 150, height: 2600 })
    Object.assign(panelPreferences, { contextOpen: true, inspectorOpen: true, explorer: 220 })
    const practice = emptyFacilityDocument()
    practice.assets = [{
      id: tutorialAssetId, name: '연습용 설비', kind: 'equipment', catalogCategory: 'equipment',
      parts: [{ id: 'body', name: '본체', shape: 'box', position: { x: 0, y: 0, z: 400 }, size: { x: 1000, y: 600, z: 800 }, rotation: 0, color: '#e49134' }],
    }]
    studio.loadDocument(practice, '튜토리얼 연습')
    await nextTick()
    scene.value?.setMap(tutorialMap.value, map.theme, tutorialLayers.value)
    await scene.value?.setDocument(practice)
    scene.value?.fit(true)
    tutorialStarting.value = false
  } catch (cause) {
    await finishTutorial()
    error.value = cause instanceof Error ? cause.message : String(cause)
  }
}

const { scene, resetViewport } = useFacilityViewport({
  host,
  map: () => [tutorialMap.value, map.theme, tutorialLayers.value],
  baseMap: () => [map.document, map.theme, props.layers ?? DEFAULT_LAYERS],
  document: () => studio.document,
  selected: () => studio.selectedIds,
  sceneTool, activeTool: tool, equipmentGuides, ceilingGuides, measurement, snapStep,
  wallDraft: () => [wallStart.value, wallSize.thickness],
  paintDraft: () => tool.value === 'paint' ? paint.draft.value : undefined,
  floorOutline: () => [ceilingStart.value ? [ceilingStart.value] : floorDraft.value?.points ?? selectedFloor.value?.points ?? [], !floorDraft.value && !!selectedFloor.value, floorDraft.value?.shape === 'polygon'],
  floorPlanVisible,
  mountAsset: () => tool.value === 'mount' ? mountAsset.value : undefined,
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
    moveSelection: (x, y) =>
      attempt(() => studio.moveSelectionXY(x, y, map.document.ports)),
    resizeSelection: (anchor, factor) =>
      attempt(() => studio.resizeSelection(anchor, factor, map.document.ports)),
    doorSwingAssets: (ids) => {
      doorSwingAssets.value = new Set(ids)
    },
    move: (id, position, rotation, scale) =>
      attempt(() => studio.applyPlacementPose(id, { position, rotation, scale }, map.document.ports)),
  },
  reportError: (message) => { error.value = message },
})

watch(() => studio.selectedIds, (ids) => {
  chosenOpeningWall.value = undefined
  if (ids.length) floorId.value = ''
  Object.assign(batchOffset, { x: 0, y: 0 })
})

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
  studio, map, scene, quickActions, error, sitePreview, hasSceneContent, menu, workspace,
  buildingView, mountKind, snapStep, catalogAssets, showCeilingInStructure, wallTargets,
  ceilingTargets, buildingLocked, wallSize, ceilingHeight, floorId, reference, pose,
  hasLinkedOpening: () => !!linkedWallOpening.value, switchBuildingView, switchWorkspace, openWall,
  openCeiling, getWallMount, placeMountedAsset, applyPose, selectInstances, openCatalog,
  chooseCatalogModel, placeAtPort, openGlbImport, openDesigner, placeCenter, toggleSitePreview,
  placeWallBetweenPoints, placeCeilingBetweenPoints,
  applyFloorBoundary, openScene, saveScene, exportScene, focusSelection,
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

defineExpose({ ribbon })

onBeforeUnmount(() => {
  void finishTutorial(false)
  unregisterCommands()
  glbFile.value = undefined
})
</script>

<template>
  <section
    class="facility-studio d-flex flex-column"
    aria-label="3D 시설 설계"
    @keydown.esc="cancelInteraction"
  >
    <!-- 뷰포트와 패널에서 공용으로 사용하는 빠른 실행 및 작업 모드 구성 -->
    <div class="facility-quick">
      <v-btn
        v-if="hasContext"
        title="작업 설정 패널"
        :aria-pressed="panelPreferences.contextOpen"
        data-testid="context-toggle"
        @click="panelPreferences.contextOpen = !panelPreferences.contextOpen"
        prepend-icon="mgs:panel"
        :text="contextTitle"
        class="facility-quick-compact"
        :aria-label="contextTitle"
      />
      <v-btn text="설비 배치" data-testid="facility-equipment-mode" :aria-pressed="workspace === 'equipment'" @click="switchWorkspace('equipment'); menu = 'Facility'" />
      <v-btn text="건물 편집" data-testid="facility-building-mode" :aria-pressed="workspace === 'building'" @click="switchWorkspace('building'); menu = 'Building'" />

      <div class="facility-quick-commands" role="toolbar" aria-label="빠른 실행">
        <v-btn
          v-for="command in quickActions"
          :key="command.id"
          :data-testid="command.testId"
          :title="command.label"
          :aria-label="command.label"
          :aria-pressed="command.active"
          :disabled="command.disabled"
          @click="command.run()"
          :prepend-icon="'mgs:' + command.icon"
          :text="command.label"
          class="facility-quick-compact"
        />

        <v-btn v-if="sitePreview" text="편집으로 돌아가기" @click="toggleSitePreview" />
      </div>
      <v-btn
        v-if="!sitePreview"
        title="장면 탐색 및 속성 패널"
        :aria-pressed="inspectorOpen"
        data-testid="inspector-toggle"
        @click="catalogOpen ? (catalogOpen = false, panelPreferences.inspectorOpen = false) : (panelPreferences.inspectorOpen = !panelPreferences.inspectorOpen)"
        prepend-icon="mgs:panel"
        text="Explorer"
      />
    </div>

    <div
      ref="panelLayout"
      class="facility-layout"
      :class="{ 'with-context': contextOpen, 'with-inspector': inspectorOpen }"
      :style="{
        '--panel-context': panelPreferences.context + 'px',
        '--panel-inspector': panelPreferences.inspector + 'px',
        '--panel-explorer': panelPreferences.explorer + 'px',
      }"
    >
      <!-- 선택된 작업 메뉴와 진행 중인 도구의 설정 영역 구성 -->
      <aside v-show="contextOpen" class="facility-context">
        <v-sheet class="facility-tools-panel overflow-auto" aria-label="3D 작업 설정" data-testid="facility-tools-panel">
          <h2>{{ contextTitle }}</h2>
          <p v-if="sitePreview" class="text-caption facility-muted">
            눈높이 1.6 m · 오른쪽 드래그로 회전 · Space + 왼쪽 드래그 또는 휠 버튼 드래그로 이동
          </p>

          <template v-else>
            <label
              v-if="menu === 'Facility' || menu === 'Building' || menu === 'Lighting'"
              class="app-form-field facility-snap-setting ga-2 mb-2 text-caption"
            >
              <span class="app-form-field-label">스냅 간격</span>
              <select
                v-model="snapStep"
                data-testid="facility-snap-step"
              >
                <option
                  v-for="step in transformSnapSteps"
                  :key="step"
                  :value="step"
                >
                  {{ step }} mm
                </option>
              </select>
            </label>
            <FloorMarkingEditor
              v-if="tool === 'paint' || (menu === 'Building' && buildingView === 'structure' && markings.length)"
              v-model:settings="paintStyle"
              v-model:selected-id="paintSelection"
              :drawing="tool === 'paint'"
              :point-count="paintPoints.length"
              :can-finish="canFinishPaint"
              :markings="markings"
              :busy="studio.busy"
              @finish="finishPaint"
              @remove-last="paint.removeLastPoint"
              @cancel="tool = 'select'"
              @apply-appearance="(style) => attempt(() => paint.applyAppearance(style))"
              @remove="attempt(paint.remove)"
            />
            <template v-if="menu === 'Facility'">
              <p class="text-caption facility-muted mb-2">{{ studio.asset?.name ?? '카탈로그에서 배치할 모델을 선택하세요.' }}</p>
              <p class="text-caption mb-2">도구 · {{ tool === 'place' ? '바닥 배치' : tool === 'port' ? '포트 클릭 배치' : '객체 선택' }}</p>
              <div v-if="workspace === 'equipment'" class="d-flex flex-column ga-2 mb-3">
                <FormField
                  label="배치할 포트"
                  v-slot="{ id: fieldId }"
                >
                  <select
                    :id="fieldId"
                    v-model="placementPort"
                    aria-label="배치할 포트"
                    data-testid="placement-port"
                  >
                    <option value="">Port ID 선택</option>
                    <option
                      v-for="port in map.document.ports"
                      :key="port.id"
                      :value="port.id"
                    >
                      {{ port.id }}
                    </option>
                  </select>
                </FormField>
                <v-btn data-testid="place-port" :disabled="!studio.asset || !placementPort" @click="placeAtPort(placementPort)">
                  선택 포트에 1개 배치
                </v-btn>
              </div>
            </template>

            <template v-if="menu === 'Lighting'">
              <p class="text-caption facility-muted mb-2">{{ mountAsset?.name ?? (placementLight ? studio.asset?.name : '카탈로그에서 조명 모델을 선택하세요.') }}</p>
              <p v-if="mountAsset && mounting" class="text-caption">배치도에서 조명을 부착할 위치를 선택하세요.</p>
              <p v-else-if="placementLight" class="text-caption">{{ placementLight.temperature }} K · {{ placementLight.kind === 'line' ? '선형 조명' : '스폿 조명' }}</p>
              <p v-if="workspace === 'equipment'" class="text-caption mt-2">배치한 조명의 높이와 회전은 Inspector에서 편집할 수 있습니다.</p>
            </template>

            <template v-if="menu === 'Building' || (menu === 'Lighting' && mounting)">
              <!-- 현재 작업 모드의 구조 편집 대상을 선택하는 설정 구성 -->
              <p
                v-if="workspace !== 'building'"
                class="text-caption facility-muted"
              >
                상단의 건물 편집에서 구조 편집을 시작하세요.
              </p>

              <label
                v-if="workspace === 'building' && buildingView === 'structure' && independentInstances.length"
                class="app-form-field text-caption mb-3"
              >
                <span class="app-form-field-label">기존 객체 선택</span>
                <select
                  data-testid="building-existing-object"
                  :value="studio.selectedId ?? ''"
                  @change="pickExistingObject(($event.target as HTMLSelectElement).value)"
                >
                  <option value="">객체 선택</option>
                  <option
                    v-for="instance in independentInstances"
                    :key="instance.id"
                    :value="instance.id"
                  >
                    {{ instance.name }}
                  </option>
                </select>
              </label>

              <label
                v-if="mounting && buildingView === 'wall'"
                class="app-form-field text-caption mb-3"
              >
                <span class="app-form-field-label">편집할 벽</span>
                <select
                  data-testid="building-wall-select"
                  :value="wallHostId"
                  @change="openWall(($event.target as HTMLSelectElement).value)"
                >
                  <option value="">벽 선택</option>
                  <option
                    v-for="{ instance } in wallTargets"
                    :key="instance.id"
                    :value="instance.id"
                  >
                    {{ instance.name }}
                  </option>
                </select>
              </label>

              <label
                v-if="mounting && buildingView === 'ceiling'"
                class="app-form-field text-caption mb-3"
              >
                <span class="app-form-field-label">부착할 천장</span>
                <select
                  data-testid="building-ceiling-select"
                  :value="ceilingHostId"
                  @change="openCeiling(($event.target as HTMLSelectElement).value)"
                >
                  <option value="">천장 선택</option>
                  <option
                    v-for="{ instance } in ceilingTargets"
                    :key="instance.id"
                    :value="instance.id"
                  >
                    {{ instance.name }}
                  </option>
                </select>
              </label>

              <v-btn
                v-if="mountAsset && mounting && buildingView === 'ceiling'"
                text="부착 취소"
                @click="mountAsset = undefined"
              />
            </template>

            <div
              v-if="tool === 'mount' || (mounting && buildingView === 'wall' && mountAsset)"
              class="d-flex flex-column ga-2 mb-3"
            >
              <label class="app-form-field text-caption">
                <span class="app-form-field-label">벽 부착 방식</span>
                <select
                  v-model="mountKind"
                  data-testid="wall-mount-kind"
                >
                  <option value="surface">벽 표면에 밀착</option>
                  <option
                    value="door"
                    :disabled="!mountAsset?.glb"
                  >
                    문 개구부와 GLB
                  </option>
                  <option
                    value="window"
                    :disabled="!mountAsset?.glb"
                  >
                    창 개구부와 GLB
                  </option>
                </select>
              </label>

              <p class="text-caption">
                {{ mountAsset
                  ? mountAsset.name + (mountKind === 'surface' ? ' · 벽에 놓을 위치를 클릭하세요.' : ' · 개구부를 만들 위치를 클릭하세요.')
                  : '카탈로그에서 부착할 모델을 선택하세요.' }}
              </p>

              <v-btn
                v-if="mountAsset"
                text="부착 취소"
                @click="cancelWallMount"
              />
            </div>

            <div
              v-if="menu === 'View'"
              class="d-flex flex-column ga-2"
            >
              <label
                v-for="[key, label] in mapVisibility"
                :key="key"
                class="app-form-field ga-2"
              >
                <span class="app-form-field-label">{{ label }} 표시</span>
                <input
                  type="checkbox"
                  :checked="props.layers?.[key] ?? DEFAULT_LAYERS[key]"
                  @change="emit('layer', key, ($event.target as HTMLInputElement).checked)"
                />
              </label>

              <v-btn
                v-if="workspace === 'equipment' && structures.length"
                text="건물 전체 표시"
                data-testid="equipment-show-building"
                :aria-pressed="showBuildingInEquipment"
                @click="showBuildingInEquipment = !showBuildingInEquipment"
              />

              <v-btn
                v-if="map.document.layout"
                text="배경 도면"
                data-testid="interior-floor-plan"
                :aria-pressed="showFloorPlan"
                @click="floorPlanVisible = !showFloorPlan"
              />
            </div>

            <p v-if="menu === 'Facility' || menu === 'Building' || menu === 'Lighting'" class="text-caption facility-muted mt-2">Alt 자유 조작</p>

            <div v-if="tool === 'wall'" class="d-flex flex-column ga-2 mb-3 text-caption">
              <div class="d-flex ga-2">
                <label class="app-form-field w-50">
                  <span class="app-form-field-label">두께 mm</span>
                  <input
                    v-model.number="wallSize.thickness"
                    data-testid="wall-thickness"
                    type="number"
                    min="1"
                  />
                </label>
                <label class="app-form-field w-50">
                  <span class="app-form-field-label">높이 mm</span>
                  <input
                    v-model.number="wallSize.height"
                    data-testid="wall-height"
                    type="number"
                    min="1"
                  />
                </label>
              </div>
              <p role="status">{{ wallStart ? '벽의 끝점을 클릭하세요.' : '벽의 시작점을 클릭하세요.' }}</p>
              <span>가까운 벽 끝 자동 맞춤 · Shift 직각 맞춤 · Alt 자유 배치 · Esc 취소</span>
            </div>

            <label
              v-if="tool === 'ceiling'"
              class="app-form-field text-caption"
            >
              <span class="app-form-field-label">천장 아랫면 높이 (mm)</span>
              <input
                v-model.number="ceilingHeight"
                data-testid="building-ceiling-height"
                type="number"
                min="1"
              />
            </label>

            <p v-if="tool === 'ceiling'" class="text-caption" role="status">
              {{ ceilingStart ? '맞은편 모서리를 클릭하세요.' : '천장의 첫 번째 모서리를 클릭하세요.' }}
            </p>

            <p v-if="tool === 'door' || tool === 'window'" class="text-caption mb-3" role="status">
              벽에서 {{ tool === 'door' ? '문' : '창문' }}이 들어갈 위치를 클릭하세요. Esc 취소
            </p>
            <FormField
              v-if="tool === 'door'"
              label="문을 열린 상태로 배치"
              v-slot="{ id: fieldId }"
            >
              <v-checkbox
                :id="fieldId"
                v-model="openDoorOnPlacement"
                data-testid="place-door-open"
                hide-details
              />
            </FormField>

            <div
              v-if="tool === 'measure'"
              class="d-flex flex-column ga-2 mt-3"
              data-testid="measure-panel"
            >
              <p class="text-caption" role="status">
                {{ measurement.length === 2 ? '다음 점을 클릭하면 새 측정을 시작합니다.' : measurement.length ? '끝점을 클릭하세요.' : '바닥이나 객체에서 시작점을 클릭하세요.' }}
              </p>
              <small>초록색으로 강조된 가장자리에 자동 맞춤 · Shift로 꼭짓점에 맞춤</small>
              <small>수평각은 +X 방향, 수직각은 바닥 평면 기준</small>
              <v-btn
                text="측정 지우기"
                :disabled="!measurement.length"
                @click="measurement = []"
              />
            </div>

            <div
              v-if="floorDraft"
              class="floor-drawing-tools d-flex flex-column ga-2 mt-3"
            >
              <span class="text-caption" role="status">
                {{ floorGuide }}
                <strong v-if="floorDraft.shape === 'polygon'">{{ floorDraft.points.length }}점</strong>
              </span>
              <FormField
                v-if="!floorDraft.replaceId"
                label="새 바닥 재질"
                v-slot="{ id: fieldId }"
              >
                <select
                  :id="fieldId"
                  v-model="floorMaterial"
                  aria-label="새 바닥 재질"
                  data-testid="floor-draft-material"
                >
                  <option
                    v-for="(preset, type) in floorMaterials"
                    :key="type"
                    :value="type"
                  >
                    {{ preset.label }}
                  </option>
                </select>
              </FormField>
              <v-btn
                v-if="floorDraft.shape === 'polygon'"
                :disabled="floorDraft.points.length < 3"
                class="floor-drawing-apply"
                text="바닥 적용"
                data-testid="floor-finish"
                @click="finishFloor"
              />
              <v-btn :disabled="!floorDraft.points.length" text="마지막 점 취소" @click="undoFloorPoint" />
              <v-btn text="그리기 취소" @click="tool = 'select'" />
            </div>

          </template>
        </v-sheet>
        <div class="facility-splitter context-splitter" role="separator" tabindex="0" aria-label="작업 설정 너비" aria-orientation="vertical"
          :aria-valuemin="sizeLimits.context.min" :aria-valuemax="sizeLimits.context.max" :aria-valuenow="panelPreferences.context"
          @pointerdown.prevent="startPanelResize('context', $event)" @pointermove="movePanelResize" @lostpointercapture="finishPanelResize" @keydown="resizePanelByKey('context', $event)" />
      </aside>
      <div class="facility-canvas-wrap position-relative d-flex flex-column">
        <div
          v-show="showScene"
          ref="host"
          class="facility-canvas position-relative overflow-hidden"
          :class="{ 'facility-drop-target': catalogDropTarget }"
          data-testid="facility-canvas"
          @keydown.enter="finishDrawingOnEnter"
          @dragover="allowCatalogDrop"
          @dragleave="leaveCatalogDrop"
          @drop="dropCatalogModel"
        ></div>
        <template v-if="!showScene">
          <WallElevation
            v-if="buildingView === 'wall' && wallFrame"
            :key="wallFrame.instance.id"
            :name="wallFrame.instance.name"
            :doors="wallFrame.instance.wallDoors ?? []"
            :width="wallFrame.width"
            :height="wallFrame.height"
            :focus="focusedOpening"
            :snap="snapStep"
            :disabled="buildingLocked"
            :mounted-objects="wallMounts"
            :selected-object="studio.selectedId"
            :pending="mountAsset?.name ?? ''"
            :mount-dimensions="wallMountDimensions"
            :mount-kind="mountKind"
            @focus="focusWallOpening"
            @apply="applyWallDoors"
            @select="selectWallObject"
            @move-object="moveWallObject"
            @place="placePendingMount"
            @cancel-mount="cancelWallMount"
            @drag-over="allowCatalogDrop"
            @drop-fixture="dropMountedAsset"
          />
          <CeilingPlan
            v-else-if="buildingView === 'ceiling' && ceilingFrame"
            :key="ceilingFrame.instance.id"
            :name="ceilingFrame.instance.name"
            :width="ceilingFrame.width"
            :depth="ceilingFrame.depth"
            :fixtures="ceilingFixtures"
            :selected="studio.selectedId"
            :pending="mountAsset?.name ?? ''"
            :snap="snapStep"
            :disabled="buildingLocked"
            @select="studio.selectedId = $event"
            @place="placePendingMount"
            @move="moveCeilingFixture"
            @drag-over="allowCatalogDrop"
            @drop-fixture="dropMountedAsset"
          />
          <div v-else class="d-flex flex-column align-center justify-center ga-3 flex-grow-1 text-center">
            <span>{{ buildingView === 'wall' ? '직선 벽을 만들거나 선택하세요.' : '천장을 그린 뒤 패널을 선택하세요.' }}</span>
            <v-btn text="구조 배치로 이동" @click="switchBuildingView('structure')" />
          </div>
        </template>
        <div
          v-if="showScene && tool === 'select' && !sitePreview && !studio.document.instances.length && !map.document.nodes.length && !floorAreas.length && !markings.length && !map.document.layout"
          class="facility-empty position-absolute text-center"
        >
          모델 만들기 → 포트 클릭 또는 Port ID 선택 → 1개 배치
          <br />
          <small>기존 MGS 노드·포트는 2D 맵에서 편집합니다.</small>
        </div>
        <div v-if="showScene && !sitePreview" class="facility-hint position-absolute text-center">
          {{ studio.selected
            ? selectedStructureRole === 'wall' && wallBody(selectedModel)
              ? '벽 드래그로 이동 · X 핸들로 길이 조절 · 가까운 끝 자동 맞춤 · Alt 자유 조절'
              : '객체 드래그: 이동 · 모서리와 X·Y·Z: 크기 · ↻: 회전'
            : '빈 곳 드래그: 영역 선택 · Shift + 클릭: 추가 또는 해제 · Space + 왼쪽 드래그 또는 휠 버튼 드래그: 화면 이동' }}
        </div>
      </div>
      <!-- 설계 문서를 참조하는 분류별 객체 탐색 및 속성 패널 구성 -->
      <aside v-show="inspectorOpen" class="facility-property-panel" :class="{ 'with-catalog': catalogOpen }">
        <div class="facility-splitter inspector-splitter" role="separator" tabindex="0" aria-label="속성 패널 너비" aria-orientation="vertical"
          :aria-valuemin="sizeLimits.inspector.min" :aria-valuemax="sizeLimits.inspector.max" :aria-valuenow="panelPreferences.inspector"
          @pointerdown.prevent="startPanelResize('inspector', $event)" @pointermove="movePanelResize" @lostpointercapture="finishPanelResize" @keydown="resizePanelByKey('inspector', $event)" />
        <ModelCatalog
          v-show="catalogOpen && !sitePreview"
          v-model:category="catalogCategory"
          :visible="catalogOpen && !sitePreview"
          :assets="tutorial ? studio.document.assets : catalogAssets"
          :practice="!!tutorial"
          :registered-ids="registeredCatalogIds"
          :placed-ids="placedCatalogIds"
          :busy="studio.busy"
          :loading="catalogLoading"
          :selected="studio.selectedAssetId"
          :error="error"
          @close="catalogOpen = false"
          @choose="chooseCatalogModel"
          @edit-light="openLightSettings"
          @drag-start="startCatalogDrag"
          @drag-end="endCatalogDrag"
          @remove="removeCatalogModels"
          @import="openGlbImport"
          @import-library="studio.importModels(reference)"
          @register-defaults="registerDefaultModels"
        />
        <section v-show="!catalogOpen" ref="explorer" class="facility-explorer overflow-auto" aria-label="Scene Explorer">
          <h2>Scene Explorer <small data-testid="instance-count">{{ studio.document.instances.length }}</small></h2>
          <SceneExplorerBranch v-for="item in sceneGroups" :key="item.id" :item="item" @select="selectExplorerItem" />
        </section>
        <div v-show="!catalogOpen" class="facility-splitter explorer-splitter" role="separator" tabindex="0" aria-label="장면 탐색 높이" aria-orientation="horizontal"
          :aria-valuemin="sizeLimits.explorer.min" :aria-valuemax="sizeLimits.explorer.max" :aria-valuenow="panelPreferences.explorer"
          @pointerdown.prevent="startPanelResize('explorer', $event)" @pointermove="movePanelResize" @lostpointercapture="finishPanelResize" @keydown="resizePanelByKey('explorer', $event)" />
        <v-sheet v-show="!catalogOpen" tag="section" class="facility-inspector overflow-auto" aria-label="Inspector">
          <h2>Inspector</h2>
          <div
            v-if="showScene && !sitePreview && selectedOpening && studio.selectedId"
            class="d-flex flex-wrap ga-2 mb-3"
          >
            <v-btn
              v-if="selectedOpening.kind !== 'window' && !selectedOpening.modelId"
              :text="selectedOpening.open ? '문 닫기' : '문 열기'"
              :disabled="buildingLocked"
              data-testid="toggle-door-open"
              @click="toggleSelectedDoor"
            />
            <v-btn
              text="벽 정면에서 편집"
              :disabled="buildingLocked"
              data-testid="edit-wall-opening"
              @click="showOpeningEditor(studio.selectedId, selectedOpening.id)"
            />
          </div>
          <div v-if="openingWallTargets" class="d-flex flex-column ga-2 mb-3">
            <FormField
              v-if="openingWallTargets.length"
              label="개구부를 만들 벽"
              v-slot="{ id: fieldId }"
            >
              <v-select
                :id="fieldId"
                :model-value="openingWall"
                @update:model-value="chosenOpeningWall = $event"
                :items="openingWallTargets"
                :disabled="studio.busy"
                placeholder="직선 벽 선택"
                data-testid="opening-wall-target"
                hide-details
              />
            </FormField>
            <p v-else class="text-caption ma-0">
              Building → 벽 그리기에서 개구부를 만들 직선 벽을 먼저 추가하세요.
            </p>
            <v-btn
              type="button"
              text="이 위치에 문 개구부 만들기"
              data-testid="create-mounted-opening"
              :disabled="studio.busy || !openingWall"
              @click="createMountedOpening"
            />
          </div>
          <v-btn
            v-if="canSwingLinkedDoor && !sitePreview"
            :text="studio.selected?.doorOpen ? '문 닫기' : '문 열기'"
            class="mb-3 mr-2"
            data-testid="toggle-linked-door"
            :disabled="studio.busy"
            @click="toggleLinkedDoor"
          />
          <v-btn
            v-if="linkedWallOpening"
            type="button"
            text="벽 정면에서 편집"
            class="mb-3"
            data-testid="edit-linked-opening"
            :disabled="studio.busy"
            @click="showOpeningEditor(linkedWallOpening.wallId, linkedWallOpening.openingId)"
          />
          <v-btn
            v-if="attachedWall && !linkedWallOpening && (workspace !== 'building' || buildingView !== 'wall' || wallHostId !== attachedWall.id)"
            type="button"
            text="벽 정면에서 이동"
            class="mb-3"
            data-testid="edit-wall-mounted-object"
            :disabled="studio.busy || sitePreview"
            @click="showWallObjectEditor"
          />
          <FloorAreaEditor
            v-if="selectedFloor || (workspace === 'building' && buildingView === 'structure')"
            :areas="floorAreas"
            :selected="selectedFloor"
            :busy="studio.busy || !!floorDraft"
            @select="selectFloor"
            @apply="updateFloor"
            @order="moveFloor"
            @remove="removeFloor"
            @redraw="startFloor('polygon', floorId)"
            @model-file="importFloorModel"
          />
            <div v-if="workspace === 'building' && canAttachSelection" class="d-flex flex-column ga-2 mb-3">
            <v-btn
              v-if="studio.selected"
              text="벽으로 지정"
              data-testid="building-mark-wall"
              :disabled="buildingLocked"
              @click="markAsWall"
            />
            <FormField
              label="선택 객체 부착"
              v-slot="{ id: fieldId }"
            >
              <v-select
                :id="fieldId"
                placeholder="구조물 선택"
                data-testid="building-attach-selection"
                :items="attachmentTargets"
                :model-value="studio.selected?.attachedTo"
                :disabled="buildingLocked || attachmentTargets.length <= 1"
                hide-details
                @update:model-value="attachSelected"
              />
            </FormField>
          </div>
          <form
            v-if="multiSelected"
            class="facility-form"
            data-testid="facility-batch-move"
            @submit.prevent="applyBatchOffset"
          >
            <h2>{{ studio.selectedIds.length }}개 객체 선택</h2>
            <p class="text-caption ma-0">
              Ctrl+C 복사 · Ctrl+V 붙여넣기
            </p>
            <p class="text-caption ma-0">
              {{ canResizeSelection ? '선택한 객체를 끌어 이동하고 모서리 핸들로 크기를 조절하세요.' : '부착물의 크기를 함께 조절하려면 부착 대상도 선택하세요.' }}
            </p>
            <div class="d-flex ga-2">
              <label
                v-for="axis in ['x', 'y'] as const"
                :key="axis"
                class="app-form-field flex-1-1"
              >
                <span class="app-form-field-label">{{ axis.toUpperCase() }} 이동량 (mm)</span>
                <v-text-field
                  v-model.number="batchOffset[axis]"
                  type="number"
                  step="any"
                  required
                  :data-testid="`facility-batch-${axis}`"
                />
              </label>
            </div>
            <v-btn type="submit" class="facility-primary" text="일괄 이동 적용" data-testid="facility-batch-apply" />
            <v-btn type="button" text="선택 객체 보기" @click="focusSelection" />
          </form>
          <FacilityPlacementForm
            :editor="poseEditor"
            :instance="studio.selected"
            :selected-model="selectedModel"
            :selected-structure-role="selectedStructureRole"
            :selected-wall="selectedWall"
            :linked-wall-opening="linkedWallOpening"
            :attachment-targets="attachmentTargets"
            :ports="map.document.ports"
            :busy="studio.busy"
            @edit-light="openLightSettings"
            @detach="attachSelected('')"
            @focus="focusSelection"
            @duplicate="studio.duplicate()"
            @remove="studio.remove"
          />
          <p
            v-if="!studio.selected && !multiSelected && !selectedFloor"
            class="facility-muted ma-0"
          >
            뷰포트 또는 Scene Explorer에서 객체를 선택하세요.
          </p>
          <div v-if="workspace === 'building' && buildingView === 'wall' && studio.selected?.id === wallHostId && selectedWall">
            <WallDoorEditor
              :key="studio.selected.id"
              :doors="studio.selected.wallDoors ?? []"
              :width="selectedWall.size.x * (studio.selected.scale?.x ?? 1)"
              :height="selectedWall.size.z * (studio.selected.scale?.z ?? 1)"
              :focus="focusedOpening"
              @apply="applyWallDoors"
            />
          </div>
        </v-sheet>
      </aside>
    </div>
    <FacilityStatus
      :map="map.document"
      :mode-label="sitePreview ? '현장 미리보기' : workspace === 'equipment' ? '설비 배치' : '건물 편집'"
      :dirty="studio.dirty || map.dirty"
      :selected="studio.selectedIds.length || Number(!!selectedFloor)"
      :error="error"
      :message="studio.message"
    />
    <DrawingLayout
      v-model="layoutOpen"
      :map="map.document"
      @apply="applyDrawingLayout"
      @remove="attempt(() => map.setLayout())"
    />
    <!-- 원래 설계 보존 범위와 시나리오별 실습 내용 안내 -->
    <AppDialog
      v-model="tutorialChooser"
      title="3D 사용법 튜토리얼"
      max-width="620"
      card-test-id="tutorial-chooser"
      cancel-label="닫기"
      :show-apply="false"
    >
      <div class="tutorial-chooser-content">
        <p class="tutorial-chooser-intro">연습할 시나리오를 선택하세요. 강조된 위치를 클릭하고 직접 배치하며 사용법을 익힐 수 있습니다.</p>
        <v-alert class="tutorial-chooser-notice" type="info" variant="tonal" density="compact">별도의 연습 장면에서 진행합니다. 종료하면 미저장 변경과 실행 취소 이력, 선택 상태 및 카메라를 복원하며 실제 프로젝트 파일은 변경하지 않습니다.</v-alert>
        <v-btn v-for="scenario in sceneTutorials" :key="scenario.id" :data-testid="`tutorial-start-${scenario.id}`" class="tutorial-scenario" :disabled="tutorialStarting" @click="startTutorial(scenario)">
          <span class="tutorial-scenario-copy"><strong>{{ scenario.title }}</strong><span>{{ scenario.description }}</span></span>
          <span class="tutorial-scenario-meta"><span>{{ scenario.steps.length }}단계</span><v-icon icon="mgs:arrow" :size="18" /></span>
        </v-btn>
      </div>
    </AppDialog>
    <SceneTutorial v-if="tutorial && !tutorialStarting" :scenario="tutorial" :state="tutorialState" @close="finishTutorial()" @complete="finishTutorial()" />
    <FacilityModelDialogs :model="modelImport" :busy="studio.busy" :catalog-loading="catalogLoading" />
    <ModelDesigner
      v-if="designerOpen"
      :asset="editingAsset"
      :apply="applyModel"
      @close="designerOpen = false"
      @dirty="emit('draftDirty', $event)"
    />
  </section>
</template>

<style scoped lang="scss">
// 화면 구성과 고유 시각 요소에 필요한 컴포넌트 전용 스타일

input {
  font: inherit;
}
/** 공용 입력 상태를 사용하는 설비 속성 필드의 간격 정의 */
input {
  width: 100%;
  min-width: 0;
  padding: 10px 12px;
}
input[type='checkbox'] {
  accent-color: var(--accent);
  width: 14px;
  height: 14px;
  cursor: pointer;
}
strong {
  font-weight: 600;
}
.facility-studio {
  container-type: inline-size;
  flex: 1;
  overflow: hidden;
  min-height: 0;
  background: var(--surface-muted);
  color: var(--text);
}
/** 메뉴와 리본 및 빠른 실행 영역의 높이와 스크롤 정의 */
.facility-quick {
  display: flex;
  min-width: 0;
  flex: 0 0 auto;
  align-items: center;
  border-bottom: 1px solid var(--border);
  background: var(--surface);
}
/** 튜토리얼 선택 창의 공통 시작선과 시나리오 설명 간격 구성 */
.tutorial-chooser-content { display: flex; flex-direction: column; gap: 14px; }
.tutorial-chooser-intro { margin: 0; color: var(--text-secondary); font-size: 13px; line-height: 1.65; }
.tutorial-chooser-notice { font-size: 12px; line-height: 1.65; }
.tutorial-chooser-notice :deep(.v-alert__prepend) { align-self: start; padding-block-start: 2px; }
.tutorial-scenario { width: 100%; height: auto; min-height: 86px; padding: 14px 16px; text-align: start; }
.tutorial-scenario :deep(.v-btn__content) { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: center; justify-content: stretch; gap: 16px; }
.tutorial-scenario-copy { display: grid; min-width: 0; gap: 6px; white-space: normal; }
.tutorial-scenario-copy strong { font-size: 14px; line-height: 1.5; }
.tutorial-scenario-copy > span { color: var(--text-secondary); font-size: 12px; line-height: 1.6; word-break: keep-all; overflow-wrap: anywhere; }
.tutorial-scenario-meta { display: flex; align-items: center; gap: 8px; color: var(--accent); font-size: 12px; white-space: nowrap; }
@media (max-width: 600px) {
  .tutorial-scenario { padding: 12px; }
  .tutorial-scenario :deep(.v-btn__content) { grid-template-columns: minmax(0, 1fr); gap: 8px; }
}
.facility-quick {
  min-height: 34px;
  justify-content: space-between;
  gap: 4px;
  padding: 0 6px;
  overflow-x: auto;
  scrollbar-width: thin;
  background: var(--surface-muted);
}
.facility-quick-commands { display: flex; flex: 1 0 auto; justify-content: center; gap: 4px; }
.facility-quick :deep(.v-btn) { min-width: 24px; height: 26px; padding: 0 6px; flex-shrink: 0; }
.facility-quick :deep(.v-btn__prepend) { --mgs-icon-size: 15px; margin-inline-end: 4px; }
.facility-quick-commands :deep(.v-btn__prepend) { --mgs-icon-size: 16px; }
.facility-quick :deep(.v-btn__content) { white-space: nowrap; }

/** 설계 도구의 버튼 테두리와 선택 필드 간격 정의 */
.facility-studio button.v-btn:not(.v-tab) {
  --button-inner-edge: 0px;
  border: 1px solid var(--button-edge, var(--border));
  font-size: 12px;
}
select { padding: 5px 7px; }
.facility-tools-panel label select { display: block; width: 100%; margin-top: 4px; }
.facility-snap-setting select { flex: 0 0 auto; max-width: 60%; }

/** 뷰포트와 독립 스크롤 패널의 가변 레이아웃 정의 */
.facility-layout {
  --context-track: 0px;
  --inspector-track: 0px;
  display: grid;
  grid-template-columns: var(--context-track) minmax(0, 1fr) var(--inspector-track);
  flex: 1 1 auto;
  min-height: 0;
}
.facility-layout.with-context {
  --context-track: min(var(--panel-context), max(180px, calc((100% - 380px) / 2)));
}
.facility-layout.with-inspector {
  --inspector-track: min(var(--panel-inspector), max(260px, calc(100% - 380px - var(--context-track))));
}
.facility-context { grid-column: 1; border-inline-end: 1px solid var(--border); }
.facility-canvas-wrap { grid-column: 2; }
.facility-property-panel {
  grid-column: 3;
  display: grid;
  grid-template-rows: minmax(0, min(var(--panel-explorer), 68%)) 6px minmax(0, 1fr);
  border-inline-start: 1px solid var(--border);
}
.facility-property-panel.with-catalog { grid-template-rows: minmax(0, 1fr); }
.facility-property-panel > :deep(.model-catalog) { border-inline-start: 0; }
.facility-context,
.facility-property-panel {
  position: relative;
  min-width: 0;
  min-height: 0;
  background: var(--surface);
}
.facility-tools-panel { height: 100%; padding: 12px; }
.facility-explorer,
.facility-inspector {
  min-width: 0;
  min-height: 0;
  padding: 12px;
  scrollbar-width: thin;
  background: var(--surface);
}
.facility-inspector { border-block-start: 1px solid var(--border); }

/** 포인터와 키보드로 조작하는 패널 경계 구성 */
.facility-splitter { touch-action: none; background: var(--surface-muted); }
.facility-splitter:hover,
.facility-splitter:focus-visible,
.facility-splitter:active { background: var(--accent-soft); }
.context-splitter,
.inspector-splitter {
  position: absolute;
  z-index: 2;
  inset-block: 0;
  width: 6px;
  cursor: col-resize;
  background: transparent;
}
.context-splitter { inset-inline-end: -3px; }
.inspector-splitter { inset-inline-start: -3px; }
.explorer-splitter { cursor: row-resize; }

@container (max-width: 900px) {
  .facility-layout.with-context {
    --context-track: min(var(--panel-context), max(0px, calc((100% - 280px) / 2)));
  }
  .facility-layout.with-inspector {
    --inspector-track: min(var(--panel-inspector), max(0px, calc(100% - 280px - var(--context-track))));
  }
  .facility-quick-commands { justify-content: start; }
  .facility-quick-compact :deep(.v-btn__content) { display: none; }
  .facility-quick-compact :deep(.v-btn__prepend) { margin: 0; }
}
.facility-studio h2 {
  font-size: 13px;
  margin: 0 0 12px;
}
.facility-studio h2 small {
  color: var(--text-secondary);
  font-weight: normal;
  margin-left: 5px;
}
.facility-form {
  display: grid;
  gap: 10px;
  margin-bottom: 22px;
}
.facility-form label {
  display: grid;
  gap: 5px;
  font-size: 11px;
}
.facility-form input:not([type='range']):not(:where(.v-field *)) {
  width: 100%;
  min-width: 0;
  border: 1px solid var(--border);
  border-radius: var(--control-radius);
  padding: 7px;
  background: var(--surface);
  color: var(--text);
}
.facility-form select {
  width: 100%;
  min-width: 0;
  padding: 7px;
}
.facility-form input[type='color'] {
  height: 34px;
  padding: 3px;
}
.facility-form small {
  font-size: 11px;
  line-height: 1.65;
  color: var(--text-secondary);
  margin: 0;
}
.facility-form p {
  font-size: 11px;
  line-height: 1.65;
  color: var(--text-secondary);
  margin: 0;
}
.facility-muted {
  font-size: 11px;
  line-height: 1.65;
  color: var(--text-secondary);
}
.facility-canvas-wrap {
  min-width: 0;
  min-height: 0;
  background: var(--surface);
}
.facility-canvas {
  flex: 1;
  min-height: 0;
}
.facility-canvas :deep(canvas) {
  display: block;
  width: 100%;
  height: 100%;
}
.facility-drop-target::after {
  position: absolute;
  inset: 0;
  z-index: 5;
  border: 2px solid var(--accent);
  content: '';
  pointer-events: none;
}

.facility-canvas :deep(.facility-direct-frame) {
  position: absolute;
  inset: 0;
  z-index: 4;
  pointer-events: none;
}
.facility-canvas :deep(.facility-direct-handle) {
  position: absolute;
  width: 14px;
  height: 14px;
  display: grid;
  place-items: center;
  padding: 0;
  border: 1px solid #48bdac;
  border-radius: 3px;
  transform: translate(-50%, -50%);
  background: var(--surface);
  color: var(--text);
  font-size: 9px;
  line-height: 1;
  pointer-events: auto;
  touch-action: none;
  user-select: none;
}
.facility-canvas :deep(.facility-direct-handle:hover),
.facility-canvas :deep(.facility-direct-handle:focus-visible) {
  outline: 2px solid #48bdac;
}
.facility-canvas :deep(.facility-direct-handle[hidden]) {
  display: none;
}
.facility-canvas :deep(.facility-direct-nw),
.facility-canvas :deep(.facility-direct-se) { cursor: nwse-resize; }
.facility-canvas :deep(.facility-direct-ne),
.facility-canvas :deep(.facility-direct-sw) { cursor: nesw-resize; }
.facility-canvas :deep(.facility-direct-x),
.facility-canvas :deep(.facility-direct-x-min) { cursor: ew-resize; }
.facility-canvas :deep(.facility-direct-y),
.facility-canvas :deep(.facility-direct-y-min),
.facility-canvas :deep(.facility-direct-z),
.facility-canvas :deep(.facility-direct-z-min) { cursor: ns-resize; }
.facility-canvas :deep(.facility-direct-rotate) {
  width: 20px;
  height: 20px;
  border-radius: 50%;
  font-size: 14px;
  cursor: grab;
}

.facility-canvas :deep(.facility-marquee) {
  position: absolute;
  z-index: 2;
  pointer-events: none;
  border: 1px solid var(--accent);
  background: color-mix(in srgb, var(--accent) 17%, transparent);
}
.floor-drawing-tools select {
  appearance: auto;
  padding: 5px 7px;
  border: 1px solid var(--border);
  border-radius: 7px;
  background: var(--surface);
  color: var(--text);
}
.floor-drawing-tools .floor-drawing-apply:not(:disabled) {
  background: var(--accent-fill);
  border-color: var(--accent-fill);
  color: var(--on-accent);
}
.facility-canvas :deep(.facility-floor-first) {
  position: absolute;
  z-index: 3;
  width: 24px;
  height: 24px;
  transform: translate(-50%, -50%);
  border: 2px solid var(--surface);
  border-radius: 50%;
  background: var(--accent-fill);
  color: var(--on-accent);
  font-weight: 700;
  cursor: pointer;
}
.facility-canvas :deep(.facility-floor-first:disabled) {
  cursor: default;
}
.facility-canvas :deep(.facility-measure-label) {
  position: absolute;
  z-index: 3;
  transform: translate(-50%, calc(-100% - 6px));
  pointer-events: none;
  white-space: nowrap;
  padding: 2px 7px;
  border: 1px solid var(--border);
  border-radius: 5px;
  background: var(--surface);
  color: var(--text);
  font-size: 12px;
  font-weight: 600;
}
.facility-empty {
  top: 45%;
  left: 0;
  right: 0;
  pointer-events: none;
  color: var(--text-secondary);
  line-height: 2;
}
.facility-empty small {
  color: var(--text-secondary);
}
.facility-hint {
  bottom: 12px;
  left: 12px;
  right: 12px;
  pointer-events: none;
  font-size: 10px;
  color: var(--text-secondary);
  background: var(--surface);
  padding: 6px;
}
.facility-warning {
  background: var(--notice-bg);
  color: var(--notice-text);
}
.facility-warning {
  font-size: 12px;
}
</style>
