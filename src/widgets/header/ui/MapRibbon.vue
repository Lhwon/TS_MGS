<!--
  파일명: MapRibbon.vue
  설명: 지도 편집 리본 구성
  작성자: hwlee
  작성일자: 2026-12-02
-->
<script setup lang="ts">
import FormField from '@/shared/ui/FormField.vue'
import { computed } from 'vue'
import { PORT_DISPLAY_STYLES } from '@/entities/map/model/view.ts'
import { useEditor } from '@/features/map-editor/model/editor.ts'
import { MGS_RIBBON } from '@/features/map-editor/config/ribbon.ts'
import {
  fileTestIds,
  icons,
  ribbonPressed,
  type MapRibbonState,
} from '@/features/map-editor/config/ribbonControls.ts'

const props = defineProps<{ state: MapRibbonState }>()
const editor = useEditor()
const tab = defineModel<string>({ required: true })
const emit = defineEmits<{ close: [] }>()
const portDisplayTypes = ['', ...Object.keys(PORT_DISPLAY_STYLES)]
const activeTab = computed(() => MGS_RIBBON.find((item) => item.name === tab.value)!)
/** 표시 전환은 메뉴를 유지하고 단일 명령 실행 후 메뉴 닫기 */
const run = (id: string, toggle: boolean) => {
  props.state.run(id)
  if (!toggle) emit('close')
}
</script>

<template>
  <div
    class="menu-nav d-flex flex-column pa-1 overflow-y-auto"
    role="tablist"
    aria-label="MGS 작업 메뉴"
    aria-orientation="vertical"
    data-testid="mgs-ribbon"
  >
    <v-btn
      v-for="item in MGS_RIBBON"
      :key="item.name"
      role="tab"
      :aria-selected="tab === item.name"
      :data-tab="item.name"
      :aria-pressed="tab === item.name"
      :text="item.name"
      @click="tab = item.name"
    />
  </div>
  <div
    :key="tab"
    class="menu-commands"
    role="tabpanel"
    :aria-label="tab + ' 명령'"
  >
    <div
      v-for="(group, index) in activeTab.groups"
      :key="index"
      role="group"
      :aria-label="group.name || tab"
      class="d-flex flex-column"
    >
      <div
        v-if="group.name && !group.selector"
        class="menu-heading"
      >
        {{ group.name }}
      </div>
      <FormField
        v-if="group.selector"
        label="Port Type"
        v-slot="{ id }"
      >
        <select
          :id="id"
          v-model="editor.portDisplayType"
          aria-label="Port Type"
        >
          <option
            v-for="name in portDisplayTypes"
            :key="name"
            :value="name"
          >
            {{ name }}
          </option>
        </select>
      </FormField>
      <v-btn
        v-for="button in group.buttons"
        :key="button.id"
        :disabled="!!state.unavailableReason(button.id)"
        :aria-pressed="ribbonPressed(state, button.id, button.toggle)"
        :title="[button.label, state.unavailableReason(button.id)].filter(Boolean).join(' · ')"
        :data-command="button.id"
        :data-testid="fileTestIds[button.id]"
        :prepend-icon="icons[button.id] ? 'mgs:' + icons[button.id] : undefined"
        :text="button.label.trim().replace(/\s+/g, ' ')"
        @click="run(button.id, button.toggle)"
      />
    </div>
  </div>
</template>
