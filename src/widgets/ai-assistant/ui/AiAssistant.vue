<!--
  파일명: AiAssistant.vue
  설명: 자연스러운 대화와 관찰 기반 도구 실행을 제공하는 비모달 에이전트 채팅
  작성자: 이희원
  작성일자: 2026-11-17
-->
<script setup lang="ts">
import { notify } from '@/shared/lib/feedback.ts'
import { computed, ref, watch, nextTick, shallowRef, defineAsyncComponent } from 'vue'
import {
  mdiConsole,
  mdiCogOutline,
  mdiChatPlusOutline,
  mdiCreation,
  mdiClose,
  mdiOpenInNew,
  mdiWindowRestore,
} from '@mdi/js'
import { VDefaultsProvider } from 'vuetify/components'
import { useEditor } from '@/features/map-editor/model/editor.ts'
import AssistantSettings from '@/features/ai-assistant/ui/AssistantSettings.vue'
import { useConversation, type ChatMessage } from '@/features/ai-assistant/model/useConversation.ts'
import { validateGlbBytes } from '@bem/map3d'
import { glbError } from '@/features/ai-assistant/api/glbApi.ts'
import type { GlbResult } from '@/features/ai-assistant/model/glbTypes.ts'
import { useAssistantDrawing } from '../model/useAssistantDrawing.ts'
import { useAssistantConnection } from '../model/useAssistantConnection.ts'
import { useAssistantTurn } from '../model/useAssistantTurn.ts'
import { useAssistantWindow } from '../model/useAssistantWindow.ts'
import ChatMessageList from './ChatMessageList.vue'
import ChatComposer from './ChatComposer.vue'
import AssistantConsole from './AssistantConsole.vue'
import DrawingTools from './DrawingTools.vue'

// 외부 편집 작업 진행 상태를 전달받는 컴포넌트 속성 정의
const props = defineProps<{ busy: boolean }>()

// 맵 생성 완료 알림과 지정 좌표로 화면 이동을 부모 컴포넌트에 전달하는 이벤트 정의
const emit = defineEmits<{
  generated: []
  importGlb: [file: File, place: boolean]
  focus: [
    point: {
      x: number
      y: number
    },
  ]
}>()

// 부모 컴포넌트와 동기화하는 AI 대화 패널 표시 여부
const open = defineModel<boolean>({ default: false })

// 현재 맵 문서와 편집 기능에 접근하는 맵 편집기 인스턴스
const editor = useEditor()

const chat = useConversation()
const { messages, prompt, error, phase, awaiting, sending } = chat
const assistantWindow = useAssistantWindow(open, error)
const { available: canDetach, host: popupHost, opening: detaching, visible } = assistantWindow
const connection = useAssistantConnection(error)

const {
  checking,
  models,
  selectedModel,
  thinkingLevels,
  requestedThink,
  selectModel,
  selectThinking,
  settingsOpen,
  modelError,
  connected,
  openSettings,
  connect,
  syncAssistantStatus,
} = connection

const drawing = useAssistantDrawing(chat, props)

const {
  attachment,
  drawingSettings,
  findings,
  pasteDrawing,
  dropDrawing,
  patchDrawingObject,
  attaching,
} = drawing

// 임시 콘솔을 닫아도 진행 중인 요청의 작업 기록 유지
const showConsole = ref(false)

const { answerQuestion, cancel, runConversationTurn, reset, diagnostics } = useAssistantTurn(
  chat,
  connection,
  drawing,
  { generated: () => emit('generated'), focus: (point) => emit('focus', point) },
)
// 대화가 비어 있을 때 무작위로 선택하는 안내 문구 목록
const greetings = [
  '지금 열어 둔 맵에서 무엇부터 살펴볼까요?',
  '손보고 싶은 경로나 노드가 있나요?',
  '맵에서 확인하고 싶은 곳을 알려주세요.',
  '어느 포트에 모델을 배치할까요?',
  '오늘은 어떤 배치를 만들어 볼까요?',
] as const

// 새 대화에서도 안내 문구 선택 감시를 다시 실행하기 위한 변경 카운터
const greetingVersion = ref(0)

// 현재 선택된 전체 안내 문구
const greeting = ref<string>(greetings[0])

// 타이핑 효과에 따라 순차적으로 노출하는 안내 문구
const typedGreeting = ref('')

// 연속으로 동일한 안내 문구가 선택되지 않도록 저장하는 직전 문구 인덱스
let greetingIndex = -1

// 도면 편집 도구 패널 표시 여부
const showTools = ref(false)

// 최신 대화 위치로 스크롤하기 위한 대화 영역 DOM 참조
const conversation = ref<HTMLElement>()

const glbPreviewOpen = ref(false)
const glbPreview = shallowRef<GlbResult>()
const glbCompare = shallowRef<GlbResult>()
const glbCompareOpen = ref(false)
const GlbComparisonDialog = defineAsyncComponent(
  () => import('@/features/ai-assistant/ui/GlbComparisonDialog.vue'),
)
const GlbPreviewDialog = defineAsyncComponent(
  () => import('@/features/ai-assistant/ui/GlbPreviewDialog.vue'),
)

// 별도 창에서 열린 설정과 모델 미리보기 및 선택 목록의 표시 대상
const popupBody = computed(() => popupHost.value?.ownerDocument.body)
const popupDefaults = computed(() => {
  const attach = popupBody.value
  if (!attach) return
  // 분리 창의 요소에 메인 문서 기준의 팝업 애니메이션과 포커스 제한 적용 방지
  const menu = { attach, transition: false }
  return {
    VDialog: {
      attach,
      transition: false,
      retainFocus: false,
      captureFocus: false,
      scrollStrategy: 'none',
    },
    VMenu: menu,
    VTooltip: menu,
    VSelect: { menuProps: menu },
  }
})
const detachLabel = computed(() => (popupHost.value ? '메인 화면에 붙이기' : '별도 창으로 분리'))

/**
 * 메시지와 작업 기록의 DOM 렌더링 완료를 기다린 뒤 대화 목록을 가장 아래로 스크롤
 *
 * @returns DOM 갱신과 스크롤 처리가 완료되는 비동기 작업
 */
const scrollLatest = async () => {
  // DOM 크기가 실제로 갱신된 이후 스크롤 높이를 조회하도록 다음 렌더링 시점 대기
  await nextTick()
  // 대화 영역이 마운트되어 있을 때 최신 대화 위치로 이동
  if (conversation.value) conversation.value.scrollTop = conversation.value.scrollHeight
}

/**
 * 도면 편집 도구에서 선택한 작업을 채팅 요청으로 변환하고 일반 메시지 전송 흐름으로 실행
 *
 * @param message 도면 인식과 곡선 편집 또는 검증 등의 자연어 작업 지시
 */
const drawingTask = (message: string) => {
  // 도구의 작업 지시를 사용자 요청 입력란에 설정
  prompt.value = message
  // 일반 채팅 전송 로직을 재사용하여 도구 실행
  void handleSendMessage()
}

/**
 * 채팅 입력 내용을 정리하고 현재 대화 실행 상태에 따라 사용자 확인 질문의 답변 제출 또는 새 추론 요청 실행
 * 빈 입력과 첨부 준비 중인 입력 및 외부 작업 중 새 추론 요청 차단
 *
 * @returns 답변 처리 또는 추론 요청 흐름이 완료되는 비동기 작업
 */
const handleSendMessage = async () => {
  // 입력 앞뒤 공백을 제거한 사용자 요청 문자열
  const question = prompt.value.trim()

  // 유효한 입력이 없거나 첨부가 준비 중이면 전송하지 않도록 검증
  if (!question || attaching.value) return

  // 사용자 확인 질문이 대기 중이면 새 작업이 아닌 기존 질문에 대한 자유 입력 답변으로 처리
  if (awaiting.value) {
    // 중복 답변 전송을 피하기 위해 채팅 입력란 초기화
    prompt.value = ''

    // 자유 입력 내용을 질문 답변 공통 데이터 형식으로 구성하여 검증 함수에 전달
    answerQuestion(awaiting.value.question.id, {
      status: 'answered',
      text: question,
      values: {},
      units: {},
    })

    return
  }

  // 외부 편집 작업 진행 중에는 새로운 에이전트 실행 시작 차단
  if (props.busy) return

  // 입력된 요청으로 새로운 에이전트 추론 시작
  await runConversationTurn(question)
}

/** 현재 프로젝트에서 생성한 모델만 기존 등록 화면으로 전달 */
const canApplyGlb = (message: ChatMessage) =>
  !editor.readOnly &&
  editor.document.units !== 'px' &&
  message.glbProject === editor.projectToken &&
  message.glbRevision === editor.mapRevision

/** 저장 및 등록 작업의 오류를 사용자에게 표시 */
const useGlbResult = async (message: ChatMessage, action: 'save' | 'register' | 'place') => {
  if (!message.glb || !window.desktop) return
  error.value = ''
  try {
    if (action === 'save') {
      if (await window.desktop.glbSave?.(message.glb.id)) notify('GLB 파일을 저장했습니다.')
      return
    }
    if (!canApplyGlb(message) || props.busy) return
    const valid = editor.captureMapContext()
    const data = await window.desktop.glbRead?.(message.glb.id)
    if (!valid() || !messages.value.includes(message)) return
    if (!data || data.bytes.byteLength < 20 || data.bytes.byteLength !== message.glb.bytes)
      throw new Error('모델 파일의 크기가 일치하지 않습니다.')
    validateGlbBytes(data.bytes)
    if (canApplyGlb(message) && !props.busy)
      emit(
        'importGlb',
        new File([data.bytes], message.glb.fileName, { type: 'model/gltf-binary' }),
        action === 'place',
      )
  } catch (cause) {
    error.value = glbError(cause)
  }
}

/** 이전 요청과 참조 이미지를 사용해 모델 재생성 */
const rerunGlb = (result?: GlbResult) => {
  const source = messages.value.find((item) => item.glb?.id === result?.id)
  if (
    !source ||
    source.glbProject !== editor.projectToken ||
    source.glbRevision !== editor.mapRevision
  ) {
    error.value = '현재 지도에서 생성한 모델을 선택해 주세요.'
    return
  }
  if (result) void runConversationTurn(`${result.name} 다시 생성`, result.id)
}

/** 단일 미리보기 팝업을 선택 모델 결과에 연결 */
const openGlbPreview = (result: GlbResult) => {
  glbPreview.value = result
  glbPreviewOpen.value = true
}

/** 선택한 생성 결과의 참조 사진 비교 창 표시 */
const openGlbComparison = (result: GlbResult) => {
  glbCompare.value = result
  glbCompareOpen.value = true
}

/** 진행 중인 세션 종료와 새 대화 화면 초기화 */
const newConversation = () => {
  reset()
  greetingVersion.value++
  glbPreviewOpen.value = false
  glbCompareOpen.value = false
  glbPreview.value = undefined
  glbCompare.value = undefined
}
// AI 패널이 열리는 시점에 서비스 연결 및 모델 정보 확인
watch(visible, (value) => {
  if (value) void connect()
})

// 대화 목록이 비어 있고 패널이 열린 경우 안내 문구를 선택하고 타이핑 효과를 실행하는 감시 등록
watch(
  [visible, () => messages.value.length === 0, greetingVersion],
  ([visible, empty], _, onCleanup) => {
    // 패널이 닫혀 있거나 대화 기록이 존재하면 안내 문구 갱신 생략
    if (!visible || !empty) return
    // 직전에 표시한 문구를 선택 후보에서 제외하기 위한 후보 개수 계산
    const choices = greetings.length - Number(greetingIndex >= 0)
    // 유효한 후보 범위에서 무작위 문구 인덱스 선택
    const index = Math.floor(Math.random() * choices)
    // 직전 문구 인덱스를 건너뛰도록 선택 위치 보정
    greetingIndex = greetingIndex >= 0 && index >= greetingIndex ? index + 1 : index
    // 현재 표시할 전체 안내 문구와 문자 단위 배열 생성
    greeting.value = greetings[greetingIndex]!
    const characters = Array.from(greeting.value)
    // 시스템의 모션 감소 설정을 존중하여 타이핑 효과 없이 전체 안내 문구 표시
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      typedGreeting.value = greeting.value
      return
    }

    // 타이핑 효과 시작 전에 출력 문구 초기화
    typedGreeting.value = ''
    // 다음에 출력할 문자 위치를 추적하는 카운터
    let count = 0
    // 일정한 간격마다 한 문자씩 출력하고 모든 문자가 표시되면 타이머 종료
    const timer = window.setInterval(() => {
      typedGreeting.value += characters[count++]
      if (count === characters.length) window.clearInterval(timer)
    }, 45)
    // 감시 대상 변경 또는 컴포넌트 정리 시 남은 타이머 제거
    onCleanup(() => window.clearInterval(timer))
  },
  { immediate: true },
)

// 메시지 본문과 상태 및 도구 진행 기록과 패널 표시 상태가 변경되면 최신 대화 위치로 자동 스크롤
watch(
  () => [
    messages.value.map(
      (message) => `${message.content}${message.state}${message.tasks?.map((task) => task.state)}`,
    ),
    sending.value,
    awaiting.value?.question.id,
    visible.value,
    popupHost.value,
  ],
  scrollLatest,
  // 메시지 렌더링이 반영된 이후 스크롤 처리가 실행되도록 후처리 감시 적용
  { flush: 'post' },
)
</script>

<template>
  <Teleport
    :to="popupHost ?? 'body'"
    :disabled="!popupHost"
  >
    <VDefaultsProvider :defaults="popupDefaults">
      <!-- 맵 편집 화면과 함께 사용하는 비모달 AI 대화 패널이며 키보드 이벤트 전파 차단과 도면 붙여넣기 및 드롭 처리 -->
      <v-sheet
        v-show="visible"
        tag="aside"
        class="assistant-panel flex-column flex-shrink-0"
        :class="{ detached: !!popupHost }"
        data-testid="ai-assistant"
        aria-label="AI 작업 도우미"
        @keydown.stop
        @paste="pasteDrawing"
        @dragover.prevent
        @drop="dropDrawing"
      >
        <!-- 서비스 상태와 대화 관리 도구 -->
        <v-sheet
          tag="header"
          class="assistant-header d-flex align-center ga-2 px-3 py-2 flex-shrink-0 border-b"
        >
          <v-sheet
            color="transparent"
            class="flex-grow-1 overflow-hidden"
          >
            <strong class="d-block text-truncate text-body-2 font-weight-medium">
              AI 에이전트
            </strong>

            <span
              class="connection-state d-block text-caption"
              :class="connected ? 'connected text-success' : 'text-medium-emphasis'"
              role="status"
            >
              {{ checking ? '연결 확인 중' : connected ? '사용 가능' : '연결 확인 필요' }}
            </span>
          </v-sheet>

          <v-btn
            class="chat-icon-button flex-shrink-0"
            :variant="showConsole ? 'tonal' : 'text'"
            :color="showConsole ? 'primary' : undefined"
            size="small"
            width="32"
            height="32"
            rounded="circle"
            :icon="[mdiConsole]"
            title="실행 콘솔"
            aria-label="에이전트 실행 콘솔"
            :aria-expanded="showConsole"
            data-testid="ai-console-toggle"
            @click="showConsole = !showConsole"
          />
          <v-btn
            class="chat-icon-button flex-shrink-0"
            variant="text"
            size="small"
            width="32"
            height="32"
            rounded="circle"
            :icon="[mdiCogOutline]"
            title="AI 에이전트 설정"
            aria-label="AI 에이전트 설정"
            data-testid="ai-settings"
            :disabled="sending"
            @click="openSettings"
          />

          <v-btn
            class="chat-icon-button flex-shrink-0"
            variant="text"
            size="small"
            width="32"
            height="32"
            rounded="circle"
            :icon="[mdiChatPlusOutline]"
            title="새 대화"
            aria-label="새 대화"
            data-testid="ai-new-chat"
            @click="newConversation"
          />

          <v-btn
            v-if="canDetach"
            class="chat-icon-button flex-shrink-0"
            variant="text"
            size="small"
            width="32"
            height="32"
            rounded="circle"
            :icon="[popupHost ? mdiWindowRestore : mdiOpenInNew]"
            :title="detachLabel"
            :aria-label="detachLabel"
            :disabled="detaching"
            data-testid="ai-detach"
            @click="assistantWindow.toggle"
          />

          <v-btn
            class="chat-icon-button flex-shrink-0"
            variant="text"
            size="small"
            width="32"
            height="32"
            rounded="circle"
            :icon="[mdiClose]"
            title="닫기"
            aria-label="AI 대화 닫기"
            @click="assistantWindow.close"
          />
        </v-sheet>

        <AssistantConsole
          v-if="showConsole && visible"
          :log="diagnostics"
          :waiting="phase === 'waiting'"
          @close="showConsole = false"
        />

        <!-- 대화 목록의 스크롤과 화면 낭독용 요소의 위치 기준 관리 -->
        <div
          ref="conversation"
          class="conversation position-relative flex-grow-1 px-4 py-5 overflow-y-auto overflow-x-hidden"
          :class="{ 'conversation-empty d-flex align-center justify-center': !messages.length }"
          role="log"
          aria-label="AI 대화 내용"
          aria-live="polite"
          aria-relevant="additions text"
          data-testid="ai-conversation"
        >
          <!-- 대화 기록이 없는 경우에만 표시하는 초기 안내 및 타이핑 효과 -->
          <v-sheet
            v-if="!messages.length"
            color="transparent"
            class="empty-chat d-flex flex-column align-center text-center ga-3 py-3 px-1"
            data-testid="ai-greeting"
          >
            <v-icon
              class="empty-chat-icon"
              color="primary"
              :icon="[mdiCreation]"
              size="32"
              aria-hidden="true"
            />
            <strong class="empty-chat-greeting">
              <span class="d-sr-only">{{ greeting }}</span>
              <span
                class="empty-chat-placeholder"
                aria-hidden="true"
              >
                {{ greeting }}
              </span>
              <span
                class="empty-chat-typed"
                aria-hidden="true"
              >
                {{ typedGreeting }}
              </span>
            </strong>
          </v-sheet>

          <ChatMessageList
            :messages="messages"
            v-model:error="error"
            :busy="busy || phase === 'running'"
            :can-apply-glb="canApplyGlb"
            @formatted="scrollLatest"
            @answer="answerQuestion"
            @cancel="cancel()"
            @preview="openGlbPreview"
            @compare="openGlbComparison"
            @regenerate="rerunGlb"
            @use="useGlbResult"
          />
        </div>

        <!-- 도면 첨부 또는 맵 도면이 존재하는 경우 노출되는 인식 객체 수정과 곡선 편집 및 검증 도구 -->
        <DrawingTools
          v-if="showTools && (attachment || editor.document.drawing)"
          v-model="drawingSettings"
          :map="editor.document"
          :findings="findings"
          :disabled="sending || busy || editor.readOnly"
          @patch="patchDrawingObject"
          @recognize="drawingTask('도면의 설비와 포트 및 문자를 다시 인식해줘')"
          @round="drawingTask('도면 경로의 모서리에 곡선을 만들어줘')"
          @verify="drawingTask('도면 맵의 통로 폭과 설비 간섭을 검사해줘')"
          @focus="emit('focus', $event)"
        />

        <ChatComposer
          v-model="prompt"
          v-model:show-tools="showTools"
          :error="error"
          :drawing="drawing"
          :busy="busy"
          :sending="sending"
          :awaiting="!!awaiting"
          :think="requestedThink"
          :thinking-levels="thinkingLevels"
          :attach="popupBody"
          :has-drawing="!!editor.document.drawing"
          @select-thinking="selectThinking"
          @send="handleSendMessage"
          @cancel="cancel()"
        />
      </v-sheet>
      <!-- 헤더 설정 버튼과 연결하는 공통 AI 설정 팝업 -->
      <AssistantSettings
        v-if="settingsOpen"
        v-model="settingsOpen"
        :attach="popupBody"
        :models="models"
        :selected="selectedModel"
        :loading="checking"
        :model-error="modelError"
        @select="selectModel"
        @server-applied="syncAssistantStatus"
        @refresh="connect(true)"
      />
      <GlbComparisonDialog
        v-if="glbCompareOpen && glbCompare"
        v-model="glbCompareOpen"
        :attach="popupBody"
        :result="glbCompare"
      />
      <GlbPreviewDialog
        v-if="glbPreviewOpen"
        v-model="glbPreviewOpen"
        :attach="popupBody"
        :result="glbPreview"
        :dark="editor.colorMode === 'dark'"
      />
    </VDefaultsProvider>
  </Teleport>
</template>

<style scoped lang="scss">
// 패널의 가변 너비 및 기존 애플리케이션 테마 유지
// v-show의 인라인 display 제어를 보존하기 위한 일반 display 설정
.assistant-panel {
  display: flex;
  width: clamp(340px, 27vw, 420px);
  min-height: 0;
  color: var(--text);
  background: var(--surface);
  border-left: 1px solid var(--app-border);
  box-shadow: -8px 0 32px color-mix(in srgb, var(--app-background) 24%, transparent);
}

.assistant-panel.detached {
  width: 100%;
  height: 100%;
  border-left: 0;
  box-shadow: none;
}

// 기존 애플리케이션 헤더 배경 유지
.assistant-header {
  background: var(--surface-muted);
}

// AI 서비스 연결 상태에 따라 같은 색상으로 표시하는 원형 안내 표시
.connection-state::before {
  content: '';
  display: inline-block;
  width: 6px;
  height: 6px;
  margin-right: 5px;
  border-radius: 50%;
  background: currentColor;
}

// 플렉스 영역 내부 대화 목록의 높이 축소 및 본문 줄 간격 유지
.conversation {
  min-height: 0;
  line-height: 1.7;
}

// 초기 안내 문구의 문자 단위 최대 너비 제한
.empty-chat {
  max-inline-size: 28ch;
}

// 전체 안내 문구와 타이핑 문구 중첩 배치
.empty-chat-greeting {
  display: grid;
}

.empty-chat-placeholder,
.empty-chat-typed {
  grid-area: 1 / 1;
}

// 전체 문구의 공간만 유지하여 타이핑 효과 중 레이아웃 변경 방지
.empty-chat-placeholder {
  visibility: hidden;
}

// 타이핑 안내 문구의 커서 표시
.empty-chat-typed::after {
  content: '';
  display: inline-block;
  width: 2px;
  height: 0.95em;
  margin-left: 3px;
  vertical-align: -0.12em;
  background: var(--accent);
}

// 시스템의 모션 감소 설정에 따른 커서 숨김
@media (prefers-reduced-motion: reduce) {
  .empty-chat-typed::after {
    display: none;
  }
}

// 아이콘 버튼의 정사각형 크기와 원형 모서리 유지
.assistant-panel .chat-icon-button.v-btn,
.assistant-panel .chat-round-action.v-btn {
  min-width: 0;
  padding: 0;
  border-radius: 50%;
}
</style>
