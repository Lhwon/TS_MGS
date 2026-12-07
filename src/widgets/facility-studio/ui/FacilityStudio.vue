<!--
  ● 파일명: FacilityStudio.vue
  ● 설명: 설비 편집기의 작업 화면과 외부 인터페이스 구성
  ● 작성자: 이희원
  ● 작성일자: 2026-11-04
-->
<script setup lang="ts">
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
import ModelDesigner from '@/widgets/facility-studio/ui/ModelDesigner.vue'

const emit = defineEmits<{
  draftDirty: [value: boolean]
  layer: [key: keyof Layers, visible: boolean]
}>()

const props = defineProps<{ layers?: Layers }>()

// 작업 공간에서 소유한 편집 상태를 레이아웃과 외부 인터페이스에 연결
const facility = useFacilityWorkspace(() => props.layers, {
  layer: (key, visible) => emit('layer', key, visible),
  draftDirty: (value) => emit('draftDirty', value),
})
const {
  panelLayout,
  panelPreferences,
  contextOpen,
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

/** 가변 패널의 크기를 적용할 레이아웃 요소 연결 */
const bindPanelLayout = (element: unknown) => {
  panelLayout.value = element instanceof HTMLElement ? element : undefined
}

defineExpose({ ribbon, importGeneratedModel: modelImport.importGeneratedModel })
</script>

<template>
  <section
    class="facility-studio d-flex flex-column"
    aria-label="3D 시설 설계"
    @keydown.esc="cancelInteraction"
  >
    <FacilityToolbar :model="facility.toolbar" />

    <div
      :ref="bindPanelLayout"
      class="facility-layout"
      :class="{ 'with-context': contextOpen, 'with-inspector': inspectorOpen }"
      :style="{
        '--panel-context': panelPreferences.context + 'px',
        '--panel-inspector': panelPreferences.inspector + 'px',
        '--panel-explorer': panelPreferences.explorer + 'px',
      }"
    >
      <aside
        v-show="contextOpen"
        class="facility-context"
      >
        <FacilityContext :model="facility.context" />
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
      <FacilityViewport :model="facility.viewport" />
      <aside
        v-show="inspectorOpen"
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
        <FacilityExplorer :model="facility.explorer" />
        <div
          v-show="!catalogOpen"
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
        <FacilityInspector :model="facility.inspector" />
      </aside>
    </div>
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
.facility-studio :deep(button.v-btn:not(.v-tab)) {
  --button-inner-edge: 0px;
  border: 1px solid var(--button-edge, var(--border));
  font-size: 12px;
}
.facility-layout {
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
  grid-column: 1;
  border-inline-end: 1px solid var(--border);
}
.facility-canvas-wrap {
  grid-column: 2;
}
.facility-property-panel {
  grid-column: 3;
  display: grid;
  grid-template-rows: minmax(0, min(var(--panel-explorer), 68%)) 6px minmax(0, 1fr);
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

@container (max-width: 900px) {
  .facility-layout.with-context {
    --context-track: min(var(--panel-context), max(0px, calc((100% - 280px) / 2)));
  }
  .facility-layout.with-inspector {
    --inspector-track: min(
      var(--panel-inspector),
      max(0px, calc(100% - 280px - var(--context-track)))
    );
  }
}
.facility-studio :deep(h2) {
  font-size: 13px;
  margin: 0 0 12px;
}
.facility-studio :deep(h2 small) {
  color: var(--text-secondary);
  font-weight: normal;
  margin-left: 5px;
}
.facility-studio :deep(.facility-muted) {
  font-size: 11px;
  line-height: 1.65;
  color: var(--text-secondary);
}
</style>
