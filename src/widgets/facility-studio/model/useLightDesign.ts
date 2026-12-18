/**
 * 파일명: useLightDesign.ts
 * 설명: 조명 반복 배치와 개별 및 다중 광원의 편집 상태 관리
 * 작성자: 이희원
 * 작성일자: 2026-12-17
 */
import { computed, reactive, ref, watch, type Ref } from 'vue'
import {
  resolveFacilityInstance,
  facilityLight,
  type FacilityInstance,
  type FloorPoint,
} from '@bem/map3d'
import { facilityModelBounds } from '@/entities/facility/facilityDimensions.ts'
import {
  createCeilingFrame,
  ceilingAttachmentPosition,
} from '@/entities/facility/model/buildingProjection.ts'
import type {
  FacilityAttempt,
  FacilityEditor,
  FacilityMapEditor,
  FacilityReference,
  FacilityScene,
  FacilityTool,
} from './facilityWorkspaceTypes.ts'
import type { useFacilitySelection } from './useFacilitySelection.ts'
import {
  gridPoints,
  pathPoints,
  lightLimit,
  type Layout,
  type Options,
} from '@/entities/facility/model/lightLayout.ts'

type Settings = NonNullable<FacilityInstance['light']>
type DesignContext = {
  studio: FacilityEditor
  map: FacilityMapEditor
  selection: ReturnType<typeof useFacilitySelection>
  tool: Ref<FacilityTool>
  scene: Ref<FacilityScene | undefined>
  reference: Ref<FacilityReference>
  attempt: FacilityAttempt
  fitTop: () => void
  showScene: Ref<boolean>
  sitePreview: Ref<boolean>
  catalogOpen: Ref<boolean>
}

/** 일괄 배치와 조사 방향 변경을 기존 문서 트랜잭션에 연결 */
export const useLightDesign = ({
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
}: DesignContext) => {
  // 확정 전 입력과 미리보기에 공유하는 배치 조건
  const mode = ref<Layout>('single')
  const points = ref<FloorPoint[]>([])
  const options = reactive<Options>({
    rows: 4,
    columns: 6,
    inset: 1000,
    spacing: 3000,
    height: 3500,
  })
  const shadows = ref(true)
  const ceilingId = ref('')

  // 혼합 선택 시 조명 외의 객체로 편집 범위가 확대되지 않도록 전체 선택 검사
  const selected = computed(() =>
    studio.document.instances.filter((item) => selection.selectedIds.value.has(item.id)),
  )
  const editable = computed(
    () => !studio.busy && !sitePreview.value && !map.readOnly && map.document.units === 'mm',
  )
  const lamps = computed(() => studio.document.assets.filter((asset) => facilityLight(asset)))
  const selectedLights = computed(() =>
    selected.value.length > 0 &&
    selected.value.every((item) => {
      const asset = selection.assetById.value.get(item.assetId)
      return asset && facilityLight(asset)
    })
      ? selected.value
      : [],
  )
  // 벽이나 천장 선택 이후에도 현재 문서에 남아 있는 마지막 조명 유지
  const lampId = ref('')
  const currentLamp = computed(() =>
    studio.asset && facilityLight(studio.asset) ? studio.asset : undefined,
  )
  const active = computed(
    () => currentLamp.value ?? lamps.value.find((asset) => asset.id === lampId.value),
  )
  // 같은 이름의 천장도 지도상 위치로 구분 가능한 배치 대상 목록
  const ceilings = computed(() =>
    selection.ceilingTargets.value.map(({ instance }) => {
      const { position } = resolveFacilityInstance(instance, map.document.ports)
      return {
        value: instance.id,
        title: instance.name + ' · X ' + Math.round(position.x) + ' Y ' + Math.round(position.y),
      }
    }),
  )
  const frame = computed(() => {
    const target = selection.ceilingTargets.value.find((t) => t.instance.id === ceilingId.value)
    return target && createCeilingFrame(target, map.document.ports)
  })
  const start = computed(() => points.value.at(-1))
  const canDraw = computed(() => editable.value && showScene.value)

  /** 메타 데이터가 있는 조명만 단일 또는 반복 배치로 전환 */
  const begin = (layout: Layout) => {
    if (!canDraw.value || (layout === 'aim' ? !selectedLights.value.length : !active.value)) return
    points.value = []
    mode.value = layout
    catalogOpen.value = false
    tool.value = 'lighting'
    if (layout !== 'aim') fitTop()
  }

  /** 동일한 점 계산을 치수 미리보기와 확정에 사용 */
  const positions = (end?: FloorPoint, origin?: FloorPoint) => {
    const path = origin && end ? [origin, end] : end ? [...points.value, end] : points.value
    if (mode.value === 'grid') return gridPoints(path[0], path[1], options)
    if (mode.value === 'single' || mode.value === 'aim') return path
    return pathPoints(path, options.spacing)
  }

  /** 설계한 광원 전체를 한 번에 추가하고 선택 */
  const place = (targets: FloorPoint[], ceiling?: NonNullable<typeof frame.value>) => {
    const asset = active.value
    if (!editable.value || !asset) throw Error('실측 지도와 조명 모델을 확인하세요.')
    const bounds = facilityModelBounds(asset)
    if (!ceiling && (!Number.isFinite(options.height) || options.height < bounds.max.z))
      throw Error('설치 높이를 모델 높이 이상으로 입력하세요.')
    const placements = targets.map((point) => {
      if (ceiling) {
        const { x, y, z } = ceilingAttachmentPosition(ceiling, asset, point)
        return {
          x,
          y,
          transform: { z, rotation: ceiling.instance.rotation, attachedTo: ceiling.instance.id },
        }
      }
      return { ...point, transform: { z: options.height - bounds.max.z } }
    })
    const added = studio.placeInstances(asset, placements, reference.value)
    studio.selectedFloorId = ''
    studio.selectedIds = added.map((item) => item.id)
    studio.message = '조명 ' + added.length + '개를 배치했습니다.'
    tool.value = 'select'
    catalogOpen.value = false
  }

  /** 선택한 천장의 회전과 하단 높이를 반영해 가장자리 안쪽으로 배치 */
  const fillCeiling = () =>
    attempt(() => {
      const ceiling = frame.value
      if (!ceiling || !active.value) throw Error('천장과 조명 모델을 선택하세요.')
      const bounds = facilityModelBounds(active.value)
      const width = ceiling.width / 2
      const depth = ceiling.depth / 2
      const points = gridPoints({ x: -width, y: -depth }, { x: width, y: depth }, options)
      if (
        points.some(
          (p) =>
            Math.abs(p.x) + (bounds.max.x - bounds.min.x) / 2 > width ||
            Math.abs(p.y) + (bounds.max.y - bounds.min.y) / 2 > depth,
        )
      )
        throw Error('조명이 천장 밖으로 나갑니다. 여백을 늘리세요.')
      place(points, ceiling)
    })

  /** 조명 선택 전체에 변경한 항목만 반영 */
  const update = (getPatch: (item: FacilityInstance) => Settings) => {
    if (!editable.value || !selectedLights.value.length) throw Error('편집할 조명만 선택하세요.')
    const changed = studio.updateLights(
      new Map(selectedLights.value.map((item) => [item.id, getPatch(item)])),
    )
    studio.message = changed ? '선택 조명 설정을 반영했습니다.' : '변경된 조명 설정이 없습니다.'
  }

  /** 모델 원점이 아닌 실제 광원의 중심과 회전에서 바닥 목표점으로 조사 */
  const aim = (target: FloorPoint) => {
    update((item) => {
      const origin = scene.value?.lightOrigin(item.id)
      if (!origin || origin.z <= 0) throw Error('광원이 바닥보다 높아야 합니다.')
      const dx = target.x - origin.x
      const dy = target.y - origin.y
      const direction = ((Math.atan2(dy, dx) * 180) / Math.PI - item.rotation) % 360
      return {
        direction: (direction + 360) % 360,
        tilt: (Math.atan2(Math.hypot(dx, dy), origin.z) * 180) / Math.PI,
      }
    })
    tool.value = 'select'
  }

  /** 활성 배치 방식에 따라 기준점 누적 또는 확정 */
  const append = (point: FloorPoint) => {
    if (mode.value === 'aim') return aim(point)
    if (mode.value === 'path' || (!start.value && mode.value !== 'single')) {
      if (points.value.length >= lightLimit) throw Error('경로의 점이 너무 많습니다.')
      if (!start.value || Math.hypot(start.value.x - point.x, start.value.y - point.y) > 0.01)
        points.value.push(point)
      return
    }
    place(positions(point))
  }

  /** 영역 드래그 실패 시 미완성 시작점 저장 방지 */
  const fillArea = (a: FloorPoint, b: FloorPoint) => attempt(() => place(positions(b, a)))

  /** 경로의 마지막으로 클릭한 점까지 확정 */
  const finish = () =>
    attempt(() => {
      if (tool.value === 'lighting' && mode.value === 'path' && points.value.length >= 2)
        place(positions())
    })
  // 직접 선택한 천장을 우선 사용하고 삭제한 천장 식별자 해제
  watch(
    [ceilings, () => studio.selectedId],
    ([items, id]) => {
      if (id && items.some((item) => item.value === id)) ceilingId.value = id
      else if (!items.some((item) => item.value === ceilingId.value)) ceilingId.value = ''
    },
    { immediate: true },
  )
  watch(
    currentLamp,
    (value) => {
      if (value) lampId.value = value.id
    },
    { immediate: true, flush: 'sync' },
  )
  watch(tool, () => {
    points.value = []
  })
  watch(
    () => studio.document,
    () => {
      if (tool.value === 'lighting') tool.value = 'select'
    },
    { flush: 'sync' },
  )
  watch(shadows, (value) => scene.value?.setShadows(value))
  watch([mode, options, points], () => scene.value?.refreshHandles(), { deep: true })

  return {
    mode,
    options,
    shadows,
    points,
    start,
    selectedLights,
    active,
    editable,
    canDraw,
    lamps,
    ceilingId,
    ceilings,
    frame,
    positions,
    fillArea,
    append,
    begin,
    fillCeiling,
    finish,
    apply: (patch: Settings) => attempt(() => update(() => patch)),
  }
}
