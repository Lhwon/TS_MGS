<!--
  파일명: BlenderSettings.vue
  설명: Blender 탐색 결과와 실행 경로 설정 및 연결 확인
  작성자: 이희원
  작성일자: 2026-12-07
-->
<script setup lang="ts">
import { onMounted, ref } from 'vue'
import FormField from '@/shared/ui/FormField.vue'
import { glbError } from '@/features/ai-assistant/api/glbApi.ts'
import type { BlenderStatus } from '@/features/ai-assistant/model/glbTypes.ts'

const status = ref<BlenderStatus>()
const loading = ref(false)
const feedback = ref('')

/** 설정된 Blender를 조회하거나 사용자 선택 및 실제 GLB 출력 확인 */
const perform = async (action: 'status' | 'select' | 'test') => {
  const desktop = window.desktop
  if (!desktop || loading.value) return
  loading.value = true
  feedback.value = ''
  try {
    const value = await (action === 'select'
      ? desktop.blenderSelect?.()
      : action === 'test'
        ? desktop.blenderTest?.()
        : desktop.blenderStatus?.())
    if (value) status.value = value
    if (action === 'test' && value) feedback.value = 'GLB 생성 및 검증을 완료했습니다.'
  } catch (cause) {
    feedback.value = glbError(cause)
  } finally {
    loading.value = false
  }
}

onMounted(() => void perform('status'))
</script>

<template>
  <div class="d-flex flex-column ga-3">
    <FormField
      layout="auto"
      v-slot="{ id }"
      label="실행 파일"
    >
      <v-text-field
        :id="id"
        :title="status?.path"
        :model-value="status?.path ?? ''"
        placeholder="설치 경로를 찾지 못했습니다"
        density="compact"
        hide-details
        readonly
      />
    </FormField>
    <FormField
      layout="auto"
      v-slot="{ id }"
      label="버전"
    >
      <v-text-field
        :id="id"
        :model-value="status?.version ?? ''"
        density="compact"
        hide-details
        readonly
      />
    </FormField>
    <div class="d-flex justify-end ga-2">
      <v-btn
        text="실행 파일 선택"
        variant="tonal"
        :disabled="loading"
        @click="perform('select')"
      />
      <v-btn
        text="연동 테스트"
        variant="flat"
        color="primary"
        :disabled="loading || !status?.version"
        @click="perform('test')"
      />
    </div>
    <v-progress-linear
      v-if="loading"
      indeterminate
      color="primary"
    />
    <div
      v-if="feedback || status?.error"
      class="text-body-2"
      role="status"
    >
      {{ feedback || status?.error }}
    </div>
    <div class="text-caption">Blender 4.2 이상을 설치하고 실행 파일을 선택하세요.</div>
  </div>
</template>
