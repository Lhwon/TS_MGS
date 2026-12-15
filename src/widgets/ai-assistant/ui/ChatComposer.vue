<!--
  파일명: ChatComposer.vue
  설명: 입력과 전송 및 첨부 파일 조작
  작성자: 이희원
  작성일자: 2026-12-12
-->
<script setup lang="ts">
import { ref } from 'vue'
import {
  mdiAttachment,
  mdiClose,
  mdiPlus,
  mdiImageEditOutline,
  mdiChevronDown,
  mdiStop,
  mdiArrowUp,
  mdiBrain,
} from '@mdi/js'
import { MAX_GLB_REFERENCE_IMAGES } from '@/features/ai-assistant/model/glbTypes.ts'
import type { AssistantThink } from '@/shared/desktop/assistant.d.ts'
import type { useAssistantDrawing } from '../model/useAssistantDrawing.ts'

const props = defineProps<{
  busy: boolean
  sending: boolean
  awaiting: boolean
  error: string
  think?: AssistantThink
  thinkingLevels: AssistantThink[]
  attach?: HTMLElement
  hasDrawing: boolean
  drawing: ReturnType<typeof useAssistantDrawing>
}>()
const emit = defineEmits<{
  send: []
  cancel: []
  selectThinking: [value: AssistantThink]
}>()
const prompt = defineModel<string>({ required: true })
const showTools = defineModel<boolean>('showTools', { required: true })
const { pendingImages, cadAttachment, attaching, chooseDrawing, removePendingImage, attachment } =
  props.drawing
// 첨부 버튼에서 파일 선택 대화상자를 열기 위한 숨겨진 파일 입력 요소 참조
const fileInput = ref<HTMLInputElement>()

// 모델에 관계없이 같은 순서로 제공하는 공통 추론 수준
const thinkingLabels: Record<AssistantThink, string> = {
  low: 'Low',
  medium: 'Medium',
  high: 'High',
}

/**
 * 채팅 입력란의 Enter 키를 메시지 전송으로 연결
 * 한글 IME 조합 중이거나 Shift 키로 줄바꿈을 입력하는 경우 기본 동작 보존
 *
 * @param event 채팅 입력란에서 발생한 키보드 이벤트
 */
const composeKey = (event: KeyboardEvent) => {
  // IME 조합 상태와 조합 관련 키 코드 및 Shift 조합을 확인하여 전송 이벤트 제외
  if (event.isComposing || event.keyCode === 229 || event.shiftKey) return
  // 일반 Enter 입력은 기본 줄바꿈 대신 채팅 전송으로 처리
  event.preventDefault()
  emit('send')
}
</script>
<template>
  <!-- 오류 및 첨부 정보와 채팅 작성 및 전송 버튼을 포함하는 입력 영역 -->
  <v-sheet
    color="transparent"
    class="chat-composer px-3 pb-3 pt-2 flex-shrink-0"
  >
    <!-- 서비스 연결과 사용자 요청 또는 도면 준비 중 발생한 오류 표시 -->
    <v-alert
      v-if="error"
      type="error"
      variant="tonal"
      density="compact"
      class="connection-error text-caption mb-2"
      role="alert"
    >
      {{ error }}
    </v-alert>

    <!-- 이미지 또는 DWG 도면을 선택하기 위한 숨겨진 파일 입력 요소 -->
    <input
      ref="fileInput"
      type="file"
      accept="image/png,image/jpeg,image/webp,.dwg"
      multiple
      class="d-none"
      data-testid="drawing-file"
      @change="fileInput && chooseDrawing(fileInput)"
    />

    <!-- 파일 분석 준비가 완료되기 전까지 표시하는 작업 안내 -->
    <v-sheet
      v-if="attaching"
      color="transparent"
      class="text-caption mb-2"
      role="status"
    >
      <v-progress-linear
        indeterminate
        color="primary"
        class="mb-1"
        rounded
      />
      첨부 파일을 준비하고 있습니다…
    </v-sheet>

    <!-- 첨부 미리보기와 메시지 입력 및 실행 도구를 하나의 패널로 구성 -->
    <v-sheet
      class="chat-input d-flex flex-column rounded-xl pa-2 ga-1"
      role="group"
      aria-label="AI 메시지 작성"
    >
      <!-- 사진 이름과 미리보기 및 개별 첨부 제거 -->
      <v-sheet
        v-if="pendingImages.length"
        class="d-flex flex-column ga-1 overflow-y-auto mb-2"
        color="transparent"
        max-height="168"
        aria-label="첨부할 이미지"
      >
        <v-sheet
          v-for="image in pendingImages"
          :key="image.id"
          class="drawing-attachment d-flex align-center ga-2 px-2 py-1"
          color="transparent"
          border
          rounded="lg"
          data-testid="drawing-attachment"
        >
          <v-img
            :src="image.visionImage"
            :alt="image.name"
            class="attachment-preview flex-shrink-0 bg-white"
            width="42"
            height="42"
            max-width="42"
            rounded="md"
            eager
          />
          <v-sheet
            class="flex-grow-1 overflow-hidden"
            color="transparent"
          >
            <span
              class="d-block text-truncate text-caption"
              :title="image.name"
            >
              {{ image.name }}
            </span>
            <span class="text-caption text-medium-emphasis">
              {{ image.width }} × {{ image.height }}
            </span>
          </v-sheet>
          <v-btn
            class="chat-icon-button flex-shrink-0"
            variant="text"
            rounded="circle"
            size="small"
            :icon="[mdiClose]"
            :title="`${image.name} 첨부 제거`"
            :aria-label="`${image.name} 첨부 제거`"
            :disabled="attaching"
            @click="removePendingImage(image.id)"
          />
        </v-sheet>
      </v-sheet>
      <!-- DWG 파일의 객체 요약 정보와 첨부 해제 기능 표시 -->
      <v-sheet
        v-if="cadAttachment"
        class="drawing-attachment d-flex align-center ga-3 mb-3 pa-2"
        color="transparent"
        border
        rounded="lg"
        data-testid="cad-attachment"
      >
        <v-icon
          :icon="[mdiAttachment]"
          size="24"
        />
        <v-sheet
          class="flex-grow-1 overflow-hidden"
          color="transparent"
        >
          <span
            class="d-block text-truncate text-caption"
            :title="cadAttachment.name"
          >
            {{ cadAttachment.name }}
          </span>
          <span class="text-caption text-medium-emphasis">
            DWG · 객체 {{ cadAttachment.entityCount.toLocaleString() }}개 · 전송 시 도면 요약 포함
          </span>
        </v-sheet>
        <v-btn
          class="chat-icon-button flex-shrink-0"
          variant="text"
          rounded="circle"
          size="small"
          width="32"
          height="32"
          :icon="[mdiClose]"
          title="DWG 첨부 제거"
          aria-label="DWG 첨부 제거"
          :disabled="sending"
          @click="cadAttachment = undefined"
        />
      </v-sheet>

      <!-- 공통 입력 필드 스타일과 분리하고 한글 조합 및 Enter 전송을 유지하는 입력창 -->
      <textarea
        id="ai-request"
        v-model="prompt"
        data-custom-input
        class="chat-textarea d-block w-100 px-2 py-2 ma-0 text-body-2"
        data-testid="ai-prompt"
        aria-label="AI 메시지 입력"
        rows="1"
        maxlength="4000"
        :placeholder="
          awaiting
            ? '답변하거나 요청을 바꿔 주세요'
            : sending
              ? '추가 지시 입력 시 현재 작업을 중단합니다'
              : '메시지를 입력하세요'
        "
        @keydown.enter="composeKey"
      />

      <!-- 첨부와 도면 도구 및 현재 모델과 전송 제어 -->
      <v-sheet
        color="transparent"
        class="d-flex align-center ga-1"
        role="group"
        aria-label="메시지 작성 도구"
      >
        <v-btn
          type="button"
          class="chat-icon-button flex-shrink-0"
          variant="text"
          rounded="circle"
          size="small"
          width="32"
          height="32"
          :icon="[mdiPlus]"
          :title="`파일 첨부 · GLB 사진 최대 ${MAX_GLB_REFERENCE_IMAGES}장`"
          aria-label="파일 첨부"
          :disabled="(sending && !awaiting) || attaching"
          data-testid="attach-drawing"
          @click="fileInput?.click()"
        />

        <v-btn
          v-if="attachment || pendingImages.length === 1 || hasDrawing"
          type="button"
          class="chat-icon-button flex-shrink-0"
          :variant="showTools ? 'tonal' : 'text'"
          :color="showTools ? 'primary' : undefined"
          rounded="circle"
          size="small"
          width="32"
          height="32"
          :icon="[mdiImageEditOutline]"
          title="도면 편집 도구"
          aria-label="도면 편집 도구"
          :aria-pressed="showTools"
          @click="showTools = !showTools"
        />

        <v-spacer />

        <v-menu
          v-if="think"
          :attach="attach"
          location="top end"
        >
          <template #activator="{ props: activator }">
            <v-btn
              v-bind="activator"
              type="button"
              class="flex-shrink-0 text-none text-caption px-2"
              variant="text"
              rounded="pill"
              size="small"
              :prepend-icon="[mdiBrain]"
              :append-icon="[mdiChevronDown]"
              :disabled="sending"
              :aria-label="'추론 수준 · ' + thinkingLabels[think]"
              title="추론 수준 설정"
              data-testid="ai-thinking-menu"
            >
              {{ thinkingLabels[think] }}
            </v-btn>
          </template>
          <v-list
            density="compact"
            data-testid="ai-thinking-options"
          >
            <v-list-item
              v-for="(label, level) in thinkingLabels"
              :key="level"
              :title="label"
              :active="think === level"
              :disabled="!thinkingLevels.includes(level)"
              @click="emit('selectThinking', level)"
            />
          </v-list>
        </v-menu>

        <v-btn
          v-if="sending"
          type="button"
          class="chat-round-action flex-shrink-0"
          variant="tonal"
          color="error"
          rounded="circle"
          size="small"
          width="36"
          height="36"
          :icon="[mdiStop]"
          title="작업 중단"
          aria-label="작업 중단"
          data-testid="ai-cancel"
          @click="emit('cancel')"
        />

        <v-btn
          v-show="!sending || prompt.trim()"
          type="button"
          class="chat-round-action flex-shrink-0"
          color="primary"
          variant="flat"
          rounded="circle"
          size="small"
          width="36"
          height="36"
          :icon="[mdiArrowUp]"
          title="메시지 보내기"
          aria-label="보내기"
          data-testid="ai-send"
          :disabled="!prompt.trim() || (busy && !awaiting) || attaching"
          @click="emit('send')"
        />
      </v-sheet>
    </v-sheet>
  </v-sheet>
</template>
<style scoped lang="scss">
// 입력창과 도구 버튼을 감싸는 공통 배경 및 테두리
.chat-input {
  min-width: 0;
  border: 1px solid var(--app-border);
  background: var(--input-bg);
  box-shadow: none;
}

// 메시지 작성 중 입력창 전체 테두리 강조
.chat-input:focus-within {
  border-color: var(--accent);
}

// 전역 폼 스타일과 분리하고 내용에 따라 세로로 확장되는 채팅 전용 입력창
.assistant-panel .chat-input .chat-textarea {
  box-sizing: border-box;
  min-width: 0;
  min-height: 36px;
  max-height: 150px;
  max-width: 100%;
  field-sizing: content;
  overflow-y: auto;
  resize: none;
  background: transparent;
  border: 0;
  box-shadow: none;
  outline: none;
  color: inherit;
  line-height: 1.5;
}

// 입력 안내 문구의 테마 색상 유지
.chat-textarea::placeholder {
  color: currentColor;
  opacity: 0.6;
}

// 아이콘 버튼의 정사각형 크기와 원형 모서리 유지
.assistant-panel .chat-icon-button.v-btn,
.assistant-panel .chat-round-action.v-btn {
  min-width: 0;
  padding: 0;
  border-radius: 50%;
}
</style>
