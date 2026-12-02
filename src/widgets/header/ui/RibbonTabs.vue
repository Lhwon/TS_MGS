<script setup lang="ts">
import { VTab, VTabs } from 'vuetify/components'
import {
  facilityMenus as menus,
  type FacilityMenu,
} from '@/features/facility-editor/model/facilityMenu.ts'

const menu = defineModel<FacilityMenu>({ required: true })
</script>

<template>
  <v-tabs
    v-model="menu"
    aria-label="3D 작업 메뉴"
    class="ribbon-tabs"
    height="32"
    show-arrows="never"
    slider-transition="fade"
    slider-transition-duration="140"
  >
    <v-tab
      v-for="item in menus"
      :key="item"
      :value="item"
      :data-scene-menu="item"
      aria-controls="facility-ribbon"
      :ripple="false"
    >
      {{ item }}
    </v-tab>
  </v-tabs>
</template>
