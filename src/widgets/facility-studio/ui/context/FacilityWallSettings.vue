<!--
  파일명: FacilityWallSettings.vue
  설명: 벽체 치수와 그리기 상태 표시
  작성자: 이희원
  작성일자: 2026-12-07
-->
<script setup lang="ts">
import FormField from '@/shared/ui/FormField.vue'
import type { FacilityWorkspace } from '@/widgets/facility-studio/model/useFacilityWorkspace.ts'

const props = defineProps<{
  model: Pick<FacilityWorkspace['context'], 'tool' | 'wallSize' | 'wallStart' | 'wallMode'>
}>()

// 화면에 표시할 작업 상태와 편집 동작 연결
const { tool, wallSize, wallStart, wallMode } = props.model
</script>

<template>
  <div
    v-if="tool === 'wall'"
    class="d-flex flex-column ga-2 mb-3 text-caption"
  >
    <v-btn-toggle
      v-model="wallMode"
      mandatory
      divided
      density="compact"
      color="primary"
      variant="tonal"
      aria-label="벽 그리기 방식"
    >
      <v-btn
        value="chain"
        data-testid="wall-chain"
      >
        연속
      </v-btn>
      <v-btn
        value="single"
        data-testid="wall-single"
      >
        단일
      </v-btn>
      <v-btn
        value="rectangle"
        data-testid="wall-rectangle"
      >
        사각형
      </v-btn>
    </v-btn-toggle>
    <FormField
      label="두께"
      layout="vertical"
      v-slot="{ id }"
    >
      <v-text-field
        data-testid="wall-thickness"
        v-model.number="wallSize.thickness"
        :id="id"
        suffix="mm"
        type="number"
        min="1"
        density="compact"
        hide-details
      />
    </FormField>
    <FormField
      label="높이"
      layout="vertical"
      v-slot="{ id }"
    >
      <v-text-field
        data-testid="wall-height"
        v-model.number="wallSize.height"
        :id="id"
        suffix="mm"
        type="number"
        min="1"
        density="compact"
        hide-details
      />
    </FormField>
    <p role="status">{{ wallStart ? '벽의 끝점을 클릭하세요.' : '벽의 시작점을 클릭하세요.' }}</p>
    <span v-if="wallMode === 'rectangle'">
      맞은편 모서리를 클릭하거나 가로,세로(mm)를 입력하고 Enter를 누르세요.
    </span>
    <span v-else>
      수평·수직 자동 맞춤 · Alt 자유 각도 · 방향을 잡고 길이 입력 후 Enter · Esc 종료
    </span>
  </div>
</template>
