<!--
  파일명: ChatMessageList.vue
  설명: 대화 기록과 질문 카드 및 생성 모델 결과 표시
  작성자: 이희원
  작성일자: 2026-12-12
-->
<script setup lang="ts">
import { notify } from '@/shared/lib/feedback.ts'
import { ref } from 'vue'
import { mdiCheck, mdiContentCopy } from '@mdi/js'
import GlbResultCard from '@/features/ai-assistant/ui/GlbResultCard.vue'
import AgentQuestionCard from '@/features/ai-assistant/ui/AgentQuestionCard.vue'
import AssistantMarkdown from '@/features/ai-assistant/ui/AssistantMarkdown.vue'
import type { AgentAnswer } from '@/features/ai-assistant/model/questions.ts'
import type { ChatMessage } from '@/features/ai-assistant/model/useConversation.ts'
import type { GlbResult } from '@/features/ai-assistant/model/glbTypes.ts'

const props = defineProps<{
  messages: ChatMessage[]
  busy: boolean
  canApplyGlb: (message: ChatMessage) => boolean
}>()
const emit = defineEmits<{
  formatted: []
  answer: [id: string, value: AgentAnswer]
  cancel: []
  preview: [model: GlbResult]
  compare: [model: GlbResult]
  regenerate: [model: GlbResult]
  use: [message: ChatMessage, action: 'place' | 'register' | 'save']
}>()
const error = defineModel<string>('error', { required: true })
// 마지막으로 복사한 메시지 식별자
const copiedMessageId = ref<string>()

// 내부 메시지 상태를 사용자 화면의 안내 문구로 변환하는 매핑
const messageStates = {
  loading: '응답 생성 중',
  proposal: '적용 대기',
  applied: '적용 완료',
  cancelled: '취소됨',
  stale: '변경안 해제',
  error: '요청 실패',
}

/**
 * 메시지 본문을 클립보드에 복사하고 결과 표시
 *
 * @param message 복사할 대화 메시지
 * @param event 현재 채팅 창에서 발생한 복사 버튼 클릭
 */
const copyMessage = async (message: ChatMessage, event: MouseEvent) => {
  try {
    const clipboard = event.view?.navigator.clipboard ?? navigator.clipboard
    await clipboard.writeText(message.content)

    // 대화가 초기화된 경우 이전 복사 결과 반영 방지
    if (props.messages.some(({ id }) => id === message.id)) {
      copiedMessageId.value = message.id
      notify('메시지를 복사했습니다.')
    }
  } catch {
    error.value = '메시지를 복사할 수 없습니다. 클립보드 접근 권한을 확인해 주세요.'
  }
}
</script>
<template>
  <!-- 메시지의 역할과 처리 상태를 기준으로 구분하여 대화 내역 렌더링 -->
  <v-sheet
    v-for="message in messages"
    :key="message.id"
    tag="article"
    class="chat-message mb-5"
    :class="[
      message.role,
      {
        'w-100': message.role === 'assistant',
        'ms-auto py-2 px-3 rounded-xl': message.role === 'user',
        'text-caption text-medium-emphasis': message.role === 'system',
      },
    ]"
    :data-role="message.role"
    :data-state="message.state"
  >
    <!-- 시스템 메시지를 제외한 사용자 및 에이전트 작성자 표시 -->
    <span
      v-if="message.role !== 'system'"
      class="message-author d-sr-only"
    >
      {{ message.role === 'user' ? '나' : 'AI 에이전트' }}
    </span>

    <!-- 사용자 메시지와 함께 전송된 사진 미리보기 -->
    <v-sheet
      v-if="message.images?.length"
      class="d-flex flex-wrap ga-2 mb-2"
      color="transparent"
    >
      <v-img
        v-for="(image, index) in message.images"
        :key="index"
        :src="image.data"
        :alt="image.name"
        :title="image.name"
        :max-width="message.images.length === 1 ? undefined : 76"
        :max-height="message.images.length === 1 ? 160 : 64"
        class="drawing-thumbnail rounded-md bg-white"
        data-testid="sent-ai-image"
      />
    </v-sheet>

    <!-- 현재 작업의 진행 상태 표시 -->
    <v-progress-linear
      v-if="message.state === 'loading'"
      color="primary"
      height="2"
      indeterminate
      rounded
      class="mb-2"
      aria-label="응답 생성 중"
    />

    <!-- 응답 본문과 로딩 및 오류 메시지 표시 -->
    <AssistantMarkdown
      v-if="
        message.role === 'assistant' &&
        message.content &&
        message.state !== 'loading' &&
        message.state !== 'error'
      "
      :content="message.content"
      data-testid="ai-answer"
      @formatted="emit('formatted')"
    />
    <p
      v-else
      class="message-content ma-0 text-body-2"
      :class="{ 'message-error text-error': message.state === 'error' }"
      :data-testid="
        message.role === 'assistant'
          ? message.state === 'error'
            ? 'ai-error'
            : 'ai-answer'
          : undefined
      "
    >
      {{ message.content || (message.state === 'loading' ? '요청을 분석하고 있습니다…' : '') }}
    </p>
    <GlbResultCard
      v-if="message.glb"
      class="mt-3"
      :result="message.glb"
      :busy="props.busy"
      :can-apply="canApplyGlb(message)"
      @preview="emit('preview', message.glb)"
      @save="emit('use', message, 'save')"
      @compare="emit('compare', message.glb)"
      @regenerate="emit('regenerate', message.glb)"
      @apply="emit('use', message, $event ? 'place' : 'register')"
    />

    <!-- 에이전트가 추가 정보 확인을 위해 요청한 질문 카드 및 사용자 응답 처리 -->
    <AgentQuestionCard
      v-for="record in message.questions ?? []"
      :key="record.question.id"
      :question="record.question"
      :state="record.state"
      :summary="record.summary"
      @answer="emit('answer', record.question.id, $event)"
      @cancel="emit('cancel')"
    />
    <!-- 에이전트 내부 도구 실행 단계와 결과를 펼쳐 볼 수 있는 작업 내역 -->
    <details
      v-if="message.tasks?.length"
      class="task-log mt-2 text-caption text-medium-emphasis"
    >
      <summary>작업 내역 {{ message.tasks.length }}건</summary>
      <p
        v-for="(task, index) in message.tasks"
        :key="index"
        class="text-caption mt-2"
      >
        <strong>{{ task.name }}</strong>
        ·
        {{
          task.state === 'cancelled'
            ? '중단됨'
            : task.state === 'waiting'
              ? '답변 대기'
              : task.state === 'running'
                ? '진행 중'
                : task.state === 'error'
                  ? '확인 필요'
                  : '완료'
        }}
        <span
          v-if="task.summary"
          class="d-block"
        >
          {{ task.summary }}
        </span>
      </p>
    </details>
    <!-- 로딩 이외의 메시지 처리 상태에 대한 사용자 안내 -->
    <span
      v-if="message.state && message.state !== 'loading'"
      class="message-state text-caption text-medium-emphasis d-block mt-2"
    >
      {{ messageStates[message.state] }}
    </span>

    <!-- 완료된 AI 응답의 본문 복사 -->
    <v-sheet
      v-if="message.role === 'assistant' && message.content && message.state !== 'loading'"
      color="transparent"
      class="d-flex align-center ga-1 mt-1"
    >
      <v-btn
        class="chat-icon-button flex-shrink-0"
        variant="text"
        size="x-small"
        width="28"
        height="28"
        rounded="circle"
        :icon="[copiedMessageId === message.id ? mdiCheck : mdiContentCopy]"
        :title="copiedMessageId === message.id ? '복사 완료' : '응답 복사'"
        :aria-label="copiedMessageId === message.id ? '복사 완료' : '응답 복사'"
        @click="copyMessage(message, $event)"
      />
    </v-sheet>
  </v-sheet>
</template>
<style scoped lang="scss">
// 긴 메시지에 의한 최소 너비 확장 방지 및 기존 텍스트 색상 상속
.chat-message {
  min-width: 0;
  color: inherit;
}

// AI 응답은 별도 말풍선 없이 패널 배경에서 표시
.chat-message.assistant {
  background: transparent;
}

// 사용자 메시지의 내용에 맞춰 말풍선 너비 조정
.chat-message.user {
  width: fit-content;
  max-width: 86%;
  background: var(--accent-soft);
}

.chat-message.user:has(.drawing-thumbnail) {
  width: 86%;
}

.chat-message.system {
  background: transparent;
}

// AI 응답의 줄바꿈 보존 및 긴 문자열 자동 줄바꿈
.message-content {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

// 아이콘 버튼의 정사각형 크기와 원형 모서리 유지
.assistant-panel .chat-icon-button.v-btn,
.assistant-panel .chat-round-action.v-btn {
  min-width: 0;
  padding: 0;
  border-radius: 50%;
}

// 기본 상세 내역 펼치기 요소의 포인터 표시
.task-log summary {
  cursor: pointer;
}
</style>
