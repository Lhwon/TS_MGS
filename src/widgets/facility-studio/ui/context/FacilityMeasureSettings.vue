<!--
  파일명: FacilityMeasureSettings.vue
  설명: 측정 안내와 측정점 초기화
  작성자: 이희원
  작성일자: 2026-12-07
-->
<script setup lang="ts">
import type { FacilityWorkspace } from '@/widgets/facility-studio/model/useFacilityWorkspace.ts'

const props = defineProps<{ model: Pick<FacilityWorkspace['context'], 'tool' | 'measurement'> }>()

// 화면에 표시할 작업 상태와 편집 동작 연결
const { tool, measurement } = props.model
</script>

<template>
  <div
    v-if="tool === 'measure'"
    class="d-flex flex-column ga-2 mt-3"
    data-testid="measure-panel"
  >
    <p
      class="text-caption"
      role="status"
    >
      {{
        measurement.length === 2
          ? '다음 점을 클릭하면 새 측정을 시작합니다.'
          : measurement.length
            ? '끝점을 클릭하세요.'
            : '바닥이나 객체에서 시작점을 클릭하세요.'
      }}
    </p>
    <small>초록색으로 강조된 가장자리에 자동 맞춤 · Shift로 꼭짓점에 맞춤</small>
    <small>수평각은 +X 방향, 수직각은 바닥 평면 기준</small>
    <v-btn
      text="측정 지우기"
      :disabled="!measurement.length"
      @click="measurement = []"
    />
  </div>
</template>
