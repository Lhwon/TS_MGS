/**
 * 파일명: studio.ts
 * 설명: 설비 라이브러리와 포트 기준 배치 및 독립 편집 이력과 파일 관리
 * 작성자: 이희원
 * 작성일자: 2026-11-16
 */
import { confirmAction, confirmDelete } from '@/shared/lib/feedback.ts'
import { computed, ref, shallowRef, watch } from 'vue'
import { defineStore } from 'pinia'
import {
  emptyFacilityDocument,
  facilityCeilingAssetId,
  type FacilityPort,
  parseFacilitySceneFile,
  validateFacilityDraft,
  resolveFacilityInstance,
  validateFacilityPlacements,
  carryAttachedInstance,
  wallLocalPoint,
  wallMountFrame,
  wallOpeningPose,
  type WallDoor,
  parseFloorMarkings,
  type FloorMarking,
  type FacilityAsset,
  type FacilityDocument,
  type FacilityInstance,
  type FloorArea,
  type Point3,
} from '@bem/map3d'
import { facilityModelBounds } from '@/entities/facility/facilityDimensions.ts'
import { floorBounds } from '@/entities/facility/model/floorPlacement.ts'
import { fillLegacyStainlessPipe } from '@/entities/facility/interiorModels.ts'

import { useFacilityFiles } from '@/features/facility-editor/model/useFacilityFiles.ts'
import {
  resizeFacilitySelection,
  selectionResizeTargets,
} from '@/features/facility-editor/model/selectionResize.ts'

/** 개별 설비 배치의 변형과 부착 관계를 전달하는 입력 옵션 정의 */
type PlacementOptions = Partial<
  Pick<FacilityInstance, 'rotation' | 'scale' | 'attachedTo' | 'cutawayRole'>
> & { z?: number }

type FacilityClipboard = (
  { kind: 'instances'; instances: FacilityInstance[] } | { kind: 'floor'; area: FloorArea }
) & { offsetX: number; gap: number }

/** 원본 외곽과 300mm 간격을 유지하는 공통 붙여넣기 이동량 계산 */
const copyGap = (width: number) => Math.ceil((width + 300) / 10) * 10

/**
 * 설비 모델과 개별 배치 및 독립 저장 이력을 제공하는 설비 편집 저장소 생성
 * @returns 설비 모델과 배치 및 파일 명령을 제공하는 상태 저장소
 */
export const useFacilityEditor = defineStore('facility-editor', () => {
  const document = shallowRef(emptyFacilityDocument())
  const saved = shallowRef(document.value)
  const selectedIds = shallowRef<string[]>([])
  const selectedFloorId = ref('')

  const selectedId = computed({
    get: () => (selectedIds.value.length === 1 ? selectedIds.value[0] : null),
    set: (id: string | null) => {
      selectedIds.value = id ? [id] : []
    },
  })

  const selectedAssetId = ref<string | null>(null)
  const filename = ref('Untitled.map3d.json')
  const message = ref('사용자 모델을 디자인한 뒤 포트 또는 지도 위에 배치하세요.')

  const busy = ref(false)

  // 복사 시점의 설비 또는 바닥과 연속 붙여넣기의 배치 간격
  let copied: FacilityClipboard | undefined

  const past = shallowRef<FacilityDocument[]>([])
  const future = shallowRef<FacilityDocument[]>([])

  const dirty = computed(() => document.value !== saved.value)
  const selected = computed(() => document.value.instances.find((i) => i.id === selectedId.value))
  const selectedFloor = computed(() =>
    document.value.floors?.find((floor) => floor.id === selectedFloorId.value),
  )
  const asset = computed(() => document.value.assets.find((a) => a.id === selectedAssetId.value))

  // 편집 세션 안에서만 관리하고 저장 데이터와 구분하는 층별 표시 및 보호 상태
  const hiddenLevels = ref<string[]>([])
  const lockedLevels = ref<string[]>([])
  /** 직선 벽으로 전환한 배치도 동일한 층 표시 및 보호 규칙 적용 */
  const levelOf = (item: FacilityInstance) => item.solid?.level ?? item.wallSource?.level
  const levels = computed(() =>
    Array.from(new Set(document.value.instances.flatMap((item) => levelOf(item) ?? []))),
  )
  const isFrozen = (item: FacilityInstance) => {
    const level = levelOf(item)
    return !!level && (lockedLevels.value.includes(level) || hiddenLevels.value.includes(level))
  }
  const frozenSelection = computed(
    () =>
      selectedIds.value.length > 0 &&
      document.value.instances.some(
        (item) => isFrozen(item) && selectedIds.value.includes(item.id),
      ),
  )

  /**
   * 숨김 및 편집 잠금을 문서에 기록하지 않고 대상 선택만 정리
   * @param level 건물 입체의 층 이름
   * @param kind 편집기 표시 또는 보호 상태
   */
  const toggleLevel = (level: string, kind: 'hidden' | 'locked') => {
    const list = kind === 'locked' ? lockedLevels : hiddenLevels
    const removing = list.value.includes(level)
    list.value = removing ? list.value.filter((value) => value !== level) : [...list.value, level]
    if (!removing) {
      const affected = new Set(
        document.value.instances.filter((item) => levelOf(item) === level).map((item) => item.id),
      )
      selectedIds.value = selectedIds.value.filter((id) => !affected.has(id))
    }
  }

  /** 잠금 이후의 직접 편집과 일괄 편집을 문서 반영 전에 함께 검사 */
  const assertLevels = (next: FacilityDocument) => {
    if (!hiddenLevels.value.length && !lockedLevels.value.length) return
    const old = new Map(document.value.instances.filter(isFrozen).map((item) => [item.id, item]))
    for (const item of next.instances) {
      if (!isFrozen(item)) continue
      const previous = old.get(item.id)
      if (previous !== item && JSON.stringify(previous) !== JSON.stringify(item))
        throw new Error('해당 층을 표시하고 잠금을 해제하세요.')
      old.delete(item.id)
    }
    if (old.size) throw new Error('해당 층을 표시하고 잠금을 해제하세요.')
  }

  /** 검증한 편집 결과와 이전 문서를 같은 실행 취소 이력에 기록 */
  const publish = (checked: FacilityDocument) => {
    assertLevels(checked)
    past.value = [...past.value.slice(-29), document.value]
    future.value = []
    document.value = checked
  }

  /**
   * 변경 작업을 복제 문서에 적용한 뒤 검증을 통과한 결과만 반영하는 편집 명령
   * 이전 문서를 제한된 실행 취소 이력에 보관하고 다시 실행 이력을 초기화하는 상태 갱신
   *
   * @param change 검증 전 복제 문서에 적용할 변경 함수
   */
  const commit = (change: (doc: FacilityDocument) => void) => {
    const next = structuredClone(document.value)
    change(next)
    publish(validateFacilityDraft(next))
  }

  /** 도형만 검증하고 기존 모델과 바닥 및 실행 취소 이력 유지 */
  const setFloorMarkings = (markings: FloorMarking[], mapRef?: FacilityDocument['mapRef']) => {
    const floorMarkings = parseFloorMarkings(markings)
    publish({
      ...document.value,
      floorMarkings: floorMarkings?.length ? floorMarkings : undefined,
      mapRef: document.value.mapRef.geometryKey || !mapRef ? document.value.mapRef : mapRef,
    })
  }

  /** 라이브러리와 도면 자료를 복사하지 않고 개별 배치 갱신 */
  const commitPlacements = (instances: FacilityInstance[]) =>
    publish(validateFacilityPlacements(document.value, instances))

  /**
   * 대상 조명의 변경 사항을 모두 검증한 뒤 한 번의 실행 이력에 반영
   * @param changes 배치 식별자별 광원 설정
   */
  const updateLights = (changes: Map<string, NonNullable<FacilityInstance['light']>>) => {
    if (busy.value || !changes.size) throw Error('편집할 조명을 선택하세요.')
    let count = 0
    let changed = false
    const next = document.value.instances.map((item) => {
      const patch = changes.get(item.id)
      if (!patch) return item
      count++
      const light = { ...item.light, ...patch }
      if (JSON.stringify(light) === JSON.stringify(item.light)) return item
      changed = true
      return { ...item, light }
    })
    if (count !== changes.size) throw Error('선택한 조명을 다시 확인하세요.')
    if (changed) commitPlacements(next)
    return changed
  }

  /**
   * 같은 식별자의 설비 모델을 추가하거나 교체하고 기준 맵을 연결하는 라이브러리 편집
   *
   * @param value 현재 처리 단계에서 검증하거나 반영할 입력 값
   * @param mapRef 기준 지도 파일명과 노드 좌표 식별값
   */
  const setAsset = (value: FacilityAsset, mapRef: FacilityDocument['mapRef']) => {
    commit((doc) => {
      const index = doc.assets.findIndex((a) => a.id === value.id)
      if (index < 0) doc.assets.push(value)
      else doc.assets[index] = value
      if (!doc.mapRef.geometryKey) doc.mapRef = mapRef
    })
    selectedAssetId.value = value.id
  }

  /**
   * 지도나 포트에 모델을 배치하고 일괄 배치에 기준 지도 참조 적용
   * 직접 배치는 사용자가 구별할 수 있는 순번 이름과 기존 라이브러리 참조 유지
   * @param model 배치에 사용할 라이브러리 모델
   * @param targets 지도 좌표와 선택적인 포트 및 변환
   * @param mapRef 일괄 배치의 기준 지도 식별값
   * @returns 새로 생성한 배치 목록
   */
  const placeInstances = (
    model: FacilityAsset,
    targets: Array<{
      x: number
      y: number
      portId?: string
      transform?: PlacementOptions
    }>,
    mapRef?: FacilityDocument['mapRef'],
  ) => {
    const existingCount = document.value.instances.filter(
      (item) => item.assetId === model.id,
    ).length
    const ceiling = model.id === facilityCeilingAssetId
    const placements: FacilityInstance[] = targets.map(({ x, y, portId, transform }, index) => {
      const { z = ceiling ? 4000 : 0, ...options } = transform ?? {}
      return {
        id: crypto.randomUUID(),
        assetId: model.id,
        name: mapRef ? model.name : `${model.name} ${existingCount + index + 1}`,
        position: { x, y, z },
        rotation: 0,
        ...(ceiling ? { cutawayRole: 'ceiling' as const } : {}),
        ...options,
        ...(portId ? { portId, portOffset: { x: 0, y: 0, z } } : {}),
      }
    })
    if (mapRef) addPlacements(model, placements, mapRef)
    else commitPlacements([...document.value.instances, ...placements])
    return placements
  }

  /**
   * 선택한 설비 모델의 독립 배치를 만들고 선택 상태를 갱신하는 설비 추가
   *
   * @param x 지도 또는 모델 기준 가로 좌표
   * @param y 지도 또는 모델 기준 세로 좌표
   * @param portId 설비 배치의 기준이 되는 원본 포트 식별자
   * @param transform 바닥 배치에서 시작 좌표와 끝 좌표로 계산한 회전과 크기
   * @param catalogModel 카탈로그에서 직접 배치할 모델과 미등록 모델의 기준 맵
   */
  const place = (
    x: number,
    y: number,
    portId?: string,
    transform?: PlacementOptions,
    catalogModel?: { asset: FacilityAsset; mapRef: FacilityDocument['mapRef'] },
  ) => {
    const model = catalogModel?.asset ?? asset.value
    if (!model) return

    const needsRegistration =
      catalogModel && !document.value.assets.some((item) => item.id === model.id)
    const [placement] = placeInstances(
      model,
      [{ x, y, portId, transform }],
      needsRegistration ? catalogModel.mapRef : undefined,
    )
    selectedAssetId.value = model.id
    selectedId.value = placement.id
  }

  /**
   * 배치 식별자를 유지하며 위치와 회전 및 연결 속성을 변경하는 설비 배치 편집
   *
   * @param id 조회하거나 편집할 대상의 고유 식별자
   * @param patch 식별자를 유지하면서 교체할 대상 속성
   */
  const updateInstance = (id: string, patch: Partial<FacilityInstance>) => {
    const before = document.value.instances.find((instance) => instance.id === id)
    if (!before) return
    const after = { ...before, ...patch, id }
    const moved =
      before.rotation !== after.rotation ||
      before.position.x !== after.position.x ||
      before.position.y !== after.position.y ||
      before.position.z !== after.position.z
    const openingsChanged = moved || 'wallDoors' in patch || 'scale' in patch
    const editedFrame =
      openingsChanged && after.wallDoors?.some((opening) => opening.modelId)
        ? wallMountFrame(
            after,
            document.value.assets.find((asset) => asset.id === after.assetId),
          )
        : undefined
    const removed = new Set(
      'wallDoors' in patch
        ? before.wallDoors?.flatMap(({ modelId }) =>
            modelId && !after.wallDoors?.some((opening) => opening.modelId === modelId)
              ? [modelId]
              : [],
          )
        : [],
    )
    commitPlacements(
      document.value.instances.flatMap((instance) => {
        if (instance.id === id) return [after]
        if (removed.has(instance.id)) return []
        if (instance.attachedTo !== id) return [instance]
        const opening =
          editedFrame && after.wallDoors?.find(({ modelId }) => modelId === instance.id)
        const size =
          opening && document.value.assets.find((asset) => asset.id === instance.assetId)?.glb?.size
        if (editedFrame && opening && size) {
          const rear = Math.cos(((instance.rotation - before.rotation) * Math.PI) / 180) < 0
          return [
            {
              ...instance,
              ...wallOpeningPose(editedFrame, opening, size, rear, instance.scale?.y),
            },
          ]
        }
        return [moved ? carryAttachedInstance(before, after, instance) : instance]
      }),
    )
  }

  /** 선택한 인스턴스의 부착 관계 갱신 */
  const attachInstances = (ids: string[], attachedTo: string | undefined) => {
    const selected = new Set(ids)
    commitPlacements(
      document.value.instances.map((instance) =>
        selected.has(instance.id) ? { ...instance, attachedTo } : instance,
      ),
    )
  }

  /** 기존 GLB 배치를 선택한 직선 벽에 연결하고 문 개구부 생성 */
  const createMountedWallOpening = (id: string, wallId: string, ports: FacilityPort[]) => {
    const { instances, assets } = document.value
    const placed = instances.find((instance) => instance.id === id)
    const size = assets.find((asset) => asset.id === placed?.assetId)?.glb?.size
    const wall = instances.find((instance) => instance.id === wallId)
    const frame =
      wall &&
      wallMountFrame(
        resolveFacilityInstance(wall, ports),
        assets.find((asset) => asset.id === wall.assetId),
      )
    if (!placed || !size || !wall || !frame || id === wallId)
      throw new Error('배치한 GLB 모델과 개구부를 만들 직선 벽을 선택하세요.')

    const doors = wall.wallDoors ?? []
    const linked = doors.find((opening) => opening.modelId === id)
    if (linked) return { wallId: wall.id, openingId: linked.id }

    const point = wallLocalPoint(frame.instance, resolveFacilityInstance(placed, ports).position)
    const opening: WallDoor = {
      id: crypto.randomUUID(),
      modelId: id,
      kind: 'door',
      offset: point.x - frame.center.x,
      width: size.x * (placed.scale?.x ?? 1),
      height: size.z * (placed.scale?.z ?? 1),
    }
    const rear =
      placed.attachedTo === wall.id
        ? Math.cos(((placed.rotation - frame.instance.rotation) * Math.PI) / 180) < 0
        : point.y > frame.center.y
    const pose = wallOpeningPose(frame, opening, size, rear, placed.scale?.y)
    commitPlacements(
      instances.map((instance) => {
        if (instance.id === wall.id) return { ...instance, wallDoors: [...doors, opening] }
        if (instance.id === id)
          return {
            ...instance,
            ...pose,
            attachedTo: wall.id,
            portId: undefined,
            portOffset: undefined,
          }
        return instance
      }),
    )
    return { wallId: wall.id, openingId: opening.id }
  }

  /** 개구부와 대응 GLB 배치를 한 편집 이력에서 추가 */
  const placeWallOpening = (
    asset: FacilityAsset,
    mapRef: FacilityDocument['mapRef'],
    wallId: string,
    opening: WallDoor,
    pose: ReturnType<typeof wallOpeningPose>,
  ) => {
    const id = crypto.randomUUID()
    const placement: FacilityInstance = {
      id,
      assetId: asset.id,
      name: asset.name,
      cutawayRole: 'independent',
      attachedTo: wallId,
      ...pose,
    }
    const instances = document.value.instances.map((instance) =>
      instance.id === wallId
        ? { ...instance, wallDoors: [...(instance.wallDoors ?? []), { ...opening, modelId: id }] }
        : instance,
    )
    if (document.value.assets.some((item) => item.id === asset.id))
      commitPlacements([...instances, placement])
    else
      commit((doc) => {
        if (!doc.mapRef.geometryKey) doc.mapRef = mapRef
        doc.assets.push(asset)
        doc.instances = [...instances, placement]
      })
    selectedAssetId.value = asset.id
    selectedId.value = id
  }

  /**
   * 절대 좌표로 받은 설비 변환을 배치와 기준 포트의 상대 좌표에 함께 반영
   * @param id 이동하거나 변환할 배치 식별자
   * @param patch 변경할 위치와 회전과 크기 또는 연결 속성
   * @param ports 연결 기준이 되는 현재 지도의 포트
   * @throws 연결할 포트가 현재 지도에서 삭제된 경우
   */
  const applyPlacementPose = (
    id: string,
    patch: Partial<FacilityInstance>,
    ports: FacilityPort[],
  ) => {
    const previous = document.value.instances.find((instance) => instance.id === id)
    if (!previous) return
    if (
      previous.attachedTo &&
      (!('attachedTo' in patch) || patch.attachedTo === previous.attachedTo) &&
      document.value.instances
        .find((item) => item.id === previous.attachedTo)
        ?.wallDoors?.some((opening) => opening.modelId === id)
    )
      throw new Error('연결된 문과 창문은 벽 정면에서 위치와 크기를 편집하세요.')
    const portId = 'portId' in patch ? patch.portId : previous.portId
    const port = ports.find((item) => item.id === portId)
    if (portId && !port) throw new Error('연결 포트를 찾을 수 없습니다.')
    const position = patch.position ?? resolveFacilityInstance(previous, ports).position
    updateInstance(id, {
      ...patch,
      position,
      portOffset: port
        ? { x: position.x - port.x, y: position.y - port.y, z: position.z }
        : undefined,
    })
  }

  /**
   * 여러 설비를 같은 평면 거리만큼 이동하고 포트 기준 오프셋도 함께 갱신
   * @param x 밀리미터 단위의 X 이동량
   * @param y 밀리미터 단위의 Y 이동량
   * @param ports 현재 맵에서 위치를 조회할 연결 포트 목록
   */
  const moveSelectionXY = (x: number, y: number, ports: FacilityPort[]) => {
    if (!Number.isFinite(x) || !Number.isFinite(y)) throw new Error('이동할 X와 Y 값을 확인하세요.')
    if (selectedIds.value.length < 2 || (x === 0 && y === 0)) return
    const ids = new Set(selectedIds.value)
    commitPlacements(
      document.value.instances.map((instance) => {
        const hostMoves = !!instance.attachedTo && ids.has(instance.attachedTo)
        if (!ids.has(instance.id) && !hostMoves) return instance
        if (
          !hostMoves &&
          instance.attachedTo &&
          document.value.instances
            .find((item) => item.id === instance.attachedTo)
            ?.wallDoors?.some((opening) => opening.modelId === instance.id)
        )
          return instance
        const { position } = resolveFacilityInstance(instance, ports)
        return {
          ...instance,
          position: { ...instance.position, x: position.x + x, y: position.y + y },
          ...(instance.portOffset
            ? {
                portOffset: {
                  ...instance.portOffset,
                  x: instance.portOffset.x + x,
                  y: instance.portOffset.y + y,
                },
              }
            : {}),
        }
      }),
    )
  }

  /**
   * 선택 객체와 부착물을 함께 조절한 결과를 단일 실행 취소 이력으로 반영
   *
   * @param anchor 크기 조절 기준으로 사용할 지도 좌표
   * @param factor 대상 전체에 공통 적용할 배율
   * @param ports 현재 배치의 기준 포트 위치 목록
   * @throws 선택 범위 또는 공통 배율이 유효하지 않은 경우의 오류
   */
  const resizeSelection = (anchor: Point3, factor: number, ports: FacilityPort[]) => {
    if (busy.value) throw new Error('진행 중인 편집이 완료된 뒤 크기를 조절하세요.')
    const group = selectionResizeTargets(
      document.value.instances,
      document.value.assets,
      selectedIds.value,
    )
    if (!group) throw new Error('부착된 객체의 크기를 함께 조절하려면 부착 대상도 선택하세요.')
    if (!Number.isFinite(factor) || factor < group.minimum || factor > group.maximum)
      throw new Error('선택 객체의 크기 조절 범위를 확인하세요.')
    if (factor === 1) return

    // 현재 포트 위치를 합성한 실제 좌표로 변형하고 배치별 변경 결과 조회
    const resolved = group.targets.map((instance) => resolveFacilityInstance(instance, ports))
    const changes = new Map(
      resizeFacilitySelection(resolved, anchor, factor).map((instance) => [instance.id, instance]),
    )
    const byPort = new Map(ports.map((port) => [port.id, port]))
    commitPlacements(
      document.value.instances.map((instance) => {
        const next = changes.get(instance.id)
        if (!next) return instance
        const port = instance.portOffset && instance.portId && byPort.get(instance.portId)
        return port
          ? {
              ...next,
              portOffset: {
                x: next.position.x - port.x,
                y: next.position.y - port.y,
                z: next.position.z,
              },
            }
          : next
      }),
    )
  }

  /** 승인한 설비가 계속 선택된 경우에만 삭제 처리 */
  const requestRemoval = async () => {
    const target = selected.value
    const source = document.value
    if (
      frozenSelection.value ||
      !target ||
      busy.value ||
      !(await confirmDelete('선택한 설비')) ||
      busy.value ||
      source !== document.value ||
      target !== selected.value
    )
      return { commandStatus: 'cancelled', changed: false, message: '설비를 삭제하지 않았습니다.' }
    remove()
    return { commandStatus: 'completed', changed: true, message: '선택한 설비를 삭제했습니다.' }
  }
  /** 선택한 설비와 연결 정보 제거 */
  const remove = () => {
    if (!selectedId.value) return
    commitPlacements(document.value.instances.filter((i) => i.id !== selectedId.value))
    selectedId.value = null
  }

  /**
   * 새 식별자로 배치를 복제하고 복제 옵션에 따라 포트 소속과 이름 및 선택 갱신
   * @param source 복제할 원본 시설물
   * @param position 복제물의 목표 배치 좌표
   * @param detachPort 요청 좌표에 독립 배치할 때 사용할 포트 분리 옵션
   */
  const insertCopy = (
    source: FacilityInstance,
    position: FacilityInstance['position'],
    detachPort = false,
  ) => {
    const copy = {
      ...structuredClone(source),
      id: crypto.randomUUID(),
      name: detachPort ? source.name : `${source.name.slice(0, 297)} 복사`,
      position,
    }
    if (detachPort) {
      delete copy.portId
      delete copy.portOffset
    } else if (copy.portOffset) {
      copy.portOffset.x += position.x - source.position.x
    }
    commitPlacements([...document.value.instances, copy])
    if (!detachPort) selectedId.value = copy.id
  }

  /**
   * 선택 시설을 기본 간격이나 직접 지정한 위치에 복제
   * @param detachedPosition 포트에서 분리해 배치할 때 지정하는 목표 좌표
   */
  const duplicate = (detachedPosition?: FacilityInstance['position']) => {
    const source = selected.value
    if (!source) return
    insertCopy(
      source,
      detachedPosition ?? { ...source.position, x: source.position.x + 1000 },
      detachedPosition !== undefined,
    )
  }

  /**
   * 선택한 바닥 또는 설비와 부착된 개구부를 복사하고 연속 붙여넣기 간격 계산
   *
   * @param ports 포트에 연결된 배치의 실제 좌표를 확인할 현재 포트 목록
   * @returns 선택한 객체의 배치 정보를 복사했는지 여부
   */
  const copySelection = (ports: FacilityPort[]) => {
    if (busy.value) return false
    const floor = selectedFloor.value
    if (floor) {
      const { left, right } = floorBounds(floor.points)
      const gap = copyGap(right - left)
      copied = { kind: 'floor', area: structuredClone(floor), offsetX: gap, gap }
      message.value = `${floor.name} 복사 완료`
      return true
    }
    if (!selectedIds.value.length) return false
    const ids = new Set(selectedIds.value)

    // 선택된 벽의 개구부를 그대로 복제할 수 있도록 연결된 모델을 복사 대상에 포함
    for (const instance of document.value.instances) {
      if (!ids.has(instance.id)) continue
      for (const opening of instance.wallDoors ?? []) {
        if (opening.modelId) ids.add(opening.modelId)
      }
    }

    // 모델의 경계를 캐시하여 복사본과 원본이 겹치지 않는 배치 간격 계산
    const models = new Map(document.value.assets.map((model) => [model.id, model]))
    const boundsByModel = new Map<string, ReturnType<typeof facilityModelBounds>>()
    let left = Infinity
    let right = -Infinity
    const instances = document.value.instances
      .filter(({ id }) => ids.has(id))
      .map((source) => {
        const instance = structuredClone(resolveFacilityInstance(source, ports))
        delete instance.portId
        delete instance.portOffset
        delete instance.nodeId
        delete instance.carrierRotation
        const bounds =
          boundsByModel.get(instance.assetId) ?? facilityModelBounds(models.get(instance.assetId)!)
        boundsByModel.set(instance.assetId, bounds)
        if (bounds.isEmpty()) {
          left = Math.min(left, instance.position.x)
          right = Math.max(right, instance.position.x)
          return instance
        }

        const angle = (instance.rotation * Math.PI) / 180
        const x = Math.cos(angle) * (instance.scale?.x ?? 1)
        const y = Math.sin(angle) * (instance.scale?.y ?? 1)
        const center =
          instance.position.x +
          ((bounds.min.x + bounds.max.x) * x - (bounds.min.y + bounds.max.y) * y) / 2
        const halfWidth =
          (Math.abs(x) * (bounds.max.x - bounds.min.x) +
            Math.abs(y) * (bounds.max.y - bounds.min.y)) /
          2
        left = Math.min(left, center - halfWidth)
        right = Math.max(right, center + halfWidth)
        return instance
      })
    if (!instances.length) return false

    const gap = copyGap(right - left)
    copied = { kind: 'instances', instances, gap, offsetX: gap }
    message.value =
      instances.length === 1
        ? `${instances[0].name} 복사 완료`
        : `객체 ${instances.length}개 복사 완료`
    return true
  }

  /**
   * 상대 위치와 복사본 간 부착을 유지하고 선택한 객체를 한 번에 붙여넣기
   *
   * @returns 현재 문서에 복사본을 배치했는지 여부
   * @throws 복사본에서 참조하는 모델이 현재 라이브러리에 없는 경우의 오류
   */
  const pasteSelection = () => {
    const clipboard = copied
    if (!clipboard || busy.value) return false
    if (clipboard.kind === 'floor') {
      const source = clipboard.area
      const duplicate: FloorArea = {
        ...source,
        id: crypto.randomUUID(),
        name: `${source.name.slice(0, 297)} 복사`,
        points: source.points.map(({ x, y }) => ({ x: x + clipboard.offsetX, y })),
      }
      commit((doc) => {
        doc.floors = [...(doc.floors ?? []), duplicate]
      })
      selectedId.value = null
      selectedFloorId.value = duplicate.id
      copied = { ...clipboard, offsetX: clipboard.offsetX + clipboard.gap }
      message.value = `${duplicate.name} 배치 완료`
      return true
    }
    const models = new Set(document.value.assets.map(({ id }) => id))
    if (clipboard.instances.some(({ assetId }) => !models.has(assetId)))
      throw new Error('복사한 시설의 모델이 현재 라이브러리에 없습니다.')

    // 원본과 독립된 식별자를 먼저 배정하여 벽·부착물 연결을 복사본끼리 재구성
    const ids = new Map(clipboard.instances.map(({ id }) => [id, crypto.randomUUID()]))
    const instances = clipboard.instances.map((source) => ({
      ...source,
      id: ids.get(source.id)!,
      name: `${source.name.slice(0, 297)} 복사`,
      position: { ...source.position, x: source.position.x + clipboard.offsetX },
      attachedTo: source.attachedTo ? ids.get(source.attachedTo) : undefined,
      wallDoors: source.wallDoors?.map((opening) => ({
        ...opening,
        id: crypto.randomUUID(),
        modelId: opening.modelId ? ids.get(opening.modelId) : undefined,
      })),
    }))
    commitPlacements([...document.value.instances, ...instances])
    selectedIds.value = instances.map(({ id }) => id)
    copied = { ...clipboard, offsetX: clipboard.offsetX + clipboard.gap }
    message.value = `복사한 시설 ${instances.length}개를 배치했습니다.`
    return true
  }

  /**
   * 선택한 모델의 존재 여부와 배치 참조를 검증한 뒤 한 번의 편집 이력으로 제거
   * @param ids 제거할 라이브러리 모델 식별자 목록
   * @throws 모델을 찾을 수 없거나 시설 배치에서 참조 중인 경우
   */
  const removeAssets = (ids: string[]) => {
    const removing = new Set(ids)
    if (!removing.size) return
    const remaining = document.value.assets.filter((asset) => !removing.has(asset.id))
    if (document.value.assets.length - remaining.length !== removing.size)
      throw new Error('모델을 찾지 못했습니다.')
    if (document.value.instances.some((instance) => removing.has(instance.assetId)))
      throw new Error('배치된 모델은 배치를 먼저 정리해야 합니다.')
    publish({ ...document.value, assets: remaining })
    if (selectedAssetId.value && removing.has(selectedAssetId.value)) selectedAssetId.value = null
  }

  /** 단일 모델 삭제 명령을 일괄 삭제와 동일한 검증 및 이력으로 처리 */
  const removeAsset = (id: string) => removeAssets([id])

  /**
   * 기존 배치 문서를 현재 기준 지도의 식별 정보에 연결하는 맵 참조 갱신
   *
   * @param mapRef 기준 지도 파일명과 노드 좌표 식별값
   */
  const bindMap = (mapRef: FacilityDocument['mapRef']) => {
    commit((doc) => {
      doc.mapRef = mapRef
    })
  }

  /**
   * 이전 문서를 복원하고 현재 문서를 다시 실행 목록으로 옮기는 실행 취소
   */
  const undo = () => {
    const doc = past.value.at(-1)
    if (!doc) return
    future.value = [...future.value, document.value]
    document.value = doc
    past.value = past.value.slice(0, -1)
    selectedId.value = null
    if (!selectedFloor.value) selectedFloorId.value = ''
  }

  /**
   * 다시 실행 문서를 복원하고 현재 문서를 이전 이력으로 옮기는 다시 실행
   */
  const redo = () => {
    const doc = future.value.at(-1)
    if (!doc) return
    past.value = [...past.value, document.value]
    document.value = doc
    future.value = future.value.slice(0, -1)
    selectedId.value = null
    if (!selectedFloor.value) selectedFloorId.value = ''
  }

  /**
   * 파일 내용의 형식을 검증한 뒤 문서와 저장 기준을 교체하는 파일 불러오기
   *
   * @param content 파일에서 읽은 원본 문자열
   * @param name 파일 또는 모델을 구분하는 표시 이름
   */
  const loadDocument = (doc: FacilityDocument, name: string) => {
    doc.assets = doc.assets.map(fillLegacyStainlessPipe)
    copied = undefined
    hiddenLevels.value = []
    lockedLevels.value = []
    selectedFloorId.value = ''
    document.value = doc
    saved.value = doc
    filename.value = name
    past.value = []
    future.value = []
    selectedId.value = null
    selectedAssetId.value = doc.assets[0]?.id ?? null
  }

  /** 프로젝트 변경에 따른 삼차원 문서와 선택 및 편집 이력 초기화 */
  const resetForProject = () => {
    loadDocument(emptyFacilityDocument(), 'Untitled.map3d.json')
    message.value = ''
  }

  /**
   * 저장하지 않은 설계의 폐기를 확인한 뒤 기준 맵에 연결된 빈 설계를 만드는 문서 초기화
   *
   * @param mapRef 기준 지도 파일명과 노드 좌표 식별값
   */
  const newScene = async (mapRef: FacilityDocument['mapRef']) => {
    const source = document.value
    if (
      busy.value ||
      (dirty.value &&
        !(await confirmAction({
          title: '새 3D 설계',
          message: '새 설계를 만들면 저장하지 않은 3D 변경사항이 사라집니다.',
          action: '새로 만들기',
          danger: true,
        }))) ||
      source !== document.value ||
      busy.value
    )
      return
    const next = emptyFacilityDocument()
    next.mapRef = mapRef
    loadDocument(next, 'Untitled.map3d.json')
    message.value = '새 3D 설계를 만들었습니다. 기준 2D 맵은 유지됩니다.'
  }

  const { open, openFolder, save, exportRuntime, importModels } = useFacilityFiles({
    document,
    saved,
    filename,
    message,
    busy,
    dirty,
    selectedAssetId,
    loadDocument,
    commit,
  })

  /** 지정한 모델의 교체와 여러 모델의 추가를 묶는 단일 편집 이력 구성 */
  const addAssets = (
    assets: FacilityAsset[],
    mapRef: FacilityDocument['mapRef'],
    replaceIds: string[] = [],
  ) => {
    commit((doc) => {
      if (!doc.mapRef.geometryKey) doc.mapRef = mapRef
      for (const asset of assets) {
        const old = doc.assets.find((item) => item.id === asset.id)
        if (old && replaceIds.includes(asset.id)) {
          doc.assets[doc.assets.indexOf(old)] = asset
          continue
        }
        if (old && JSON.stringify(old) !== JSON.stringify(asset))
          throw new Error(`같은 ID의 다른 모델이 있습니다: ${asset.name}`)
        if (!old) doc.assets.push(asset)
      }
    })
    selectedAssetId.value = assets[0]?.id ?? null
  }

  /** 기존 사용자 배치를 유지하며 중복 식별자를 제외하는 랙 일괄 배치 */
  const addPlacements = (
    asset: FacilityAsset,
    instances: FacilityInstance[],
    mapRef: FacilityDocument['mapRef'],
  ) => {
    commit((doc) => {
      if (!doc.mapRef.geometryKey) doc.mapRef = mapRef
      if (!doc.assets.some((item) => item.id === asset.id)) doc.assets.push(asset)
      const ids = new Set(doc.instances.map((instance) => instance.id))
      for (const instance of instances)
        if (!ids.has(instance.id)) {
          doc.instances.push(instance)
          ids.add(instance.id)
        }
    })
    selectedAssetId.value = asset.id
  }

  /** 현재 설비 문서와 저장 기준 및 편집 이력의 스냅샷 생성 */
  const captureSession = () => ({
    lockedLevels: [...lockedLevels.value],
    hiddenLevels: [...hiddenLevels.value],
    copied,
    document: document.value,
    saved: saved.value,
    selectedIds: [...selectedIds.value],
    selectedFloorId: selectedFloorId.value,
    selectedAssetId: selectedAssetId.value,
    filename: filename.value,
    message: message.value,
    past: past.value,
    future: future.value,
  })
  /**
   * 도면 맵 교체 실행 취소에 대응하여 설비 문서와 저장 기준을 복원하는 세션 적용
   * @param snapshot 이전 설비 편집 세션
   */
  const restoreSession = (snapshot: ReturnType<typeof captureSession>) => {
    copied = snapshot.copied
    lockedLevels.value = snapshot.lockedLevels
    hiddenLevels.value = snapshot.hiddenLevels
    document.value = snapshot.document
    saved.value = snapshot.saved
    selectedIds.value = snapshot.selectedIds
    selectedFloorId.value = snapshot.selectedFloorId
    selectedAssetId.value = snapshot.selectedAssetId
    filename.value = snapshot.filename
    message.value = snapshot.message
    past.value = snapshot.past
    future.value = snapshot.future
  }

  // 설비와 바닥의 단일 편집 대상 유지
  watch(
    selectedIds,
    (ids) => {
      if (ids.length) selectedFloorId.value = ''
    },
    { flush: 'sync' },
  )
  return {
    lockedLevels,
    hiddenLevels,
    levels,
    levelOf,
    toggleLevel,
    frozenSelection,
    isFrozen,
    commit,
    setFloorMarkings,
    document,
    captureSession,
    restoreSession,
    selectedId,
    selectedIds,
    selectedFloorId,
    selectedFloor,
    selectedAssetId,
    selected,
    asset,
    dirty,
    filename,
    message,
    busy,
    past,
    future,
    setAsset,
    place,
    placeInstances,
    updateInstance,
    updateLights,
    attachInstances,
    placeWallOpening,
    createMountedWallOpening,
    applyPlacementPose,
    removeAsset,
    removeAssets,
    moveSelectionXY,
    resizeSelection,
    remove,
    requestRemoval,
    duplicate,
    copySelection,
    pasteSelection,
    bindMap,
    undo,
    redo,
    loadDocument,
    /** 기존 입력 진입점의 설계 문서 검증과 적재 */
    load: (content: string, name: string) =>
      loadDocument(parseFacilitySceneFile({ content, name }), name),
    newScene,
    resetForProject,
    open,
    openFolder,
    save,
    exportRuntime,
    importModels,
    addAssets,
    addPlacements,
  }
})
