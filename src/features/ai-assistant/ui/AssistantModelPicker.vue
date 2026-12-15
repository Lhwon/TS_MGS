<!--
  파일명: AssistantModelPicker.vue
  설명: 설치된 Ollama 대화 모델을 검색하고 선택하는 설정 콘텐츠
  작성자: 이희원
  작성일자: 2026-11-17
-->
<script setup lang="ts">
import { computed, ref } from 'vue'
import { mdiCheckCircle, mdiCubeOutline, mdiMagnify } from '@mdi/js'
import type { AssistantModel } from '@/features/ai-assistant/model/transport.ts'

// 공통 설정 화면과 동기화하는 모델 선택 초안
const draftModel = defineModel<string>({ required: true })

// 설치 모델 목록과 현재 선택 모델 및 조회 상태
const props = defineProps<{
  models: AssistantModel[]
  loading: boolean
  error: string
  pendingServer: boolean
}>()

// 모델 이름 검색어
const search = ref<string | null>('')
const formatTokens = new Intl.NumberFormat('ko-KR')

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
 * 서버에서 지원이 확인된 기능과 모델의 최대 문맥 길이에 사용할 표시 문구 구성
 * @param model 설치 모델 정보
 * @returns 모델의 기능과 문맥 길이 표시 항목
 */
const featureLabels = ({ features }: AssistantModel) => {
  const labels: string[] = []
  if (features?.text) labels.push('대화')
  if (features?.vision) labels.push('이미지 분석')
  if (features?.tools) labels.push('도구 호출')
  if (features?.thinking) labels.push('추론 모드')
  if (features?.embedding) labels.push(features.text === false ? '임베딩 전용' : '임베딩')
  if (features?.context) labels.push(`최대 문맥 ${formatTokens.format(features.context)} 토큰`)
  return labels.length ? labels : ['기능 정보 없음']
}
</script>

<template>
  <div>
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

    <!-- 선택 모델 오류가 있어도 조회에 성공한 설치 모델은 표시 -->
    <v-alert
      v-if="!loading && error"
      :type="models.length ? 'warning' : 'error'"
      variant="tonal"
      density="compact"
      class="mb-3 text-body-2"
      role="alert"
    >
      {{ error }}
    </v-alert>

    <!-- 설치 모델 부재 및 검색 결과 부재 상태 -->
    <v-sheet
      v-if="!loading && !filtered.length && (!error || models.length)"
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
      v-if="!loading && filtered.length"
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
        slim
        tag="button"
        type="button"
        class="w-100 flex-shrink-0 text-left px-3 py-2"
        :active="draftModel === model.name"
        :variant="draftModel === model.name ? 'tonal' : 'text'"
        color="primary"
        rounded="lg"
        lines="two"
        :data-model="model.name"
        :aria-pressed="draftModel === model.name"
        @click="draftModel = model.name"
      >
        <template #prepend>
          <v-icon
            :icon="[mdiCubeOutline]"
            size="20"
          />
        </template>

        <v-list-item-title
          class="text-body-2 font-weight-medium text-truncate"
          :title="model.name"
        >
          {{ model.name }}
        </v-list-item-title>

        <v-list-item-subtitle
          v-if="modelDetails(model)"
          class="text-caption"
        >
          {{ modelDetails(model) }}
        </v-list-item-subtitle>

        <div class="d-flex flex-wrap ga-1 mt-1">
          <v-chip
            v-for="label in featureLabels(model)"
            :key="label"
            size="x-small"
            variant="tonal"
          >
            {{ label }}
          </v-chip>
        </div>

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
      {{
        pendingServer
          ? '모델을 선택하고 적용하면 서버 주소와 모델이 함께 변경됩니다.'
          : '선택한 모델은 다음 요청부터 적용됩니다.'
      }}
    </v-sheet>
  </div>
</template>
