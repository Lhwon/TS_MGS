<script setup lang="ts">
import FormField from '@/shared/ui/FormField.vue'
import { computed, ref } from 'vue'
import { PORT_DISPLAY_STYLES } from '@/entities/map/model/view.ts'
import { useEditor } from '@/features/map-editor/model/editor.ts'
import { MGS_RIBBON } from '@/features/map-editor/config/ribbon.ts'
import {
  fileTestIds,
  icons,
  viewCommands,
  type MapRibbonState,
} from '@/features/map-editor/config/ribbonControls.ts'

defineProps<{ state: MapRibbonState }>()
const editor = useEditor()
const tab = ref('File')
const portDisplayTypes = ['', ...Object.keys(PORT_DISPLAY_STYLES)]
const activeTab = computed(() => MGS_RIBBON.find((item) => item.name === tab.value)!)
</script>

<template>
  <header
    v-if="!state.hidden"
    class="mgs-ribbon"
    data-testid="mgs-ribbon"
  >
    <div class="ribbon-header">
      <v-tabs
        v-model="tab"
        class="ribbon-tabs"
        aria-label="MGS 작업 메뉴"
        height="32"
        show-arrows="never"
        slider-transition="fade"
        slider-transition-duration="140"
      >
        <v-tab
          v-for="item in MGS_RIBBON"
          :key="item.name"
          :value="item.name"
          :data-tab="item.name"
          aria-controls="mgs-ribbon-commands"
          :ripple="false"
        >
          {{ item.name }}
        </v-tab>
      </v-tabs>
      <div class="ribbon-view d-flex align-center ga-1"><slot /></div>
    </div>
    <div
      id="mgs-ribbon-commands"
      class="ribbon-content"
      :key="tab"
      role="tabpanel"
      :aria-label="`${tab} 명령`"
      tabindex="0"
    >
      <div
        v-for="(group, index) in activeTab.groups"
        :key="index"
        :class="{ 'named-group': group.name, 'ungrouped-ribbon': !group.name }"
        class="ribbon-group"
        role="group"
        :aria-label="group.name || tab"
      >
        <div
          v-if="group.name"
          class="ribbon-group-name"
        >
          {{ group.name }}
        </div>
        <div
          v-if="!group.selector"
          class="ribbon-buttons"
          :class="{
            'view-buttons': group.columns,
            'stacked-buttons': group.name && !group.columns,
            'tile-buttons': !group.name,
            'drawing-buttons': tab === 'Drawing',
          }"
          :style="{ '--ribbon-columns': group.columns }"
        >
          <v-btn
            v-for="button in group.buttons"
            :key="button.id"
            :disabled="state.busy || !state.isSupported(button.id)"
            :class="{
              'large-button': !group.name,
              'magnet-button': button.id === 'BT_x_magnet' || button.id === 'BT_y_magnet',
              checked:
                state.drawingChecks[button.id] ||
                (viewCommands[button.id] && state.layers[viewCommands[button.id]!]),
            }"
            :aria-pressed="
              button.toggle
                ? !!(
                    state.drawingChecks[button.id] ||
                    (viewCommands[button.id] && state.layers[viewCommands[button.id]!])
                  )
                : undefined
            "
            :title="
              state.isSupported(button.id)
                ? button.label.replace(/\s+/g, ' ')
                : `${button.label.replace(/\s+/g, ' ')} · 원본 기능 이관 중`
            "
            :style="{ '--command-width': button.width + 'px' }"
            :data-command="button.id"
            :data-testid="fileTestIds[button.id]"
            @click="state.run(button.id)"
            :prepend-icon="
              tab === 'File' || tab === 'Shape'
                ? 'mgs:' + (icons[button.id] ?? (tab === 'Shape' ? 'port' : 'node'))
                : undefined
            "
            :stacked="!group.name"
            :text="button.label.trim().replace(/ *\n */g, '\n')"
          />
        </div>
        <FormField
          v-else
          label="Port Type"
          v-slot="{ id: fieldId }"
        >
          <select
            :id="fieldId"
            v-model="editor.portDisplayType"
            aria-label="Port Type"
            class="port-type-select"
          >
            <option
              v-for="name in portDisplayTypes"
              :key="name"
              :value="name"
            >
              {{ name || 'All' }}
            </option>
          </select>
        </FormField>
      </div>
    </div>
  </header>
</template>

<style scoped lang="scss">
.mgs-ribbon {
  min-width: 0;
  --mgs-border: var(--border);
  background: var(--surface);
  border-bottom: 1px solid var(--mgs-border);
}

.ribbon-header {
  display: flex;
  align-items: stretch;
  gap: 8px;
  padding: 4px 10px;
  border-bottom: 1px solid var(--mgs-border);
}

.ribbon-view {
  flex-shrink: 0;
  padding-inline-start: 8px;
  border-inline-start: 1px solid var(--mgs-border);
}

.ribbon-view :deep(.text-action) {
  padding-inline: 8px;
}

.ribbon-content {
  display: flex;
  align-items: stretch;
  gap: 12px;
  padding: 8px 12px;
  overflow-x: auto;
  scrollbar-width: thin;
  scrollbar-color: var(--app-border) transparent;
}

.ribbon-content:focus-visible,
.ribbon-tabs :deep(.v-tab:focus-visible),
.ribbon-group :deep(.v-btn:focus-visible) {
  outline-offset: -2px;
}

.ribbon-group {
  flex: 0 0 auto;
}

.named-group {
  padding-inline-end: 12px;
  border-inline-end: 1px solid var(--mgs-border);
}

.named-group:last-child {
  padding-inline-end: 0;
  border: 0;
}

.ribbon-group-name {
  margin-bottom: 5px;
  color: var(--text-secondary);
  font-size: 11px;
  font-weight: 650;
  line-height: 1.2;
}

.ribbon-buttons {
  display: grid;
  gap: 4px;
}

.view-buttons {
  grid-template-columns: repeat(var(--ribbon-columns), max-content);
  grid-auto-rows: minmax(31px, auto);
}

.stacked-buttons {
  grid-template-rows: repeat(2, minmax(31px, auto));
  grid-auto-flow: column;
  grid-auto-columns: max-content;
}

.tile-buttons {
  grid-auto-flow: column;
  grid-auto-columns: max-content;
  grid-template-rows: repeat(2, minmax(32px, auto));
}

.tile-buttons :deep(.v-btn) {
  grid-row: span 2;
}

.drawing-buttons :deep(.magnet-button) {
  grid-row: span 1;
}

.port-type-select {
  width: 112px;
  min-height: 32px;
  padding: 4px 7px;
}
.ribbon-group :deep(.v-btn) {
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

.ribbon-group :deep(.v-btn__content) {
  min-width: 0;
  justify-content: center;
  white-space: normal;
  overflow-wrap: anywhere;
}

.ribbon-group :deep(.large-button) {
  min-height: 68px;
  padding: 6px 8px;
}

.stacked-buttons :deep(.v-btn) {
  width: max(94px, var(--command-width));
  min-height: 38px;
}

.ribbon-group :deep(.v-btn__content) {
  white-space: pre-line;
}

.drawing-buttons :deep(.magnet-button) {
  min-height: 31px;
  padding-block: 3px;
}

.large-button :deep(.v-btn__prepend) {
  --mgs-icon-size: 24px;
  color: var(--accent);
  flex-shrink: 0;
}

@media (max-height: 650px) {
  .ribbon-content {
    padding-block: 5px;
  }
}

@container (max-width: 530px) {
  .ribbon-header {
    flex-wrap: wrap;
    row-gap: 2px;
  }

  .ribbon-tabs {
    order: 1;
    flex-basis: 100%;
  }

  .ribbon-view {
    margin-inline-start: auto;
    padding-inline-start: 0;
    border: 0;
  }
}
</style>
