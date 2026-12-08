<!--
  파일명: GlbResultCard.vue
  설명: AI 채팅의 GLB 검증 결과와 사용자 승인 동작
  작성자: 이희원
  작성일자: 2026-12-07
-->
<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import {
  mdiImageMultipleOutline,
  mdiCubeScan,
  mdiDownload,
  mdiRefresh,
  mdiPackageVariantPlus,
  mdiMapMarkerPlus,
} from '@mdi/js'

import type { GlbResult } from '@/features/ai-assistant/model/glbTypes.ts'

const props = defineProps<{ result: GlbResult; busy: boolean; canApply: boolean }>()
const emit = defineEmits<{
  preview: []
  compare: []
  save: []
  regenerate: []
  apply: [place: boolean]
}>()
const approval = ref(false)
const visualLabels = {
  passed: '외형 유사성 양호',
  fair: '외형 유사성 보통',
  warning: '외형 초안 · 확인 필요',
  failed: '외형 유사성 낮음',
  unavailable: '시각 검증 미수행',
}
const confirmation = computed(() => props.result.visual && props.result.visual.status !== 'passed')
watch(
  () => props.result.id,
  () => {
    approval.value = false
  },
)

const number = new Intl.NumberFormat('ko-KR', { maximumFractionDigits: 1 })
</script>

<template>
  <v-sheet
    class="d-flex flex-column ga-2 border rounded pa-2 mt-2"
    color="transparent"
  >
    <div class="d-flex align-center justify-space-between ga-2">
      <strong
        class="text-body-2 text-truncate"
        :title="result.name"
      >
        {{ result.name }}
      </strong>
      <span class="text-caption text-success text-no-wrap">생성 완료 · 기술 검증 통과</span>
    </div>
    <v-img
      v-if="result.iso"
      :src="result.iso"
      :alt="result.name"
      height="108"
      class="rounded"
    />
    <div class="text-caption">
      가로 × 깊이 × 높이
      <div>
        {{
          [result.dimensions.width, result.dimensions.depth, result.dimensions.height]
            .map((axis) => number.format(axis * 1000))
            .join(' × ')
        }}
        mm
      </div>
      {{ number.format(result.bytes / 1024) }} KB · 객체 {{ result.objects }} · 삼각형
      {{ number.format(result.polygons) }} · 텍스처 {{ result.textures ?? 0 }}장
      <span v-if="result.vertexColors">· 정점 색상</span>
    </div>
    <v-alert
      v-if="result.visual"
      variant="tonal"
      density="compact"
      :type="confirmation ? 'warning' : 'info'"
    >
      {{ visualLabels[result.visual.status] }}
      <span v-if="result.visual.shapeScore !== undefined">
        · 외형 {{ number.format(result.visual.shapeScore * 100) }}점
      </span>
      <span v-if="result.visual.mean !== undefined">
        · 평균 윤곽 겹침 {{ number.format(result.visual.mean * 100) }}%
      </span>
      <span v-if="result.visual.ratioError !== undefined">
        · 가로세로 비율 차이 최대 {{ number.format(result.visual.ratioError * 100) }}%
      </span>
      <span v-if="result.visual.referenceCount">
        · 시점 정합 {{ result.visual.matchCount }}/{{ result.visual.referenceCount }}장
      </span>
      <div class="text-caption">{{ result.visual.detail }}</div>
    </v-alert>
    <v-checkbox
      v-if="confirmation"
      v-model="approval"
      label="시각 품질 경고를 확인하고 사용"
      density="compact"
      hide-details
    />
    <div
      v-if="result.warnings.length"
      class="text-warning text-caption"
    >
      <div
        v-for="warning in result.warnings"
        :key="warning"
      >
        {{ warning }}
      </div>
    </div>
    <div
      v-else
      class="text-caption text-success"
    >
      GLB 형식과 모델 치수 검증 완료
    </div>
    <details
      v-if="result.assumptions.length || result.review"
      class="text-caption"
    >
      <summary>치수 가정 및 형상 검토</summary>
      <div
        v-for="assumption in result.assumptions"
        :key="assumption"
      >
        {{ assumption }}
      </div>
      <div v-if="result.review">{{ result.review }}</div>
    </details>
    <div class="d-flex flex-wrap ga-1 justify-end">
      <v-btn
        v-if="result.photos?.length"
        :icon="[mdiImageMultipleOutline]"
        title="원본 이미지 비교"
        aria-label="원본 이미지 비교"
        size="small"
        variant="text"
        @click="emit('compare')"
      />
      <v-btn
        :icon="[mdiCubeScan]"
        title="3D 미리보기"
        aria-label="3D 미리보기"
        size="small"
        variant="text"
        @click="emit('preview')"
      />
      <v-btn
        :icon="[mdiDownload]"
        title="GLB 파일 저장"
        aria-label="GLB 파일 저장"
        size="small"
        variant="text"
        @click="emit('save')"
      />
      <v-btn
        :icon="[mdiRefresh]"
        title="다시 생성"
        aria-label="다시 생성"
        size="small"
        variant="text"
        :disabled="busy"
        @click="emit('regenerate')"
      />
      <v-btn
        :icon="[mdiPackageVariantPlus]"
        title="에셋 등록"
        aria-label="에셋 등록"
        size="small"
        variant="text"
        :disabled="busy || !canApply || (confirmation && !approval)"
        @click="emit('apply', false)"
      />
      <v-btn
        :icon="[mdiMapMarkerPlus]"
        title="등록 후 맵 중앙에 배치"
        aria-label="등록 후 맵 중앙에 배치"
        size="small"
        variant="text"
        :disabled="busy || !canApply || (confirmation && !approval)"
        @click="emit('apply', true)"
      />
    </div>
  </v-sheet>
</template>
