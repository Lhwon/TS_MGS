<script setup lang="ts">
import { computed } from 'vue'
import type { FacilityMenu } from '@/features/facility-editor/model/facilityMenu.ts'
import { facilityRibbon, type RibbonCommandId } from '@/widgets/header/config/ribbon.config.ts'
import type { RibbonActions, RibbonGroup } from '@/widgets/header/model/ribbon.types.ts'

const props = defineProps<{ menu: FacilityMenu; actions: RibbonActions<RibbonCommandId> }>()
const groups = computed(() => {
  const definitions: readonly RibbonGroup<RibbonCommandId>[] = facilityRibbon[props.menu]
  return definitions
    .map((group) => ({
      ...group,
      buttons: group.buttons.flatMap((button) => {
        const action = props.actions[button.id]
        return action.visible === false
          ? []
          : [
              {
                ...button,
                active: action.active,
                disabled: action.disabled,
                run: action.run,
                label: action.label ?? button.label,
              },
            ]
      }),
    }))
    .filter((group) => group.buttons.length)
})
</script>

<template>
  <div
    id="facility-ribbon"
    class="facility-command-scroll"
    role="tabpanel"
    :aria-label="menu + ' 명령'"
    tabindex="0"
  >
    <slot
      v-if="menu === 'File'"
      name="file-actions"
    />
    <div
      v-for="(group, index) in groups"
      :key="index"
      class="design-ribbon-commands"
      :class="group.class"
      :role="group.label ? 'group' : undefined"
      :aria-label="group.label"
    >
      <v-btn
        v-for="button in group.buttons"
        :key="button.id"
        :class="button.class"
        :data-testid="button.testId"
        :aria-pressed="button.active"
        :disabled="button.disabled"
        @click="button.run"
        :prepend-icon="'mgs:' + button.icon"
        stacked
        :text="button.label"
      />
      <span
        v-if="group.hint"
        class="text-caption"
      >
        {{ group.hint }}
      </span>
    </div>
  </div>
</template>

<style scoped lang="scss">
.facility-command-scroll {
  display: flex;
  flex: 1 1 auto;
  align-items: center;
  min-width: 0;
  height: 100%;
  padding: 8px 12px;
  overflow-x: auto;
  scrollbar-width: thin;
}
.facility-file-scene {
  padding-inline-start: 10px;
  margin-inline-start: 10px;
  border-inline-start: 1px solid var(--border);
}
</style>
