<!--
  파일명: WorkspaceTray.vue
  설명: 작업 기록과 검증 및 선택 목록의 접이식 패널 전환
  작성자: 이희원
  작성일자: 2026-12-12
-->
<script setup lang="ts">
import { ref, computed, onMounted, onBeforeUnmount } from 'vue'
import {
  mdiArrowExpandVertical,
  mdiArrowCollapseVertical,
  mdiChevronUp,
  mdiChevronDown,
} from '@mdi/js'
import ToolButton from '@/shared/ui/ToolButton.vue'

defineProps<{ count: number; issues?: number }>()
const active = defineModel<'Output' | 'Problems' | 'Selection' | null>({ default: null })
const tabs = ['Output', 'Problems', 'Selection'] as const
// 접기 및 최대화 전의 마지막 사용자 지정 높이 유지
const tray = ref<HTMLElement>()
const height = ref(0)
const expanded = ref(false)
const limit = ref(0)
const minimum = 80
const actual = computed(() => (expanded.value ? limit.value : Math.min(height.value, limit.value)))
const observer = new ResizeObserver(([entry]) => {
  limit.value = Math.max(minimum, Math.round(entry.contentRect.height * 0.65))
})
let startY = 0
let startHeight = 0

/** 작업 영역의 세로 크기에 맞춰 도구 패널 높이 보정 */
const resize = (value: number) => {
  expanded.value = false
  height.value = Math.max(minimum, Math.min(limit.value, value))
}
/** 포인터 이동 중에도 분할선의 조작 대상 고정 */
const begin = (event: PointerEvent) => {
  if (!(event.currentTarget instanceof HTMLElement)) return
  event.currentTarget.setPointerCapture(event.pointerId)
  startY = event.clientY
  startHeight = actual.value
}
/** 드래그 시작점 기준으로 편집 영역과 작업 패널의 경계 이동 */
const move = (event: PointerEvent) => {
  if (
    event.currentTarget instanceof HTMLElement &&
    event.currentTarget.hasPointerCapture(event.pointerId)
  )
    resize(startHeight + startY - event.clientY)
}

onMounted(() => {
  const parent = tray.value?.parentElement
  if (parent) observer.observe(parent)
  if (tray.value)
    height.value = parseFloat(getComputedStyle(tray.value).getPropertyValue('--tray-height'))
})
onBeforeUnmount(() => observer.disconnect())
</script>
<template>
  <div
    ref="tray"
    class="workspace-tray app-panel position-relative"
  >
    <div
      v-if="active"
      class="tray-divider"
      role="separator"
      tabindex="0"
      aria-label="하단 패널 높이"
      aria-orientation="horizontal"
      :aria-valuemin="minimum"
      :aria-valuemax="limit"
      :aria-valuenow="actual"
      @pointerdown.prevent="begin"
      @pointermove="move"
      @keydown.up.prevent.stop="resize(actual + 10)"
      @keydown.down.prevent.stop="resize(actual - 10)"
      @keydown.home.prevent.stop="resize(minimum)"
      @keydown.end.prevent.stop="resize(limit)"
    />
    <nav class="d-flex ga-1 align-center px-2">
      <v-btn
        v-for="tab in tabs"
        :key="tab"
        :aria-expanded="active === tab"
        :aria-pressed="active === tab"
        :data-testid="'tray-' + tab"
        @click="active = active === tab ? null : tab"
      >
        {{ tab }}
        <span
          v-if="tab === 'Selection' || (tab === 'Problems' && issues)"
          class="ml-1 text-medium-emphasis"
        >
          {{ tab === 'Selection' ? count : issues }}
        </span>
      </v-btn>
      <v-spacer />
      <ToolButton
        v-if="active"
        :icon="expanded ? mdiArrowCollapseVertical : mdiArrowExpandVertical"
        :label="expanded ? '패널 복원' : '패널 최대화'"
        @click="expanded = !expanded"
      />
      <ToolButton
        :icon="active ? mdiChevronDown : mdiChevronUp"
        :label="active ? '패널 닫기' : '작업 기록 열기'"
        @click="active = active ? null : 'Output'"
      />
    </nav>
    <div
      v-if="active"
      class="tray-body overflow-y-auto px-3 py-2"
      :style="{ height: actual + 'px' }"
      :aria-label="active"
    >
      <slot :name="active" />
    </div>
  </div>
</template>
<style scoped>
.workspace-tray {
  border-top: 1px solid var(--border);
  flex: none;
}
.tray-divider {
  position: absolute;
  top: -3px;
  height: 6px;
  inset-inline: 0;
  z-index: 5;
  cursor: row-resize;
  touch-action: none;
}
.tray-divider:is(:hover, :focus-visible, :active) {
  background: var(--accent-soft);
}
.workspace-tray nav {
  overflow: auto hidden;
  scrollbar-width: none;
}
.workspace-tray nav .v-btn {
  flex: none;
}
.tray-body {
  border-top: 1px solid var(--border);
  overflow-wrap: anywhere;
}
</style>
