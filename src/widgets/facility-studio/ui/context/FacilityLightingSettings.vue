<!--
  파일명: FacilityLightingSettings.vue
  설명: 조명 배치 안내
  작성자: 이희원
  작성일자: 2026-12-07
-->
<script setup lang="ts">
import type { FacilityWorkspace } from '@/widgets/facility-studio/model/useFacilityWorkspace.ts'

const props = defineProps<{
  model: Pick<
    FacilityWorkspace['context'],
    'menu' | 'mountAsset' | 'placementLight' | 'studio' | 'mounting' | 'workspace'
  >
}>()

// 화면에 표시할 작업 상태와 편집 동작 연결
const { menu, mountAsset, placementLight, studio, mounting, workspace } = props.model
</script>

<template>
  <template v-if="menu === 'Lighting'">
    <p class="text-caption facility-muted mb-2">
      {{
        mountAsset?.name ??
        (placementLight ? studio.asset?.name : '카탈로그에서 조명 모델을 선택하세요.')
      }}
    </p>
    <p
      v-if="mountAsset && mounting"
      class="text-caption"
    >
      배치도에서 조명을 부착할 위치를 선택하세요.
    </p>
    <p
      v-else-if="placementLight"
      class="text-caption"
    >
      {{ placementLight.temperature }} K ·
      {{ placementLight.kind === 'line' ? '선형 조명' : '스폿 조명' }}
    </p>
    <p
      v-if="workspace === 'equipment'"
      class="text-caption mt-2"
    >
      배치한 조명의 높이와 회전은 Inspector에서 편집할 수 있습니다.
    </p>
  </template>
</template>
