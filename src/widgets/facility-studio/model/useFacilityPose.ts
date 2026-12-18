/**
 * 파일명: useFacilityPose.ts
 * 설명: 설비 위치 및 자세 입력 동기화
 * 작성자: hwlee
 * 작성일자: 2026-12-02
 */
import { computed, reactive, ref, watch, type Ref } from 'vue'
import {
  defaultFacilityLightAngles,
  facilityCutawayRole,
  facilityLight,
  facilityScaleLimits,
  parseFacilityLightAngles,
  resolveFacilityInstance,
  resolveFacilityLightAngles,
  wallDoorLimits,
  wallLocalPoint,
  wallMountFrame,
  wallWorldPoint,
  type FacilityAsset,
  type FacilityCutawayRole,
  type FacilityInstance,
  type Point3,
} from '@bem/map3d'
import { facilityModelSize } from '@/entities/facility/facilityDimensions.ts'
import type { useEditor } from '@/features/map-editor/model/editor.ts'
import type { useFacilityEditor } from '@/features/facility-editor/model/studio.ts'
import { displaySize } from '@/widgets/facility-studio/model/sceneExplorer.ts'
import { roundPosition } from '@/widgets/facility-studio/lib/transformSnap.ts'

export const sizeFields = [
  { axis: 'x', label: '가로' },
  { axis: 'y', label: '세로' },
  { axis: 'z', label: '높이' },
] as const
type SizeAxis = (typeof sizeFields)[number]['axis']

interface FacilityPoseContext {
  studio: ReturnType<typeof useFacilityEditor>
  map: ReturnType<typeof useEditor>
  selectedModel: Readonly<Ref<FacilityAsset | undefined>>
  attempt: (action: () => void) => boolean
  linkedOpening: () => boolean
  wallTargets: () => readonly { instance: FacilityInstance; asset: FacilityAsset }[]
  reportError: (message: string) => void
}

/** 인스펙터 입력과 뷰포트의 변형 미리보기를 하나의 편집 초안으로 동기화 */
export const useFacilityPose = ({
  studio,
  map,
  selectedModel,
  attempt,
  linkedOpening,
  wallTargets,
  reportError,
}: FacilityPoseContext) => {
  const doorLimits = computed(() => wallDoorLimits(studio.selected?.wallDoors ?? []))
  const baseSize = computed(() => selectedModel.value && facilityModelSize(selectedModel.value))
  const wallPart = computed(() => selectedModel.value?.parts.find((part) => part.wall))
  const wallTransparencyDraft = ref<number>()
  const mountedPositionDraft = ref<Point3>()

  // 조작 중 백분율을 우선 표시하고 저장된 불투명도를 투명도로 환산
  const wallTransparency = computed(
    () =>
      wallTransparencyDraft.value ??
      Math.round(100 * (1 - (studio.selected?.wallOpacity ?? wallPart.value?.opacity ?? 1))),
  )

  watch([() => studio.selected, wallPart], () => {
    wallTransparencyDraft.value = undefined
  })

  const pose = reactive<{
    name: string
    cutawayRole: FacilityCutawayRole | 'auto'
    attachedTo: string
    x: number
    y: number
    z: number
    rotation: number
    light: typeof defaultFacilityLightAngles
    carrierRotation: string | number
    size: Point3
    portId: string
    nodeId: string
  }>({
    name: '',
    cutawayRole: 'auto',
    attachedTo: '',
    x: 0,
    y: 0,
    z: 0,
    rotation: 0,
    light: { ...defaultFacilityLightAngles },
    carrierRotation: '',
    size: { x: 0, y: 0, z: 0 },
    portId: '',
    nodeId: '',
  })
  const posedCutawayRole = computed(() =>
    pose.cutawayRole === 'auto' ? undefined : pose.cutawayRole,
  )
  const selectedStructure = computed(
    () =>
      studio.selected &&
      facilityCutawayRole(
        { ...studio.selected, cutawayRole: posedCutawayRole.value },
        selectedModel.value,
      ),
  )
  /** 가림 처리 역할 변경 */
  const setCutawayRole = (role: string) => {
    if (role === 'auto' || role === 'wall' || role === 'ceiling' || role === 'independent')
      pose.cutawayRole = role
  }

  /** 확정 배치와 드래그 미리보기의 위치 및 실측 치수를 같은 입력 필드에 동기화 */
  const syncPose = (instance?: FacilityInstance) => {
    mountedPositionDraft.value = undefined
    const size = baseSize.value
    const asset = instance && studio.document.assets.find(({ id }) => id === instance.assetId)
    const light = asset && facilityLight(asset)
    if (instance)
      attempt(() =>
        Object.assign(pose, {
          name: instance.name,
          cutawayRole: instance.cutawayRole ?? 'auto',
          attachedTo: instance.attachedTo ?? '',
          ...roundPosition(resolveFacilityInstance(instance, map.document.ports).position),
          rotation: instance.rotation,
          light: light
            ? resolveFacilityLightAngles(light, instance.light)
            : { ...defaultFacilityLightAngles },
          carrierRotation: instance.carrierRotation ?? '',
          size: roundPosition({
            x: (size?.x ?? 0) * (instance.scale?.x ?? 1),
            y: (size?.y ?? 0) * (instance.scale?.y ?? 1),
            z: (size?.z ?? 0) * (instance.scale?.z ?? 1),
          }),
          portId: instance.portId ?? '',
          nodeId: instance.nodeId === undefined ? '' : String(instance.nodeId),
        }),
      )
  }

  watch(
    () => [studio.selected, map.document, baseSize.value] as const,
    ([instance]) => syncPose(instance),
    { immediate: true },
  )

  /** 입력한 배치 치수를 기존 파일 형식에서 사용하는 축별 배율로 환산 */
  const scaleFromSize = () => {
    const size = baseSize.value
    if (!size || sizeFields.some(({ axis }) => size[axis] <= 0))
      throw new Error('모델의 기준 치수를 확인하세요.')
    const { minimum, maximum } = facilityScaleLimits(selectedModel.value?.glb?.size)
    const scale = { x: 1, y: 1, z: 1 }
    for (const { axis, label } of sizeFields) {
      const value = Number(pose.size[axis])
      const current = studio.selected?.scale?.[axis] ?? 1
      const ratio = value === Math.round(size[axis] * current) ? current : value / size[axis]
      const doorMinimum = minimumDoorSize(axis)
      if (doorMinimum > 0 && ratio * size[axis] < doorMinimum - 0.000001)
        throw new Error(
          `부착한 문과 창문을 유지하려면 벽 ${label} 치수를 ${doorMinimum} mm 이상으로 설정하세요.`,
        )
      const min = minimum[axis]
      const max = maximum[axis]
      if (!Number.isFinite(ratio) || ratio < min * (1 - 1e-10) || ratio > max * (1 + 1e-10))
        throw new Error(
          `${label}는 ${displaySize(size[axis] * min)}~${displaySize(size[axis] * max)} mm로 입력하세요.`,
        )
      scale[axis] = Math.max(min, Math.min(max, ratio))
    }
    return scale
  }

  /** 정수로 표시한 기존 위치는 관련 없는 속성의 편집에서 원본 좌표 보존 */
  const positionFromDraft = (instance: FacilityInstance) => {
    const current =
      mountedPositionDraft.value ?? resolveFacilityInstance(instance, map.document.ports).position
    const position = { x: Number(pose.x), y: Number(pose.y), z: Number(pose.z) }
    for (const { axis } of sizeFields) {
      if (position[axis] === Math.round(current[axis])) position[axis] = current[axis]
    }
    return position
  }

  /** 부착한 문의 위치와 크기를 유지하는 데 필요한 벽의 축별 최소 치수 */
  const minimumDoorSize = (axis: SizeAxis) =>
    axis === 'x' ? doorLimits.value.width : axis === 'z' ? doorLimits.value.height : 0

  /** 드래그 중 투명도 백분율과 트랙 표시만 즉시 갱신 */
  const previewWallTransparency = (event: Event) => {
    if (event.target instanceof HTMLInputElement)
      wallTransparencyDraft.value = event.target.valueAsNumber
  }

  /** 투명도를 저장 형식의 불투명도로 환산하고 조작 완료 시 한 번만 기록 */
  const setWallTransparency = (event: Event) => {
    const instance = studio.selected
    if (!instance || !wallPart.value || !(event.target instanceof HTMLInputElement)) return
    const opacity = (100 - event.target.valueAsNumber) / 100
    attempt(() => studio.updateInstance(instance.id, { wallOpacity: opacity }))
    wallTransparencyDraft.value = undefined
  }

  /** 각도를 수정하지 않은 배치는 모델 기본값 상속 상태를 유지하는 조명 속성 반환 */
  const placementLightPatch = () => {
    const light = selectedLight.value
    if (!light) return
    const angles = parseFacilityLightAngles(pose.light)
    const current = resolveFacilityLightAngles(light, studio.selected?.light)
    return Object.entries(current).every(
      ([key, value]) => angles[key as keyof typeof angles] === value,
    )
      ? studio.selected?.light
      : { ...studio.selected?.light, ...angles }
  }

  /** 선택 객체의 편집 초안과 변경된 조명 각도를 기존 배치 저장 경로에 적용 */
  const applyPose = () => {
    if (!studio.selected) return
    attempt(() => {
      if (linkedOpening()) {
        studio.updateInstance(studio.selectedId!, {
          name: pose.name,
          ...(selectedLight.value ? { light: placementLightPatch() } : {}),
        })
        return
      }
      if (pose.nodeId !== '' && !map.document.nodes.some((n) => n.id === Number(pose.nodeId)))
        throw new Error('기준 맵에 연결 Node ID가 없습니다.')
      if (pose.portId && !map.document.ports.some((p) => p.id === pose.portId))
        throw new Error('기준 맵에 연결 Port ID가 없습니다.')
      studio.applyPlacementPose(
        studio.selectedId!,
        {
          name: pose.name,
          cutawayRole: posedCutawayRole.value,
          attachedTo: selectedStructure.value ? undefined : pose.attachedTo || undefined,
          position: positionFromDraft(studio.selected!),
          rotation: Number(pose.rotation),
          ...(selectedLight.value ? { light: placementLightPatch() } : {}),
          carrierRotation: pose.carrierRotation === '' ? undefined : Number(pose.carrierRotation),
          scale: scaleFromSize(),
          portId: pose.portId || undefined,
          nodeId: pose.nodeId === '' ? undefined : Number(pose.nodeId),
        },
        map.document.ports,
      )
    })
  }

  /**
   * 선택한 노드 또는 포트의 중심 좌표로 설비 배치를 맞추는 기준 위치 정렬
   *
   * @param kind 랙과 선반 및 조합 설비를 구분하는 설계 종류
   */
  const align = (kind: 'node' | 'port') => {
    const point =
      kind === 'node'
        ? map.document.nodes.find((n) => n.id === Number(pose.nodeId))
        : map.document.ports.find((p) => p.id === pose.portId)
    if (!point) {
      reportError('연결할 노드 또는 포트를 찾을 수 없습니다.')
      return
    }
    pose.x = point.x
    pose.y = point.y
    applyPose()
  }

  // 선택 모델이 부착된 벽의 편집 좌표계 조회
  const selectedMountFrame = computed(() => {
    const target = wallTargets().find(({ instance }) => instance.id === studio.selected?.attachedTo)
    return (
      target &&
      wallMountFrame(resolveFacilityInstance(target.instance, map.document.ports), target.asset)
    )
  })

  const mountedOffset = computed(() => {
    const frame = selectedMountFrame.value
    if (!frame) return
    if (!studio.selected) return
    const local = wallLocalPoint(frame.instance, positionFromDraft(studio.selected))
    return { x: Math.round(local.x - frame.center.x), z: Math.round(local.z - frame.center.z) }
  })

  /** 부착면까지의 거리를 유지하면서 벽 기준 위치와 높이 변경 */
  const setMountedOffset = (axis: 'x' | 'z', value: string) => {
    const frame = selectedMountFrame.value

    if (!frame || !studio.selected || !value.trim() || !Number.isFinite(Number(value))) return

    const local = wallLocalPoint(frame.instance, positionFromDraft(studio.selected))
    local[axis] = frame.center[axis] + Math.round(Number(value))
    const position = wallWorldPoint(frame.instance, local)
    mountedPositionDraft.value = position
    Object.assign(pose, roundPosition(position))
  }

  const selectedLight = computed(() => selectedModel.value && facilityLight(selectedModel.value))

  return {
    pose,
    syncPose,
    applyPose,
    selectedLight,
    selectedStructure,
    baseSize,
    doorLimits,
    wallPart,
    wallTransparency,
    mountedOffset,
    setMountedOffset,
    setCutawayRole,
    align,
    previewWallTransparency,
    setWallTransparency,
  }
}
