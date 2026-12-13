<!--
  파일명: RibbonStrip.vue
  설명: 작업 폭에 맞춰 그룹 대표 도구를 유지하고 나머지 명령을 더보기로 이동
  작성자: 이희원
  작성일자: 2026-12-12
-->
<script setup lang="ts">
import { computed, onMounted, onBeforeUnmount, ref } from 'vue'
import { mdiDotsHorizontal } from '@mdi/js'
import type { RibbonItem, ToolGroup } from '@/widgets/header/model/ribbon.types.ts'

const props = defineProps<{ groups: ToolGroup[] }>()
// 실제 표시 폭과 테마의 도구 단위 폭으로 노출 개수 계산
const host = ref<HTMLElement>()
const capacity = ref(0)
let frame = 0
const observer = new ResizeObserver(([entry]) => {
  const cell = parseFloat(getComputedStyle(entry.target).getPropertyValue('--ribbon-cell'))
  cancelAnimationFrame(frame)
  frame = requestAnimationFrame(() => {
    capacity.value = Math.floor(entry.contentRect.width / cell)
  })
})

// 각 그룹의 첫 도구를 우선하고 원래 그룹 순서 유지
const layout = computed(() => {
  const groups = props.groups.filter((g) => g.buttons.length)
  const count = groups.reduce((n, g) => n + g.buttons.length, 0)
  let free = Math.max(0, capacity.value - Number(count > capacity.value))
  return groups.map(({ label, buttons }, index) => {
    const take = Math.min(
      buttons.length,
      Math.max(Number(free > 0), free - (groups.length - index - 1)),
    )
    free -= take
    return { label, visible: buttons.slice(0, take), extra: buttons.slice(take) }
  })
})
const overflow = computed(() => layout.value.filter((g) => g.extra.length))

/** 목록의 키보드 활성화를 기존 포인터 명령 계약으로 변환 */
const choose = (item: RibbonItem, event: MouseEvent | KeyboardEvent) => {
  if (!item.disabled) item.run(event instanceof MouseEvent ? event : new MouseEvent('click'))
}
onMounted(() => {
  if (host.value) observer.observe(host.value)
})
onBeforeUnmount(() => {
  observer.disconnect()
  cancelAnimationFrame(frame)
})
</script>
<template>
  <div
    ref="host"
    class="ribbon-strip d-flex align-center flex-grow-1"
    role="toolbar"
  >
    <template
      v-for="group in layout"
      :key="group.label"
    >
      <div
        v-if="group.visible.length"
        class="ribbon-group"
        role="group"
        :aria-label="group.label"
      >
        <div class="d-flex">
          <v-btn
            v-for="item in group.visible"
            :key="item.id"
            class="ribbon-action pa-0"
            :data-tool="item.id"
            :data-testid="item.testId"
            :aria-label="item.label"
            :title="[item.label, item.reason].filter(Boolean).join(' · ')"
            :aria-pressed="item.active"
            :variant="item.active ? 'tonal' : 'text'"
            :color="item.active ? 'primary' : undefined"
            :disabled="item.disabled"
            @click="item.run"
          >
            <v-icon
              :icon="item.icon"
              size="var(--ribbon-icon)"
            />
            <span>{{ item.caption || item.label }}</span>
          </v-btn>
        </div>
        <div
          class="group-title text-truncate text-center"
          :title="group.label"
        >
          {{ group.label }}
        </div>
      </div>
    </template>
    <v-menu
      v-if="overflow.length"
      location="bottom end"
    >
      <template #activator="{ props: trigger }">
        <div class="ribbon-group">
          <v-btn
            v-bind="trigger"
            class="ribbon-action pa-0"
            aria-label="리본 더보기"
            data-testid="ribbon-overflow"
          >
            <v-icon
              :icon="mdiDotsHorizontal"
              size="var(--ribbon-icon)"
            />
            <span>더보기</span>
          </v-btn>
          <div class="group-title text-center">추가 명령</div>
        </div>
      </template>
      <v-list
        class="overflow-y-auto"
        style="max-height: 65vh"
        aria-label="리본 더보기"
      >
        <template
          v-for="group in overflow"
          :key="group.label"
        >
          <strong class="px-4 text-medium-emphasis">{{ group.label }}</strong>
          <v-list-item
            v-for="item in group.extra"
            :key="item.id"
            :title="item.label"
            :data-tool="item.id"
            :data-testid="item.testId"
            :prepend-icon="item.icon"
            :disabled="item.disabled"
            :active="item.active"
            :subtitle="item.reason"
            @click="choose(item, $event)"
          />
        </template>
      </v-list>
    </v-menu>
  </div>
</template>
<style scoped>
.ribbon-strip {
  min-width: 0;
  height: var(--studio-ribbon);
  overflow: hidden;
}
.ribbon-group {
  position: relative;
  flex: none;
  width: max-content;
}
.ribbon-group + .ribbon-group::before {
  content: '';
  position: absolute;
  inset-block: var(--space-1);
  border-left: 1px solid var(--border);
}
.ribbon-action.v-btn {
  width: calc(var(--ribbon-cell) - var(--space-2));
  margin-inline: var(--space-1);
  height: calc(var(--studio-ribbon) - var(--studio-strip) + var(--space-2));
}
.ribbon-action :deep(.v-btn__content) {
  display: flex;
  flex-direction: column;
  justify-content: flex-start;
  height: 100%;
  padding-top: var(--space-1);
  white-space: normal;
  line-height: 1.1;
  font-size: var(--studio-body);
  word-break: keep-all;
  gap: var(--space-1);
}
.ribbon-action :deep(.v-icon) {
  --mgs-icon-size: var(--ribbon-icon);
  flex: none;
}
.group-title {
  color: var(--text-secondary);
  font-size: var(--studio-body);
  line-height: 1.5;
  width: 0;
  min-width: 100%;
  padding-inline: var(--space-1);
}
</style>
