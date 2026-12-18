/**
 * 파일명: useFacilityCatalog.ts
 * 설명: 카탈로그 조회와 모델 선택 및 드래그 배치 상태 관리
 * 작성자: 이희원
 * 작성일자: 2026-12-07
 */
import { userMessage, confirmDelete, notify } from '@/shared/lib/feedback.ts'
import { computed, ref, shallowRef, type Ref } from 'vue'
import { loadDefaultCatalog } from '@/entities/facility/model/catalog.ts'
import { createInteriorModel, interiorModels } from '@/entities/facility/interiorModels.ts'
import type { FacilityAsset, FloorPoint } from '@bem/map3d'
import { snapToStep, type TransformSnapStep } from '@/widgets/facility-studio/lib/transformSnap.ts'
import type {
  FacilityTool,
  FacilityMode,
  FacilityBuildingView,
  FacilityEditor,
  FacilityMapEditor,
  FacilityReference,
  FacilityAttempt,
  FacilityScene,
} from './facilityWorkspaceTypes.ts'
import {
  assertCatalogPlacement,
  mapPlacementCenter,
} from '@/entities/facility/model/catalogPlacement.ts'

type CatalogContext = {
  studio: FacilityEditor
  map: FacilityMapEditor
  scene: Ref<FacilityScene | undefined>
  host: Ref<HTMLElement | undefined>
  workspace: Ref<FacilityMode>
  buildingView: Ref<FacilityBuildingView>
  tool: Ref<FacilityTool>
  mounting: Ref<boolean>
  sitePreview: Ref<boolean>
  showScene: Ref<boolean>
  wallStart: Ref<FloorPoint | undefined>
  floorId: Ref<string>
  mountAsset: Ref<FacilityAsset | undefined>
  wallPreset: FacilityAsset
  snapStep: Ref<TransformSnapStep>
  reference: Ref<FacilityReference>
  error: Ref<string>
  attempt: FacilityAttempt
  isPractice: () => boolean
  startWall: () => boolean
  selectWallMountAsset: (asset: FacilityAsset) => void
}

/** 카탈로그 조회와 모델 선택 및 드래그 배치 상태 관리 */
export const useFacilityCatalog = ({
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
  startWall,
  selectWallMountAsset,
}: CatalogContext) => {
  const placementPort = ref('')

  // 카테고리
  const catalogDragType = 'application/x-ts-mgs-catalog-model'

  const draggingModelId = ref('')
  const draggedAsset = shallowRef<FacilityAsset>()

  const catalogDropTarget = ref(false)

  const catalogOpen = ref(false)

  const catalogCategory = ref<NonNullable<FacilityAsset['catalogCategory']>>('equipment')

  const catalogLoading = ref(false)

  const defaultCatalog = shallowRef<FacilityAsset[]>()

  const interiorCatalog = (Object.keys(interiorModels) as (keyof typeof interiorModels)[]).map(
    createInteriorModel,
  )

  /**
   * 내장 모델 목록
   */
  const builtInModels = computed(
    () =>
      new Map(
        [...interiorCatalog, ...(defaultCatalog.value ?? [])].map((asset) => [asset.id, asset]),
      ),
  )

  const catalogAssets = computed(() => {
    const entries = new Map(builtInModels.value)

    for (const asset of studio.document.assets) {
      entries.set(asset.id, asset)
    }

    return [...entries.values()]
  })

  const registeredCatalogIds = computed(
    () =>
      new Set(
        studio.document.assets
          .filter((asset) => !builtInModels.value.has(asset.id))
          .map((asset) => asset.id),
      ),
  )

  const placedCatalogIds = computed(
    () => new Set(studio.document.instances.map((instance) => instance.assetId)),
  )

  const designerOpen = ref(false)

  const editingAsset = shallowRef<FacilityAsset | null>(null)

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
   * @param place 등록 직후 지도 위 배치 시작 여부
   */
  const applyModel = (asset: FacilityAsset, place = false) => {
    studio.setAsset(asset, reference.value)
    error.value = ''
    if (place) {
      chooseCatalogModel(asset)
      return
    }
    studio.message = '사용자 모델을 적용했습니다. 같은 모델을 사용한 기존 배치에도 반영됩니다.'
    notify(studio.message)
  }

  /** 기준 맵의 배치 중심과 스냅 위치 산출 */
  const mapCenter = (unsnapped = false) =>
    mapPlacementCenter(map.document.nodes, (value) =>
      unsnapped ? value : snapToStep(value, snapStep.value),
    )

  /** 기준 지도 중앙에 선택 모델을 추가하고 시점 맞춤 */
  const placeCenter = (event: Pick<MouseEvent, 'altKey'> = { altKey: false }) => {
    attempt(() => {
      const { x, y } = mapCenter(event.altKey)
      studio.place(x, y)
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

  /** 우측 카탈로그를 열고 기본 모델을 한 번만 조회 */
  const openCatalog = async (category?: typeof catalogCategory.value) => {
    error.value = ''
    if (category) catalogCategory.value = category
    else if (workspace.value === 'building')
      catalogCategory.value = buildingView.value === 'ceiling' ? 'lighting' : 'interior'
    catalogOpen.value = true
    if (isPractice()) return
    if (defaultCatalog.value || catalogLoading.value) return
    catalogLoading.value = true
    try {
      defaultCatalog.value = (await loadDefaultCatalog()).assets
    } catch (cause) {
      error.value = userMessage(
        cause,
        '모델 목록을 불러올 수 없습니다. 파일과 연결 상태를 확인해 주세요.',
      )
    } finally {
      catalogLoading.value = false
    }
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
      if (startWall()) catalogOpen.value = false
      return
    }
    attempt(() => {
      assertCatalogPlacement(asset, map.document.units)
      if (studio.document.assets.some((item) => item.id === asset.id))
        studio.selectedAssetId = asset.id
      else studio.setAsset(asset, reference.value)
      catalogOpen.value = false
      wallStart.value = undefined
      floorId.value = ''
      tool.value = 'place'
      studio.message =
        workspace.value === 'equipment'
          ? `${asset.name} · 배치할 위치를 클릭하세요. 포트 자동 연결 · Alt 자유 배치 · 우클릭 중앙 배치`
          : `${asset.name} · 벽이나 바닥을 클릭하세요. Alt를 누르면 바닥에 자유 배치합니다.`
    })
  }

  /** 카탈로그 드래그 상태와 캔버스 강조를 함께 정리 */
  const endCatalogDrag = () => {
    draggingModelId.value = ''
    draggedAsset.value = undefined
    scene.value?.moveMountPointer()
    catalogDropTarget.value = false
  }

  /** 현재 패널에서 끌기 시작한 모델 식별자를 브라우저 드래그 데이터에 등록 */
  const startCatalogDrag = (event: DragEvent, asset: FacilityAsset) => {
    if (!event.dataTransfer) return
    draggingModelId.value = asset.id
    draggedAsset.value = asset
    if (tool.value === 'mount' || (mounting.value && buildingView.value === 'wall'))
      selectWallMountAsset(asset)
    event.dataTransfer.effectAllowed = 'copy'
    event.dataTransfer.setData(catalogDragType, asset.id)
  }

  /** 편집 가능한 맵에서 현재 카탈로그 드래그만 모델 복사로 허용 */
  const allowCatalogDrop = (event: DragEvent) => {
    if (
      !draggingModelId.value ||
      sitePreview.value ||
      studio.busy ||
      !event.dataTransfer?.types.includes(catalogDragType)
    )
      return
    event.preventDefault()
    event.dataTransfer.dropEffect = 'copy'
    catalogDropTarget.value = true
    if (showScene.value) scene.value?.moveMountPointer(event)
  }

  /** Three.js 캔버스 내부 요소를 지나갈 때 강조를 유지하고 영역을 벗어날 때 해제 */
  const leaveCatalogDrop = (event: DragEvent) => {
    if (!(event.relatedTarget instanceof Node) || !host.value?.contains(event.relatedTarget)) {
      catalogDropTarget.value = false
      scene.value?.moveMountPointer()
    }
  }

  /** 포트 또는 바닥의 드롭 좌표에 모델 한 개를 추가하고 배열 및 선택 상태를 갱신 */
  const dropCatalogModel = (event: DragEvent) => {
    const asset = takeDraggedAsset(event)
    if (!asset) return
    event.preventDefault()
    if (sitePreview.value || studio.busy) return
    if (tool.value === 'mount') {
      scene.value?.commitWallMount(event)
      return
    }
    attempt(() => {
      assertCatalogPlacement(asset, map.document.units)
      if (scene.value?.placeOnSurface(event, asset, workspace.value === 'building')) return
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
  const removeCatalogModels = async (ids: string[]) => {
    if (studio.busy || !ids.length) return
    const source = studio.document
    if (
      !(await confirmDelete('카탈로그 모델 ' + ids.length + '개')) ||
      studio.busy ||
      source !== studio.document
    )
      return
    if (
      attempt(() => {
        if (ids.some((id) => !registeredCatalogIds.value.has(id)))
          throw new Error('등록한 사용자 모델을 선택하세요.')
        studio.removeAssets(ids)
      })
    )
      studio.message = `모델 ${ids.length}개를 카탈로그에서 삭제했습니다.`
  }

  /** 기존 일괄 등록 동작으로 공급 모델을 라이브러리에 추가 */
  const registerDefaultModels = () => {
    attempt(() => {
      const assets = defaultCatalog.value
      if (!assets?.length) throw new Error('기본 모델을 불러온 뒤 등록하세요.')
      studio.addAssets(
        assets,
        reference.value,
        assets.map((asset) => asset.id),
      )
      catalogOpen.value = false
    })
  }

  /** 브라우저 드래그 데이터에서 현재 카탈로그의 모델 확인과 드래그 상태 정리 */
  const takeDraggedAsset = (event: DragEvent) => {
    const id = event.dataTransfer?.getData(catalogDragType)
    const asset =
      id && id === draggingModelId.value
        ? catalogAssets.value.find((item) => item.id === id)
        : undefined
    endCatalogDrag()
    return asset
  }

  return {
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
  }
}
