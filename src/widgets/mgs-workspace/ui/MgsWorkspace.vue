<!--
  파일명: MgsWorkspace.vue
  설명: 지도 편집 영역과 패널 및 명령 연결
  작성자: 이희원
  작성일자: 2026-11-18
-->
<script setup lang="ts">
import { confirmAction, userMessage } from '@/shared/lib/feedback.ts'
import { canvasFocus, useCompactWorkspace, workspaceWidths } from '@/shared/theme/workspace.ts'
import MapTools from './MapTools.vue'
import MapTray from './MapTray.vue'
import MapInspector from './MapInspector.vue'
import PanelDivider from '@/shared/ui/PanelDivider.vue'
import FormField from '@/shared/ui/FormField.vue'
import MapDataDialog, { type DataTool } from '@/features/map-editor/ui/MapDataDialog.vue'
import DppTest from '@/features/map-editor/ui/DppTest.vue'
import DatabaseDialog from '@/features/map-editor/ui/DatabaseDialog.vue'
import MapCopyDialog from '@/features/map-editor/ui/MapCopyDialog.vue'
import ProjectIniDialog from '@/features/map-editor/ui/ProjectIniDialog.vue'
import type { ProjectIni } from '@/shared/desktop/bridge.d.ts'
import type { BlankRange } from '@/features/map-editor/model/operations.ts'
import AppDialog from '@/shared/ui/AppDialog.vue'
import { mdiFileTreeOutline, mdiMagnify, mdiInformationOutline, mdiLayersOutline } from '@mdi/js'
import ToolButton from '@/shared/ui/ToolButton.vue'
import { inject, computed, onBeforeUnmount, reactive, ref, watch } from 'vue'
import DrawingLayout from '@/features/drawing-import/ui/DrawingLayout.vue'
import type { MapLayout } from '@/entities/map/model/map.ts'
import TeachingEditor from '@/features/map-editor/ui/TeachingEditor.vue'
import AreaEditor from '@/features/map-editor/ui/AreaEditor.vue'
import MapOperations from '@/features/map-editor/ui/MapOperations.vue'
import SelectedMapEditor from '@/features/map-editor/ui/SelectedMapEditor.vue'
import { useEditor } from '@/features/map-editor/model/editor.ts'
import { useStudioText } from '@/shared/lib/studioLocale.ts'
import type { Layers } from '@/entities/map/model/view.ts'
import { openMapOperation } from '@/features/map-editor/model/editorTools.ts'
import { buildMapReport, nodeIdGaps } from '@/entities/map/model/report.ts'
import { useMapRibbonCommands } from '@/widgets/mgs-workspace/model/useMapRibbonCommands.ts'
import type { MapRibbonState } from '@/features/map-editor/config/ribbonControls.ts'
import MgsSummary from '@/widgets/mgs-workspace/ui/MgsSummary.vue'
import PathPlanTest from '@/widgets/mgs-workspace/ui/PathPlanTest.vue'
import BlockReview from '@/widgets/mgs-workspace/ui/BlockReview.vue'

const props = defineProps<{
  assistantOpen: boolean
  busy: boolean
  layers: Layers
  cursor: { x: number; y: number }
  zoom: number
}>()

const emit = defineEmits<{
  inspector: []
  settings: [name: string]
  fit: []
  zoomBy: [factor: number]
  open: []
  save: []
  saveAs: []
  saveNative: []
  folder: []
  showFolder: []
  create: []
  focus: [id: number]
  layer: [key: keyof Layers, value: boolean]
  capture: []
}>()

const editor = useEditor()
const t = useStudioText()
const mapTopDirections = ['N', 'W', 'S', 'E'] as const
const inspector = ref<InstanceType<typeof MapInspector>>()
const summary = ref<InstanceType<typeof MgsSummary>>()
const layoutOpen = ref(false)

const curveForm = reactive({ radius: 1000, angle: 90, divide: 15, direction: 0 })

const workspace = ref<HTMLElement>()
const narrow = useCompactWorkspace(workspace)
const leftWidth = ref<number>(workspaceWidths.left)
const rightWidth = ref<number>(workspaceWidths.right)
const showLeft = ref(true)
const maximized = inject(canvasFocus, ref(false))
const showRight = ref<boolean>()
const activity = ref('Explorer')
const activities = computed(() => [
  { id: 'Explorer', icon: mdiFileTreeOutline, label: t('explorer') },
  { id: 'Search', icon: mdiMagnify, label: t('search') },
  { id: 'Layers', icon: mdiLayersOutline, label: t('layerPanel') },
  { id: 'Project', icon: mdiInformationOutline, label: t('projectInfo') },
])
const hasSelection = computed(
  () => !!editor.selectedNodeIds.length || !!editor.selectedEdge || !!editor.selectedPortId,
)
const overlay = ref<'left' | 'right'>()

const report = ref('')
const reportTitle = ref('')
// 전체 채번과 구분하는 원본 빈 번호 편집 범위
const dataTool = ref<DataTool | 'dpp' | 'database' | ProjectIni>()
const copyOpen = ref(false)
const gapStart = ref<number>()
const gapEnd = ref<number>()

const selectedEditor = ref<'node' | 'path' | 'port' | null>(null)

const left = computed(
  () => !maximized.value && (narrow.value ? overlay.value === 'left' : showLeft.value),
)
const right = computed(
  () =>
    !maximized.value &&
    !props.assistantOpen &&
    (narrow.value ? overlay.value === 'right' : (showRight.value ?? hasSelection.value)),
)

const nodeEditor = computed({
  get: () => editor.nodeEditorOpen,
  set: (value: boolean) => {
    editor.nodeEditorOpen = value
    if (!value) editor.nodeCoordinatePick = undefined
  },
})

const selected = computed(() => editor.selectedNodeIds)

const drawingChecks = computed<Record<string, boolean>>(() => ({
  TBT_auto_reverse_orthogonal: editor.drawingOptions.autoReverseOrthogonal,
  TBT_force_delete_cv_start: editor.drawingOptions.forceDeleteCurveStart,
  TBT_stop_rendering: editor.renderPaused,
  BT_force_curve: editor.curveOptions.force,
  BT_auto_straight_curve: editor.curveOptions.autoSelect,
  BT_curve_reverse: editor.curveOptions.reverse,
  BT_dynamic_radius: editor.curveOptions.dynamicRadius,
  BT_right_angle: editor.drawingOptions.rightAngle,
  BT_x_magnet: editor.drawingOptions.xMagnet,
  BT_y_magnet: editor.drawingOptions.yMagnet,
  BT_select_pre_node: editor.drawingOptions.autoPrevious,
  TS_pick_overlaps: editor.drawingOptions.pickOverlaps,
  BT_check_overlab: editor.drawingOptions.checkOverlap,
  TBT_check_auto_conn: editor.drawingOptions.autoConnectDelete,
}))

const idGaps = computed(() => nodeIdGaps(editor.document))
const selectedGap = computed(() =>
  idGaps.value.find(
    (gap) =>
      gapStart.value !== undefined &&
      gapEnd.value !== undefined &&
      gap.start <= gapStart.value &&
      gapStart.value <= gapEnd.value &&
      gapEnd.value <= gap.end,
  ),
)

/** 지도 객체를 유지하며 선택한 배경만 적용하는 수동 명령 */
const applyLayout = (layout: MapLayout) => {
  try {
    editor.message = editor.setLayout(layout)
      ? '편집용 배경 도면 적용 완료'
      : '변경할 내용이 없습니다.'
  } catch (cause) {
    editor.message = userMessage(
      cause,
      '지도 정보를 처리할 수 없습니다. 현재 지도를 확인해 주세요.',
    )
  }
}

/** 배경 도면의 표시 상태 전환 */
const toggleLayout = () => editor.setLayoutVisible(!editor.document.layout?.visible)

/** 반경과 회전각 및 분할각을 검증한 설정 폼의 커브 옵션 적용 */
const applyCurveSettings = () => {
  Object.assign(editor.curveOptions, curveForm)
  editor.curveSettingsOpen = false
}

/** 좁은 화면에서는 마지막으로 요청한 패널만 지도 위에 표시 */
const togglePanel = (side: 'left' | 'right') => {
  if (side === 'right' && props.assistantOpen) emit('inspector')
  if (narrow.value) overlay.value = overlay.value === side ? undefined : side
  else if (side === 'left') showLeft.value = !showLeft.value
  else showRight.value = !right.value
}
/** 활성 도구 재선택 시 탐색 패널 접기 */
const activatePanel = (name: string) => {
  if (!left.value || name === activity.value) togglePanel('left')
  activity.value = name
}
/** 탐색한 노드를 가리는 좁은 화면의 패널 닫기 */
const focusFromExplorer = (id: number) => {
  emit('focus', id)
  overlay.value = undefined
}

/** 포트와 도형 편집을 해제하고 차량 배치 전용 우클릭 명령으로 전환 */
const toggleVehiclePreviewMode = () => {
  editor.vehiclePreviewMode = !editor.vehiclePreviewMode
  if (!editor.vehiclePreviewMode) return
  editor.portMode = false
  editor.shapeTool = null
  editor.tool = 'select'
  editor.pathPlanOpen = false
}

/** 일반 블록 검토 진입 시 선점 제외 검사 상태 해제 */
const openReview = (type: 'blk' | 'fmd') => {
  editor.showExceptions = false
  editor.blockReview = type
}

/** 선택한 공백 구간으로 시작 및 종료 번호 초기화 */
const pickGap = (gap: BlankRange) => {
  gapStart.value = gap.start
  gapEnd.value = gap.end
}

/** 확인 후 누락 노드 번호를 참조와 함께 순서대로 정리 */
const fillNodeGaps = async () => {
  const current = editor.captureMapContext()
  const start = gapStart.value
  const end = gapEnd.value
  if (!selectedGap.value || !start || !end || editor.editBlockReason) return

  if (
    !(await confirmAction({
      title: '노드 ID 재정렬',
      message: `빈 번호 ${start}–${end}만 정리하고 이후 노드와 경로, 포트의 참조 번호를 변경하시겠습니까?`,
      action: '재정렬',
    })) ||
    !current()
  )
    return

  try {
    editor.renumberNodeIds({ start, end })
    editor.message = '노드 ID 빈 구간 정리 완료'
    verify('Check Illegal Node')
  } catch (cause) {
    report.value = userMessage(cause, '지도 정보를 처리할 수 없습니다. 현재 지도를 확인해 주세요.')
  }
}

/**
 * 원본 지도와 선택 목록을 기준으로 무결성과 통계 결과를 표시하는 보고서 열기
 * @param title 보고서 창 제목
 */
const verify = (title = 'Map Report') => {
  reportTitle.value = title
  if (title === 'Check Illegal Node') {
    gapStart.value = idGaps.value[0]?.start
    gapEnd.value = idGaps.value[0]?.end
  }
  try {
    report.value = buildMapReport(editor.document, editor.sourceName, selected.value.length, title)
  } catch (cause) {
    report.value = userMessage(cause, '지도 정보를 처리할 수 없습니다. 현재 지도를 확인해 주세요.')
  }
}

const { handleRibbonCommand, isRibbonCommandSupported, unavailableReason, unregisterCommands } =
  useMapRibbonCommands({
    editor,
    openData: (kind) => {
      dataTool.value = kind
    },
    showExceptions: () => {
      editor.showExceptions = true
      editor.blockReview = 'fmd'
    },
    layers: () => props.layers,
    busy: () => props.busy,
    drawingChecks: () => drawingChecks.value,
    files: {
      open: () => emit('open'),
      save: () => emit('save'),
      saveAs: () => emit('saveAs'),
      saveNative: () => emit('saveNative'),
      folder: () => emit('folder'),
      showFolder: () => emit('showFolder'),
      create: () => emit('create'),
    },
    setLayer: (key, value) => emit('layer', key, value),
    report: () => report.value,
    verify,
    capture: () => summary.value?.capture(),
    openLayout: () => {
      layoutOpen.value = true
    },
  })
/** 선택이 있으면 속성 패널 복귀 또는 해당 선택의 상세 편집창 표시 */
const editSelection = () => {
  if (editor.shapeTool !== null && !hasSelection.value) {
    editor.objectEditorTarget = undefined
    editor.objectEditor = 'shapes'
    return
  }
  if (!hasSelection.value) return
  if (!editor.selectedPortId && !editor.selectedEdge && editor.selectedNodeIds.length === 1) {
    editor.selectedId = editor.selectedNodeIds[0] ?? null
    editor.nodeEditorOpen = true
    return
  }
  if (!right.value) {
    togglePanel('right')
    return
  }
  if (editor.selectedPortId || editor.selectedEdge) inspector.value?.details()
  else selectedEditor.value = 'node'
}

const ribbon = computed<MapRibbonState>(() => ({
  editSelection,
  hidden: !left.value,
  busy: props.busy,
  layers: props.layers,
  drawingChecks: drawingChecks.value,
  isSupported: isRibbonCommandSupported,
  unavailableReason,
  run: handleRibbonCommand,
}))

defineExpose({ ribbon })

// 프로젝트 변경 이후 늦게 도착한 설정이 현재 도구를 덮어쓰지 않도록 요청 무효화
watch(
  [() => editor.projectToken, () => editor.sourceName],
  async ([token, name], _, onCleanup) => {
    const desktop = window.desktop
    let active = true
    onCleanup(() => {
      active = false
    })
    dataTool.value = undefined
    if (!token || !desktop?.readMapData) return
    for (const kind of ['agv', 'draw', 'grid'] as const) {
      if (!active) return
      try {
        const file = await desktop.readMapData(token, name, kind)
        if (active && file.content && !editor.projectSettings[kind])
          editor.applyProjectSettings(kind, file.content)
      } catch (cause) {
        if (active) editor.message = userMessage(cause, '프로젝트 설정을 확인하세요.')
      }
    }
  },
  { immediate: true },
)

watch(
  () => editor.curveSettingsOpen,
  (open) => {
    if (open) {
      const { radius, angle, divide, direction } = editor.curveOptions
      Object.assign(curveForm, { radius, angle, divide, direction })
    }
  },
)

watch(
  () => props.assistantOpen,
  (open) => {
    if (open) overlay.value = undefined
  },
)

watch(
  () => editor.mapRevision,
  () => {
    selectedEditor.value = null
  },
)

onBeforeUnmount(() => {
  unregisterCommands()
})
</script>

<template>
  <section
    ref="workspace"
    class="mgs-workspace d-flex flex-column"
    data-testid="mgs-workspace"
  >
    <div
      class="map-layout position-relative d-flex flex-grow-1"
      :class="{ narrow }"
    >
      <nav
        v-show="!maximized"
        class="studio-rail"
        aria-label="지도 탐색"
      >
        <ToolButton
          v-for="entry in activities"
          :key="entry.id"
          :label="entry.label"
          :icon="entry.icon"
          :active="left && activity === entry.id"
          :data-testid="entry.id === 'Explorer' ? 'toggle-left' : 'activity-' + entry.id"
          @click="activatePanel(entry.id)"
        />
      </nav>
      <div
        v-show="left"
        class="side left"
        :style="{ width: leftWidth + 'px' }"
      >
        <MgsSummary
          ref="summary"
          :activity="activity"
          :layers="layers"
          @layer="(key, value) => emit('layer', key, value)"
          @focus="focusFromExplorer"
        />
        <PanelDivider
          v-model="leftWidth"
          side="left"
        />
      </div>
      <div class="map-column d-flex flex-column flex-grow-1">
        <MapTools
          :ribbon="ribbon"
          :right="right"
          :zoom="zoom"
          @fit="emit('fit')"
          @zoom-by="emit('zoomBy', $event)"
          @settings="emit('settings', $event)"
          @right="togglePanel('right')"
        >
          <v-btn
            size="small"
            :class="{ checked: editor.vehiclePreviewMode }"
            :aria-pressed="editor.vehiclePreviewMode"
            :disabled="editor.document.units !== 'mm'"
            @click="toggleVehiclePreviewMode"
          >
            Render VHL
          </v-btn>
          <v-btn
            size="small"
            @click="openMapOperation(editor, 'ids')"
          >
            Set Real ID
          </v-btn>
          <v-btn
            size="small"
            @click="verify('Verify Node')"
          >
            Verify Node
          </v-btn>
          <v-btn
            size="small"
            @click="verify('Verify Path')"
          >
            Verify Path
          </v-btn>
          <v-btn
            size="small"
            @click="openMapOperation(editor, 'port-audit')"
          >
            Verify Port
          </v-btn>
          <v-btn
            size="small"
            @click="editor.openPathPlan()"
          >
            [P] Path Plan Test
          </v-btn>
          <v-btn
            size="small"
            :disabled="!editor.document.layout || !!editor.editBlockReason"
            :class="{ checked: editor.document.layout?.visible }"
            @click="toggleLayout"
            title="편집용 배경 도면 표시"
          >
            Show Layout
          </v-btn>
          <v-btn
            size="small"
            :class="{ checked: editor.showCrosshair }"
            :aria-pressed="editor.showCrosshair"
            @click="editor.showCrosshair = !editor.showCrosshair"
          >
            Use Crosshair
          </v-btn>
          <v-btn
            size="small"
            @click="emit('capture')"
          >
            Capture
          </v-btn>
          <v-btn
            size="small"
            :disabled="editor.document.units !== 'mm'"
            data-testid="open-map-copy"
            @click="copyOpen = true"
          >
            Map Copy
          </v-btn>

          <v-btn
            size="x-small"
            @click="openMapOperation(editor, 'approach')"
          >
            포트 진입 설정
          </v-btn>
          <v-btn
            size="x-small"
            @click="openMapOperation(editor, 'aes')"
          >
            AES 데이터 생성
          </v-btn>
        </MapTools>
        <div class="mgs-map position-relative overflow-hidden flex-grow-1">
          <slot />
          <div
            class="map-compass position-absolute"
            role="img"
            :aria-label="'지도 나침반, 화면 위쪽은 ' + mapTopDirections[editor.viewTurns] + '쪽'"
            :style="{ '--map-heading': editor.viewTurns * 90 + 'deg' }"
          >
            <span style="grid-area: north">N</span>
            <span style="grid-area: east">E</span>
            <span style="grid-area: south">S</span>
            <span style="grid-area: west">W</span>
          </div>
        </div>
      </div>
      <div
        v-show="right"
        class="side right"
        :style="{ width: rightWidth + 'px' }"
      >
        <PanelDivider
          v-model="rightWidth"
          side="right"
        />
        <MapInspector
          ref="inspector"
          @edit="selectedEditor = $event"
          @close="togglePanel('right')"
        >
          <slot
            v-if="!nodeEditor"
            name="node-editor"
          />
        </MapInspector>
      </div>
      <div
        v-if="narrow && overlay && !maximized"
        class="scrim"
        @click="overlay = undefined"
      />
    </div>
    <MapTray
      @edit="selectedEditor = $event"
      @verify="verify"
      @review="openReview"
      @focus="emit('focus', $event)"
    />
    <footer
      class="mgs-status studio-status"
      data-testid="mgs-status"
    >
      <span>Map {{ editor.document.legacy?.version ?? 25 }}</span>
      <span class="status-coordinates">
        X {{ Math.trunc(cursor.x) }}　Y {{ Math.trunc(cursor.y) }} {{ editor.document.units }}
      </span>
      <span>× {{ zoom.toFixed(3) }}</span>
      <span
        class="text-truncate flex-grow-1"
        role="status"
        :title="editor.message"
      >
        {{ editor.message }}
      </span>
      <span class="d-none d-md-inline">
        Node {{ editor.document.nodes.length }}　Path {{ editor.document.edges.length }}　Port
        {{ editor.document.ports.length }}
      </span>
      <span>
        {{ t('selected') }}
        {{ selected.length + Number(!!editor.selectedPortId) + Number(!!editor.selectedEdge) }}
      </span>
      <span>{{ editor.readOnly ? t('readOnly') : editor.dirty ? t('unsaved') : t('saved') }}</span>
    </footer>
    <MapCopyDialog
      v-if="copyOpen"
      @close="copyOpen = false"
    />
    <DatabaseDialog
      v-if="dataTool === 'database'"
      @close="dataTool = undefined"
    />
    <DppTest
      v-else-if="dataTool === 'dpp'"
      @close="dataTool = undefined"
    />
    <ProjectIniDialog
      v-else-if="dataTool === 'agv' || dataTool === 'draw' || dataTool === 'grid'"
      :key="dataTool"
      :kind="dataTool"
      @close="dataTool = undefined"
    />
    <MapDataDialog
      v-else-if="dataTool"
      :key="dataTool"
      :kind="dataTool"
      @close="dataTool = undefined"
    />
    <!-- 진입 애니메이션 중 선택 목록이 변하는 입력 폭을 반복 측정하는 현상 방지 -->
    <AppDialog
      v-model="nodeEditor"
      title="노드 편집"
      :transition="false"
      max-width="560"
      :retain-focus="false"
      apply-form="map-node-edit-form"
      apply-label="Edit"
      apply-test-id="apply"
      :apply-disabled="!editor.selectedNode || !!editor.editBlockReason"
    >
      <slot name="node-editor" />
    </AppDialog>
    <AppDialog
      v-model="editor.curveSettingsOpen"
      title="곡선 설정"
      max-width="420"
      card-test-id="curve-settings"
      apply-form="curve-settings-form"
      apply-test-id="curve-settings-apply"
    >
      <form
        id="curve-settings-form"
        class="d-flex flex-column ga-2"
        @submit.prevent="applyCurveSettings"
      >
        <FormField
          label="Radius (mm)"
          v-slot="{ id: fieldId }"
        >
          <v-text-field
            :id="fieldId"
            v-model.number="curveForm.radius"
            type="number"
            min="1"
            max="100000000"
            step="1"
            required
            data-testid="curve-radius"
          />
        </FormField>
        <FormField
          label="Curve Degree (°)"
          v-slot="{ id: fieldId }"
        >
          <v-text-field
            :id="fieldId"
            v-model.number="curveForm.angle"
            type="number"
            min="1"
            max="359"
            step="1"
            required
            data-testid="curve-angle"
          />
        </FormField>
        <FormField
          label="Divide Degree (°)"
          v-slot="{ id: fieldId }"
        >
          <v-text-field
            :id="fieldId"
            v-model.number="curveForm.divide"
            type="number"
            min="1"
            :max="curveForm.angle"
            step="1"
            required
            data-testid="curve-divide"
          />
        </FormField>
        <FormField
          label="Direction"
          v-slot="{ id: fieldId }"
        >
          <select
            v-model.number="curveForm.direction"
            :id="fieldId"
          >
            <option :value="0">One Way</option>
            <option :value="1">Both Ways</option>
          </select>
        </FormField>
      </form>
    </AppDialog>
    <AppDialog
      :model-value="!!report"
      :title="reportTitle"
      max-width="700"
      :show-apply="reportTitle === 'Check Illegal Node'"
      apply-label="Fill Blank IDs"
      :apply-disabled="!!editor.editBlockReason || !selectedGap"
      @update:model-value="report = ''"
      @apply="fillNodeGaps"
    >
      <pre class="report-content">{{ report }}</pre>
      <template v-if="reportTitle === 'Check Illegal Node' && idGaps.length">
        <FormField
          label="빈 번호 구간"
          v-slot="{ id }"
        >
          <v-select
            :id="id"
            :items="idGaps.map((gap) => ({ title: gap.start + ' – ' + gap.end, value: gap }))"
            :model-value="selectedGap"
            @update:model-value="pickGap"
            hide-details
          />
        </FormField>
        <FormField
          label="시작 번호"
          v-slot="{ id }"
        >
          <v-text-field
            :id="id"
            v-model.number="gapStart"
            type="number"
            min="1"
            hide-details
            data-testid="gap-start"
          />
        </FormField>
        <FormField
          label="종료 번호"
          v-slot="{ id }"
        >
          <v-text-field
            :id="id"
            v-model.number="gapEnd"
            type="number"
            min="1"
            hide-details
            data-testid="gap-end"
          />
        </FormField>
        <v-alert
          v-if="!selectedGap"
          type="warning"
          density="compact"
        >
          한 구간 안의 빈 번호만 선택하세요.
        </v-alert>
      </template>
    </AppDialog>
  </section>
  <MapOperations @focus="emit('focus', $event)" />
  <PathPlanTest />
  <BlockReview
    v-model="editor.blockReview"
    :exceptions="editor.showExceptions"
    @focus="emit('focus', $event)"
  />
  <SelectedMapEditor
    v-model="selectedEditor"
    @focus="emit('focus', $event)"
  />
  <AreaEditor />
  <TeachingEditor />
  <DrawingLayout
    v-model="layoutOpen"
    :map="editor.document"
    @apply="applyLayout"
    @remove="!editor.editBlockReason && editor.setLayout()"
  />
</template>

<style scoped lang="scss">
.mgs-workspace {
  flex: 1;
  min-height: 0;
  min-width: 0;
  color: var(--text);
  background: var(--surface);
  --mgs-border: var(--border);
}
.map-layout {
  min-height: 0;
  overflow: hidden;
}
.map-column {
  min-width: 0;
  flex-basis: 0;
}
.narrow .left {
  left: var(--studio-rail);
}
.mgs-map {
  min-width: 0;
  container-type: inline-size;
  flex-basis: 0;
  background: var(--canvas);
}
.side {
  position: relative;
  min-width: 0;
  max-width: 30%;
  background: var(--surface);
  flex: none;
}
.left {
  border-right: 1px solid var(--border);
}
.right {
  border-left: 1px solid var(--border);
}
.narrow .side {
  position: absolute;
  inset-block: 0;
  max-width: 90%;
  z-index: 7;
  box-shadow: var(--shadow);
}
.narrow .right {
  right: 0;
}
.scrim {
  position: absolute;
  inset: 0;
  z-index: 6;
}
.map-compass {
  display: grid;
  right: var(--space-3);
  bottom: var(--space-3);
  width: 64px;
  aspect-ratio: 1;
  padding: 4px;
  grid-template-areas:
    '. north .'
    'west needle east'
    '. south .';
  grid-template-columns: repeat(3, 1fr);
  grid-template-rows: repeat(3, 1fr);
  place-items: center;
  border: 1px solid var(--mgs-border);
  border-radius: 50%;
  background: color-mix(in srgb, var(--surface) 94%, transparent);
  color: var(--text-secondary);
  font-size: 10px;
  font-weight: 700;
  pointer-events: none;
  transform: rotate(var(--map-heading));
}
.map-compass span {
  transform: rotate(calc(-1 * var(--map-heading)));
}
.map-compass::before {
  grid-area: needle;
  width: 10px;
  height: 21px;
  clip-path: polygon(50% 0, 100% 50%, 50% 100%, 0 50%);
  background: linear-gradient(var(--accent) 50%, var(--text-muted) 50%);
  content: '';
}

@container (max-width:640px) {
  .map-compass {
    bottom: 76px;
  }
}
.report-content {
  white-space: pre-wrap;
  font:
    13px/1.8 Pretendard,
    'Pretendard',
    monospace;
}
</style>
