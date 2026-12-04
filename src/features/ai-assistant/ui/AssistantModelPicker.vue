<!--
 ● 파일명: AssistantModelPicker.vue
  ● 설명: 설치된 Ollama 대화 모델을 검색하고 선택하는 팝업
  ● 작성자: 이희원
  ● 작성일자: 2026-11-17
-->
<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { mdiCheckCircle, mdiCubeOutline, mdiMagnify } from '@mdi/js'
import AppDialog from '@/shared/ui/AppDialog.vue'
import type { AssistantModel } from '@/features/ai-assistant/model/transport.ts'

// 부모 컴포넌트와 동기화하는 모델 선택 팝업 표시 상태
const open = defineModel<boolean>({ default: false })

// 설치 모델 목록과 현재 선택 모델 및 조회 상태
const props = defineProps<{
  models: AssistantModel[]
  selected: string
  loading: boolean
  error: string
}>()

// 선택한 모델 이름을 부모 컴포넌트에 전달하는 이벤트
const emit = defineEmits<{ select: [name: string] }>()

// 모델 이름 검색어 및 팝업에서 적용할 모델 선택 초안
const search = ref<string | null>('')
const draftModel = ref('')

// 선택한 모델이 설치 목록에 존재하는지 확인하는 적용 가능 여부
const canApply = computed(() => props.models.some(({ name }) => name === draftModel.value))

// 대소문자와 앞뒤 공백을 무시하여 검색어에 일치하는 모델 목록 추출
const filtered = computed(() => {
  const keyword = search.value?.trim().toLowerCase() ?? ''

  return props.models.filter(({ name }) => name.toLowerCase().includes(keyword))
})

/**
 * 설치 모델의 파일 용량을 GB 단위로 변환
 *
 * @param size 모델 파일의 바이트 단위 크기
 * @returns 소수점 한 자리까지 표시한 파일 용량 또는 빈 문자열
 */
const sizeLabel = (size: number): string => (size > 0 ? `${(size / 1024 ** 3).toFixed(1)} GB` : '')

/**
 * 모델의 파라미터 규모와 양자화 방식 및 파일 용량을 표시 문구로 구성
 *
 * @param model 설치 모델 정보
 * @returns 유효한 모델 속성만 구분자로 연결한 문자열
 */
const modelDetails = (model: AssistantModel): string =>
  [model.parameterSize, model.quantization, sizeLabel(model.size)].filter(Boolean).join(' · ')

/**
 * 선택한 모델 이름을 전달하고 모델 선택 팝업 종료
 */
const apply = () => {
  if (!canApply.value || props.loading) return

  emit('select', draftModel.value)
  open.value = false
}

// 팝업이 열릴 때 현재 적용된 모델을 선택 초안에 동기화
watch(
  open,
  (value) => {
    if (value) draftModel.value = props.selected
  },
  { immediate: true },
)
</script>

<template>
  <AppDialog
    v-model="open"
    title="AI 모델 선택"
    max-width="480"
    card-test-id="ai-model-dialog"
    close-label="모델 목록 닫기"
    :apply-disabled="!canApply || loading"
    apply-test-id="ai-model-apply"
    @apply="apply"
  >
    <!-- 설치 모델 수와 모델 적용 시점 안내 -->
    <v-sheet
      class="d-flex align-center justify-space-between ga-2 mb-3"
      color="transparent"
    >
      <v-chip
        size="small"
        variant="tonal"
        color="primary"
        :prepend-icon="[mdiCubeOutline]"
      >
        Ollama
      </v-chip>

      <v-chip
        v-if="!loading && !error"
        size="small"
        variant="text"
        class="text-medium-emphasis"
      >
        {{ models.length }}개 설치됨
      </v-chip>
    </v-sheet>

    <!-- 모델 이름 검색 및 검색어 초기화 -->
    <v-text-field
      v-model="search"
      class="mb-3"
      placeholder="모델 이름 검색"
      aria-label="모델 검색"
      :prepend-inner-icon="[mdiMagnify]"
      variant="outlined"
      density="compact"
      hide-details
      clearable
      persistent-placeholder
    />

    <!-- 모델 조회 진행 상태 -->
    <v-sheet
      v-if="loading"
      class="d-flex flex-column align-center ga-3 py-6"
      color="transparent"
      role="status"
    >
      <v-progress-circular
        indeterminate
        color="primary"
        :size="28"
        :width="3"
      />

      <span class="text-caption text-medium-emphasis">설치 모델을 불러오고 있습니다…</span>
    </v-sheet>

    <!-- 모델 조회 실패 상태 -->
    <v-alert
      v-else-if="error"
      type="error"
      variant="tonal"
      density="compact"
      class="text-body-2"
      role="alert"
    >
      {{ error }}
    </v-alert>

    <!-- 설치 모델 부재 및 검색 결과 부재 상태 -->
    <v-sheet
      v-else-if="!filtered.length"
      class="d-flex flex-column align-center ga-2 py-6 text-medium-emphasis"
      color="transparent"
    >
      <v-icon
        :icon="[models.length ? mdiMagnify : mdiCubeOutline]"
        size="28"
      />

      <span class="text-body-2">
        {{ models.length ? '검색 결과가 없습니다.' : '설치된 모델이 없습니다.' }}
      </span>
    </v-sheet>

    <!-- 설치 모델 정보 및 단일 모델 선택 목록 -->
    <v-list
      v-else
      class="pa-0 d-flex flex-column ga-2 overflow-y-auto"
      bg-color="transparent"
      max-height="min(52vh, 440px)"
      density="compact"
      role="group"
      aria-label="설치된 AI 모델"
    >
      <v-list-item
        v-for="model in filtered"
        :key="model.name"
        tag="button"
        type="button"
        class="w-100 flex-shrink-0 text-left px-3 py-2"
        :active="draftModel === model.name"
        :variant="draftModel === model.name ? 'tonal' : 'text'"
        color="primary"
        rounded="lg"
        lines="two"
        border
        :data-model="model.name"
        :aria-pressed="draftModel === model.name"
        @click="draftModel = model.name"
      >
        <template #prepend>
          <v-icon
            :icon="[mdiCubeOutline]"
            size="22"
          />
        </template>

        <v-list-item-title
          class="text-body-2 font-weight-medium text-truncate"
          :title="model.name"
        >
          {{ model.name }}
        </v-list-item-title>

        <v-list-item-subtitle class="text-caption">
          {{ modelDetails(model) }}
        </v-list-item-subtitle>

        <template #append>
          <v-icon
            v-if="draftModel === model.name"
            :icon="[mdiCheckCircle]"
            color="primary"
            size="20"
          />
        </template>
      </v-list-item>
    </v-list>

    <!-- 선택 모델 적용 범위 안내 -->
    <v-sheet
      class="text-caption text-medium-emphasis mt-3"
      color="transparent"
    >
      선택한 모델은 다음 요청부터 적용됩니다.
    </v-sheet>
  </AppDialog>
</template>
