<!--
  파일명: FacilityStudio.vue
  설명: 설비 편집기의 작업 화면과 외부 인터페이스 구성
  작성자: 이희원
  작성일자: 2026-11-04
-->
<script setup lang="ts">
import { canvasFocus, useCompactWorkspace } from '@/shared/theme/workspace.ts'
import { defineAsyncComponent, inject, computed, ref, watch } from 'vue'
import WorkspaceTray from '@/shared/ui/WorkspaceTray.vue'
import { useFacilityWorkspace } from '@/widgets/facility-studio/model/useFacilityWorkspace.ts'
import type { Layers } from '@/entities/map/model/view.ts'
import DrawingLayout from '@/features/drawing-import/ui/DrawingLayout.vue'
import FacilityToolbar from '@/widgets/facility-studio/ui/FacilityToolbar.vue'
import FacilityViewport from '@/widgets/facility-studio/ui/FacilityViewport.vue'
import FacilityContext from '@/widgets/facility-studio/ui/FacilityContext.vue'
import FacilityExplorer from '@/widgets/facility-studio/ui/FacilityExplorer.vue'
import FacilityInspector from '@/widgets/facility-studio/ui/FacilityInspector.vue'
import FacilityCatalogPanel from '@/widgets/facility-studio/ui/FacilityCatalogPanel.vue'
import FacilityTutorialDialogs from '@/widgets/facility-studio/ui/FacilityTutorialDialogs.vue'
import FacilityStatus from '@/widgets/facility-studio/ui/FacilityStatus.vue'
import FacilityModelDialogs from '@/widgets/facility-studio/ui/FacilityModelDialogs.vue'

const emit = defineEmits<{
  inspector: []
  draftDirty: [value: boolean]
  layer: [key: keyof Layers, visible: boolean]
}>()

const props = defineProps<{ layers?: Layers; assistantOpen: boolean }>()
// 모델 편집기를 열 때만 독립 미리보기와 편집 제어 코드 로딩
const ModelDesigner = defineAsyncComponent(
  () => import('@/widgets/facility-studio/ui/ModelDesigner.vue'),
)

// 작업 공간에서 소유한 편집 상태를 레이아웃과 외부 인터페이스에 연결
const facility = useFacilityWorkspace(() => props.layers, {
  layer: (key, visible) => emit('layer', key, visible),
  draftDirty: (value) => emit('draftDirty', value),
})
const {
  panelLayout,
  panelPreferences,
  inspectorOpen,
  catalogOpen,
  sizeLimits,
  startPanelResize,
  movePanelResize,
  finishPanelResize,
  resizePanelByKey,
  map,
  studio,
  sitePreview,
  workspace,
  selectedFloor,
  error,
  layoutOpen,
  applyDrawingLayout,
  attempt,
  modelImport,
  catalogLoading,
  designerOpen,
  editingAsset,
  applyModel,
  ribbon,
  cancelInteraction,
} = facility

const maximized = inject(canvasFocus, ref(false))
const compact = useCompactWorkspace(panelLayout)
const overlay = ref<'left' | 'right'>()
const history = ref<string[]>([])
const left = computed(
  () =>
    !maximized.value && (compact.value ? overlay.value === 'left' : panelPreferences.contextOpen),
)
// 배치된 장면에서 선택 전환 시 카메라와 편집 핸들의 기준 폭 유지
const pinned = ref(false)
const hasInspector = computed(
  () =>
    pinned.value ||
    catalogOpen.value ||
    studio.document.instances.length > 0 ||
    !!selectedFloor.value ||
    workspace.value === 'building',
)
const right = computed(
  () =>
    !maximized.value &&
    !props.assistantOpen &&
    (compact.value ? overlay.value === 'right' : inspectorOpen.value && hasInspector.value),
)
const selected = computed(() =>
  studio.document.instances.filter((item) => studio.selectedIds.includes(item.id)),
)

/** 접힌 카탈로그 및 속성 패널과 탐색기 간 전환 */
const togglePanel = (side: 'left' | 'right') => {
  if (side === 'right' && props.assistantOpen) emit('inspector')
  if (side === 'right' && right.value) catalogOpen.value = false
  if (compact.value) overlay.value = overlay.value === side ? undefined : side
  else if (side === 'left') panelPreferences.contextOpen = !panelPreferences.contextOpen
  else {
    const next = !right.value
    pinned.value = next
    panelPreferences.inspectorOpen = next
  }
}

/** 가변 패널의 크기를 적용할 레이아웃 요소 연결 */
const bindPanelLayout = (element: unknown) => {
  panelLayout.value = element instanceof HTMLElement ? element : undefined
}

/** 하단 목록에서 선택한 설비로 카메라 이동 */
const focusInstance = (id: string) => {
  facility.selectInstances([id])
  facility.inspector.focusSelection()
}

defineExpose({
  practicing: computed(() => !!facility.tutorialSettings.tutorial.value),
  ribbon,
  importGeneratedModel: modelImport.importGeneratedModel,
})

watch(
  () => props.assistantOpen,
  (open) => {
    if (open) overlay.value = undefined
  },
)
watch(catalogOpen, (open) => {
  if (open) {
    emit('inspector')
    overlay.value = 'right'
  } else overlay.value = undefined
})
watch(
  () => error.value || studio.message,
  (value) => {
    if (value)
      history.value = [
        new Date().toLocaleTimeString() + '  ' + value,
        ...history.value.slice(0, 99),
      ]
  },
  { immediate: true },
)
</script>

<template>
  <section
    class="facility-studio d-flex flex-column"
    aria-label="3D 시설 설계"
    @keydown.esc="cancelInteraction"
  >
    <div class="facility-body d-flex flex-grow-1">
      <FacilityToolbar
        v-show="!maximized"
        rail
        :model="facility.toolbar"
        :left="left"
        :right="right"
        @left="togglePanel('left')"
        @right="togglePanel('right')"
      />
      <div
        :ref="bindPanelLayout"
        class="facility-layout"
        :class="{ 'with-context': left, 'with-inspector': right, compact }"
        :style="{
          '--panel-context': panelPreferences.context + 'px',
          '--panel-inspector': panelPreferences.inspector + 'px',
          '--panel-explorer': panelPreferences.explorer + 'px',
        }"
      >
        <aside
          v-show="left"
          :class="{ 'explorer-only': !facility.toolbar.hasContext.value }"
          class="facility-context"
        >
          <FacilityExplorer :model="facility.explorer" />
          <div
            v-show="facility.toolbar.hasContext.value"
            class="facility-splitter explorer-splitter"
            role="separator"
            tabindex="0"
            aria-label="장면 탐색 높이"
            aria-orientation="horizontal"
            :aria-valuemin="sizeLimits.explorer.min"
            :aria-valuemax="sizeLimits.explorer.max"
            :aria-valuenow="panelPreferences.explorer"
            @pointerdown.prevent="startPanelResize('explorer', $event)"
            @pointermove="movePanelResize"
            @lostpointercapture="finishPanelResize"
            @keydown="resizePanelByKey('explorer', $event)"
          />
          <FacilityContext
            v-show="facility.toolbar.hasContext.value"
            :model="facility.context"
          />
          <div
            class="facility-splitter context-splitter"
            role="separator"
            tabindex="0"
            aria-label="작업 설정 너비"
            aria-orientation="vertical"
            :aria-valuemin="sizeLimits.context.min"
            :aria-valuemax="sizeLimits.context.max"
            :aria-valuenow="panelPreferences.context"
            @pointerdown.prevent="startPanelResize('context', $event)"
            @pointermove="movePanelResize"
            @lostpointercapture="finishPanelResize"
            @keydown="resizePanelByKey('context', $event)"
          />
        </aside>
        <FacilityViewport :model="facility.viewport">
          <FacilityToolbar
            :model="facility.toolbar"
            :left="left"
            :right="right"
            @left="togglePanel('left')"
            @right="togglePanel('right')"
          />
        </FacilityViewport>
        <div
          v-if="compact && overlay && !catalogOpen && !maximized"
          class="backdrop"
          @click="togglePanel(overlay)"
        />
        <aside
          v-show="right"
          class="facility-property-panel"
          :class="{ 'with-catalog': catalogOpen }"
        >
          <div
            class="facility-splitter inspector-splitter"
            role="separator"
            tabindex="0"
            aria-label="속성 패널 너비"
            aria-orientation="vertical"
            :aria-valuemin="sizeLimits.inspector.min"
            :aria-valuemax="sizeLimits.inspector.max"
            :aria-valuenow="panelPreferences.inspector"
            @pointerdown.prevent="startPanelResize('inspector', $event)"
            @pointermove="movePanelResize"
            @lostpointercapture="finishPanelResize"
            @keydown="resizePanelByKey('inspector', $event)"
          />
          <FacilityCatalogPanel :model="facility.catalog" />
          <FacilityInspector :model="facility.inspector" />
        </aside>
      </div>
    </div>
    <WorkspaceTray
      :count="studio.selectedIds.length || Number(!!selectedFloor)"
      :issues="Number(!!error)"
    >
      <template #Output>
        <div
          v-for="(line, index) in history"
          :key="index"
          class="py-1"
        >
          {{ line }}
        </div>
      </template>
      <template #Problems>{{ error || '현재 설비 편집 오류 없음' }}</template>
      <template #Selection>
        <v-btn
          v-for="item in selected"
          :key="item.id"
          :text="item.name"
          @click="focusInstance(item.id)"
        />
        <v-btn
          v-if="selected.length"
          text="선택 해제"
          @click="facility.selectInstances([])"
        />
        <span v-else>{{ selectedFloor?.name || '선택된 설비가 없습니다.' }}</span>
      </template>
    </WorkspaceTray>
    <FacilityStatus
      :map="map.document"
      :mode-label="
        sitePreview ? '현장 미리보기' : workspace === 'equipment' ? '설비 배치' : '건물 편집'
      "
      :dirty="studio.dirty || map.dirty"
      :selected="studio.selectedIds.length || Number(!!selectedFloor)"
      :error="error"
      :message="studio.message"
    />
    <DrawingLayout
      v-model="layoutOpen"
      :map="map.document"
      @apply="applyDrawingLayout"
      @remove="attempt(() => map.setLayout())"
    />
    <FacilityTutorialDialogs :model="facility.tutorialSettings" />
    <FacilityModelDialogs
      :model="modelImport"
      :busy="studio.busy"
      :catalog-loading="catalogLoading"
    />
    <ModelDesigner
      v-if="designerOpen"
      :asset="editingAsset"
      :apply="applyModel"
      @close="designerOpen = false"
      @dirty="emit('draftDirty', $event)"
    />
  </section>
</template>

<style scoped lang="scss">
.facility-studio {
  container-type: inline-size;
  flex: 1;
  overflow: hidden;
  min-height: 0;
  background: var(--surface-muted);
  color: var(--text);
}
.facility-body {
  min-height: 0;
}
.facility-layout {
  min-width: 0;
  position: relative;
  overflow: hidden;
  --context-track: 0px;
  --inspector-track: 0px;
  display: grid;
  grid-template-columns: var(--context-track) minmax(0, 1fr) var(--inspector-track);
  flex: 1 1 auto;
  min-height: 0;
}
.facility-layout.with-context {
  --context-track: min(var(--panel-context), max(180px, calc((100% - 380px) / 2)));
}
.facility-layout.with-inspector {
  --inspector-track: min(
    var(--panel-inspector),
    max(260px, calc(100% - 380px - var(--context-track)))
  );
}
.facility-context {
  display: grid;
  grid-template-rows: minmax(0, min(var(--panel-explorer), 50%)) 6px minmax(0, 1fr);
  grid-column: 1;
  border-inline-end: 1px solid var(--border);
}
.facility-context.explorer-only {
  grid-template-rows: minmax(0, 1fr);
}
.facility-canvas-wrap {
  grid-column: 2;
}
.facility-property-panel {
  grid-column: 3;
  display: grid;
  grid-template-rows: minmax(0, 1fr);
  border-inline-start: 1px solid var(--border);
}
.facility-property-panel.with-catalog {
  grid-template-rows: minmax(0, 1fr);
}
.facility-property-panel > :deep(.model-catalog) {
  border-inline-start: 0;
}
.facility-context,
.facility-property-panel {
  position: relative;
  min-width: 0;
  min-height: 0;
  background: var(--surface);
}
.facility-splitter {
  touch-action: none;
  background: var(--surface-muted);
}
.facility-splitter:hover,
.facility-splitter:focus-visible,
.facility-splitter:active {
  background: var(--accent-soft);
}
.context-splitter,
.inspector-splitter {
  position: absolute;
  z-index: 2;
  inset-block: 0;
  width: 6px;
  cursor: col-resize;
  background: transparent;
}
.context-splitter {
  inset-inline-end: -3px;
}
.inspector-splitter {
  inset-inline-start: -3px;
}
.explorer-splitter {
  cursor: row-resize;
}

.facility-layout.compact {
  grid-template-columns: 0 minmax(0, 1fr) 0;
}
.compact .facility-context,
.compact .facility-property-panel {
  position: absolute;
  inset-block: 0;
  grid-column: auto;
  z-index: 8;
  max-width: 90%;
  box-shadow: var(--shadow);
}
.compact .facility-context {
  left: 0;
  width: var(--panel-context);
}
.compact .facility-property-panel {
  right: 0;
  width: var(--panel-inspector);
}
.backdrop {
  position: absolute;
  inset: 0;
  z-index: 7;
}
.facility-studio :deep(h2) {
  font-size: var(--studio-title);
  margin: 0 0 var(--space-3);
}
.facility-studio :deep(h2 small) {
  color: var(--text-secondary);
  font-weight: normal;
  margin-left: 5px;
}
.facility-studio :deep(.facility-muted) {
  font-size: var(--studio-body);
  line-height: 1.65;
  color: var(--text-secondary);
}
</style>
