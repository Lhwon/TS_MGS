<!--
  ● 파일명: MgsWorkspace.vue
  ● 설명: 원본 상단 리본과 Summary 및 하단 로그와 선택 목록을 재현하는 평면 작업 화면
  ● 작성자: 이희원
  ● 작성일자: 2026-11-18
-->
<script setup lang="ts">
import { computed, onBeforeUnmount, reactive, ref, watch } from 'vue'
import DrawingLayout from '@/features/drawing-import/ui/DrawingLayout.vue'
import type { MapLayout } from '@/entities/map/model/map.ts'
import TeachingEditor from '@/features/map-editor/ui/TeachingEditor.vue'
import AreaEditor from '@/features/map-editor/ui/AreaEditor.vue'
import MapOperations from '@/features/map-editor/ui/MapOperations.vue'
import SelectedMapEditor from '@/features/map-editor/ui/SelectedMapEditor.vue'
import { useEditor } from '@/features/map-editor/model/editor.ts'
import type { Layers } from '@/entities/map/model/view.ts'
import { openMapOperation, togglePortMode } from '@/features/map-editor/model/editorTools.ts'
import { buildMapReport, nodeIdGaps } from '@/entities/map/model/report.ts'
import { useMapRibbonCommands } from '@/widgets/mgs-workspace/model/useMapRibbonCommands.ts'
import type { MapRibbonState } from '@/features/map-editor/config/ribbonControls.ts'
import MgsSummary from '@/widgets/mgs-workspace/ui/MgsSummary.vue'
import PathPlanTest from '@/widgets/mgs-workspace/ui/PathPlanTest.vue'
import BlockReview from '@/widgets/mgs-workspace/ui/BlockReview.vue'

const props = defineProps<{
  busy: boolean
  layers: Layers
  cursor: { x: number; y: number }
  zoom: number
}>()

const emit = defineEmits<{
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
const summary = ref<InstanceType<typeof MgsSummary>>()
const layoutOpen = ref(false)
const blockReview = ref<'fmd' | 'blk' | null>(null)

/** 지도 객체를 유지하며 선택한 배경만 적용하는 수동 명령 */
const applyLayout = (layout: MapLayout) => {
  try {
    editor.setLayout(layout)
    editor.message = '편집용 배경 도면 적용 완료'
  } catch (cause) {
    editor.message = String(cause)
  }
}

/** 배경 도면의 표시 상태 전환 */
const toggleLayout = () =>
  editor.setLayoutVisible(!editor.document.layout?.visible)

const curveForm = reactive({ radius: 1000, angle: 90, divide: 15, direction: 0 })

watch(
  () => editor.curveSettingsOpen,
  (open) => {
    if (open) {
      const { radius, angle, divide, direction } = editor.curveOptions
      Object.assign(curveForm, { radius, angle, divide, direction })
    }
  },
)

/** 반경과 회전각 및 분할각을 검증한 설정 폼의 커브 옵션 적용 */
const applyCurveSettings = () => {
  Object.assign(editor.curveOptions, curveForm)
  editor.curveSettingsOpen = false
}

const hiddenMenu = ref(false)

const nodeEditor = computed({
  get: () => editor.nodeEditorOpen,
  set: (value: boolean) => {
    editor.nodeEditorOpen = value
  },
})

const report = ref('')
const reportTitle = ref('')
const messages = ref<string[]>([])
const selected = computed(() => editor.selectedNodeIds)

watch(
  () => editor.message,
  (message) => {
    messages.value = [
      ...messages.value.slice(-99),
      `${new Date().toLocaleTimeString()}  ${message}`,
    ]
  },
  { immediate: true },
)

const drawingChecks = computed<Record<string, boolean>>(() => ({
  TBT_auto_reverse_orthogonal: editor.drawingOptions.autoReverseOrthogonal,
  TBT_stop_rendering: editor.renderPaused,
  BT_force_curve: editor.curveOptions.force,
  BT_auto_straight_curve: editor.curveOptions.autoSelect,
  BT_curve_reverse: editor.curveOptions.reverse,
  BT_dynamic_radius: editor.curveOptions.dynamicRadius,
  BT_right_angle: editor.drawingOptions.rightAngle,
  BT_x_magnet: editor.drawingOptions.xMagnet,
  BT_y_magnet: editor.drawingOptions.yMagnet,
  BT_select_pre_node: editor.drawingOptions.autoPrevious,
  BT_check_overlab: editor.drawingOptions.checkOverlap,
  TBT_check_auto_conn: editor.drawingOptions.autoConnectDelete,
}))

/** 포트와 도형 편집을 해제하고 차량 배치 전용 우클릭 명령으로 전환 */
const toggleVehiclePreviewMode = () => {
  editor.vehiclePreviewMode = !editor.vehiclePreviewMode
  if (!editor.vehiclePreviewMode) return
  editor.portMode = false
  editor.shapeTool = null
  editor.tool = 'select'
  editor.pathPlanOpen = false
}

/**
 * 선택 목록의 노드를 선택하고 지도 중심으로 이동하는 목록 탐색
 * @param id 선택한 노드 식별자
 */
const focusSelected = (id: number) => {
  editor.selectedId = id
  emit('focus', id)
}

/**
 * 선택한 노드를 원본 별도 속성창에서 편집하는 창 열기
 */
const selectedEditor = ref<'node' | 'path' | 'port' | null>(null)
watch(
  () => editor.mapRevision,
  () => {
    selectedEditor.value = null
  },
)

const idGaps = computed(() => nodeIdGaps(editor.document))

/** 확인 후 누락 노드 번호를 참조와 함께 순서대로 정리 */
const fillNodeGaps = () => {
  if (!idGaps.value.length || editor.readOnly) return

  if (!window.confirm('노드 ID의 빈 구간을 정리하고 경로와 포트 연결을 함께 갱신할까요?')) return

  try {
    editor.renumberNodeIds()
    editor.message = '노드 ID 빈 구간 정리 완료'
    verify('Check Illegal Node')
  } catch (cause) {
    report.value = cause instanceof Error ? cause.message : String(cause)
  }
}

/**
 * 원본 지도와 선택 목록을 기준으로 무결성과 통계 결과를 표시하는 보고서 열기
 * @param title 보고서 창 제목
 */
const verify = (title = 'Map Report') => {
  reportTitle.value = title
  try {
    report.value = buildMapReport(editor.document, editor.sourceName, selected.value.length, title)
  } catch (cause) {
    report.value = cause instanceof Error ? cause.message : String(cause)
  }
}

const { handleRibbonCommand, isRibbonCommandSupported, unregisterCommands } = useMapRibbonCommands({
  editor, layers: () => props.layers, busy: () => props.busy, drawingChecks: () => drawingChecks.value,
  files: {
    open: () => emit('open'), save: () => emit('save'), saveAs: () => emit('saveAs'),
    saveNative: () => emit('saveNative'), folder: () => emit('folder'),
    showFolder: () => emit('showFolder'), create: () => emit('create'),
  },
  setLayer: (key, value) => emit('layer', key, value),
  report: () => report.value, verify, capture: () => summary.value?.capture(),
  openLayout: () => { layoutOpen.value = true },
})
const ribbon = computed<MapRibbonState>(() => ({
  hidden: hiddenMenu.value,
  busy: props.busy,
  layers: props.layers,
  drawingChecks: drawingChecks.value,
  isSupported: isRibbonCommandSupported,
  run: handleRibbonCommand,
}))

defineExpose({ ribbon })
onBeforeUnmount(unregisterCommands)
</script>

<template>
  <section
    class="mgs-workspace"
    :class="{ 'menu-hidden': hiddenMenu, dark: editor.colorMode === 'dark' }"
    data-testid="mgs-workspace"
  >
    <MgsSummary
      v-show="!hiddenMenu"
      ref="summary"
      @focus="emit('focus', $event)"
    />
    <nav
      class="mgs-quick d-flex align-center overflow-x-auto ga-2 px-1"
      aria-label="MGS 빠른 작업"
      data-testid="mgs-quick"
    >
      <v-btn
        icon="mgs:fit"
        size="x-small"
        :title="hiddenMenu ? 'Show Menu' : 'Hide Menu'"
        :aria-label="hiddenMenu ? 'Show Menu' : 'Hide Menu'"
        @click="hiddenMenu = !hiddenMenu"
        style="--mgs-icon-size: 19px"
      />
      <v-btn
        icon="mgs:refresh"
        size="x-small"
        title="Rotate Map"
        aria-label="Rotate Map"
        @click="editor.viewTurns = (editor.viewTurns + 1) % 4"
        style="--mgs-icon-size: 19px"
      />
      <v-btn
        icon="mgs:undo"
        size="x-small"
        :disabled="!editor.canUndo"
        title="Undo"
        data-testid="undo"
        @click="editor.undo()"
        style="--mgs-icon-size: 19px"
      />
      <v-btn
        icon="mgs:redo"
        size="x-small"
        :disabled="!editor.canRedo"
        title="Redo"
        data-testid="redo"
        @click="editor.redo()"
        style="--mgs-icon-size: 19px"
      />
      <v-btn
        size="small"
        :class="{ 'port-mode-active': editor.portMode }"
        data-testid="port-mode"
        @click="togglePortMode(editor)"
      >
        [E] Edit Port
      </v-btn>
      <v-btn
        size="small"
        :class="{ checked: editor.vehiclePreviewMode }"
        :aria-pressed="editor.vehiclePreviewMode"
        :disabled="editor.document.units !== 'mm'"
        @click="toggleVehiclePreviewMode"
      >
        Render VHL
      </v-btn>
      <v-btn size="small" @click="openMapOperation(editor, 'ids')">Set Real ID</v-btn>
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
        :disabled="!editor.document.layout"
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
      <v-btn size="small" @click="emit('capture')">Capture</v-btn>
      <v-btn
        size="small"
        disabled
        title="원본 Map Copy 이관 중"
      >
        Map Copy
      </v-btn>
    </nav>
    <div class="mgs-map position-relative overflow-hidden">
      <slot />
      <div
        v-if="layers.edges || layers.ports"
        class="map-key d-flex align-center ga-3"
        aria-label="지도 범례"
      >
        <span
          v-if="layers.edges"
          class="d-flex align-center ga-1"
        >
          <i :style="{ color: '#' + editor.theme.oneWay.toString(16).padStart(6, '0') }">→</i>
          단방향
        </span>
        <span
          v-if="layers.edges"
          class="d-flex align-center ga-1"
        >
          <i :style="{ color: '#' + editor.theme.bothWays.toString(16).padStart(6, '0') }">↔</i>
          양방향
        </span>
        <span
          v-if="layers.ports"
          class="d-flex align-center ga-1"
        >
          <i>▣</i>
          포트
        </span>
      </div>
    </div>
    <div
      v-if="!hiddenMenu"
      class="mgs-bottom"
      data-testid="mgs-bottom"
    >
      <div
        class="memo-info overflow-y-auto"
        aria-label="작업 내역"
      >
        <div
          v-for="(message, index) in messages"
          :key="index"
        >
          {{ message }}
        </div>
      </div>
      <div
        class="memo-debug overflow-y-auto"
        aria-label="지도 요약"
      >
        Map : {{ editor.sourceName }}
        <br />
        Node {{ editor.document.nodes.length }} / Path {{ editor.document.edges.length }} / Port
        {{ editor.document.ports.length }}
        <br />
        {{ editor.dirty ? 'Modified · Save required' : 'Saved' }}
        <br />
        Space + Left Drag : Pan
      </div>
      <div class="selected-nodes d-flex flex-column">
        <div class="d-flex align-center justify-space-between mb-1">
          <span>Count : {{ selected.length }}</span>
          <v-btn
            size="x-small"
            @click="editor.clearSelection()"
          >
            Clear
          </v-btn>
        </div>
        <div class="node-list overflow-y-auto flex-grow-1">
          <v-btn
            v-for="id in selected"
            :key="id"
            size="x-small"
            variant="text"
            @click="focusSelected(id)"
          >
            {{ id }}
          </v-btn>
        </div>
      </div>
      <div
        class="selected-actions"
        role="group"
        aria-label="선택 객체 편집 및 데이터 검증"
      >
        <v-btn
          data-testid="edit-selected-node"
          @click="selectedEditor = 'node'"
        >
          <span>Selected<br />Node Edit</span>
        </v-btn>
        <v-btn @click="selectedEditor = 'path'"><span>Selected<br />Path Edit</span></v-btn>
        <v-btn
          data-testid="edit-map-objects"
          @click="selectedEditor = 'port'"
        >
          <span>Selected<br />Port Edit</span>
        </v-btn>
        <v-btn
          @click="blockReview = 'fmd'"
        >
          <span>Verify<br />Block Data</span>
        </v-btn>
        <v-btn
          @click="blockReview = 'blk'"
        >
          <span>Verify<br />Blocking Data</span>
        </v-btn>
        <v-btn @click="openMapOperation(editor, 'around')"><span>Verify<br />Around Data</span></v-btn>
      </div>
      <div class="map-utilities" aria-label="TS_MGS 도구">
        <v-btn size="x-small" @click="openMapOperation(editor, 'approach')">포트 진입 설정</v-btn>
        <v-btn size="x-small" @click="openMapOperation(editor, 'aes')">AES 데이터 생성</v-btn>
      </div>
    </div>
    <footer
      class="mgs-status d-flex align-center"
      data-testid="mgs-status"
    >
      <span class="status-login text-center">
        Map {{ editor.document.legacy?.version ?? 25 }}{{ editor.dirty ? ' *' : '' }}
      </span>
      <span class="status-coordinates">Real = ({{ Math.trunc(cursor.x) }}, {{ Math.trunc(cursor.y) }})</span>
      <span>Scale = {{ zoom.toFixed(3) }}</span>
      <span
        class="text-truncate flex-grow-1"
        role="status"
      >
        {{ editor.message }}
      </span>
    </footer>
    <v-dialog
      v-model="nodeEditor"
      max-width="420"
      scrollable
    >
      <v-card title="Edit Node">
        <v-card-text class="node-editor-content pa-0"><slot name="node-editor" /></v-card-text>
        <v-card-actions>
          <v-spacer />
          <v-btn @click="nodeEditor = false">Close</v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>
    <v-dialog
      v-model="editor.curveSettingsOpen"
      max-width="420"
    >
      <v-card
        title="Curve Setting"
        data-testid="curve-settings"
      >
        <form
          class="pa-5"
          @submit.prevent="applyCurveSettings"
        >
          <v-text-field
            v-model.number="curveForm.radius"
            label="Radius (mm)"
            type="number"
            min="1"
            max="100000000"
            step="1"
            required
            data-testid="curve-radius"
          />
          <v-text-field
            v-model.number="curveForm.angle"
            class="mt-3"
            label="Curve Degree (°)"
            type="number"
            min="1"
            max="359"
            step="1"
            required
            data-testid="curve-angle"
          />
          <v-text-field
            v-model.number="curveForm.divide"
            class="mt-3"
            label="Divide Degree (°)"
            type="number"
            min="1"
            :max="curveForm.angle"
            step="1"
            required
            data-testid="curve-divide"
          />
          <label class="d-block mt-3">
            Direction
            <select
              v-model.number="curveForm.direction"
              class="curve-direction pa-2 ml-2"
            >
              <option :value="0">One Way</option>
              <option :value="1">Both Ways</option>
            </select>
          </label>
          <div class="d-flex justify-end ga-2 mt-4">
            <v-btn @click="editor.curveSettingsOpen = false">Cancel</v-btn>
            <v-btn
              type="submit"
              color="primary"
              variant="flat"
              data-testid="curve-settings-apply"
            >
              Apply
            </v-btn>
          </div>
        </form>
      </v-card>
    </v-dialog>
    <v-dialog
      :model-value="!!report"
      max-width="700"
      @update:model-value="
        (value) => {
          if (!value) report = ''
        }
      "
    >
      <v-card :title="reportTitle">
        <v-card-text>
          <pre class="report-content">{{ report }}</pre>
        </v-card-text>
        <v-card-actions>
          <v-btn v-if="reportTitle === 'Check Illegal Node'" :disabled="editor.readOnly || !idGaps.length" @click="fillNodeGaps">
            Fill Blank IDs
          </v-btn>
          <v-spacer />
          <v-btn @click="report = ''">Close</v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>
  </section>
  <MapOperations @focus="emit('focus', $event)" />
  <PathPlanTest />
  <BlockReview v-model="blockReview" @focus="emit('focus', $event)" />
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
    @remove="editor.setLayout()"
  />
</template>

<style scoped lang="scss">
// 명령과 지도 및 하단 작업 영역의 크기를 내용에 맞춰 배치하는 작업 화면
.mgs-workspace {
  --mgs-panel: var(--surface);
  --mgs-tab: var(--surface-muted);
  --mgs-border: var(--border);
  container-type: inline-size;
  display: grid;
  flex: 1;
  min-height: 0;
  min-width: 0;
  grid-template-columns: clamp(156px, 20%, 280px) minmax(0, 1fr);
  grid-template-rows: minmax(39px, auto) minmax(0, 1fr) auto 28px;
  color: var(--text);
  background: var(--mgs-panel);
}

.selected-actions :deep(.v-btn) {
  width: var(--command-width, 100%);
  min-width: 0;
  height: auto;
  min-height: 34px;
  padding: 4px 7px;
  --button-inner-edge: 0px;
  border: 1px solid var(--button-edge);
  font-size: 12px;
  font-weight: 550;
  line-height: 1.22;
  text-align: center;
}

.selected-actions :deep(.v-btn__content) {
  min-width: 0;
  justify-content: center;
  white-space: normal;
  overflow-wrap: anywhere;
}

.mgs-summary {
  grid-column: 1;
  grid-row: 1 / 3;
}
.mgs-quick {
  background: var(--surface-muted);
  grid-column: 2;
  grid-row: 1;
  border-bottom: 1px solid var(--mgs-border);
  white-space: nowrap;
  scrollbar-width: thin;
  scrollbar-color: var(--app-border) transparent;
}
.mgs-quick :deep(.v-btn) {
  height: 27px;
  min-width: 30px;
  padding: 0 5px;
  --button-inner-edge: 0px;
  border: 1px solid var(--button-edge);
  font-size: 12px;
  flex-shrink: 0;
}
.mgs-map {
  grid-column: 2;
  grid-row: 2;
  min-height: 0;
  background: var(--canvas);
}
.map-key {
  position: absolute;
  right: 12px;
  bottom: 10px;
  padding: 4px 9px;
  border: 1px solid var(--mgs-border);
  border-radius: 8px;
  background: var(--surface);
  color: var(--text-secondary);
  font-size: 11px;
  pointer-events: none;
}
.map-key i {
  font-style: normal;
  font-weight: 750;
}
.mgs-bottom {
  grid-column: 1 / -1;
  grid-row: 3;
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1.35fr) clamp(102px, 13cqw, 200px) clamp(222px, 25cqw, 340px);
  grid-template-rows: minmax(0, 108px) auto;
  gap: 5px 8px;
  padding: 7px 10px 5px;
  border-top: 1px solid var(--mgs-border);
  background: var(--surface-muted);
}

.memo-info,
.memo-debug,
.selected-nodes,
.selected-actions {
  min-width: 0;
  border: 1px solid var(--mgs-border);
  background: var(--surface);
  border-radius: 9px;
  padding: 6px;
}

.memo-info,
.memo-debug {
  min-height: 0;
  contain: size;
  padding: 7px 9px;
  color: var(--text-secondary);
  font-size: 11px;
  line-height: 1.6;
  overflow-wrap: anywhere;
}

.memo-info {
  white-space: pre-wrap;
}

.selected-nodes {
  min-height: 0;
  contain: size;
  font-size: 12px;
}

.node-list {
  min-height: 0;
}

.selected-actions {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  grid-template-rows: repeat(2, minmax(0, 1fr));
  gap: 5px;
}

.map-utilities {
  grid-column: 4;
  display: flex;
  gap: 4px;
}

.map-utilities :deep(.v-btn) {
  min-width: 0;
  flex: 1;
  padding-inline: 4px;
}

@container (max-width: 600px) {
  .mgs-bottom {
    grid-template-columns: minmax(0, 1fr) minmax(0, 1fr) 82px minmax(205px, 1fr);
    gap: 4px;
    padding-inline: 5px;
  }

  .mgs-status .status-login {
    width: auto;
  }
}

@media (max-height: 650px) {
  .mgs-bottom {
    grid-template-rows: 90px auto;
  }
}

@container (max-width: 430px) {
  .mgs-bottom {
    grid-template-columns: repeat(2, minmax(0, 1fr)) 80px;
    grid-template-rows: 58px 74px auto;
  }

  .status-coordinates {
    display: none;
  }

  .selected-actions,
  .map-utilities {
    grid-column: 1 / -1;
  }
}

.mgs-status {
  background: var(--surface-muted);
  color: var(--text-secondary);
  grid-column: 1 / -1;
  grid-row: 4;
  gap: 8px;
  font-size: 12px;
  border-top: 1px solid var(--mgs-border);
  overflow: hidden;
}
.mgs-status > span {
  padding: 0 8px;
  border-right: 1px solid var(--mgs-border);
  white-space: nowrap;
}
.mgs-status .status-login {
  width: clamp(64px, 12vw, 150px);
  background: var(--accent-soft);
  color: var(--accent);
  flex-shrink: 0;
}
.node-editor-content {
  max-height: 70vh;
}
.node-editor-content :deep(.inspector-panel) {
  min-height: 580px;
}
.curve-direction {
  background: var(--input-bg);
  border: 1px solid var(--border);
  border-radius: 6px;
  color: var(--text);
}
.report-content {
  white-space: pre-wrap;
  font:
    13px/1.8 Pretendard,
    'Pretendard',
    monospace;
}
.menu-hidden {
  grid-template-columns: minmax(0, 1fr);
  grid-template-rows: 38px minmax(0, 1fr) 0 29px;
}
.menu-hidden .mgs-map,
.menu-hidden .mgs-quick {
  background: var(--surface-muted);
  grid-column: 1;
}
</style>
