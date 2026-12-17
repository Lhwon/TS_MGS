/**
 * 파일명: useMapDrafts.ts
 * 설명: 노드 및 곡선 입력 초안과 도면 보정 및 반복 삽입 검증
 * 작성자: 이희원
 * 작성일자: 2026-12-12
 */
import { userMessage } from '@/shared/lib/feedback.ts'
import { computed, ref, reactive, watch, type Ref } from 'vue'
import type { Scene } from './useMapViewport.ts'
import type { MapPicking } from './useMapPicking.ts'
import type { useEditor } from '@/features/map-editor/model/editor.ts'
import { calibrateDrawingMap } from '@/features/drawing-import/model/drawing.ts'
import { legacyDegree, nodeHeading } from '@/entities/map/model/curve.ts'
import { nextNodeId } from '@/entities/map/model/editing.ts'
import { MAX_NODES } from '@/entities/map/model/map.ts'
import { mapMagnetDistance, snapMapPoint } from '@/entities/map/model/pathEditing.ts'
import { pickMgsNode, type MapPoint } from '@/entities/map/model/interaction.ts'

/** 현재 지도에만 적용할 좌표와 편집 미리보기 관리 */
export const useMapDrafts = (
  editor: ReturnType<typeof useEditor>,
  scene: Ref<Scene | undefined>,
  { repeatRoutes, nodesById }: MapPicking,
) => {
  const referenceFrom = ref<number | null>(null)
  const referenceTo = ref<number | null>(null)
  const referenceDistance = ref<number | null>(null)
  const calibrationError = ref('')
  const repeat = ref<{
    nodeId: number
    edgeId: string
    spacing: number
    origin: 'start' | 'end' | 'both'
    repeat: boolean
  }>()

  const repeatError = ref('')
  const addError = ref('')
  // 포인터로 결정한 직선·곡선 종류와 직접 입력한 좌표를 분리하여 재보정 방지
  const draft = reactive({
    open: false,
    x: null as number | null,
    y: null as number | null,
    connection: null as number | null,
    direction: 0,
    offset: false,
    drivingType: 1,
    virtual: false,
    property: 0,
    addressType: 0,
    radius: null as number | null,
    angle: null as number | null,
    divide: null as number | null,
    pickX: false,
    pickY: false,
  })
  let pointer: MapPoint | undefined
  // 메뉴 영역으로 포인터를 옮겨도 우클릭한 위치의 커브 유지
  const contextPoint = ref<MapPoint & { connection: number | null }>()

  const origin = computed(() =>
    draft.connection === null ? undefined : nodesById.value.get(draft.connection),
  )
  const hasCoordinates = computed(() => draft.x !== null && draft.y !== null)
  const draftPoint = computed(() => ({
    x: Number(draft.x) + (draft.offset ? (origin.value?.x ?? 0) : 0),
    y: Number(draft.y) + (draft.offset ? (origin.value?.y ?? 0) : 0),
  }))

  // 추가 창의 반경과 회전 방향을 다른 작도 설정과 분리하여 취소 시 원래 값 유지
  const isCurve = computed(() => [2, 3].includes(draft.drivingType))
  const curveInput = computed(() =>
    isCurve.value
      ? {
          ...editor.curveOptions,
          force: true,
          reverse: draft.drivingType === 3,
          dynamicRadius: false,
          direction: draft.direction,
          radius: Number(draft.radius),
          angle: Number(draft.angle),
          divide: Number(draft.divide),
        }
      : undefined,
  )
  const draftCurve = computed(() => {
    if (!draft.open || !isCurve.value || !hasCoordinates.value) return
    try {
      const { x, y } = draftPoint.value
      return editor.previewNode(
        x,
        y,
        draft.connection,
        draft.connection,
        false,
        0,
        curveInput.value,
      ).curve
    } catch {
      return undefined
    }
  })

  // 분할점이 먼저 채번되는 곡선에서도 실제로 추가할 끝점 번호와 좌표 표시
  const firstId = computed(() => nextNodeId(editor.document))
  const draftId = computed(() => firstId.value + (draftCurve.value?.points.length ?? 2) - 2)
  const endpoint = computed(() => draftCurve.value?.points.at(-1) ?? draftPoint.value)
  const distance = computed(() => {
    if (!origin.value || !hasCoordinates.value || (isCurve.value && !draftCurve.value)) return -1
    const point = endpoint.value
    return Math.trunc(Math.hypot(point.x - origin.value.x, point.y - origin.value.y))
  })

  /** 현재 배율에서 캔버스 한 픽셀이 차지하는 지도 거리 반환 */
  const unitsPerPixel = () => (scene.value ? 10 / scene.value.getScale() : 0)

  /**
   * 선택 도구의 정렬 표시와 우클릭 추가 창에 동일한 축 보정 적용
   * @param point 포인터 위치
   * @param connection 연결 기준 노드
   */
  const contextPlacement = ({ x, y }: MapPoint, connection: number | null) =>
    editor.resolveNodePlacement(
      Math.trunc(x),
      Math.trunc(y),
      connection,
      connection,
      false,
      unitsPerPixel(),
    )

  /**
   * 우클릭 위치를 보정하고 이후 직접 입력한 좌표 보존
   * @param target 우클릭 위치와 연결 기준 노드
   */
  const openDraft = (target: MapPoint & { connection: number | null }) => {
    const { connection } = target
    const { point, curve } = contextPlacement(target, connection)
    Object.assign(draft, {
      open: true,
      x: curve ? Math.trunc(target.x) : point.x,
      y: curve ? Math.trunc(target.y) : point.y,
      connection,
      direction: curve ? editor.curveOptions.direction : 0,
      offset: false,
      drivingType: curve?.drivingType ?? 1,
      virtual: false,
      property: 0,
      addressType: 0,
      radius: curve?.radius ?? editor.curveOptions.radius,
      angle: editor.curveOptions.angle,
      divide: editor.curveOptions.divide,
      pickX: false,
      pickY: false,
    })
  }

  /** 기준 노드에 대한 상대 좌표와 절대 좌표 사이의 표시 전환 */
  const toggleOffset = () => {
    if (!origin.value || isCurve.value || !hasCoordinates.value) return
    const { x, y } = draftPoint.value
    draft.offset = !draft.offset
    draft.x = draft.offset ? x - origin.value.x : x
    draft.y = draft.offset ? y - origin.value.y : y
  }

  /**
   * 직선으로 확정한 초안에서 위치를 다시 지정할 때 자동 곡선 전환 없이 축 정렬
   * @param pointer 지도에서 가리키는 원래 위치
   * @param node 단일 축 복사 대상으로 클릭한 기존 노드
   */
  const draftPlacement = (pointer: MapPoint, node?: MapPoint) => {
    const map = editor.document
    const scale = unitsPerPixel()
    const options = editor.drawingOptions
    const point = { x: Math.trunc(pointer.x), y: Math.trunc(pointer.y) }
    if (!draft.pickX && !draft.pickY)
      return snapMapPoint(map, point, draft.connection, options, scale)

    // 축 지정은 기준 노드와의 직각 관계보다 사용자가 고른 노드의 좌표를 우선
    const target = node ?? pickMgsNode(map.nodes, pointer, 'left', scale, map.units).node
    if (target) {
      const guides = { x: draft.pickX ? target : undefined, y: draft.pickY ? target : undefined }
      return { point: { x: guides.x?.x ?? point.x, y: guides.y?.y ?? point.y }, guides }
    }
    return snapMapPoint(
      map,
      point,
      null,
      {
        rightAngle: false,
        xMagnet: draft.pickX && options.xMagnet,
        yMagnet: draft.pickY && options.yMagnet,
      },
      scale,
    )
  }

  /**
   * 지정된 축에만 지도 좌표를 반영하고 일회성 축 선택 해제
   * @param pointer 클릭한 지도 위치
   * @param node 개별 축 복사 또는 곡선 기준으로 선택한 기존 노드
   */
  const pickDraftPoint = (pointer: MapPoint, node?: MapPoint) => {
    const both = !draft.pickX && !draft.pickY
    const point = isCurve.value ? (node ?? pointer) : draftPlacement(pointer, node).point
    if (isCurve.value && editor.curveOptions.dynamicRadius && origin.value)
      draft.radius = Math.trunc(Math.hypot(point.x - origin.value.x, point.y - origin.value.y))
    if (draft.pickX || both)
      draft.x = Math.trunc(point.x) - (draft.offset ? (origin.value?.x ?? 0) : 0)
    if (draft.pickY || both)
      draft.y = Math.trunc(point.y) - (draft.offset ? (origin.value?.y ?? 0) : 0)
    draft.pickX = false
    draft.pickY = false
  }

  /**
   * 지도 단축키와 구분하여 노드 추가 창에서만 작도 단축키 처리
   * @param event 현재 폼의 키보드 입력
   */
  const draftKey = (event: KeyboardEvent) => {
    if (event.metaKey || event.altKey || event.isComposing || event.repeat) return
    if (event.ctrlKey) {
      if (event.code === 'KeyR' && event.target instanceof HTMLInputElement) {
        const axis = event.target.name
        if ((axis === 'x' || axis === 'y') && !isCurve.value && editor.document.units === 'mm') {
          event.preventDefault()
          draft[axis] = Number(draft[axis]) - editor.curveOptions.radius
        }
      }
      return
    }
    if (event.target instanceof Element && event.target.closest('.v-select, .v-autocomplete'))
      return
    switch (event.code) {
      case 'Escape':
        draft.open = false
        break
      case 'KeyV':
        draft.virtual = !draft.virtual
        break
      case 'KeyD':
        draft.direction = draft.direction === 0 ? 1 : 0
        break
      case 'KeyF':
        toggleOffset()
        break
      case 'KeyX':
        draft.pickX = !draft.pickX
        break
      case 'KeyY':
        draft.pickY = !draft.pickY
        break
      case 'KeyS':
        draft.drivingType = 1
        break
      case 'Space':
        if (!(event.target instanceof HTMLInputElement) || event.target.type !== 'number') return
        event.target.form?.requestSubmit()
        break
      default:
        return
    }
    event.preventDefault()
  }

  /** 선택한 두 기준점의 실제 거리를 기존 편집 이력에 반영하는 도면 축척 보정 */
  const calibrate = () => {
    try {
      if (referenceFrom.value === null || referenceTo.value === null || !referenceDistance.value)
        throw new Error('기준 노드 두 개와 실제 거리 mm를 입력하세요.')
      const calibrated = calibrateDrawingMap(
        editor.document,
        [referenceFrom.value, referenceTo.value],
        referenceDistance.value,
      )
      if (editor.editBlockReason) throw new Error(editor.editBlockReason)
      if (!editor.applyComputedMap(calibrated)) return
      calibrationError.value = ''
      editor.message = '도면 축척을 mm로 확정했습니다.'
      scene.value?.fit()
    } catch (cause) {
      calibrationError.value = userMessage(cause, '지도 입력값과 연결할 노드를 확인해 주세요.')
    }
  }
  /**
   * 포인터에서 노드 미리보기와 생성 명령에 쓰는 공통 입력값 구성
   * @param point 지도 평면의 포인터 좌표
   * @returns 작도 좌표와 현재 연결 기준 노드
   */
  const pointerNodeArgs = ({ x, y }: MapPoint) =>
    [
      editor.document.units === 'px' ? Math.round(x) : Math.round(x / 10) * 10,
      editor.document.units === 'px' ? Math.round(y) : Math.round(y / 10) * 10,
      editor.selectedId,
      editor.selectedId,
    ] as const

  // 포인터 이동마다 이전 연결 경로를 다시 탐색하지 않도록 선택점별 진입각 캐시
  const heading = computed(() =>
    editor.selectedNode ? nodeHeading(editor.document, editor.selectedNode) : 0,
  )

  /**
   * 실제로 추가될 끝점까지의 진행각과 원본 MGS의 부호 있는 회전각 계산
   * @param point 축 정렬 또는 곡선 계산을 마친 다음 노드 좌표
   * @param radius 직선 거리 대신 표시할 곡선 반경
   * @returns 선택점과 끝점이 서로 다른 경우의 작도 치수
   */
  const measurePlacement = (point: MapPoint, radius?: number) => {
    const start = editor.selectedNode
    if (!start || (point.x === start.x && point.y === start.y)) return

    const degree = legacyDegree(point, start)
    const delta = degree - heading.value
    const turn = delta > 180 ? delta - 360 : delta <= -180 ? delta + 360 : delta

    return {
      start,
      point,
      heading: heading.value,
      turn,
      degree,
      radius,
      distance: Math.hypot(point.x - start.x, point.y - start.y),
      units: editor.document.units,
    }
  }

  /**
   * 배치 좌표와 축 안내선 및 곡선에 실제 생성과 같은 계산 적용
   * @returns 커서 상태 표시줄에 반영할 직선 노드 배치 좌표
   */
  const refreshPreview = () => {
    const view = scene.value
    if (!view) return
    try {
      if (draft.open) {
        const placement = pointer && !isCurve.value ? draftPlacement(pointer) : undefined
        view.setCurvePreview(draftCurve.value ?? undefined)
        view.setNodePlacementPreview(placement)
        return placement?.point
      }

      if (contextPoint.value) {
        const target = contextPoint.value
        view.setCurvePreview(contextPlacement(target, target.connection).curve ?? undefined)
        view.setNodePlacementPreview()
        return
      }

      if (
        pointer &&
        (editor.tool === 'add' || editor.tool === 'select') &&
        !editor.editBlockReason &&
        !editor.nodeEditorOpen &&
        !editor.portMode &&
        !editor.pathPlanOpen &&
        !editor.vehiclePreviewMode &&
        editor.shapeTool === null
      ) {
        const adding = editor.tool === 'add'
        const placement = adding
          ? editor.previewNode(...pointerNodeArgs(pointer), false, unitsPerPixel())
          : contextPlacement(pointer, editor.selectedId)
        const { point, guides, curve } = placement
        // 일반 선택 중에는 포인터 근처의 자석만 표시하고 곡선은 우클릭 추가와 동일한 기준으로 표시
        const distance = mapMagnetDistance(editor.document.units, unitsPerPixel())
        const nearby =
          (guides.x || guides.y) &&
          Math.abs(point.x - pointer.x) < distance &&
          Math.abs(point.y - pointer.y) < distance
        const preview = !curve && (adding || nearby) ? placement : undefined
        view.setCurvePreview(curve ?? undefined)
        view.setNodePlacementPreview(preview, measurePlacement(point, curve?.radius))
        return preview?.point
      }
    } catch {
      // 검증에 실패하는 위치는 배치 가능 표시 해제
    }
    view.setCurvePreview()
    view.setNodePlacementPreview()
  }

  /**
   * 포인터가 가리키는 노드 배치 위치 갱신
   * @param x 포인터의 가로 지도 좌표
   * @param y 포인터의 세로 지도 좌표
   * @returns 적용된 직선 노드 배치점
   */
  const previewPointer = (x: number, y: number) => {
    pointer = { x, y }
    return refreshPreview()
  }

  /** 지도 바깥으로 나가거나 편집 도구가 바뀔 때 포인터 배치 표시 해제 */
  const clearPointerPreview = () => {
    pointer = undefined
    refreshPreview()
  }

  /** 노드 작도 미리보기에서 사용한 입력 기준으로 클릭 위치에 노드 생성 */
  const addPointerNode = (x: number, y: number) =>
    editor.addNode(...pointerNodeArgs({ x, y }), { unitsPerPixel: unitsPerPixel() })

  /** 기준 노드에서 일정 거리마다 생성할 노드를 하나의 이력으로 저장 */
  const applyRepeat = () => {
    const draft = repeat.value
    if (!draft) return
    try {
      if (editor.document.units !== 'mm')
        throw new Error('도면 축척을 확인한 뒤 mm 간격을 적용하세요.')
      const route = repeatRoutes(draft.nodeId).find(({ edge }) => edge.id === draft.edgeId)
      if (!route || !Number.isSafeInteger(Number(draft.spacing)) || Number(draft.spacing) < 1)
        throw new Error('직선 경로와 양의 정수 간격을 입력하세요.')
      const spacing = Number(draft.spacing)
      const length = Math.hypot(route.to.x - route.from.x, route.to.y - route.from.y)
      const count = draft.repeat ? Math.ceil(length / spacing) - 1 : Number(length > spacing)
      if (count < 1 || count > MAX_NODES - editor.document.nodes.length)
        throw new Error('간격을 조정해 삽입 가능한 노드 수를 확인하세요.')
      const fromStart =
        draft.origin === 'both' ? Math.ceil(count / 2) : draft.origin === 'start' ? count : 0
      const offsets = [
        ...Array.from({ length: fromStart }, (_, index) => (index + 1) * spacing),
        ...Array.from({ length: count - fromStart }, (_, index) => length - (index + 1) * spacing),
      ]
      editor.insertPathNodes(route.edge.id, draft.nodeId, offsets)
      repeat.value = undefined
    } catch (cause) {
      repeatError.value = userMessage(cause, '지도 입력값과 연결할 노드를 확인해 주세요.')
    }
  }
  /**
   * 입력 좌표와 연결 기준 노드를 사용하여 새 지도 노드를 만드는 노드 생성 적용
   */
  const add = () => {
    addError.value = attempt(() => {
      if (!hasCoordinates.value) throw new Error('X와 Y 좌표를 모두 입력하세요.')
      const { x, y } = draftPoint.value
      if (isCurve.value && !draftCurve.value)
        throw new Error('곡선의 연결 노드와 반경, 각도 및 끝점을 확인하세요.')
      editor.addNode(x, y, draft.connection, draft.connection, {
        exact: !isCurve.value,
        direction: draft.direction,
        drivingType: draft.drivingType,
        virtual: draft.virtual,
        property: draft.property,
        addressType: draft.addressType,
        curve: curveInput.value,
      })
      draft.open = false
    })
  }

  /**
   * 편집 명령의 예외를 지도 상태 메시지로 변환
   *
   * @param action 검증 범위 안에서 실행할 편집 명령
   * @returns 추가 창에 표시할 실패 사유 또는 성공 시 빈 문자열
   */
  const attempt = (action: () => void) => {
    try {
      action()
      return ''
    } catch (cause) {
      const message = userMessage(cause, '지도 입력값과 연결할 노드를 확인해 주세요.')
      editor.message = message
      return message
    }
  }

  watch(draft, () => {
    addError.value = ''
  })

  watch(
    () => draft.connection,
    (id, previous) => {
      if (id !== null) return
      if (draft.offset && previous !== null) {
        const node = nodesById.value.get(previous)
        if (draft.x !== null) draft.x += node?.x ?? 0
        if (draft.y !== null) draft.y += node?.y ?? 0
      }
      draft.offset = false
      draft.drivingType = 1
    },
  )

  watch(isCurve, (active) => {
    if (!active || !draft.offset) return
    const { x, y } = draftPoint.value
    draft.offset = false
    if (draft.x !== null) draft.x = x
    if (draft.y !== null) draft.y = y
  })

  watch(
    () => editor.mapRevision,
    () => {
      referenceFrom.value = null
      referenceTo.value = null
      calibrationError.value = ''
    },
  )
  watch(
    () => [
      editor.document,
      editor.selectedId,
      editor.editBlockReason,
      editor.nodeEditorOpen,
      editor.tool,
      editor.portMode,
      editor.pathPlanOpen,
      editor.vehiclePreviewMode,
      editor.shapeTool,
      editor.drawingOptions.xMagnet,
      editor.drawingOptions.yMagnet,
      editor.drawingOptions.rightAngle,
      editor.drawingOptions.checkOverlap,
      { ...editor.curveOptions },
      contextPoint.value,
      draft.open,
      draft.pickX,
      draft.pickY,
      draft.drivingType,
      draft.radius,
      draft.angle,
      draft.divide,
      draft.x,
      draft.y,
      draft.connection,
    ],
    refreshPreview,
    { flush: 'post' },
  )

  return {
    referenceFrom,
    referenceTo,
    referenceDistance,
    calibrationError,
    calibrate,
    draft,
    draftCurve,
    contextPoint,
    curveScreenPoints: () => scene.value?.curveScreenPoints() ?? [],
    draftId,
    hasCoordinates,
    distance,
    endpoint,
    isCurve,
    openDraft,
    toggleOffset,
    draftPoint,
    draftKey,
    pickDraftPoint,
    repeat,
    repeatError,
    applyRepeat,
    add,
    addError,
    attempt,
    previewPointer,
    clearPointerPreview,
    addPointerNode,
  }
}
export type MapDrafts = ReturnType<typeof useMapDrafts>
