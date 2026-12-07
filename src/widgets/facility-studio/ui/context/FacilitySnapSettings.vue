<!--
  파일명: FacilitySnapSettings.vue
  설명: 스냅 간격 설정
  작성자: 이희원
  작성일자: 2026-12-07
-->
<script setup lang="ts">
import { transformSnapSteps } from '@/widgets/facility-studio/lib/transformSnap.ts'
import type { FacilityWorkspace } from '@/widgets/facility-studio/model/useFacilityWorkspace.ts'

const props = defineProps<{ model: Pick<FacilityWorkspace['context'], 'menu' | 'snapStep'> }>()

// 화면에 표시할 작업 상태와 편집 동작 연결
const { menu, snapStep } = props.model
</script>

<template>
  <label
    v-if="menu === 'Facility' || menu === 'Building' || menu === 'Lighting'"
    class="app-form-field facility-snap-setting ga-2 mb-2 text-caption"
  >
    <span class="app-form-field-label">스냅 간격</span>
    <select
      v-model="snapStep"
      data-testid="facility-snap-step"
    >
      <option
        v-for="step in transformSnapSteps"
        :key="step"
        :value="step"
      >
        {{ step }} mm
      </option>
    </select>
  </label>
</template>
