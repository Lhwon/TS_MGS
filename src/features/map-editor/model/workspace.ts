/**
 * 파일명: workspace.ts
 * 설명: 지도 작업 도구와 표시 상태 및 설정창 생명주기 관리
 * 작성자: 이희원
 * 작성일자: 2026-12-12
 */

import { computed, reactive, ref, shallowRef, watch, type Ref } from 'vue'
import { readColorMode } from '@/shared/theme/palette.ts'
import type { ProjectIni } from '@/shared/desktop/bridge.d.ts'
import { parseSettings, gridParameters, encodeSettings } from './projectIni.ts'
import { mgsTheme, type PortDisplayType } from '@/entities/map/model/view.ts'
import { emptyAreas, type AreaData } from '@/entities/map/model/areas.ts'
import type { CurveOptions } from '@/entities/map/model/curve.ts'
import type { MapDocument } from '@/entities/map/model/map.ts'

export type Tool = 'select' | 'add' | 'connect' | 'pan' | 'measure'

/**
 * 문서 이력에 포함하지 않는 도구와 화면 표시 상태 구성
 * @param document 현재 원본과 필터 표시 범위의 기준
 * @param themeSource 열린 지도에 연결된 테마
 * @param message 편집 대상 유효성 안내
 * @returns 작업 영역 공개 상태와 문서 교체용 초기화 함수
 */
export const useMapWorkspace = (
  document: Readonly<Ref<MapDocument>>,
  themeSource: Readonly<Ref<string>>,
  message: Ref<string>,
) => {
  const tool = ref<Tool>('select')
  const renderPaused = ref(false)
  // 동일 지도에서 설정 창과 격자 생성 및 AES 검사가 공유하는 프로젝트 자료
  const emptyGrid = { rows: 3, columns: 3, spacingX: 1000, spacingY: 1000, x: 0, y: 0 }
  const gridOptions = reactive({ ...emptyGrid })
  const projectSettings = reactive<Record<ProjectIni, string>>({ agv: '', grid: '', draw: '' })
  const vehicleIni = computed(() => projectSettings.agv)

  /** 설정 파일 전체를 검증한 다음 해당 도구의 기본값만 변경 */
  const applyProjectSettings = (kind: ProjectIni, content: string) => {
    const fields = parseSettings(kind, content)
    const normalized = encodeSettings(kind, fields)
    if (kind === 'grid') Object.assign(gridOptions, gridParameters(fields))
    projectSettings[kind] = normalized
  }
  const curveOptions = reactive<CurveOptions>({
    force: false,
    autoSelect: true,
    reverse: false,
    dynamicRadius: false,
    radius: 1000,
    angle: 90,
    divide: 15,
    direction: 0,
  })
  const curveSettingsOpen = ref(false)
  const drawingOptions = reactive({
    rightAngle: true,
    xMagnet: true,
    yMagnet: true,
    // 기존 지도에서 겹친 대상의 선택과 새 중복 좌표의 생성 제한은 독립적인 설정
    pickOverlaps: true,
    checkOverlap: false,
    autoPrevious: true,
    autoConnectDelete: false,
    forceDeleteCurveStart: false,
    autoReverseOrthogonal: false,
  })

  const portMode = ref(false)
  const portDisplayType = ref<PortDisplayType>('')
  const viewTurns = ref(0)
  const showCrosshair = ref(true)
  const vehiclePreviewMode = ref(false)
  // 저장 전 수동 검사와 지도 패널이 공유하는 일시적인 검토 대상
  const vehicleInspection = shallowRef<number[]>([])
  const blockReview = ref<'fmd' | 'blk' | null>(null)
  const showExceptions = ref(false)
  // 편집 선택과 독립적인 현재 지도의 선점 제외 검사 결과
  const exceptionNodes = shallowRef<number[]>([])
  const boundaryNodes = shallowRef<{ id: number; lines: number }[]>([])
  const pathPlanOpen = ref(false)
  const pathPlanTargets = ref<number[]>([])
  // 경로 형상이 바뀔 때만 렌더링 버퍼를 생성하고 재생 중에는 표시 개수만 갱신
  const pathPlanRoute = shallowRef<{ id: number; x: number; y: number; heading: number }[]>([])
  const pathPlanShown = ref(0)
  const pathPlanPreview = computed(() =>
    pathPlanRoute.value.slice(0, pathPlanShown.value).map(({ id }) => id),
  )

  const shapeTool = ref<number | null>(null)
  const nodeEditorOpen = ref(false)
  // 지도 입력에서 노드 편집 폼으로 전달할 일회성 좌표 선택
  const nodeCoordinatePick = ref<{
    nodeId: number
    axes: ('x' | 'y')[]
    point?: { x: number; y: number }
  }>()
  const objectEditor = ref<'ports' | 'edges' | 'shapes' | 'portGroups' | null>(null)
  const objectEditorTarget = ref<{ id?: string; nodeId?: number; add?: boolean }>()

  const colorMode = ref<'light' | 'dark'>(readColorMode())

  const theme = computed(() =>
    mgsTheme(
      [themeSource.value, projectSettings.draw, projectSettings.grid].join('\n'),
      colorMode.value,
    ),
  )

  /**
   * 화면과 지도에 공통 적용할 밝기 모드를 전환하는 테마 변경
   */
  const toggleColorMode = () => {
    colorMode.value = colorMode.value === 'light' ? 'dark' : 'light'
    try {
      window.localStorage.setItem('mgs-color-mode', colorMode.value)
    } catch {
      // 저장소 사용이 제한된 환경에서 메모리의 테마 상태를 유지하는 대체 처리
    }
  }

  const operationsOpen = ref(false)
  const operationTab = ref('nodes')
  const areaEditorOpen = ref(false)
  const teachingOpen = ref(false)
  const areaCategory = ref<keyof AreaData>('bays')
  // 파일 참조 번호와 분리한 현재 문서의 원본 행
  const areaTarget = shallowRef<AreaData[keyof AreaData][number]>()

  /**
   * 원본 행이 유효할 때만 설정창 열기
   * @param category 영역 분류
   * @param row 목록에서 선택한 원본 행 또는 메뉴 진입 시 생략
   */
  const openAreaEditor = (category: keyof AreaData, row?: AreaData[keyof AreaData][number]) => {
    if (
      !Object.hasOwn(emptyAreas(), category) ||
      (row !== undefined && !document.value.areas?.[category]?.some((item) => item === row))
    ) {
      message.value = '선택한 영역이 현재 지도에 없습니다.'
      return
    }
    areaCategory.value = category
    areaTarget.value = row
    areaEditorOpen.value = true
  }
  watch(
    areaEditorOpen,
    (open) => {
      if (!open) areaTarget.value = undefined
    },
    { flush: 'sync' },
  )
  const bayFilter = ref<number[]>([])
  // F2로 고정한 표시 범위는 저장 대상 및 Bay 설정과 별도 관리
  const focusBounds = shallowRef<{ x: number; y: number; width: number; height: number }>()
  const availableBays = computed(() =>
    [
      ...new Set([
        ...document.value.edges.flatMap((edge) => edge.bays ?? []),
        ...document.value.ports.flatMap((port) => port.bays ?? []),
        ...(document.value.areas?.bays.map((_, index) => index + 1) ?? []),
      ]),
    ].sort((a, b) => a - b),
  )
  const bayDocument = computed(() => {
    if (!bayFilter.value.length) return document.value
    const selected = new Set(bayFilter.value)
    const edges = document.value.edges.filter((edge) => edge.bays?.some((bay) => selected.has(bay)))
    const ids = new Set(edges.flatMap((edge) => [edge.from, edge.to]))
    return {
      ...document.value,
      nodes: document.value.nodes.filter((node) => ids.has(node.id)),
      edges,
      ports: document.value.ports.filter((port) => ids.has(port.nodeId)),
      portGroups: document.value.portGroups?.filter(
        (group) => group.nodeId !== undefined && ids.has(group.nodeId),
      ),
    }
  })

  // 지도 표시에 사용한 범위와 마우스 선택 범위 동기화
  const visibleDocument = computed(() => {
    const map = bayDocument.value
    const bounds = focusBounds.value
    if (!bounds) return map
    const inside = ({ x, y }: { x: number; y: number }) =>
      Math.abs(x - bounds.x) <= bounds.width && Math.abs(y - bounds.y) <= bounds.height
    const nodes = map.nodes.filter(inside)
    const ids = new Set(nodes.map((node) => node.id))
    return {
      ...map,
      nodes,
      edges: map.edges.filter((edge) => ids.has(edge.from) && ids.has(edge.to)),
      ports: map.ports.filter(inside),
      portGroups: map.portGroups?.filter(inside),
    }
  })

  /** 기존 표시 기본값을 유지하고 문서에 종속된 도구와 작업 대상만 초기화 */
  const resetWorkspace = () => {
    // 다른 지도를 열었을 때 이전 문서의 강제 삭제 허용 상태 해제
    drawingOptions.forceDeleteCurveStart = false
    Object.assign(projectSettings, { agv: '', grid: '', draw: '' })
    Object.assign(gridOptions, emptyGrid)
    bayFilter.value = []
    focusBounds.value = undefined
    renderPaused.value = false
    operationsOpen.value = false
    areaEditorOpen.value = false
    areaTarget.value = undefined
    teachingOpen.value = false
    objectEditor.value = null
    objectEditorTarget.value = undefined
    nodeEditorOpen.value = false
    nodeCoordinatePick.value = undefined
    portMode.value = false
    vehiclePreviewMode.value = false
    vehicleInspection.value = []
    blockReview.value = null
    showExceptions.value = false
    exceptionNodes.value = []
    boundaryNodes.value = []
    pathPlanOpen.value = false
    pathPlanTargets.value = []
    pathPlanRoute.value = []
    pathPlanShown.value = 0
    shapeTool.value = null
    tool.value = 'select'
  }

  return {
    state: {
      tool,
      renderPaused,
      curveOptions,
      curveSettingsOpen,
      drawingOptions,
      gridOptions,
      vehicleIni,
      projectSettings,
      applyProjectSettings,
      portMode,
      portDisplayType,
      viewTurns,
      showCrosshair,
      vehiclePreviewMode,
      vehicleInspection,
      blockReview,
      showExceptions,
      exceptionNodes,
      boundaryNodes,
      pathPlanOpen,
      pathPlanTargets,
      pathPlanRoute,
      pathPlanShown,
      pathPlanPreview,
      shapeTool,
      nodeEditorOpen,
      nodeCoordinatePick,
      objectEditor,
      objectEditorTarget,
      colorMode,
      theme,
      toggleColorMode,
      operationsOpen,
      operationTab,
      areaEditorOpen,
      teachingOpen,
      areaCategory,
      areaTarget,
      openAreaEditor,
      bayFilter,
      availableBays,
      visibleDocument,
      focusBounds,
    },
    resetWorkspace,
  }
}
