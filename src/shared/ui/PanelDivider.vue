<!--
  파일명: PanelDivider.vue
  설명: 포인터 캡처와 키보드 기반 측면 패널 너비 조절
  작성자: 이희원
  작성일자: 2026-12-12
-->
<script setup lang="ts">
const props = defineProps<{ side: 'left' | 'right' }>()
const width = defineModel<number>({ required: true })
let offset = 0

/** 패널 가장자리에서 시작한 상대 이동 거리 보존 */
const start = (event: PointerEvent) => {
  if (!(event.currentTarget instanceof HTMLElement)) return
  event.currentTarget.setPointerCapture(event.pointerId)
  offset = event.clientX
}

/** 좌우 패널 방향을 반영한 크기 제한 */
const resize = (distance: number) => {
  width.value = Math.min(
    480,
    Math.max(220, width.value + distance * (props.side === 'left' ? 1 : -1)),
  )
}

/** 포인터를 캡처한 분할선의 크기만 갱신 */
const move = (event: PointerEvent) => {
  if (
    !(event.currentTarget instanceof HTMLElement) ||
    !event.currentTarget.hasPointerCapture(event.pointerId)
  )
    return
  resize(event.clientX - offset)
  offset = event.clientX
}
</script>
<template>
  <div
    class="panel-divider"
    :class="side"
    role="separator"
    tabindex="0"
    aria-orientation="vertical"
    :aria-label="side === 'left' ? '탐색기 너비' : '속성 너비'"
    :aria-valuemin="220"
    :aria-valuemax="480"
    :aria-valuenow="width"
    @pointerdown.prevent="start"
    @pointermove="move"
    @keydown.left.prevent.stop="resize(-10)"
    @keydown.right.prevent.stop="resize(10)"
  />
</template>
<style scoped>
.panel-divider {
  cursor: col-resize;
  touch-action: none;
  width: 6px;
  position: absolute;
  inset-block: 0;
  z-index: 2;
}
.left {
  right: -3px;
}
.right {
  left: -3px;
}
.panel-divider:is(:hover, :focus-visible, :active) {
  background: var(--accent-soft);
}
</style>
