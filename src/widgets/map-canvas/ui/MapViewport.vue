<!--
/**
  파일명: MapViewport.vue
  설명: 지도 렌더러 수명주기와 우클릭 메뉴 및 노드 입력을 연결하는 뷰포트
  작성자: 이희원
  작성일자: 2026-11-18
 */
-->
<script setup lang="ts">
import MapContextMenu from './MapContextMenu.vue'
import NodeAddForm from './NodeAddForm.vue'
import FormField from '@/shared/ui/FormField.vue'
import AppDialog from '@/shared/ui/AppDialog.vue'
import { ref, shallowRef, watch } from 'vue'
import { useMapDrafts } from '../model/useMapDrafts.ts'
import { useMapPicking } from '../model/useMapPicking.ts'
import { useMapContextMenu } from '../model/useMapContextMenu.ts'
import { useMapInteraction } from '../model/useMapInteraction.ts'
import { useVehiclePreview } from '../model/useVehiclePreview.ts'
import { useMapViewport, type Scene } from '../model/useMapViewport.ts'
import PortEditor from '@/features/map-editor/ui/PortEditor.vue'
import ContextDataEditor from '@/features/map-editor/ui/ContextDataEditor.vue'
import { useEditor } from '@/features/map-editor/model/editor.ts'
import type { Layers } from '@/entities/map/model/view.ts'

const props = defineProps<{
  layers: Layers
}>()

const emit = defineEmits<{
  cursor: [x: number, y: number]
  zoom: [value: number]
}>()

const editor = useEditor()
const host = ref<HTMLElement>()
const error = ref('')
const showDrawing = ref(true)

const scene = shallowRef<Scene>()
/** 지도 표시 레이어 조회 */
const layers = () => props.layers
const picking = useMapPicking(editor)
const { repeatRoutes } = picking
const drafts = useMapDrafts(editor, scene, picking)
const {
  referenceFrom,
  referenceTo,
  referenceDistance,
  calibrationError,
  calibrate,
  draft,
  repeat,
  repeatError,
  applyRepeat,
  previewPointer,
  clearPointerPreview,
} = drafts
const context = useMapContextMenu(editor, host, picking, drafts)
const { portEditor, portTarget, contextData, closeMenu, handleMapContextMenu } = context
const vehicles = useVehiclePreview(editor, scene, picking, closeMenu)
const { vehicleConfig, loadVehicleConfig, clearVehicles } = vehicles
const { handleMapClick, handleMapAreaDrag, cancel } = useMapInteraction({
  editor,
  scene,
  layers,
  picking,
  drafts,
  context,
})
const { resetViewport } = useMapViewport({
  scene,
  host,
  editor,
  layers,
  showDrawing,
  events: {
    captureContext: () => editor.captureMapContext(),
    click: handleMapClick,
    context: handleMapContextMenu,
    area: handleMapAreaDrag,
    cursor: (x, y) => {
      const point = previewPointer(x, y)
      emit('cursor', point?.x ?? x, point?.y ?? y)
      return point
    },
    cursorLeave: clearPointerPreview,
    zoom: (value) => emit('zoom', value),
  },

  onDocumentChange: cancel,
  reportError: (message) => {
    error.value = message
  },
})
/**
 * 원본 지도 맞춤 규칙을 렌더러에 전달하는 화면 맞춤
 * @param alternate 여백 없는 원본 맞춤 규칙의 적용 여부
 */
const fit = (alternate = false) => scene.value?.fit(alternate)
/**
 * 지정 노드를 중심으로 지도 화면을 이동하는 포커스 전달
 * @param id 화면 중심에 배치할 노드 식별자
 */
const focus = (id: number) => scene.value?.focus(id)
/**
 * 확대 배수를 지도 렌더러에 전달하는 배율 변경
 * @param factor 현재 화면 배율에 적용할 확대 또는 축소 비율
 */
const zoomBy = (factor: number) => scene.value?.zoomBy(factor)
/**
 * 현재 지도와 라벨의 합성 이미지를 다운로드하는 지도 캡처
 */
const capture = () => {
  const image = scene.value?.capture()
  if (!image) return
  const anchor = document.createElement('a')
  anchor.href = image
  anchor.download = `${editor.sourceName.replace(/\.[^.]+$/, '')}.png`
  anchor.click()
}
/** 커서에서 화면 한 폭과 한 높이 이내의 노드와 포트만 표시 */
const isolate = (cursor: { x: number; y: number }) => {
  const element = host.value
  const scale = scene.value?.getScale()
  if (!element || !scale) return
  const rotated = editor.viewTurns % 2 !== 0
  const width = (10 * (rotated ? element.clientHeight : element.clientWidth)) / scale
  const height = (10 * (rotated ? element.clientWidth : element.clientHeight)) / scale
  editor.focusBounds = { ...cursor, width, height }
}

/** 작업 도면의 표시 결과를 상태 표시줄에 전달 */
const previewDrawing = (step: -1 | 0 | 1) => {
  const message = scene.value?.previewDrawing(step)
  if (message) editor.message = message
}

defineExpose({ fit, focus, zoomBy, capture, isolate, previewDrawing })

watch(
  () => editor.mapRevision,
  () => {
    error.value = ''
    resetViewport(() => {
      contextData.value = undefined
      clearVehicles()
    })
  },
  { flush: 'post' },
)
</script>

<template>
  <div
    ref="host"
    class="map-viewport w-100 h-100 position-absolute"
    @scene-error="error = ($event as CustomEvent).detail"
  >
    <div
      v-if="error"
      class="gpu-error position-absolute pa-5"
      role="alert"
    >
      {{ error }}
    </div>
    <details
      v-if="editor.document.drawing"
      class="drawing-controls position-absolute pa-2"
      data-testid="drawing-controls"
      @pointerdown.stop
      @keydown.stop
    >
      <summary>도면 비율 직접 맞추기</summary>
      <form
        class="mt-2"
        @submit.prevent="calibrate"
      >
        <label class="app-form-field">
          <span class="app-form-field-label">기준 노드 A</span>
          <select
            v-model="referenceFrom"
            required
            data-testid="drawing-reference-from"
          >
            <option :value="null">선택</option>
            <option
              v-for="node in editor.document.nodes.filter((node) => !node.curve)"
              :key="node.id"
              :value="node.id"
            >
              N{{ node.id }}
            </option>
          </select>
        </label>
        <label class="app-form-field">
          <span class="app-form-field-label">기준 노드 B</span>
          <select
            v-model="referenceTo"
            required
            data-testid="drawing-reference-to"
          >
            <option :value="null">선택</option>
            <option
              v-for="node in editor.document.nodes.filter((node) => !node.curve)"
              :key="node.id"
              :value="node.id"
            >
              N{{ node.id }}
            </option>
          </select>
        </label>
        <label class="app-form-field">
          <span class="app-form-field-label">실제 거리 (mm)</span>
          <input
            v-model.number="referenceDistance"
            type="number"
            min="1"
            required
            data-testid="drawing-reference-distance"
          />
        </label>
        <v-btn
          type="submit"
          data-testid="drawing-calibrate"
        >
          축척 적용
        </v-btn>
      </form>
      <p
        v-if="calibrationError"
        role="alert"
      >
        {{ calibrationError }}
      </p>
    </details>
    <MapContextMenu
      :context="context"
      :picking="picking"
      :vehicles="vehicles"
    />
    <input
      ref="vehicleConfig"
      type="file"
      accept=".ini"
      class="d-none"
      @change="loadVehicleConfig"
    />
    <PortEditor
      v-if="portTarget"
      ref="portEditor"
      :target="portTarget"
      @focus="focus"
      @close="portTarget = undefined"
    />
    <ContextDataEditor
      :key="editor.mapRevision"
      v-model="contextData"
    />
    <AppDialog
      :model-value="!!repeat"
      title="반복 삽입"
      max-width="420"
      :apply-disabled="!!editor.editBlockReason"
      apply-label="삽입"
      @update:model-value="repeat = undefined"
      @apply="applyRepeat"
    >
      <template v-if="repeat">
        <FormField
          label="연결 경로"
          v-slot="{ id: fieldId }"
        >
          <v-select
            :id="fieldId"
            v-model="repeat.edgeId"
            :items="
              repeatRoutes(repeat.nodeId).map(({ edge, from, to }) => ({
                title: `N${from.id} → N${to.id}`,
                value: edge.id,
              }))
            "
          />
        </FormField>
        <FormField
          label="삽입 간격 mm"
          v-slot="{ id: fieldId }"
        >
          <v-text-field
            :id="fieldId"
            v-model.number="repeat.spacing"
            type="number"
            min="1"
            step="1"
            @keydown.enter="applyRepeat"
          />
        </FormField>
        <FormField
          label="간격 계산 방향"
          v-slot="{ id: fieldId }"
        >
          <v-select
            :id="fieldId"
            v-model="repeat.origin"
            :items="[
              { title: '현재 노드에서 시작', value: 'start' },
              { title: '연결 노드에서 시작', value: 'end' },
              { title: '양 끝에서 시작', value: 'both' },
            ]"
          />
        </FormField>
        <FormField
          label="간격마다 반복 삽입"
          v-slot="{ id: fieldId }"
        >
          <v-checkbox
            :id="fieldId"
            v-model="repeat.repeat"
            hide-details
          />
        </FormField>
        <p
          v-if="repeatError"
          role="alert"
          class="text-error"
        >
          {{ repeatError }}
        </p>
      </template>
    </AppDialog>
    <NodeAddForm
      v-if="draft.open"
      :drafts="drafts"
    />
  </div>
</template>

<style scoped lang="scss">
// 지도 객체의 선택과 조작을 가로채지 않는 마우스 위치 보조선
:deep(.map-crosshair) {
  position: absolute;
  inset: 18px 0 0 20px;
  pointer-events: none;
  color: var(--text-muted);
  opacity: 0.48;
}

:deep(.map-crosshair:not([hidden])) {
  background:
    linear-gradient(currentColor, currentColor) calc(var(--pointer-x) - 20px) 0 / 1px 100% no-repeat,
    linear-gradient(currentColor, currentColor) 0 calc(var(--pointer-y) - 18px) / 100% 1px no-repeat;
}

// 실제 지도 캡처와 포인터 선택에서 제외되는 작도 치수 표시
:deep(.map-placement-readout) {
  position: absolute;
  inset: 0;
  z-index: 2;
  overflow: hidden;
  pointer-events: none;
  font-variant-numeric: tabular-nums;
  font-size: 12px;
  font-weight: 600;
  color: var(--text);

  span {
    position: absolute;
    left: var(--anchor-x);
    transform: translateX(
      clamp(calc(24px - var(--anchor-x)), -50%, calc(var(--max-x) - var(--anchor-x) - 100%))
    );
    white-space: nowrap;
    background: var(--surface);
    border: 1px solid var(--app-border);
    border-radius: 5px;
    padding: 0 7px;
    line-height: 20px;
  }

  .placement-distance {
    color: var(--accent);
    border-color: currentColor;
  }
}

// 도면 배경과 같은 좌표계의 기준점 및 실제 거리 입력
.drawing-controls {
  z-index: 6;
  top: 40px;
  left: 30px;
  width: 235px;
  max-height: 70%;
  overflow: auto;
  background: var(--surface);
  color: var(--text);
  border: 1px solid var(--border);
  border-radius: 8px;
  box-shadow: var(--shadow);
  font-size: 11px;
}
.drawing-controls label {
  display: block;
  margin-bottom: 6px;
}
.drawing-controls .drawing-checkbox {
  width: 14px;
  height: 14px;
}
.drawing-controls select {
  width: 100%;
  background: var(--input-bg);
  color: var(--text);
  border: 1px solid var(--border);
}
.drawing-controls summary {
  cursor: pointer;
  font-weight: 600;
}
// 화면 구성과 고유 시각 요소에 필요한 컴포넌트 전용 스타일

input {
  font: inherit;
}
input:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 3px;
}
input {
  width: 100%;
  min-width: 0;
  background: var(--input-bg);
  border: 1px solid var(--border);
  border-radius: 6px;
  color: var(--text);
  padding: 10px 12px;
}
input:focus {
  border-color: var(--accent);
}
input:disabled {
  background: var(--surface-muted);
  color: var(--text-muted);
}
input[type='checkbox'] {
  accent-color: var(--accent);
  width: 14px;
  height: 14px;
  cursor: pointer;
}
strong {
  font-weight: 600;
}
.map-viewport {
  inset: 0;
}
.map-viewport > :deep(canvas) {
  display: block;
  touch-action: none;
}
:deep(.map-labels) {
  position: absolute;
  inset: 0;
  pointer-events: none;
}
.gpu-error {
  top: 40%;
  left: 10%;
  right: 10%;
  color: var(--text-secondary);
  background: #4d2829;
  border: 1px solid #895050;
  line-height: 1.8;
  border-radius: 8px;
  z-index: 5;
}
:deep(.mgs-selection-box) {
  position: absolute;
  pointer-events: none;
  border: 1px solid #4488ff;
  background: #4488ff18;
  z-index: 10;
}
:deep(.mgs-selection-box)[data-operation='remove'] {
  border-color: var(--border);
  border-style: dashed;
  background: #ff996618;
}
:deep(.mgs-selection-box)[hidden] {
  display: none;
}
</style>
