<!--
  파일명: FacilityViewSettings.vue
  설명: 장면 표시 계층 설정
  작성자: 이희원
  작성일자: 2026-12-07
-->
<script setup lang="ts">
import { DEFAULT_LAYERS } from '@/entities/map/model/view.ts'
import type { FacilityWorkspace } from '@/widgets/facility-studio/model/useFacilityWorkspace.ts'

const props = defineProps<{
  model: Pick<
    FacilityWorkspace['context'],
    | 'menu'
    | 'layers'
    | 'setLayer'
    | 'workspace'
    | 'structures'
    | 'showBuildingInEquipment'
    | 'map'
    | 'showFloorPlan'
    | 'floorPlanVisible'
  >
}>()

// 화면에 표시할 작업 상태와 편집 동작 연결
const {
  menu,
  layers,
  setLayer,
  workspace,
  structures,
  showBuildingInEquipment,
  map,
  showFloorPlan,
  floorPlanVisible,
} = props.model

// 장면에서 따로 전환할 수 있는 지도 표시 계층
const mapVisibility = [
  ['nodes', 'Node'],
  ['edges', 'Path'],
  ['ports', 'Port'],
] as const
</script>

<template>
  <div
    v-if="menu === 'View'"
    class="d-flex flex-column ga-2"
  >
    <label
      v-for="[key, label] in mapVisibility"
      :key="key"
      class="app-form-field ga-2"
    >
      <span class="app-form-field-label">{{ label }} 표시</span>
      <input
        type="checkbox"
        :checked="layers()?.[key] ?? DEFAULT_LAYERS[key]"
        @change="setLayer(key, ($event.target as HTMLInputElement).checked)"
      />
    </label>

    <v-btn
      v-if="workspace === 'equipment' && structures.length"
      text="건물 전체 표시"
      data-testid="equipment-show-building"
      :aria-pressed="showBuildingInEquipment"
      @click="showBuildingInEquipment = !showBuildingInEquipment"
    />

    <v-btn
      v-if="map.document.layout"
      text="배경 도면"
      data-testid="interior-floor-plan"
      :aria-pressed="showFloorPlan"
      @click="floorPlanVisible = !showFloorPlan"
    />
  </div>
</template>
