<!--
  파일명: RibbonTabs.vue
  설명: 작업 리본 탭 전환
  작성자: hwlee
  작성일자: 2026-12-02
-->
<script setup lang="ts">
import {
  facilityMenus as menus,
  type FacilityMenu,
} from '@/features/facility-editor/model/facilityMenu.ts'

defineProps<{ compact?: boolean }>()
const menu = defineModel<FacilityMenu>({ required: true })
</script>

<template>
  <div
    role="tablist"
    :class="compact ? 'ribbon-nav d-flex' : 'menu-nav d-flex flex-column pa-1 overflow-y-auto'"
    :aria-label="compact ? '3D 작업 메뉴' : '설계 명령 분류'"
  >
    <template
      v-for="item in menus"
      :key="item"
    >
      <v-btn
        :data-scene-menu="compact ? item : undefined"
        :data-ribbon-tab="compact ? item : undefined"
        role="tab"
        :aria-label="item"
        :aria-selected="menu === item"
        :aria-pressed="menu === item"
        :text="item"
        @click="menu = item"
      />
    </template>
  </div>
</template>
