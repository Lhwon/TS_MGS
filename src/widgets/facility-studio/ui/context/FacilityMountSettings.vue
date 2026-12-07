<!--
  파일명: FacilityMountSettings.vue
  설명: 벽면 부착 방식과 대기 모델 표시
  작성자: 이희원
  작성일자: 2026-12-07
-->
<script setup lang="ts">
import type { FacilityWorkspace } from '@/widgets/facility-studio/model/useFacilityWorkspace.ts'

const props = defineProps<{
  model: Pick<
    FacilityWorkspace['context'],
    'tool' | 'mounting' | 'buildingView' | 'mountKind' | 'mountAsset' | 'cancelWallMount'
  >
}>()

// 화면에 표시할 작업 상태와 편집 동작 연결
const { tool, mounting, buildingView, mountKind, mountAsset, cancelWallMount } = props.model
</script>

<template>
  <div
    v-if="tool === 'mount' || (mounting && buildingView === 'wall' && mountAsset)"
    class="d-flex flex-column ga-2 mb-3"
  >
    <label class="app-form-field text-caption">
      <span class="app-form-field-label">벽 부착 방식</span>
      <select
        v-model="mountKind"
        data-testid="wall-mount-kind"
      >
        <option value="surface">벽 표면에 밀착</option>
        <option
          value="door"
          :disabled="!mountAsset?.glb"
        >
          문 개구부와 GLB
        </option>
        <option
          value="window"
          :disabled="!mountAsset?.glb"
        >
          창 개구부와 GLB
        </option>
      </select>
    </label>

    <p class="text-caption">
      {{
        mountAsset
          ? mountAsset.name +
            (mountKind === 'surface'
              ? ' · 벽에 놓을 위치를 클릭하세요.'
              : ' · 개구부를 만들 위치를 클릭하세요.')
          : '카탈로그에서 부착할 모델을 선택하세요.'
      }}
    </p>

    <v-btn
      v-if="mountAsset"
      text="부착 취소"
      @click="cancelWallMount"
    />
  </div>
</template>
