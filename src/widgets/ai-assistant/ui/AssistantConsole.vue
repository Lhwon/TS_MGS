<!--
  파일명: AssistantConsole.vue
  설명: 채팅과 함께 확인하는 임시 에이전트 실행 콘솔
  작성자: 이희원
  작성일자: 2026-12-17
-->
<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import {
  mdiArrowDown,
  mdiClose,
  mdiContentCopy,
  mdiDeleteOutline,
  mdiCheck,
  mdiUnfoldMoreHorizontal,
  mdiUnfoldLessHorizontal,
} from '@mdi/js'
import { VDefaultsProvider } from 'vuetify/components'
import type { useAssistantLog } from '../model/useAssistantLog.ts'

const props = defineProps<{ log: ReturnType<typeof useAssistantLog>; waiting: boolean }>()
const emit = defineEmits<{ close: [] }>()

// 패널을 닫거나 분리해도 요청 기록과 시작 시각 공유
const { entries, started, dropped } = props.log

// 표시 상태와 복사 결과는 콘솔이 열려 있는 동안만 유지
const viewport = ref<HTMLElement>()
const follow = ref(true)
const expanded = ref(false)
const copied = ref(false)
const failed = ref(false)
const elapsed = ref(0)
let resetTimer: ReturnType<typeof setTimeout> | undefined

const label = computed(() =>
  started.value
    ? (props.waiting ? '답변 대기' : '실행 중') + ' · ' + elapsed.value + '초'
    : (entries.at(-1)?.source ?? '대기'),
)
const expandLabel = computed(() => (expanded.value ? '콘솔 축소' : '콘솔 확대'))

/** 사용자가 과거 로그를 읽을 때 자동 이동 일시 정지 */
const onScroll = () => {
  const host = viewport.value
  if (host) follow.value = host.scrollHeight - host.clientHeight - host.scrollTop < 12
}

/** 마지막 수신 위치로 이동하고 자동 추적 재개 */
const latest = () => {
  follow.value = true
  if (viewport.value) viewport.value.scrollTop = viewport.value.scrollHeight
}

/** 화면에 표시되는 진단 문자열만 시간순으로 복사 */
const copy = async () => {
  clearTimeout(resetTimer)
  try {
    await navigator.clipboard.writeText(
      entries.map((row) => row.time + ' [' + row.source + '] ' + row.message).join('\n'),
    )
    copied.value = true
    failed.value = false
  } catch {
    failed.value = true
  }
  resetTimer = setTimeout(() => {
    copied.value = false
    failed.value = false
  }, 2000)
}

watch(
  started,
  (time, _, cleanup) => {
    if (!time) return
    const update = () => {
      elapsed.value = Math.floor((performance.now() - time) / 1000)
    }
    update()
    const timer = setInterval(update, 1000)
    cleanup(() => clearInterval(timer))
  },
  { immediate: true },
)
watch(
  [() => entries.at(-1)?.id, expanded, viewport],
  () => {
    if (follow.value || !entries.length) latest()
  },
  { flush: 'post' },
)
onBeforeUnmount(() => clearTimeout(resetTimer))
</script>
<template>
  <section
    class="agent-console d-flex flex-column border-b flex-shrink-0"
    :class="{ 'agent-console-expanded': expanded }"
    aria-label="에이전트 실행 콘솔"
    data-testid="ai-console"
    @keydown.esc.stop="emit('close')"
  >
    <div class="d-flex align-center px-2 ga-1">
      <strong class="text-caption">콘솔</strong>
      <span
        class="text-caption text-truncate"
        :class="started ? 'text-primary' : 'text-medium-emphasis'"
        data-testid="ai-console-state"
      >
        {{ label }}
      </span>
      <v-spacer />
      <VDefaultsProvider :defaults="{ VBtn: { size: 28, variant: 'text', density: 'compact' } }">
        <v-btn
          v-if="!follow"
          :icon="[mdiArrowDown]"
          aria-label="최신 로그로 이동"
          title="최신 로그로 이동"
          @click="latest"
        />
        <v-btn
          :icon="[copied ? mdiCheck : mdiContentCopy]"
          aria-label="로그 복사"
          title="로그 복사"
          :disabled="!entries.length"
          data-testid="ai-console-copy"
          @click="copy"
        />
        <v-btn
          :icon="[mdiDeleteOutline]"
          aria-label="로그 지우기"
          title="로그 지우기"
          :disabled="!entries.length"
          data-testid="ai-console-clear"
          @click="log.clear"
        />
        <v-btn
          :icon="[expanded ? mdiUnfoldLessHorizontal : mdiUnfoldMoreHorizontal]"
          :aria-label="expandLabel"
          :title="expandLabel"
          @click="expanded = !expanded"
        />
        <v-btn
          :icon="[mdiClose]"
          aria-label="콘솔 닫기"
          title="콘솔 닫기"
          @click="emit('close')"
        />
      </VDefaultsProvider>
    </div>
    <span
      v-if="failed"
      class="text-error text-caption px-2"
    >
      클립보드 접근 권한을 확인하세요.
    </span>
    <div
      ref="viewport"
      data-testid="ai-console-log"
      tabindex="0"
      aria-label="실행 로그"
      class="console-lines overflow-y-auto flex-grow-1 pa-2"
      @scroll.passive="onScroll"
    >
      <span
        v-if="!entries.length"
        class="text-medium-emphasis"
      >
        {{
          started
            ? '다음 작업 기록을 기다리고 있습니다.'
            : '질문을 보내면 실행 기록이 여기에 표시됩니다.'
        }}
      </span>
      <p
        v-if="dropped"
        class="text-warning"
      >
        이전 {{ dropped }}건 생략 · 최근 {{ entries.length }}건 표시
      </p>
      <div
        v-for="row in entries"
        :key="row.id"
        class="mb-1"
      >
        <time class="text-medium-emphasis">{{ row.time }}</time>
        <strong
          class="mx-1"
          :class="{
            'text-error': ['오류', 'console.error'].includes(row.source),
            'text-warning': ['취소', '대기', 'console.warn'].includes(row.source),
            'text-primary': ['시작', '호출', '반영', '응답 종료'].includes(row.source),
          }"
        >
          [{{ row.source }}]
        </strong>
        {{ row.message }}
      </div>
    </div>
  </section>
</template>
<style scoped lang="scss">
.agent-console {
  height: min(34%, 320px);
  background: var(--surface-muted);
}
.agent-console-expanded {
  height: 60%;
}
.console-lines {
  min-height: 0;
  background: var(--app-background);
  font:
    12px/1.55 Consolas,
    monospace;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  user-select: text;
  overscroll-behavior: contain;
}
</style>
