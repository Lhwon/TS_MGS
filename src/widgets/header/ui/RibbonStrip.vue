<!--
  파일명: RibbonStrip.vue
  설명: 작업 폭에 맞춰 그룹 대표 도구를 유지하고 나머지 명령을 더보기로 이동
  작성자: 이희원
  작성일자: 2026-12-12
-->
<script setup lang="ts">
import { computed, onMounted, onBeforeUnmount, ref } from 'vue'
import { mdiChevronDown, mdiDotsHorizontal } from '@mdi/js'
import { useStudioText } from '@/shared/lib/studioLocale.ts'
import type { RibbonItem, ToolGroup } from '@/widgets/header/model/ribbon.types.ts'

const props = defineProps<{ groups: ToolGroup[] }>()
const t = useStudioText()

// 실제 표시 폭과 테마의 도구 단위 폭으로 노출 개수 계산
const host = ref<HTMLElement>()

const width = ref(0)
const cell = ref(0)
const gap = ref(0)
let frame = 0

const observer = new ResizeObserver(([entry]) => {
  const style = getComputedStyle(entry.target)

  cancelAnimationFrame(frame)

  frame = requestAnimationFrame(() => {
    width.value = entry.contentRect.width
    cell.value = parseFloat(style.getPropertyValue('--ribbon-cell'))
    gap.value = parseFloat(style.getPropertyValue('--space-1'))
  })
})

// 원본에서 열을 지정한 표시 그룹은 전체를 노출하거나 더보기로 이동
const grouped = computed(
  () => props.groups.length > 0 && props.groups.every((group) => group.columnWidths?.length),
)

/**
 * 열 사이 간격과 양측 여백을 포함한 그룹 너비 반환
 * @param columns 원본 리본의 열별 너비
 */
const groupWidth = (columns: number[]) =>
  columns.reduce((sum, value) => sum + value, 0) + gap.value * (columns.length + 2)

// 일반 리본은 각 그룹의 첫 도구를 우선하고 원래 그룹 순서 유지
const layout = computed(() => {
  const groups = props.groups.filter((group) => group.buttons.length || group.control)
  const visible: ToolGroup[] = []
  const overflow: ToolGroup[] = []

  if (grouped.value) {
    const sizes = groups.map((group) => groupWidth(group.columnWidths ?? []))
    const total = sizes.reduce((sum, value) => sum + value, 0)
    let remaining = width.value - (total > width.value ? cell.value : 0)

    groups.forEach((group, index) => {
      if (sizes[index] > remaining) {
        overflow.push(group)
        return
      }

      visible.push(group)
      remaining -= sizes[index]
    })
    return { visible, overflow }
  }

  const capacity = cell.value ? Math.floor(width.value / cell.value) : 0
  const count = groups.reduce((n, g) => n + g.buttons.length, 0)
  let free = Math.max(0, capacity - Number(count > capacity))

  groups.forEach(({ label, buttons }, index) => {
    const take = Math.min(
      buttons.length,
      Math.max(Number(free > 0), free - (groups.length - index - 1)),
    )
    free -= take

    if (take) visible.push({ label, buttons: buttons.slice(0, take) })
    if (take < buttons.length) overflow.push({ label, buttons: buttons.slice(take) })
  })

  return { visible, overflow }
})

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
    <div
      v-for="group in layout.visible"
      :key="group.label"
      class="ribbon-group"
      :class="{ 'display-group': grouped }"
      role="group"
      :aria-label="group.label"
    >
      <div
        v-if="grouped"
        class="display-heading"
      >
        {{ group.label }}
      </div>
      <div
        :class="grouped ? 'display-grid' : 'd-flex'"
        :style="{ gridTemplateColumns: group.columnWidths?.map((value) => value + 'px').join(' ') }"
      >
        <slot
          v-if="group.control"
          :name="group.control"
        />
        <v-btn
          v-for="item in group.buttons"
          :key="item.id"
          class="pa-0"
          :class="grouped ? 'display-toggle' : 'ribbon-action'"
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
            v-if="!grouped"
            :icon="item.icon"
            size="var(--ribbon-icon)"
          />
          <span>{{ item.caption || item.label }}</span>
        </v-btn>
      </div>
    </div>
    <v-menu
      v-if="layout.overflow.length"
      location="bottom end"
    >
      <template #activator="{ props: trigger }">
        <div class="ribbon-group">
          <v-btn
            v-bind="trigger"
            class="pa-0"
            :class="grouped ? 'display-more' : 'ribbon-action'"
            :append-icon="grouped ? mdiChevronDown : undefined"
            :aria-label="t('overflow')"
            data-testid="ribbon-overflow"
          >
            <v-icon
              v-if="!grouped"
              :icon="mdiDotsHorizontal"
              size="var(--ribbon-icon)"
            />
            <span>{{ t('moreCaption') }}</span>
          </v-btn>
        </div>
      </template>
      <v-list
        class="overflow-y-auto"
        style="max-height: 65vh"
        :class="{ 'display-overflow': grouped }"
        :aria-label="t('overflow')"
      >
        <div
          v-for="group in layout.overflow"
          :key="group.label"
          role="group"
          :aria-label="group.label"
        >
          <strong
            :class="grouped ? 'px-2' : 'px-4'"
            class="text-medium-emphasis"
          >
            {{ group.label }}
          </strong>
          <slot
            v-if="group.control"
            :name="group.control"
          />
          <v-list-item
            v-for="item in group.buttons"
            :key="item.id"
            :title="item.label"
            :data-tool="item.id"
            :data-testid="item.testId"
            :prepend-icon="grouped ? undefined : item.icon"
            :disabled="item.disabled"
            :active="item.active"
            :subtitle="item.reason"
            @click="choose(item, $event)"
          />
        </div>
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
.display-more.v-btn,
.ribbon-action.v-btn {
  width: calc(var(--ribbon-cell) - var(--space-2));
  margin-inline: var(--space-1);
}
.ribbon-action.v-btn {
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
.display-group {
  padding-inline: calc(var(--space-1) * 1.5);
}
.display-group + .display-group::before {
  left: 0;
}
.display-heading {
  margin-inline: var(--space-1);
  line-height: 20px;
  font-size: var(--studio-body);
  font-weight: 700;
}
.display-grid {
  display: grid;
  align-items: center;
  grid-template-rows: repeat(2, 1fr);
  column-gap: var(--space-1);
  row-gap: 2px;
  height: calc(var(--studio-ribbon) - 20px - var(--space-2));
}
.display-grid > :deep(.v-input) {
  grid-row: span 2;
  min-width: 0;
}
.display-toggle.v-btn {
  min-width: 0;
  height: 100%;
  font-size: var(--studio-body);
}
.display-toggle.v-btn[aria-pressed='false'] {
  background: var(--surface-muted);
}
.display-overflow > [role='group'] {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  width: min(352px, 85vw);
  padding: var(--space-1);
  gap: var(--space-1);
}
.display-overflow strong,
.display-overflow :deep(.v-input) {
  grid-column: 1/-1;
}
.display-overflow > [role='group'] + [role='group'] {
  border-top: 1px solid var(--border);
  margin-top: var(--space-1);
}
.display-overflow .v-list-item {
  min-height: var(--studio-button);
  padding: var(--space-2);
  border-radius: var(--control-radius);
}
.display-overflow :deep(.v-list-item-title) {
  font-size: var(--studio-body);
  white-space: normal;
}
</style>
