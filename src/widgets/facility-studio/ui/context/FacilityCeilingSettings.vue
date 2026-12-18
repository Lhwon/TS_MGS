<!--
  파일명: FacilityCeilingSettings.vue
  설명: 천장 높이와 그리기 상태 표시
  작성자: 이희원
  작성일자: 2026-12-07
-->
<script setup lang="ts">
import type { FacilityWorkspace } from '@/widgets/facility-studio/model/useFacilityWorkspace.ts'

const props = defineProps<{
  model: Pick<FacilityWorkspace['context'], 'tool' | 'ceilingHeight' | 'ceilingStart'>
}>()

// 화면에 표시할 작업 상태와 편집 동작 연결
const { tool, ceilingHeight, ceilingStart } = props.model
</script>

<template>
  <label
    v-if="tool === 'ceiling'"
    class="app-form-field text-caption"
  >
    <span class="app-form-field-label">천장 아랫면 높이 (mm)</span>
    <input
      v-model.number="ceilingHeight"
      data-testid="building-ceiling-height"
      type="number"
      min="1"
    />
  </label>

  <p
    v-if="tool === 'ceiling'"
    class="text-caption"
    role="status"
  >
    {{ ceilingStart ? '맞은편 모서리를 클릭하세요.' : '천장의 첫 번째 모서리를 클릭하세요.' }}
  </p>
  <p
    v-if="tool === 'ceiling'"
    class="text-caption"
  >
    드래그하거나 첫 모서리 클릭 후 가로,세로(mm) 입력 · Enter 확정
  </p>
</template>
