<!--
  파일명: GlbComparisonDialog.vue
  설명: 참조 사진과 대응 렌더링의 정적 비교
  작성자: 이희원
  작성일자: 2026-12-07
-->
<script setup lang="ts">
import { computed, ref, shallowRef, watch } from 'vue'
import AppDialog from '@/shared/ui/AppDialog.vue'
import { glbError } from '@/features/ai-assistant/api/glbApi.ts'
import type { GlbPreview, GlbResult, GlbView } from '@/features/ai-assistant/model/glbTypes.ts'

const open = defineModel<boolean>({ required: true })
const props = defineProps<{ result: GlbResult }>()
const data = shallowRef<GlbPreview>()
const selected = ref(0)
// 같은 시점의 무재질 메시 표시 상태
const showNeutral = ref(false)
const error = ref('')
const loading = ref(false)
const viewLabels: Record<GlbView, string> = {
  front: '정면',
  rear: '후면',
  left: '좌측면',
  side: '우측면',
  top: '상단',
  bottom: '하단',
  frontLeft: '앞 왼쪽',
  iso: '앞 오른쪽',
  rearLeft: '뒤 왼쪽',
  rearRight: '뒤 오른쪽',
}
const thumbnails = computed(() =>
  (data.value?.references ?? []).map(({ name }, index) => ({
    title: name || `사진 ${index + 1}`,
    value: index,
  })),
)
const photo = computed(() => props.result.photos?.find(({ index }) => index === selected.value))
const pair = computed(() =>
  props.result.visual?.pairs.find(({ index }) => index === selected.value),
)
const view = computed(() => pair.value?.view ?? photo.value?.view)
const renderView = computed(() =>
  view.value && data.value?.images[view.value] ? view.value : 'iso',
)
const neutral = computed(() => data.value?.neutral?.[renderView.value])
const render = computed(
  () => (showNeutral.value && neutral.value) || data.value?.images[renderView.value],
)
watch(
  () => [open.value, props.result.id] as const,
  async ([visible, id], _old, cleanup) => {
    if (!visible) return

    let current = true
    cleanup(() => {
      current = false
    })
    data.value = undefined
    error.value = ''
    loading.value = true
    selected.value = props.result.photos?.find(({ used }) => used)?.index ?? 0
    showNeutral.value = false
    try {
      const response = await window.desktop?.glbRead?.(id)
      if (current) data.value = response
    } catch (cause) {
      if (current) error.value = glbError(cause)
    } finally {
      if (current) loading.value = false
    }
  },
  { immediate: true },
)
</script>

<template>
  <AppDialog
    v-model="open"
    title="원본과 GLB 비교"
    max-width="840"
    cancel-label="닫기"
    :show-apply="false"
  >
    <v-progress-linear
      v-if="loading"
      indeterminate
    />
    <v-alert
      v-if="error"
      type="error"
      density="compact"
      :text="error"
    />
    <template v-if="data">
      <v-select
        v-model="selected"
        :items="thumbnails"
        label="참조 사진"
        density="compact"
        hide-details
        class="mb-3"
      />
      <v-row density="compact">
        <v-col
          cols="12"
          sm="6"
        >
          <div class="text-caption">참조 사진 · {{ photo?.used ? '모델링 참조' : '비교용' }}</div>
          <v-img
            :src="data.references?.[selected]?.data"
            aspect-ratio="1.36"
            class="bg-white rounded"
          />
        </v-col>
        <v-col
          cols="12"
          sm="6"
        >
          <div class="d-flex align-center justify-space-between text-caption">
            <span>
              {{
                view && view === renderView
                  ? viewLabels[view] + ' · 추정 시점'
                  : '사시도 · 대응 시점 미확인'
              }}
            </span>
            <v-btn
              v-if="neutral"
              :text="showNeutral ? '재질 보기' : '무재질 보기'"
              :aria-pressed="showNeutral"
              size="x-small"
              variant="text"
              @click="showNeutral = !showNeutral"
            />
          </div>
          <v-img
            :src="render"
            aspect-ratio="1.36"
            class="rounded border"
          />
        </v-col>
      </v-row>
      <div class="text-caption mt-2">
        {{
          pair
            ? '윤곽 겹침 ' + Math.round(pair.iou * 100) + '%'
            : '이 시점의 실루엣 비교 데이터가 없습니다.'
        }}
        <span v-if="pair?.ratioError !== undefined">
          · 가로세로 비율 차이 {{ Math.round(pair.ratioError * 100) }}%
        </span>
      </div>
      <div
        v-if="pair?.boundaryMatch !== undefined"
        class="text-caption"
      >
        경계 일치도 {{ Math.round(pair.boundaryMatch * 100) }}%
      </div>
      <div
        v-if="pair?.edgeError !== undefined"
        class="text-caption"
      >
        내부 경계 분포 차이 {{ Math.round(pair.edgeError * 100) }}%
      </div>
      <div
        v-if="result.visual"
        class="text-caption mt-1"
      >
        {{ result.visual.detail }}
      </div>
    </template>
  </AppDialog>
</template>
