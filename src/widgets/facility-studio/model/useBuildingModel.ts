/**
 * 파일명: useBuildingModel.ts
 * 설명: 건물 작업면 선택과 스케치 및 형상 확정 관리
 * 작성자: 이희원
 * 작성일자: 2026-12-17
 */
import { computed, ref, shallowRef, reactive, watch, onBeforeUnmount, type Ref } from 'vue'
import { Vector2, Vector3 } from 'three'
import { radialSurface } from '@/entities/facility/lib/buildingRadius.ts'
import { openingFeature, openingFace } from '@/entities/facility/lib/buildingOpening.ts'
import type { BuildingSolid, FacilityInstance, Point3 } from '@bem/map3d'
import {
  profilePoints,
  resizeExtrusion,
  projectSketch,
  workPlane,
  type ProfileTool,
  type WorkPlane,
} from '@/entities/facility/lib/buildingSketch.ts'
import {
  saveSolid,
  arraySolid,
  solidDefaults,
} from '@/features/facility-editor/model/buildingEdit.ts'
import { confirmAction, userMessage } from '@/shared/lib/feedback.ts'
import { outline, placementPlane, profileSelection } from '../lib/buildingProjection.ts'
import type { BuildingInput, BuildingPick, PickMode } from '../lib/buildingPick.ts'
import type {
  FacilityEditor,
  FacilityMapEditor,
  FacilityReference,
  FacilityScene,
  FacilityTool,
} from './facilityWorkspaceTypes.ts'

export type ModelMode =
  ProfileTool | 'opening' | 'pick' | 'pull' | 'offset' | 'move' | 'rotate' | 'array'
type Context = {
  studio: FacilityEditor
  map: FacilityMapEditor
  scene: Ref<FacilityScene | undefined>
  reference: Ref<FacilityReference>
  tool: Ref<FacilityTool>
  snapStep: Ref<number>
  error: Ref<string>
  visible: () => boolean
  prepare: () => void
}

const up = new Vector3(0, 0, 1)
const isSketch = (mode: ModelMode): mode is ProfileTool =>
  ['line', 'rectangle', 'circle', 'polygon', 'arc'].includes(mode)

/**
 * 건물 작성 도구의 임시 상태와 문서 확정 경계 관리
 * @param context 현재 장면과 편집 권한 및 실측 기준
 * @returns 리본과 속성 패널의 공통 편집 동작
 */
export const useBuildingModel = ({
  studio,
  map,
  scene,
  reference,
  tool,
  snapStep,
  error,
  visible,
  prepare,
}: Context) => {
  const mode = ref<ModelMode>('pick')
  const pickMode = ref<PickMode>('face')
  const planeMode = ref<'auto' | 'level'>('auto')
  const operation = ref<'new' | 'add' | 'cut' | 'through'>('new')
  const busy = ref(false)
  const surface = shallowRef<BuildingPick['surface']>()
  // 클릭 또는 드래그 시작 때 확정한 연결 면과 법선 방향 거리
  const region = shallowRef<
    ReturnType<NonNullable<BuildingPick['surface']>['region']> | ReturnType<typeof openingFace>
  >()
  const shift = ref(0)
  const continuous = ref(true)
  const radial = shallowRef<ReturnType<typeof radialSurface>>()
  const status = ref('')
  const typed = ref('')
  const count = ref(0)
  const arcWall = ref(false)
  // 벽체 단면의 기준점과 수치 입력을 분리하여 치수 수정 시 선택 유지
  const opening = reactive({ width: 1000, height: 2100, sill: 0 })
  const openingIndex = ref<number>()
  const openingAnchor = shallowRef<{
    id: string
    center: { x: number; y: number }
    outward: { x: number; y: number }
  }>()
  const options = reactive({
    depth: 200,
    width: 150,
    inset: 0,
    elevation: 0,
    ...solidDefaults,
  })
  const delta = reactive({ x: 0, y: 0, z: 0, angle: 0, copies: 2 })
  const active = computed(() => tool.value === 'model')
  const drawing = computed(() => isSketch(mode.value))
  const editable = computed(
    () => !studio.busy && !studio.frozenSelection && !map.readOnly && map.document.units === 'mm',
  )
  const selected = computed(() => (studio.selected?.solid ? studio.selected : undefined))
  const profile = computed(() =>
    surface.value && selected.value ? profileSelection(selected.value, surface.value) : undefined,
  )
  const indices = computed(() => profile.value?.indices ?? [])
  // 작업면과 대상은 첫 클릭에서 고정하고 미리보기 동안 문서 변경 방지
  let frame: WorkPlane | undefined
  let points: Vector2[] = []
  let hostId: string | undefined
  let start: { x: number; y: number; hit: BuildingPick['surface']; height: number } | undefined
  let revision = 0

  /** 미확정 입력과 화면 안내선 해제 */
  const clear = () => {
    revision++
    points = []
    count.value = 0
    start = undefined
    frame = undefined
    hostId = undefined
    surface.value = undefined
    region.value = undefined
    radial.value = undefined
    openingAnchor.value = undefined
    openingIndex.value = undefined
    shift.value = 0
    typed.value = status.value = ''
    scene.value?.showSketch([])
  }
  /** 리본에 대응하는 작업면과 선택 모드 갱신 */
  const begin = (next: ModelMode) => {
    if (busy.value) return
    clear()
    prepare()
    mode.value = next
    tool.value = 'model'
    error.value = ''
    if (next === 'pick') {
      pickMode.value = 'face'
      delta.x = 0
      delta.y = 0
    }
    if (isSketch(next)) {
      operation.value = 'new'
      options.inset = 0
    }
    if (next === 'rotate') delta.angle = 0
    if (next === 'move' || next === 'array') Object.assign(delta, { x: 0, y: 0, z: 0 })
    if (next === 'pull' || next === 'offset') syncDepth()
  }
  /** 선택된 단면의 실제 값을 편집 초안으로 복원 */
  const syncDepth = () => {
    const feature = selected.value?.solid?.features[0]
    if (feature) {
      options.depth = feature.depth
      options.inset = feature.inset
    }
  }
  /** 작업 전후 문서가 달라진 비동기 결과 거부 */
  const execute = async (run: (allowed: () => boolean) => Promise<unknown>) => {
    if (busy.value || !editable.value) return
    const version = revision
    const allowed = () => editable.value && version === revision && visible()
    if (!allowed()) return
    busy.value = true
    error.value = ''
    try {
      await run(allowed)
      tool.value = 'select'
      clear()
    } catch (cause) {
      if (version === revision) error.value = userMessage(cause, '작업면과 가공 치수를 확인하세요.')
    } finally {
      busy.value = false
    }
  }
  /** 작성한 단면의 바깥 윤곽과 깊이 및 안쪽 경계 안내 */
  const preview = (path: Vector2[]) => {
    if (!frame || !isSketch(mode.value) || !path.length) return
    const profile = profilePoints(mode.value, path, options.width, arcWall.value)
    const depth =
      operation.value === 'cut' || operation.value === 'through' ? -options.depth : options.depth
    scene.value?.showSketch(outline(frame, profile, depth, options.inset))
    const p = path[path.length - 1]
    status.value = Math.round(p.x) + ' × ' + Math.round(p.y) + ' mm'
  }
  /** 첫 면에서 지정한 대상에만 새 단면 적용 */
  const finish = () =>
    execute(async (allowed) => {
      if (
        !frame ||
        !isSketch(mode.value) ||
        points.length < (mode.value === 'arc' || mode.value === 'polygon' ? 3 : 2)
      )
        throw new Error('단면을 먼저 완성하세요.')
      const target =
        operation.value === 'new'
          ? undefined
          : studio.document.instances.find((i) => i.id === hostId)
      if (operation.value !== 'new' && !target?.solid)
        throw new Error('가공할 건물 입체의 면에서 시작하세요.')
      const path = profilePoints(mode.value, points, options.width, arcWall.value)
      const cut = operation.value === 'cut' || operation.value === 'through'
      const size = studio.document.assets.find((asset) => asset.id === target?.assetId)?.glb?.size
      const depth =
        operation.value === 'through' && size
          ? Math.ceil(Math.hypot(size.x, size.y, size.z)) + 1
          : options.depth
      const { makeFeature } = await import('@/entities/facility/lib/buildingSolid.ts')
      if (!allowed() || !frame) throw new Error('작업이 취소되었습니다.')
      const feature = makeFeature(frame, path, depth, options.inset, cut, target)
      if (operation.value === 'through') feature.through = true
      const { level, role, color, finish } = options
      const solid = target?.solid ?? { level: level.trim(), role, color, finish, features: [] }
      await saveSolid(
        studio,
        reference.value,
        { ...solid, features: [...solid.features, feature] },
        target?.position ?? frame.origin,
        target,
        allowed,
      )
    })
  /** 수치와 마우스 입력의 공통 점 확정 */
  const append = (p: Vector2) => {
    if (points.length >= 256) throw new Error('단면은 256점까지 지정할 수 있습니다.')
    if (mode.value === 'polygon' && points.length > 2 && p.distanceTo(points[0]) < 0.1)
      return void finish()
    if (points.at(-1)?.distanceTo(p) === 0) return
    const needed = mode.value === 'arc' ? 3 : 2
    if (mode.value !== 'polygon' && points.length === needed) points.pop()
    points.push(p)
    count.value = points.length
    preview(points)
    if (mode.value !== 'polygon' && points.length === needed) void finish()
  }
  /** 기존 명세를 변경한 뒤 해당 배치만 다시 구성 */
  const revise = (target: FacilityInstance, solid: BuildingSolid, position = target.position) =>
    execute((allowed) =>
      saveSolid(
        studio,
        reference.value,
        solid,
        position,
        target,
        () => allowed() && studio.selected === target,
      ),
    )
  /** 원본이 남아 있고 부착물이 없는 직선 벽을 원래 단면으로 복원 */
  const restoreSketch = () =>
    execute(async (allowed) => {
      const part = studio.selected
      const source = part?.wallSource
      if (
        !part ||
        !source ||
        part.wallDoors?.length ||
        studio.document.instances.some((i) => i.attachedTo === part.id)
      )
        throw new Error('부착물과 문·창을 먼저 분리하세요.')
      const accepted = await confirmAction({
        title: '원본 스케치 복원',
        message: '현재 위치에서 벽체 전환 전의 치수와 표면 및 가공 이력을 복원할까요?',
        action: '스케치 복원',
      })
      if (!accepted) return
      return saveSolid(
        studio,
        reference.value,
        source,
        part.position,
        part,
        () => allowed() && studio.selected === part,
      )
    })

  /** 선택한 절삭과 드래그 미리보기에 공통으로 사용하는 월드 좌표 경계 반환 */
  const openingOutline = (part: FacilityInstance, feature: ReturnType<typeof openingFeature>) =>
    outline(
      placementPlane(part, feature),
      feature.points.map((p) => new Vector2().copy(p)),
      -feature.depth,
    )

  /** 치수 또는 위치를 바꾸면서 실제 절삭 범위를 화면에 투영 */
  const openingPlan = () => {
    const part = selected.value
    const anchor = openingAnchor.value
    if (!part?.solid || !anchor || part.id !== anchor.id) throw new Error('벽의 옆면을 선택하세요.')
    const spec = { ...opening, center: anchor.center, outward: anchor.outward }
    const feature = openingFeature(part.solid.features[0], spec)
    scene.value?.showSketch(openingOutline(part, feature))
    status.value = spec.width + ' × ' + spec.height + ' mm'
    return feature
  }

  /** 개구부 초안의 범위를 벗어나는 입력은 문서 변경 없이 안내 */
  const previewOpening = () => {
    if (mode.value !== 'opening' || !active.value || !openingAnchor.value) return
    try {
      openingPlan()
      error.value = ''
    } catch (cause) {
      scene.value?.showSketch([])
      status.value = ''
      error.value = userMessage(cause)
    }
  }

  /**
   * 클릭한 외벽 또는 내벽을 배치 로컬 단면으로 역투영
   * @param part 편집 대상
   * @param point 클릭 또는 드래그 시작점
   * @param normal 선택 면의 법선
   * @param free 스냅 간격 해제 여부
   * @param end 드래그 끝점
   */
  const projectOpening = (
    part: FacilityInstance,
    point: Point3,
    normal: Point3,
    free: boolean,
    end?: Point3,
  ) => {
    const size = { ...opening }
    const base = part.solid?.features[0]
    if (!base) throw new Error('개구부를 만들 건물 입체를 선택하세요.')
    const plane = placementPlane(part, base)
    if (Math.abs(plane.n.dot(normal)) > 0.001) throw new Error('벽체의 옆면을 선택하세요.')
    const d = new Vector3().copy(point).sub(plane.origin)
    const center = { x: d.dot(plane.u), y: d.dot(plane.v) }
    const outward = { x: plane.u.dot(normal), y: plane.v.dot(normal) }
    if (end) {
      const delta = new Vector3().copy(end).sub(point)
      const across = delta.dot(plane.v) * outward.x - delta.dot(plane.u) * outward.y
      const dz = delta.dot(plane.n)
      const step = free ? 1 : snapStep.value
      const snap = (value: number) => Math.round(value / step) * step
      size.width = Math.abs(snap(across))
      size.height = Math.abs(snap(dz))
      size.sill = Math.max(0, snap(d.dot(plane.n) + Math.min(0, dz)))
      // 드래그 시작점을 고정하고 스냅된 폭을 기준으로 중심 이동
      const half = snap(across) / 2
      center.x -= outward.y * half
      center.y += outward.x * half
    }
    return { size, center, outward, base }
  }

  /** 드래그 중에는 임시 명세만 계산해 화면에 실측 치수와 절삭 경계 표시 */
  const openingGuide = (
    part: FacilityInstance,
    point: Point3,
    normal: Point3,
    free: boolean,
    end?: Point3,
  ) => {
    try {
      const { size, center, outward, base } = projectOpening(part, point, normal, free, end)
      const feature = openingFeature(base, { ...size, center, outward })
      return {
        lines: openingOutline(part, feature),
        label: size.width + ' × ' + size.height + ' mm · 하단 ' + size.sill + ' mm',
      }
    } catch (cause) {
      return { lines: [], label: userMessage(cause) }
    }
  }

  /** 포인터 해제 시 입력 폼의 초안과 실제 가공 위치 동기화 */
  const locateOpening = (
    part: FacilityInstance,
    point: Point3,
    normal: Point3,
    free: boolean,
    end?: Point3,
  ) => {
    const { size, center, outward } = projectOpening(part, point, normal, free, end)
    Object.assign(opening, size)
    openingAnchor.value = { id: part.id, center, outward }
    previewOpening()
  }

  /** 저장한 절삭의 원본 부재와 위치 및 치수 복원 */
  const editOpening = (index: number) => {
    const target = selected.value
    const spec = target?.solid?.features[index]?.opening
    if (!target || !spec || busy.value || !editable.value) return
    begin('opening')
    openingIndex.value = index
    const { center, outward, ...sizes } = spec
    Object.assign(opening, sizes)
    openingAnchor.value = { id: target.id, center, outward }
    previewOpening()
  }

  /** 기존 건축 요소 명령에서 입체의 측면을 지정한 경우 작업면 편집으로 연결 */
  const startOpening = (id: string, point: Point3, normal: Point3, free: boolean, end?: Point3) => {
    const target = studio.document.instances.find((i) => i.id === id)
    if (!target?.solid || busy.value) return
    studio.selectedId = id
    if (!editable.value) throw new Error('잠금이 해제된 입체를 선택하세요.')
    begin('opening')
    openingIndex.value = undefined
    locateOpening(target, point, normal, free, end)
  }

  /** 선택한 면만 법선으로 가공하고 다른 배치와 내부 개구부 유지 */
  const applyPull = (part: FacilityInstance) =>
    execute(async (allowed) => {
      const face = region.value
      const solid = part.solid
      const distance = shift.value
      if (
        !face ||
        !solid ||
        surface.value?.id !== part.id ||
        !Number.isFinite(distance) ||
        Math.abs(distance) < 1
      )
        throw new Error('면과 이동 거리(절댓값 1 mm 이상)를 확인하세요.')
      const { moveSolidFace } = await import('@/entities/facility/lib/buildingSolid.ts')
      let features
      if ('move' in face) features = face.move(distance)
      else if (radial.value && continuous.value)
        features = [radial.value(distance), ...solid.features.slice(1)]
      else features = moveSolidFace(solid.features, face, distance, part)
      await saveSolid(
        studio,
        reference.value,
        { ...solid, features },
        part.position,
        part,
        () => allowed() && studio.selected === part,
      )
    })

  /** 배열과 이동 및 단면 편집을 각각 하나의 이력으로 확정 */
  const apply = () => {
    const target = selected.value
    const solid = target?.solid
    if (!editable.value || busy.value || !target || !solid) return
    const { x, y, z, angle, copies } = delta
    try {
      if (mode.value === 'opening') {
        const feature = openingPlan()
        const features = [...solid.features]
        features[openingIndex.value ?? features.length] = feature
        return void revise(target, { ...solid, features })
      }
      if (mode.value === 'pull' && region.value) return void applyPull(target)
      if (mode.value === 'array') arraySolid(studio, { x, y, z }, copies)
      else if (mode.value === 'move' || mode.value === 'rotate') {
        const p = target.position
        if (mode.value === 'move' ? !Math.hypot(x, y, z) : !angle)
          throw new Error('이동량 또는 회전각을 지정하세요.')
        studio.applyPlacementPose(
          target.id,
          mode.value === 'move'
            ? { position: { x: p.x + x, y: p.y + y, z: p.z + z } }
            : { rotation: target.rotation + angle },
          map.document.ports,
        )
      } else {
        const index = mode.value === 'pick' ? profile.value?.index : 0
        if (index === undefined) throw new Error('이동할 단면 요소를 먼저 선택하세요.')
        const base = solid.features[index]
        const feature = { ...base }
        if (mode.value === 'pull') feature.depth = options.depth
        else if (mode.value === 'offset') feature.inset = options.inset
        else if (indices.value.length)
          feature.points = base.points.map((p, i) =>
            indices.value.includes(i) ? { x: p.x + x, y: p.y + y } : p,
          )
        if (JSON.stringify(base) === JSON.stringify(feature))
          throw new Error('단면 치수를 변경하세요.')
        const features =
          mode.value === 'pull'
            ? resizeExtrusion(solid.features, feature.depth)
            : solid.features.map((f, i) => (i === index ? feature : f))
        return void revise(target, { ...solid, features })
      }
      error.value = ''
      tool.value = 'select'
    } catch (cause) {
      error.value = userMessage(cause)
    }
  }
  /** 드래그와 클릭이 공유하는 손잡이 좌표 계산 */
  const locate = (pick: BuildingPick, e: PointerEvent) => {
    if (!frame) return
    const snap = pick.surface?.kind === 'face' ? undefined : pick.surface?.point
    return projectSketch(
      frame,
      pick.ray,
      snap,
      e.altKey ? 1 : snapStep.value,
      e.shiftKey ? points.at(-1) : undefined,
    )
  }
  /** 외곽선 시작 시 지정 고도 또는 선택 면에 작업면 고정 */
  const firstPoint = (pick: BuildingPick, e: PointerEvent) => {
    const hit = planeMode.value === 'auto' || operation.value !== 'new' ? pick.surface : undefined
    hostId = hit?.id
    if (
      operation.value !== 'new' &&
      !studio.document.instances.some((item) => item.id === hostId && item.solid)
    )
      throw new Error('건물 입체의 면에서 시작하세요.')
    if (!hit && !Number.isFinite(options.elevation)) throw new Error('작업면의 높이를 입력하세요.')
    const base = workPlane(new Vector3(0, 0, options.elevation), up)
    if (
      operation.value === 'new' &&
      (!options.level?.trim() ||
        studio.lockedLevels.includes(options.level.trim()) ||
        studio.hiddenLevels.includes(options.level.trim()))
    )
      throw new Error('표시 중이고 잠금이 해제된 층 이름을 지정하세요.')
    const p = hit?.point ?? projectSketch(base, pick.ray, undefined, e.altKey ? 1 : snapStep.value)
    if (!p) throw new Error('작업면이 보이도록 시점을 조정하세요.')
    frame = workPlane(p instanceof Vector3 ? p : base.world(p), hit?.normal ?? up)
    append(new Vector2())
  }
  /** 선택된 모든 윤곽의 이동 전후 형상 안내 */
  const previewPull = () => {
    const face = region.value
    if (!face || !Number.isFinite(shift.value)) return
    if (selected.value && radial.value && continuous.value) {
      try {
        const base = radial.value(shift.value)
        scene.value?.showSketch(
          outline(
            placementPlane(selected.value, base),
            base.points.map((p) => new Vector2().copy(p)),
            base.depth,
            base.inset,
          ),
        )
        error.value = ''
      } catch (cause) {
        error.value = userMessage(cause)
        scene.value?.showSketch([])
      }
    } else
      scene.value?.showSketch(
        [face.path, ...face.holes].flatMap((path) => outline(face.frame, path, shift.value)),
      )
    status.value = shift.value + ' mm'
  }

  /** 드래그 시작 시 실제 표면 판정과 편집 대상 고정 */
  const pickFace = (hit: BuildingPick['surface']) => {
    region.value = undefined
    radial.value = undefined
    surface.value = undefined
    shift.value = 0
    scene.value?.showSketch([])
    const part = studio.document.instances.find((item) => item.id === hit?.id)
    if (!hit || !part?.solid) throw new Error('건물 입체의 면을 선택하세요.')
    studio.selectedId = part.id
    if (!editable.value) throw new Error('잠금이 해제된 입체를 선택하세요.')
    const [base, ...rest] = part.solid.features
    if (rest.every((feature) => feature.opening)) {
      const plane = placementPlane(part, base)
      region.value = openingFace(part.solid.features, plane, hit.point, hit.normal)
      const d = hit.point.clone().sub(plane.origin)
      if (!region.value)
        radial.value = radialSurface(
          base,
          new Vector2(d.dot(plane.u), d.dot(plane.v)),
          new Vector2(hit.normal.dot(plane.u), hit.normal.dot(plane.v)),
        )
    }
    region.value ??= hit.region()
    surface.value = hit
    previewPull()
  }

  /** 카메라 광선과 선택 면 법선의 최근접점으로 부호 있는 이동량 계산 */
  const pull = (pick: BuildingPick, event: PointerEvent) => {
    if (!start?.hit || !region.value) return
    const axis = region.value.frame.n
    const lateral = pick.ray.direction.clone().projectOnPlane(axis)
    const step = event.altKey ? 1 : snapStep.value
    const distance =
      lateral.length() < 0.15
        ? (start.y - event.clientY) * start.height
        : pick.ray
            .at(
              start.hit.point.clone().sub(pick.ray.origin).dot(lateral) / lateral.lengthSq(),
              new Vector3(),
            )
            .sub(start.hit.point)
            .dot(axis)
    shift.value = Math.round(distance / step) * step
    previewPull()
  }

  /** 선택 모드와 스케치 진행 상태에 따른 포인터 분배 */
  const point: BuildingInput['point'] = (pick, event, phase) => {
    if (!active.value || busy.value) return
    const hit = pick.surface
    try {
      if (phase === 'down') {
        error.value = ''
        start = { x: event.clientX, y: event.clientY, hit, height: pick.mmPerPixel }
        if (mode.value === 'pull') pickFace(hit)
        if (drawing.value && !frame) firstPoint(pick, event)
        return
      }
      const moved = start && Math.hypot(event.clientX - start.x, event.clientY - start.y) > 4
      if (mode.value === 'opening') {
        if (phase === 'up' && start?.hit) {
          const part = selected.value
          if (!part || part.id !== start.hit.id)
            throw new Error('현재 편집 중인 입체의 옆면을 선택하세요.')
          const { point, normal } = start.hit
          const end =
            moved && pick.ray.intersectPlane(workPlane(point, normal).plane, new Vector3())
          locateOpening(part, point, normal, event.altKey, end || undefined)
        }
        return
      }
      if (drawing.value) {
        if (!frame) return
        const p = locate(pick, event)
        if (!p) return
        if (phase === 'move') preview([...points, p])
        else if (
          start &&
          (moved || points.length > 1 || start.hit !== undefined || !p.equals(points[0]))
        )
          append(p)
        return
      }
      if (mode.value === 'pull' && (start || region.value)) {
        if (moved && region.value) {
          pull(pick, event)
          if (phase === 'up' && shift.value) apply()
        }
        return
      }
      if (phase === 'move') {
        if (hit?.edge) scene.value?.showSketch(hit.edge)
        else if (hit) {
          const span = pick.mmPerPixel * 6
          const { world } = workPlane(hit.point, hit.normal)
          scene.value?.showSketch([
            world({ x: -span, y: 0 }),
            world({ x: span, y: 0 }),
            world({ x: 0, y: -span }),
            world({ x: 0, y: span }),
          ])
        } else scene.value?.showSketch([])
        return
      }
      if (!start) return
      if (!hit) {
        error.value = '선택한 요소가 보이는 위치를 클릭하세요.'
        return
      }
      studio.selectedId = hit.id
      surface.value = hit
      if (mode.value === 'pull' || mode.value === 'offset') syncDepth()
      if (
        mode.value === 'pick' &&
        !indices.value.length &&
        (hit.kind === 'edge' || hit.kind === 'vertex')
      )
        status.value = '가공 단면에 대응하는 정점과 모서리를 선택하세요.'
      else status.value = hit.point.toArray().map(Math.round).join(', ') + ' mm'
    } catch (cause) {
      if (phase !== 'move') error.value = userMessage(cause)
    } finally {
      if (phase === 'up') start = undefined
    }
  }
  /** 실측 입력을 마지막 점 기준 상대 좌표로 변환 */
  const key: BuildingInput['key'] = (event) => {
    if (!drawing.value || !frame || event.ctrlKey || event.metaKey || busy.value) return
    if (/^[\d,.-]$/.test(event.key) && typed.value.length < 32) typed.value += event.key
    else if (event.key === 'Backspace') {
      if (typed.value) typed.value = typed.value.slice(0, -1)
      else if (points.length > 1) {
        points.pop()
        count.value = points.length
        preview(points)
      } else clear()
    } else if (event.key === 'Enter') {
      try {
        if (!typed.value) void finish()
        else {
          const values = typed.value.split(',').map(Number)
          if (values.length > 2 || !values.every(Number.isFinite) || typed.value.endsWith(','))
            throw new Error('길이 또는 X,Y 이동량을 입력하세요.')
          const [x, y = 0] = values
          typed.value = ''
          append(new Vector2(x, y).add(points[points.length - 1]))
        }
      } catch (cause) {
        error.value = userMessage(cause)
      }
    } else return
    event.preventDefault()
    event.stopPropagation()
  }
  /** 가려진 면 선택을 위해 현재 입체의 로컬 축에서 바라보는 편집 시점 설정 */
  const viewSide = (axis: 'x' | 'y' | 'z', sign: number) => {
    const part = selected.value
    const view = scene.value
    if (!part || !view) return
    const direction = new Vector3()
    direction[axis] = sign
    direction.applyAxisAngle(up, (part.rotation * Math.PI) / 180)
    view.faceView(new Vector3().copy(part.position), direction)
    view.focusSelected()
  }

  /** 카메라를 현재 선택한 면 방향으로 정렬 */
  const align = () => {
    if (surface.value) scene.value?.faceView(surface.value.point, surface.value.normal)
  }
  watch(arcWall, () => {
    options.inset = 0
    clear()
  })
  watch(opening, previewOpening)
  watch([shift, continuous], previewPull)
  watch(
    scene,
    (view) =>
      view?.setBuildingInput({
        mode: () => (drawing.value ? 'auto' : mode.value === 'pick' ? pickMode.value : 'face'),
        point,
        key,
        cancelDrag: () => {
          start = undefined
        },
      }),
    { immediate: true },
  )
  watch(
    [tool, () => studio.document, visible],
    () => {
      if (!visible() && active.value) tool.value = 'select'
      clear()
    },
    { flush: 'sync' },
  )
  watch(
    [
      operation,
      planeMode,
      () => options.elevation,
      pickMode,
      () => studio.hiddenLevels.slice(),
      () => studio.lockedLevels.slice(),
    ],
    clear,
  )
  onBeforeUnmount(clear)
  return {
    active,
    mode,
    options,
    delta,
    operation,
    pickMode,
    planeMode,
    drawing,
    editable,
    selected,
    indices,
    profile,
    surface,
    region,
    radial,
    continuous,
    arcWall,
    opening,
    editOpening,
    restoreSketch,
    startOpening,
    openingGuide,
    openingAnchor,
    shift,
    busy,
    status,
    typed,
    count,
    begin,
    apply,
    finish,
    align,
    viewSide,
    revise,
    clear,
  }
}
