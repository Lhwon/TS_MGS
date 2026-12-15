<!--
/**
  파일명: MapViewport.vue
  설명: 지도 렌더러 수명주기와 우클릭 메뉴 및 노드 입력을 연결하는 뷰포트
  작성자: 이희원
  작성일자: 2026-11-18
 */
-->
<script setup lang="ts">
import FormField from '@/shared/ui/FormField.vue'
import AppDialog from '@/shared/ui/AppDialog.vue'
import { ref, shallowRef, watch } from 'vue'
import { useMapDrafts } from '../model/useMapDrafts.ts'
import { useMapPicking } from '../model/useMapPicking.ts'
import { useMapContextMenu } from '../model/useMapContextMenu.ts'
import { useMapInteraction } from '../model/useMapInteraction.ts'
import { useVehiclePreview } from '../model/useVehiclePreview.ts'
import { useMapViewport, type Scene } from '../model/useMapViewport.ts'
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
const addX = ref<HTMLInputElement>()

const scene = shallowRef<Scene>()
/** 지도 표시 레이어 조회 */
const layers = () => props.layers
const picking = useMapPicking(editor)
const { nodesById, routes, repeatRoutes, hasIncoming } = picking
const drafts = useMapDrafts(editor, scene, picking)
const {
  referenceFrom,
  referenceTo,
  referenceDistance,
  calibrationError,
  calibrate,
  draft,
  draftCurve,
  draftPoint,
  toggleOffset,
  draftKey,
  repeat,
  repeatError,
  applyRepeat,
  add,
  previewPointer,
  clearPointerPreview,
} = drafts
const context = useMapContextMenu(editor, host, picking, drafts)
const {
  menu,
  menuElement,
  portMenu,
  shapeMenu,
  contextData,
  insertTarget,
  canFit,
  canAdd,
  chooseNode,
  closeMenu,
  shapeAction,
  portAction,
  objectMenuKey,
  menuAction,
  menuKey,
  handleMapContextMenu,
} = context
const {
  vehicleDegrees,
  vehicleConfig,
  vehicleCount,
  placeVehicle,
  placeSelected,
  loadVehicleConfig,
  clearVehicles,
} = useVehiclePreview(editor, scene, picking, closeMenu)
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
  pathPoints: () =>
    editor.pathPlanPreview.flatMap((id) => {
      const node = nodesById.value.get(id)
      return node ? [node] : []
    }),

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
  () => draft.open,
  (open) => {
    if (open) addX.value?.focus()
  },
  { flush: 'post' },
)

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
    <div
      v-if="portMenu"
      ref="menuElement"
      class="mgs-context-menu position-absolute pa-2"
      role="menu"
      tabindex="-1"
      :style="{ left: `${portMenu.left}px`, top: `${portMenu.top}px` }"
      @pointerdown.stop
      @keydown.stop="objectMenuKey"
      @keydown.esc.stop="closeMenu"
    >
      <strong>
        {{
          portMenu.groupId
            ? `포트 그룹 ${portMenu.groupId}`
            : portMenu.id
              ? `포트 ${portMenu.id}`
              : '포트를 추가할 수 있습니다'
        }}
      </strong>
      <v-btn
        role="menuitem"
        :disabled="!!editor.editBlockReason || portMenu.nodeId === null"
        @click="portAction('add')"
      >
        [A] 포트 추가
      </v-btn>
      <v-btn
        role="menuitem"
        :disabled="!portMenu.id"
        @click="portAction('edit')"
      >
        [E] 포트 편집
      </v-btn>
      <v-btn
        role="menuitem"
        :disabled="!!editor.editBlockReason || !portMenu.id"
        @click="portAction('delete')"
      >
        [D] 삭제
      </v-btn>
      <hr />
      <v-btn
        role="menuitem"
        :disabled="!!editor.editBlockReason || !portMenu.id"
        @click="portAction('front')"
      >
        Bring to Front
      </v-btn>
      <v-btn
        role="menuitem"
        :disabled="!!editor.editBlockReason || !portMenu.id"
        @click="portAction('back')"
      >
        Send to Back
      </v-btn>
      <v-btn
        role="menuitem"
        :disabled="!!editor.editBlockReason || !portMenu.id"
        @click="portAction('forward')"
      >
        Bring Forward
      </v-btn>
      <v-btn
        role="menuitem"
        :disabled="!!editor.editBlockReason || !portMenu.id"
        @click="portAction('backward')"
      >
        Send Backward
      </v-btn>
      <hr />
      <v-btn
        role="menuitem"
        :disabled="!portMenu.id"
        @click="portAction('schedule')"
      >
        포트 SCMD 설정
      </v-btn>
      <v-btn
        role="menuitem"
        :disabled="!!editor.editBlockReason || portMenu.nodeId === null"
        @click="portAction('addGroup')"
      >
        포트 그룹 추가
      </v-btn>
      <v-btn
        role="menuitem"
        :disabled="portMenu.groupId === null"
        @click="portAction('editGroup')"
      >
        포트 그룹 편집
      </v-btn>
      <v-btn
        role="menuitem"
        :disabled="!!editor.editBlockReason || portMenu.groupId === null"
        @click="portAction('deleteGroup')"
      >
        포트 그룹 삭제
      </v-btn>
    </div>
    <div
      v-if="shapeMenu"
      ref="menuElement"
      class="mgs-context-menu position-absolute pa-2"
      role="menu"
      tabindex="-1"
      :style="{ left: `${shapeMenu.left}px`, top: `${shapeMenu.top}px` }"
      @pointerdown.stop
      @keydown.stop="objectMenuKey"
      @keydown.esc.stop="closeMenu"
    >
      <strong>도형 {{ shapeMenu.id }}</strong>
      <v-btn
        role="menuitem"
        @click="shapeAction('edit')"
      >
        도형 편집
      </v-btn>
      <v-btn
        role="menuitem"
        :disabled="!!editor.editBlockReason"
        @click="shapeAction('move')"
      >
        도형 이동
      </v-btn>
      <v-btn
        role="menuitem"
        :disabled="!!editor.editBlockReason"
        @click="shapeAction('delete')"
      >
        도형 삭제
      </v-btn>
    </div>
    <div
      v-if="menu"
      ref="menuElement"
      class="mgs-context-menu position-absolute pa-2"
      role="menu"
      tabindex="-1"
      :style="{ left: `${menu.left}px`, top: `${menu.top}px` }"
      @keydown.stop="menuKey"
      @pointerdown.stop
    >
      <template v-if="menu.candidates.length > 1">
        <strong>겹친 노드 선택</strong>
        <v-btn
          v-for="id in menu.candidates"
          :key="id"
          role="menuitem"
          @click="chooseNode(id)"
        >
          N{{ id }} · {{ nodesById.get(id)?.name }} ({{ nodesById.get(id)?.x }},
          {{ nodesById.get(id)?.y }})
        </v-btn>
      </template>
      <strong v-else>
        {{ menu.id === null ? '이 위치에 노드를 추가할 수 있습니다.' : `노드 ${menu.id} 선택됨` }}
      </strong>
      <template v-if="menu.candidates.length < 2 && !editor.vehiclePreviewMode">
        <v-btn
          role="menuitem"
          data-testid="context-add"
          :disabled="!canAdd"
          @click="menuAction('add')"
        >
          [A] 노드 추가
        </v-btn>
        <hr />
        <v-btn
          role="menuitem"
          :disabled="
            menu.id === null || !!editor.document.nodes.find((n) => n.id === menu?.id)?.curve
          "
          @click="menuAction('edit')"
        >
          [E] 노드 편집
        </v-btn>
        <v-btn
          role="menuitem"
          :disabled="
            menu.id === null ||
            !routes.some(({ from, to }) => from.id === menu?.id || to.id === menu?.id)
          "
          @click="menuAction('path')"
        >
          [Q] 경로 편집
        </v-btn>
        <v-btn
          role="menuitem"
          :disabled="menu.id === null || !hasIncoming(menu.id)"
          @click="menuAction('pathSetting')"
        >
          [S] 연결 경로 설정
        </v-btn>
        <hr />
        <v-btn
          role="menuitem"
          :disabled="
            !!editor.editBlockReason ||
            menu.id === null ||
            !!editor.document.nodes.find((n) => n.id === menu?.id)?.curve
          "
          @click="menuAction('delete')"
        >
          [D] 삭제
        </v-btn>
        <v-btn
          role="menuitem"
          :disabled="!!editor.editBlockReason || !repeatRoutes(menu.id).length"
          @click="menuAction('repeat')"
        >
          [R] 반복 삽입
        </v-btn>
        <v-btn
          role="menuitem"
          :disabled="!!editor.editBlockReason || !insertTarget"
          @click="menuAction('insert')"
        >
          [I] 노드 한 개 삽입
        </v-btn>
        <details
          v-if="canFit"
          data-fit-options
        >
          <summary>[F] 정렬 후 연결</summary>
          <v-btn
            role="menuitem"
            @click="menuAction('fitCurrent')"
          >
            현재 노드를 대상에 맞추기
          </v-btn>
          <v-btn
            role="menuitem"
            @click="menuAction('fitTarget')"
          >
            대상 노드를 현재 노드에 맞추기
          </v-btn>
        </details>
        <hr />
        <v-btn
          role="menuitem"
          :disabled="
            !!editor.editBlockReason ||
            menu.id === null ||
            menu.connection === null ||
            menu.distance >= menu.connectDistance ||
            !!editor.document.nodes.find((n) => n.id === menu?.id)?.curve
          "
          @click="menuAction('connect')"
        >
          [C] 연결
        </v-btn>
      </template>
      <details
        v-if="
          menu.candidates.length < 2 &&
          editor.document.units === 'mm' &&
          (editor.vehiclePreviewMode ||
            menu.id !== null ||
            editor.selectedNodeIds.length ||
            vehicleCount)
        "
        :open="editor.vehiclePreviewMode || undefined"
      >
        <summary>차량 배치 미리보기</summary>
        <v-btn
          role="menuitem"
          @click="vehicleConfig?.click()"
        >
          차량 규격 불러오기
        </v-btn>
        <v-btn
          role="menuitem"
          :disabled="menu.id === null"
          @click="placeVehicle(menu.id)"
        >
          우클릭 노드에 배치
        </v-btn>
        <v-btn
          role="menuitem"
          :disabled="!editor.selectedNodeIds.length"
          @click="placeSelected(editor.selectedNodeIds)"
        >
          선택 노드에 배치
        </v-btn>
        <details v-if="menu.id !== null">
          <summary>차량 각도 지정</summary>
          <v-btn
            v-for="degree in vehicleDegrees"
            :key="degree"
            role="menuitem"
            @click="placeVehicle(menu.id, degree)"
          >
            {{ degree }}°
          </v-btn>
        </details>
        <v-btn
          role="menuitem"
          :disabled="!vehicleCount"
          @click="clearVehicles"
        >
          차량 미리보기 지우기
        </v-btn>
      </details>
    </div>
    <input
      ref="vehicleConfig"
      type="file"
      accept=".ini"
      class="d-none"
      @change="loadVehicleConfig"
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
    <form
      v-if="draft.open"
      class="mgs-node-form position-absolute pa-2"
      @submit.prevent="add"
      @pointerdown.stop
      @keydown.stop="draftKey"
    >
      <strong>Add Node · {{ draft.curve ? '커브 노드' : '직선 노드' }}</strong>
      <label class="app-form-field">
        <span class="app-form-field-label">X ( {{ editor.document.units }} )</span>
        <input
          v-model.number="draft.x"
          ref="addX"
          type="number"
          required
          data-testid="add-x"
        />
      </label>
      <label class="app-form-field">
        <span class="app-form-field-label">Y ( {{ editor.document.units }} )</span>
        <input
          v-model.number="draft.y"
          type="number"
          required
        />
      </label>
      <label class="app-form-field">
        <span class="app-form-field-label">Connected Node</span>
        <select v-model="draft.connection">
          <option :value="null">없음</option>
          <option
            v-for="node in editor.document.nodes.filter((n) => !n.curve)"
            :key="node.id"
            :value="node.id"
          >
            {{ node.id }}
          </option>
        </select>
      </label>
      <div class="d-flex ga-1 flex-wrap">
        <v-btn
          type="button"
          size="small"
          :active="draft.pickX"
          @click="draft.pickX = !draft.pickX"
        >
          X 지정
        </v-btn>
        <v-btn
          type="button"
          size="small"
          :active="draft.pickY"
          @click="draft.pickY = !draft.pickY"
        >
          Y 지정
        </v-btn>
        <v-btn
          type="button"
          size="small"
          :active="draft.offset"
          :disabled="draft.connection === null || draft.curve"
          @click="toggleOffset"
        >
          Offset
        </v-btn>
      </div>
      <small v-if="draft.offset">
        적용 좌표 X {{ draftPoint.x }}, Y {{ draftPoint.y }} {{ editor.document.units }}
      </small>
      <v-btn-toggle
        v-model="draft.direction"
        mandatory
        density="compact"
        color="primary"
        aria-label="경로 방향"
      >
        <v-btn
          type="button"
          :value="0"
        >
          단방향
        </v-btn>
        <v-btn
          type="button"
          :value="1"
        >
          양방향
        </v-btn>
      </v-btn-toggle>
      <template v-if="draft.curve">
        <v-btn
          type="button"
          @click="draft.curve = false"
        >
          직선으로 변경 (S)
        </v-btn>
        <label class="app-form-field">
          <span class="app-form-field-label">Radius (mm)</span>
          <input
            v-model.number="editor.curveOptions.radius"
            type="number"
            min="1"
            step="1"
            :disabled="editor.curveOptions.dynamicRadius"
            required
            data-testid="add-curve-radius"
          />
        </label>
        <label class="app-form-field">
          <span class="app-form-field-label">Curve Degree (°)</span>
          <input
            v-model.number="editor.curveOptions.angle"
            type="number"
            min="1"
            max="359"
            step="1"
            required
            data-testid="add-curve-angle"
          />
        </label>
        <label class="app-form-field">
          <span class="app-form-field-label">Divide Degree (°)</span>
          <input
            v-model.number="editor.curveOptions.divide"
            type="number"
            min="1"
            :max="editor.curveOptions.angle"
            step="1"
            required
            data-testid="add-curve-divide"
          />
        </label>
        <small v-if="draftCurve">
          끝점 {{ draftCurve.points.at(-1)?.x }}, {{ draftCurve.points.at(-1)?.y }} mm · 커브 가상
          노드 {{ draftCurve.points.length - 2 }}개
        </small>
      </template>
      <div>
        <v-btn
          type="submit"
          data-testid="confirm-add"
        >
          Add
        </v-btn>
        <v-btn
          type="button"
          @click="draft.open = false"
        >
          Close
        </v-btn>
      </div>
    </form>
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
.mgs-context-menu {
  z-index: 30;
  width: 260px;
  max-height: 100%;
  overflow: auto;
  background: var(--surface);
  color: var(--text);
  border: 1px solid var(--app-border);
  box-shadow: var(--shadow);
  border-radius: 8px;
  font:
    12px 'Pretendard',
    sans-serif;
}
.mgs-node-form {
  z-index: 30;
  width: 260px;
  background: var(--surface);
  color: var(--text);
  border: 1px solid var(--app-border);
  box-shadow: var(--shadow);
  border-radius: 8px;
  font:
    12px 'Pretendard',
    sans-serif;
}
.mgs-context-menu:focus-visible {
  outline-offset: 0;
}
.mgs-context-menu strong {
  display: block;
  padding: var(--space-2);
}
.mgs-context-menu summary {
  cursor: pointer;
  padding: 6px 8px;
}
.mgs-context-menu details button {
  padding-inline-start: var(--space-6);
}
.mgs-context-menu button {
  display: flex;
  justify-content: flex-start;
  width: 100%;
  padding-inline: var(--space-2);
  text-align: start;
  border: 0;
  background: transparent;
  color: inherit;
}
.mgs-context-menu button:hover:enabled {
  background: var(--surface-muted);
}
.mgs-context-menu button:focus-visible {
  background: var(--surface-muted);
}
.mgs-context-menu button:disabled {
  color: var(--text-secondary);
  cursor: default;
}
.mgs-context-menu hr {
  border: 0;
  border-top: 1px solid var(--app-border);
  margin: var(--space-1) 0;
}
.mgs-node-form {
  top: 70px;
  max-height: calc(100% - 80px);
  overflow-y: auto;
  right: var(--space-5);
  display: grid;
  gap: var(--space-2);
}
.mgs-node-form label {
  display: grid;
  gap: 4px;
}
.mgs-node-form input {
  width: 100%;
  padding: 6px;
  border: 1px solid var(--app-border);
  background: var(--surface);
  color: var(--text);
}
.mgs-node-form select {
  width: 100%;
  padding: 6px;
  border: 1px solid var(--app-border);
  background: var(--surface);
  color: var(--text);
}
.mgs-node-form > div:last-child button {
  padding: 5px 14px;
  margin-right: 6px;
}
</style>
