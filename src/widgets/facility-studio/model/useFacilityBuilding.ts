/**
 * 파일명: useFacilityBuilding.ts
 * 설명: 구조물 도구와 부착 및 개구부 편집의 작업 상태 연결
 * 작성자: 이희원
 * 작성일자: 2026-12-07
 */
import { computed, reactive, ref, shallowRef, watch, type Ref } from 'vue'
import {
  defaultWallMountKind,
  wallMountPlacement,
  type WallMountKind,
} from '@/entities/facility/model/buildingPlacement.ts'
import {
  resolveFacilityInstance,
  wallWorldPoint,
  parseWallDoors,
  wallLocalPoint,
  wallMountFrame,
  type FacilityAsset,
  type FacilityInstance,
  type FloorPoint,
  type Point3,
  type WallDoor,
} from '@bem/map3d'
import { facilityModelBounds } from '@/entities/facility/facilityDimensions.ts'
import { createInteriorModel } from '@/entities/facility/interiorModels.ts'
import type { WallMountPreview } from '@/widgets/facility-studio/lib/FacilityScene.ts'
import { snapToStep, type TransformSnapStep } from '@/widgets/facility-studio/lib/transformSnap.ts'
import type {
  FacilityTool,
  FacilityMode,
  FacilityBuildingView,
  FacilityEditor,
  FacilityMapEditor,
  FacilityReference,
  FacilityAttempt,
} from './facilityWorkspaceTypes.ts'
import type { useFacilitySelection } from './useFacilitySelection.ts'
import {
  createCeilingFrame,
  projectWallMounts,
  projectCeilingFixtures,
  centerWallOpening,
  wallOpeningAtPoint,
  wallOpeningRectangle,
  ceilingAttachmentPosition,
  ceilingFixturePose,
  shiftWallObject,
} from '@/entities/facility/model/buildingProjection.ts'
import {
  addWallOpening,
  placeDrawingWalls,
  placeWall,
  placeCeiling,
  commitWallMount,
} from '@/features/facility-editor/model/buildingEditing.ts'
import { floorRectangle } from '@/entities/facility/model/floorPlacement.ts'
import { assertCatalogPlacement } from '@/entities/facility/model/catalogPlacement.ts'

type BuildingContext = {
  studio: FacilityEditor
  map: FacilityMapEditor
  workspace: Ref<FacilityMode>
  buildingView: Ref<FacilityBuildingView>
  tool: Ref<FacilityTool>
  sitePreview: Ref<boolean>
  snapStep: Ref<TransformSnapStep>
  floorId: Ref<string>
  reference: Ref<FacilityReference>
  attempt: FacilityAttempt
  isPractice: () => boolean
  fitTop: () => void
  selection: Pick<
    ReturnType<typeof useFacilitySelection>,
    | 'assetById'
    | 'wallTargets'
    | 'ceilingTargets'
    | 'selectedModel'
    | 'selectedStructureRole'
    | 'focusedOpening'
    | 'selectedOpening'
    | 'linkedWallOpening'
    | 'canSwingLinkedDoor'
    | 'canAttachSelection'
    | 'attachmentTargets'
  >
}

const wallPreset = createInteriorModel('wall')
const ceilingPreset = createInteriorModel('ceiling')

/** 구조물 도구와 부착 및 개구부 편집의 작업 상태 연결 */
export const useFacilityBuilding = ({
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
}: BuildingContext) => {
  const {
    assetById,
    wallTargets,
    ceilingTargets,
    selectedModel,
    selectedStructureRole,
    focusedOpening,
    selectedOpening,
    linkedWallOpening,
    canSwingLinkedDoor,
    canAttachSelection,
    attachmentTargets,
  } = selection
  const buildingLocked = computed(() => studio.busy)

  const wallHostId = ref('')

  const ceilingHostId = ref('')

  const ceilingStart = shallowRef<FloorPoint>()

  const ceilingHeight = ref(4000)

  const mountAsset = shallowRef<FacilityAsset>()

  // 벽 표면 부착과 GLB 개구부 배치 구분
  const mountKind = ref<WallMountKind>('surface')

  const mountBounds = computed(() => mountAsset.value && facilityModelBounds(mountAsset.value))

  const wallMountDimensions = computed(() => {
    const bounds = mountBounds.value
    return bounds && !bounds.isEmpty()
      ? { x: bounds.max.x - bounds.min.x, y: bounds.max.z - bounds.min.z }
      : undefined
  })

  // 선택한 내장 문을 만들 때 적용할 문짝 열림 상태
  const openDoorOnPlacement = ref(false)

  const wallStart = shallowRef<FloorPoint>()
  const wallMode = ref<'chain' | 'single' | 'rectangle'>('chain')
  // 실행 취소나 문서 교체 후 이전 벽에 이어 그리지 않도록 기준 문서 추적
  let chainDocument: FacilityEditor['document'] | undefined

  const wallSize = reactive({ thickness: 150, height: 2600 })

  /** 현재 벽의 상대 위치에 문이나 창을 부착하고 기존 개구부의 치수를 변경 */
  const applyWallDoors = (wallDoors: WallDoor[], focus: string) => {
    const id = wallFrame.value?.instance.id
    if (!id || buildingLocked.value) return
    if (attempt(() => studio.updateInstance(id, { wallDoors }))) focusWallOpening(focus)
  }

  /**
   * 동일한 투영과 검증으로 벽면 개구부 미리보기 및 확정 처리
   * @param id 선택한 벽 식별자
   * @param point 벽면에 투영한 현재 위치
   * @param free 격자 무시 여부
   * @param commit 실제 문서 반영 여부
   * @param start 드래그로 치수를 지정한 경우의 첫 모서리
   * @returns 실측 윤곽과 배치 가능 여부
   */
  const attachOpening = (
    id: string,
    point: Point3,
    free: boolean,
    commit: boolean,
    start?: Point3,
  ) => {
    if (buildingLocked.value || sitePreview.value) return
    const kind = tool.value
    if (kind !== 'window' && kind !== 'door' && kind !== 'opening') return
    const target = wallTargets.value.find((item) => item.instance.id === id)
    const frame =
      target &&
      wallMountFrame(resolveFacilityInstance(target.instance, map.document.ports), target.asset)
    if (!frame || frame.width < 100 || frame.height < 200) {
      if (commit)
        attempt(() => {
          throw new Error(
            '직선 벽의 넓은 면을 선택하세요. GLB 직선 벽은 더블클릭해 편집용으로 변환하세요.',
          )
        })
      return
    }
    const snap = (value: number) => (free ? value : snapToStep(value, snapStep.value))
    const opening = wallOpeningAtPoint(
      frame,
      point,
      kind,
      commit ? crypto.randomUUID() : 'preview',
      snap,
      openDoorOnPlacement.value,
    )
    if (start) Object.assign(opening, wallOpeningRectangle(frame, start, point, kind, snap))
    const { width, height, offset, sill = 0 } = opening
    let reason = ''
    try {
      parseWallDoors([...(frame.instance.wallDoors ?? []), opening], frame.instance, target.asset)
    } catch (cause) {
      reason = cause instanceof Error ? cause.message : '개구부 치수 오류'
    }
    if (
      commit &&
      attempt(() => {
        if (reason) throw new Error(reason)
        addWallOpening(studio, id, opening)
        selectWallOpening(id, opening.id)
        studio.message =
          kind === 'opening'
            ? '벽에 개구부를 만들었습니다.'
            : kind === 'window'
              ? '창문을 붙였습니다.'
              : '문을 붙였습니다.'
      })
    )
      tool.value = 'select'
    const position = wallWorldPoint(frame.instance, {
      ...frame.center,
      x: frame.center.x + offset,
      z: frame.center.z + sill + height / 2,
    })
    return {
      position,
      rotation: frame.instance.rotation,
      size: { x: width, y: frame.depth, z: height },
      sill,
      left: (frame.width - width) / 2 + offset,
      reason,
    }
  }

  /** 기준점을 직선 벽 배치 명령에 전달 */
  const placeWallBetweenPoints = (start: FloorPoint, end: FloorPoint) =>
    placeWall(studio, wallPreset, start, end, wallSize, reference.value)

  const wallMounts = computed(() =>
    projectWallMounts(
      wallFrame.value,
      studio.document.instances,
      assetById.value,
      map.document.ports,
    ),
  )

  /** 연결된 GLB 문짝만 회전하고 배치와 벽 개구부의 위치 및 치수 유지 */
  const toggleLinkedDoor = () => {
    const instance = studio.selected
    if (!instance || !canSwingLinkedDoor.value || buildingLocked.value || sitePreview.value) return

    attempt(() => studio.updateInstance(instance.id, { doorOpen: !instance.doorOpen }))
  }

  const chosenOpeningWall = ref<string>()

  const openingWallTargets = computed(() => {
    if (
      studio.selected?.solid ||
      !selectedModel.value?.glb ||
      selectedStructureRole.value ||
      linkedWallOpening.value
    )
      return
    const straightWalls = new Set(wallTargets.value.map(({ instance }) => instance.id))
    return attachmentTargets.value.filter(({ value }) => straightWalls.has(value))
  })

  const openingWall = computed(() => {
    const targets = openingWallTargets.value ?? []
    return (
      targets.find(({ value }) => value === chosenOpeningWall.value)?.value ??
      targets.find(({ value }) => value === studio.selected?.attachedTo)?.value ??
      (targets.length === 1 ? targets[0]?.value : undefined)
    )
  })

  /** 선택한 벽에 GLB와 개구부를 연결하고 기존 3D 화면에서 연결 결과 유지 */
  const createMountedOpening = () => {
    const selection = studio.selected
    const wallId = openingWall.value
    if (!selection || !wallId || studio.busy) return
    attempt(() => {
      const { openingId } = studio.createMountedWallOpening(
        selection.id,
        wallId,
        map.document.ports,
      )

      // 이미 열려 있는 정면에서는 새 개구부의 벽을 표시하고 3D 화면에서는 모델 선택 유지
      if (workspace.value === 'building' && buildingView.value === 'wall') {
        selectWallOpening(wallId, openingId)
      }
      studio.message = '벽에 문 개구부를 만들었습니다.'
    })
  }

  const wallFrame = computed(() => {
    const target = wallTargets.value.find(({ instance }) => instance.id === wallHostId.value)
    if (!target) return
    return wallMountFrame(
      resolveFacilityInstance(target.instance, map.document.ports),
      target.asset,
    )
  })

  const ceilingFrame = computed(() => {
    const target = ceilingTargets.value.find(({ instance }) => instance.id === ceilingHostId.value)
    return target && createCeilingFrame(target, map.document.ports)
  })

  const ceilingFixtures = computed(() =>
    projectCeilingFixtures(
      ceilingFrame.value,
      studio.document.instances,
      assetById.value,
      map.document.ports,
    ),
  )

  /** 선택한 벽 정면 편집 진입 */
  const openWall = (id: string) => {
    wallHostId.value = id
    studio.selectedId = id || null
    focusedOpening.value = ''
  }

  /** 천장 배치 화면 진입 */
  const openCeiling = (id: string) => {
    ceilingHostId.value = id
    studio.selectedId = id || null
  }

  /** 선택 객체의 벽 역할 지정 */
  const markAsWall = () => {
    if (!studio.selected || buildingLocked.value) return
    attempt(() =>
      studio.updateInstance(studio.selected!.id, { cutawayRole: 'wall', attachedTo: undefined }),
    )
  }

  /** 선택 객체 부착 처리 */
  const attachSelected = (target: string) => {
    if (!canAttachSelection.value || buildingLocked.value) return
    if (attempt(() => studio.attachInstances(studio.selectedIds, target || undefined)))
      studio.message = target
        ? '선택한 객체를 구조물에 연결했습니다.'
        : '선택한 객체의 연결을 해제했습니다.'
  }

  /** 천장 그리기 시작 */
  const startCeiling = () => {
    attempt(() => {
      if (map.document.units !== 'mm') throw new Error('실측 축척이 있는 기준 맵이 필요합니다.')
      studio.selectedId = null
      floorId.value = ''
      ceilingStart.value = undefined
      tool.value = 'ceiling'
      fitTop()
    })
  }

  /** 천장 생성 성공 후 선택 도구로 전환 */
  const placeCeilingBetweenPoints = (start: FloorPoint, end: FloorPoint) => {
    placeCeiling(studio, ceilingPreset, start, end, ceilingHeight.value, reference.value)
    studio.message = '천장 패널을 추가했습니다.'
    tool.value = 'select'
  }

  /** 벽 정면에서 남은 공간을 기준으로 내장 문 또는 창 배치 */
  const addOpeningToWall = (kind: 'door' | 'window' | 'opening') => {
    const frame = wallFrame.value
    if (!frame || buildingLocked.value) return
    attempt(() => {
      const opening = centerWallOpening(
        frame,
        kind,
        crypto.randomUUID(),
        (value) => snapToStep(value, snapStep.value),
        openDoorOnPlacement.value,
      )
      addWallOpening(studio, frame.instance.id, opening)
      focusWallOpening(opening.id)
    })
  }

  /** 개구부 편집 대상 동기화 */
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
    if (
      workspace.value === 'building' &&
      buildingView.value === 'wall' &&
      wallHostId.value !== wallId
    ) {
      openWall(wallId)
    }
    studio.selectedId = wallId
    focusedOpening.value = openingId
  }

  /** 현재 선택한 내장 문짝의 열림 상태만 변경하고 벽 개구부 유지 */
  const toggleSelectedDoor = () => {
    const wall = studio.selected
    const opening = selectedOpening.value
    if (
      !wall ||
      !opening ||
      opening.kind === 'opening' ||
      opening.kind === 'window' ||
      opening.modelId ||
      buildingLocked.value
    )
      return

    attempt(() =>
      studio.updateInstance(wall.id, {
        wallDoors: wall.wallDoors?.map((door) =>
          door.id === opening.id ? { ...door, open: !door.open } : door,
        ),
      }),
    )
  }

  /** 벽면 객체의 선택 상태 갱신 */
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

  /** 보이는 면과 스냅 위치를 기준으로 미리보기와 확정에 같은 벽 부착 변환 사용 */
  const getWallMount = (
    asset: FacilityAsset,
    frame: NonNullable<ReturnType<typeof wallMountFrame>>,
    point: FloorPoint,
    rear: boolean,
    free: boolean,
    commit: boolean,
    automatic = false,
  ): WallMountPreview | undefined => {
    const bounds = asset === mountAsset.value ? mountBounds.value : facilityModelBounds(asset)
    const placement = wallMountPlacement(asset, bounds, frame, point, {
      rear,
      kind: automatic ? defaultWallMountKind(asset) : mountKind.value,
      snap: (value) => (free ? value : snapToStep(value, snapStep.value)),
      openingId: commit ? crypto.randomUUID() : '',
    })
    if (!placement) return
    if (commit) {
      assertCatalogPlacement(asset, map.document.units)
      commitWallMount(studio, asset, frame.instance.id, reference.value, placement)
      cancelWallMount()
      if (automatic) tool.value = 'select'
      studio.message = `${asset.name} · ${frame.instance.name}에 부착했습니다.`
    }
    return placement.preview
  }

  /** 삼차원 포인터에 닿은 벽의 면을 판별하고 부착 작업 실행 */
  const mountWallAtPointer = (
    id: string,
    point: Point3,
    free: boolean,
    commit: boolean,
    automaticAsset?: FacilityAsset,
  ) => {
    const asset = automaticAsset ?? mountAsset.value
    const target = wallTargets.value.find(({ instance }) => instance.id === id)
    if (!asset || !target || buildingLocked.value || sitePreview.value) return
    const frame = wallMountFrame(
      resolveFacilityInstance(target.instance, map.document.ports),
      target.asset,
    )
    if (!frame) return
    const local = wallLocalPoint(frame.instance, point)
    const wallPoint = { x: local.x - frame.center.x, y: local.z - frame.center.z }
    const rear = local.y > frame.center.y
    if (!commit) return getWallMount(asset, frame, wallPoint, rear, free, false, !!automaticAsset)
    attempt(() => {
      if (!getWallMount(asset, frame, wallPoint, rear, free, true, !!automaticAsset))
        throw new Error('모델의 폭과 높이 및 기존 개구부와의 간격을 확인하세요.')
    })
  }

  /** 부착 기준점에 모델 배치 */
  const placeMountedAsset = (asset: FacilityAsset, point: FloorPoint, free = false) => {
    if (buildingLocked.value) return
    attempt(() => {
      assertCatalogPlacement(asset, map.document.units)
      const roof = buildingView.value === 'ceiling' ? ceilingFrame.value : undefined
      const wall = buildingView.value === 'wall' ? wallFrame.value : undefined
      if (wall) {
        if (!getWallMount(asset, wall, point, false, free, true))
          throw new Error('모델의 폭과 높이 및 기존 개구부와의 간격을 확인하세요.')
        return
      }
      const frame = roof
      if (!frame) throw new Error('부착할 벽이나 천장을 먼저 선택하세요.')
      const position = ceilingAttachmentPosition(frame, asset, point)
      studio.place(
        position.x,
        position.y,
        undefined,
        {
          z: position.z,
          cutawayRole: 'independent',
          attachedTo: frame.instance.id,
          rotation: frame.instance.rotation,
        },
        { asset, mapRef: reference.value },
      )
      mountAsset.value = undefined
      studio.message = `${asset.name} · ${frame.instance.name}에 연결했습니다.`
    })
  }

  /** 대기 중인 부착 작업 확정 */
  const placePendingMount = (point: FloorPoint, free = false) => {
    if (mountAsset.value) placeMountedAsset(mountAsset.value, point, free)
  }

  /** 벽에서 떨어진 거리를 유지하며 벽면 좌표를 따라 연결 객체 이동 */
  const moveWallObject = (id: string, delta: FloorPoint, copy = false) => {
    const frame = wallFrame.value
    const instance = studio.document.instances.find((item) => item.id === id)
    if (!frame || !instance || instance.attachedTo !== frame.instance.id || buildingLocked.value)
      return

    const ports = map.document.ports
    const position = shiftWallObject(
      frame.instance,
      resolveFacilityInstance(instance, ports).position,
      delta,
    )
    if (copy) {
      if (studio.selectedId === id) attempt(() => studio.duplicate(position))
      return
    }
    attempt(() => studio.applyPlacementPose(id, { position }, ports))
  }

  /** 천장 부착물 위치 갱신 */
  const moveCeilingFixture = (fixture: Pick<FacilityInstance, 'id' | 'rotation'> & FloorPoint) => {
    const frame = ceilingFrame.value
    const instance = studio.document.instances.find(({ id }) => id === fixture.id)
    const asset = instance && assetById.value.get(instance.assetId)
    if (
      !frame ||
      !instance ||
      !asset ||
      instance.attachedTo !== frame.instance.id ||
      buildingLocked.value
    )
      return
    const placed = resolveFacilityInstance(instance, map.document.ports)
    const pose = ceilingFixturePose(frame, placed, asset, fixture)
    attempt(() => studio.applyPlacementPose(instance.id, pose, map.document.ports))
  }

  /** 실측 지도를 확인하고 새 벽의 중심선 입력 시작 */
  const beginWall = () =>
    attempt(() => {
      if (!isPractice() && map.document.units !== 'mm')
        throw new Error('먼저 2D 맵의 실측 축척을 설정하세요.')
      studio.selectedId = null
      floorId.value = ''
      wallStart.value = undefined
      tool.value = 'wall'
    })

  /** 구조물 그리기의 시작점과 확정 지점을 동일한 도구 수명으로 처리 */
  const appendStructurePoint = (point: FloorPoint) => {
    if (tool.value === 'ceiling') {
      if (ceilingStart.value) placeCeilingBetweenPoints(ceilingStart.value, point)
      else ceilingStart.value = point
      return
    }
    if (tool.value !== 'wall') return
    const start = wallStart.value
    if (!start) {
      wallStart.value = point
      return
    }
    if (wallMode.value === 'rectangle') {
      const corners = floorRectangle(start, point)
      placeDrawingWalls(
        studio,
        corners.map((corner, index) => ({
          start: corner,
          end: corners[(index + 1) % corners.length],
        })),
        wallSize,
        reference.value,
      )
      studio.message = '사각 벽을 만들었습니다.'
      tool.value = 'select'
      return
    }
    if (
      wallMode.value === 'chain' &&
      chainDocument &&
      Math.hypot(point.x - start.x, point.y - start.y) < 10
    ) {
      tool.value = 'select'
      return
    }
    placeWallBetweenPoints(start, point)
    const chain = wallMode.value === 'chain'
    wallStart.value = chain ? point : undefined
    chainDocument = chain ? studio.document : undefined
    studio.message = chain ? '다음 끝점을 지정하세요. Esc로 마칩니다.' : '벽을 생성했습니다.'
  }

  watch(wallMode, () => {
    wallStart.value = undefined
  })
  watch(wallStart, (point) => {
    if (!point) chainDocument = undefined
  })
  watch(
    () => studio.document,
    (document) => {
      if (chainDocument && document !== chainDocument) wallStart.value = undefined
    },
  )

  watch(tool, (value, previous) => {
    if (previous === 'mount' && value !== 'mount') mountAsset.value = undefined
    if (value !== 'wall') wallStart.value = undefined
    if (value !== 'ceiling') ceilingStart.value = undefined
  })
  watch(
    () => studio.selectedIds,
    () => {
      chosenOpeningWall.value = undefined
    },
  )

  return {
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
  }
}
