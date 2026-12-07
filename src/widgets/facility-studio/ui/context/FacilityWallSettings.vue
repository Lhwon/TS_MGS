<!--
  파일명: FacilityWallSettings.vue
  설명: 벽체 치수와 그리기 상태 표시
  작성자: 이희원
  작성일자: 2026-12-07
-->
<script setup lang="ts">
import type { FacilityWorkspace } from '@/widgets/facility-studio/model/useFacilityWorkspace.ts'

const props = defineProps<{
  model: Pick<FacilityWorkspace['context'], 'tool' | 'wallSize' | 'wallStart'>
}>()

// 화면에 표시할 작업 상태와 편집 동작 연결
const { tool, wallSize, wallStart } = props.model
</script>

<template>
  <div
    v-if="tool === 'wall'"
    class="d-flex flex-column ga-2 mb-3 text-caption"
  >
    <div class="d-flex flex-column ga-2">
      <label class="app-form-field">
        <span class="app-form-field-label">두께 mm</span>
        <input
          v-model.number="wallSize.thickness"
          data-testid="wall-thickness"
          type="number"
          min="1"
        />
      </label>
      <label class="app-form-field">
        <span class="app-form-field-label">높이 mm</span>
        <input
          v-model.number="wallSize.height"
          data-testid="wall-height"
          type="number"
          min="1"
        />
      </label>
    </div>
    <p role="status">{{ wallStart ? '벽의 끝점을 클릭하세요.' : '벽의 시작점을 클릭하세요.' }}</p>
    <span>가까운 벽 끝 자동 맞춤 · Shift 직각 맞춤 · Alt 자유 배치 · Esc 취소</span>
  </div>
</template>
