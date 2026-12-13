<!--
  파일명: AppFeedback.vue
  설명: 작업 확인과 오류 안내 및 결과 알림 표시
  작성자: 이희원
  작성일자: 2026-12-12
-->
<script setup lang="ts">
import { nextTick, onBeforeUnmount, watch } from 'vue'
import {
  mdiAlertCircleOutline,
  mdiHelpCircleOutline,
  mdiInformationOutline,
  mdiContentSaveOutline,
  mdiDeleteOutline,
} from '@mdi/js'
import AppDialog from '@/shared/ui/AppDialog.vue'
import { feedback, notice } from '@/shared/lib/feedback.ts'

// 알림 종류별 제목 아이콘
const icons = {
  error: mdiAlertCircleOutline,
  info: mdiInformationOutline,
  question: mdiHelpCircleOutline,
  progress: mdiContentSaveOutline,
}

// 대화상자 교체 시 이전 요청의 포커스 복구 방지
let previous: HTMLElement | null = null

/** 전환 완료 후 Enter가 폐기 동작을 선택하지 않도록 안전한 첫 버튼으로 이동 */
const focusSafeAction = async () => {
  await nextTick()
  document
    .querySelector<HTMLElement>('[data-testid="feedback-cancel"],[data-testid="feedback-apply"]')
    ?.focus()
}
watch(
  feedback,
  async (item) => {
    if (item && document.activeElement instanceof HTMLElement) previous = document.activeElement
    await nextTick()
    if (feedback.value !== item) return
    if (item) await focusSafeAction()
    else if (previous?.isConnected) previous.focus({ preventScroll: true })
  },
  { flush: 'sync' },
)
onBeforeUnmount(() => feedback.value?.finish('cancel'))
</script>

<template>
  <AppDialog
    v-if="feedback"
    :key="feedback.id"
    :model-value="true"
    blocking
    width="460"
    card-test-id="app-feedback"
    :title="feedback.title"
    :title-icon="
      feedback.discard
        ? mdiContentSaveOutline
        : feedback.danger
          ? mdiDeleteOutline
          : icons[feedback.kind]
    "
    :danger="feedback.danger"
    :error-icon="feedback.kind === 'error'"
    :close-disabled="feedback.kind === 'progress'"
    :show-footer="feedback.kind !== 'progress'"
    :hide-cancel="feedback.kind !== 'question'"
    :apply-label="feedback.action"
    cancel-test-id="feedback-cancel"
    apply-test-id="feedback-apply"
    aria-describedby="feedback-message"
    @after-enter="focusSafeAction"
    @update:model-value="feedback?.finish('cancel')"
    @apply="feedback?.finish('apply')"
  >
    <div
      id="feedback-message"
      class="d-flex flex-column ga-2 text-break"
      :role="feedback.kind === 'error' ? 'alert' : 'status'"
    >
      <div>{{ feedback.message }}</div>
      <div
        v-if="feedback.detail"
        class="text-medium-emphasis"
      >
        {{ feedback.detail }}
      </div>
      <v-progress-linear
        v-if="feedback.kind === 'progress'"
        indeterminate
        color="primary"
      />
    </div>
    <template #secondary>
      <v-btn
        v-if="feedback.discard"
        variant="text"
        color="error"
        data-testid="feedback-discard"
        @click="feedback.finish('discard')"
      >
        {{ feedback.discard }}
      </v-btn>
    </template>
  </AppDialog>
  <v-snackbar
    v-if="notice"
    :key="notice.message"
    :model-value="true"
    :timeout="notice.error ? 5000 : 2800"
    location="bottom center"
    :color="notice.error ? 'error' : 'surface'"
    @update:model-value="notice = undefined"
  >
    {{ notice.message }}
    <template #actions>
      <v-btn
        variant="text"
        aria-label="알림 닫기"
        @click="notice = undefined"
      >
        닫기
      </v-btn>
    </template>
  </v-snackbar>
</template>
