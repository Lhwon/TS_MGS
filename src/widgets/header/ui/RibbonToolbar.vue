<!--
  파일명: RibbonToolbar.vue
  설명: 리본 도구와 실행 상태 표시
  작성자: hwlee
  작성일자: 2026-12-02
-->
<script setup lang="ts">
import RibbonStrip from './RibbonStrip.vue'
import type { ToolGroup } from '@/widgets/header/model/ribbon.types.ts'
import {
  mdiWall,
  mdiDoor,
  mdiWindowClosedVariant,
  mdiFloorPlan,
  mdiVectorRectangle,
  mdiVectorPolygon,
  mdiFormatPaint,
  mdiCubeScan,
  mdiViewDashboardOutline,
  mdiCeilingLightOutline,
  mdiAxisArrow,
  mdiWallSconceFlatOutline,
} from '@mdi/js'
import { computed } from 'vue'
import type { FacilityMenu } from '@/features/facility-editor/model/facilityMenu.ts'
import { facilityRibbon, type RibbonCommandId } from '@/widgets/header/config/ribbon.config.ts'
import type { RibbonActions, RibbonGroup } from '@/widgets/header/model/ribbon.types.ts'

const props = defineProps<{
  compact?: boolean
  menu: FacilityMenu
  actions: RibbonActions<RibbonCommandId>
}>()
const emit = defineEmits<{ close: [] }>()
// 형태가 유사한 건물 편집 도구의 식별 아이콘
const symbols: Partial<Record<RibbonCommandId, string>> = {
  'scene.interior-wall': mdiWall,
  'scene.interior-door': mdiDoor,
  'scene.interior-window': mdiWindowClosedVariant,
  'scene.floor-rectangle': mdiVectorRectangle,
  'scene.floor-polygon': mdiVectorPolygon,
  'scene.floor-marking': mdiFormatPaint,
  'scene.building-view.structure': mdiCubeScan,
  'scene.building-view.wall': mdiViewDashboardOutline,
  'scene.building-view.ceiling': mdiFloorPlan,
  'scene.place-ceiling': mdiCeilingLightOutline,
  'scene.wall-mount-tool': mdiWallSconceFlatOutline,
  'scene.place-center': mdiAxisArrow,
}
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
// 빠른 실행과 중복되는 항목은 해당 보기 또는 편집 그룹에서 한 번만 표시
const groupLabels: Partial<Record<FacilityMenu, string[]>> = {
  Facility: ['모델', '배치'],
  Building: ['건물', '작업'],
  Tools: ['도구'],
  View: ['화면'],
  Lighting: ['조명'],
}

const strip = computed<ToolGroup[]>(() =>
  groups.value.map((group, index) => ({
    label: group.label ?? groupLabels[props.menu]?.[index] ?? props.menu,
    buttons: group.buttons.map((b) => ({ ...b, icon: symbols[b.id] ?? 'mgs:' + b.icon })),
  })),
)
/** 포인터 위치를 포함한 설계 명령 전달 */
const run = (id: RibbonCommandId, event: MouseEvent) => {
  props.actions[id].run(event)
  emit('close')
}
</script>

<template>
  <RibbonStrip
    v-if="compact"
    id="facility-ribbon"
    :groups="strip"
    :aria-label="menu + ' 명령'"
  />
  <div
    v-else
    class="menu-commands"
    role="group"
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
      class="d-flex flex-column mb-2"
      :role="group.label ? 'group' : undefined"
      :aria-label="group.label"
    >
      <v-btn
        v-for="button in group.buttons"
        :key="button.id"
        :class="button.class"
        :data-command="button.id"
        :aria-pressed="button.active"
        :disabled="button.disabled"
        @click="run(button.id, $event)"
        :prepend-icon="'mgs:' + button.icon"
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
