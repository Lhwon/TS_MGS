<!--
  파일명: WallDoorEditor.vue
  설명: 기존 벽의 문과 창문을 추가하고 위치와 실제 치수를 편집하는 패널
  작성자: 이희원
  작성일자: 2026-11-20
-->
<script setup lang="ts">
import FormField from '@/shared/ui/FormField.vue'
import { computed, reactive, ref, watch } from 'vue'
import type { WallDoor } from '@bem/map3d'

const props = defineProps<{ doors: WallDoor[]; width: number; height: number; focus: string }>()
const emit = defineEmits<{ apply: [doors: WallDoor[], focus: string] }>()
const id = ref(props.doors.some((door) => door.id === props.focus) ? props.focus : '')
// 현재 개구부의 치수와 내장 문짝 열림 상태를 편집하는 초안
const draft = reactive({ offset: 0, width: 1040, height: 2160, sill: 0, open: false })
const active = computed(() => props.doors.find((door) => door.id === id.value))
const isWindow = computed(() => active.value?.kind === 'window' || id.value === 'new-window')
const isOpening = computed(() => active.value?.kind === 'opening' || id.value === 'new-opening')
const canLift = computed(() => isOpening.value || isWindow.value || !!active.value?.modelId)

// 자체 문짝을 렌더링하는 내장 여닫이문에만 열림 상태 편집 제공
const canSwing = computed(() => !isOpening.value && !isWindow.value && !active.value?.modelId)
const label = computed(() => (isOpening.value ? '개구부' : isWindow.value ? '창문' : '문'))
const gaps = computed(() => {
  let left = -props.width / 2
  const ranges = []
  for (const door of props.doors) {
    ranges.push([left, door.offset - door.width / 2] as const)
    left = door.offset + door.width / 2
  }
  ranges.push([left, props.width / 2])
  return ranges.sort((a, b) => b[1] - b[0] - (a[1] - a[0]))
})

/** 기존 개구부를 수정하거나 벽에 문 또는 창문 추가 */
const apply = () => {
  const door: WallDoor = {
    id: active.value?.id ?? crypto.randomUUID(),
    offset: draft.offset,
    width: draft.width,
    height: draft.height,
    ...(isOpening.value ? { kind: 'opening' } : {}),
    ...(isWindow.value ? { kind: 'window' } : {}),
    ...(active.value?.kind === 'door' ? { kind: 'door' } : {}),
    ...(canLift.value ? { sill: draft.sill } : {}),
    ...(active.value?.modelId ? { modelId: active.value.modelId } : {}),
    ...(canSwing.value && draft.open ? { open: true } : {}),
  }
  emit(
    'apply',
    active.value
      ? props.doors.map((item) => (item.id === door.id ? door : item))
      : [...props.doors, door],
    door.id,
  )
}

/** 문 또는 창문을 제거해 벽 개구부 복원 */
const remove = () => {
  emit(
    'apply',
    props.doors.filter((door) => door.id !== id.value),
    '',
  )
  id.value = ''
}

watch(
  () => props.focus,
  (focus) => {
    if (!focus || props.doors.some((door) => door.id === focus)) id.value = focus
  },
)

watch(
  [active, gaps, () => props.height, isWindow],
  ([door, ranges, height, window]) => {
    if (door) {
      Object.assign(draft, {
        offset: door.offset,
        width: door.width,
        height: door.height,
        sill: door.sill ?? 0,
        open: !!door.open,
      })
      return
    }
    const [left, right] = ranges[0]
    const figureHeight = Math.max(200, Math.min(window ? 1000 : 2160, height))
    Object.assign(draft, {
      offset: (left + right) / 2,
      width: Math.max(100, Math.min(window ? 1200 : 1040, right - left)),
      height: figureHeight,
      sill: window ? Math.max(0, Math.min(900, height - figureHeight)) : 0,
      open: false,
    })
  },
  { immediate: true },
)
</script>

<template>
  <form
    class="d-flex flex-column ga-2 mb-4"
    data-testid="wall-door-editor"
    @submit.prevent="apply"
  >
    <h2 class="ma-0">벽의 문·창문·개구부</h2>
    <FormField
      label="편집할 문·창문·개구부"
      v-slot="{ id: fieldId }"
    >
      <v-select
        :id="fieldId"
        v-model="id"
        :items="[
          { title: '새 문 추가', value: '' },
          { title: '새 창문 추가', value: 'new-window' },
          { title: '빈 개구부 추가', value: 'new-opening' },
          ...doors.map((door, index) => ({
            title:
              (door.kind === 'opening' ? '개구부 ' : door.kind === 'window' ? '창문 ' : '문 ') +
              (index + 1),
            value: door.id,
          })),
        ]"
        hide-details
      />
    </FormField>
    <FormField
      :label="`벽 중심에서 ${label} 중심까지 (mm)`"
      v-slot="{ id: fieldId }"
    >
      <v-text-field
        :id="fieldId"
        v-model.number="draft.offset"
        type="number"
        step="any"
        required
        data-testid="wall-door-offset"
        persistent-hint
        hint="벽의 길이 방향에서 음수와 양수로 위치를 지정합니다."
      />
    </FormField>
    <div class="d-flex ga-2">
      <FormField
        :label="`${label} 폭 (mm)`"
        v-slot="{ id: fieldId }"
      >
        <v-text-field
          :id="fieldId"
          v-model.number="draft.width"
          type="number"
          step="any"
          min="100"
          :max="width"
          required
          data-testid="wall-door-width"
        />
      </FormField>
      <FormField
        :label="`${label} 높이 (mm)`"
        v-slot="{ id: fieldId }"
      >
        <v-text-field
          :id="fieldId"
          v-model.number="draft.height"
          type="number"
          step="any"
          min="200"
          :max="height - draft.sill"
          required
          data-testid="wall-door-height"
        />
      </FormField>
    </div>
    <FormField
      v-if="canLift"
      :label="`벽 하단에서 ${label} 하단까지 (mm)`"
      v-slot="{ id: fieldId }"
    >
      <v-text-field
        :id="fieldId"
        v-model.number="draft.sill"
        type="number"
        min="0"
        :max="Math.max(0, height - draft.height)"
        step="any"
        required
        data-testid="wall-window-sill"
      />
    </FormField>
    <FormField
      v-if="canSwing"
      label="문 열림"
      v-slot="{ id: fieldId }"
    >
      <v-checkbox
        :id="fieldId"
        v-model="draft.open"
        data-testid="wall-door-open"
        hide-details
      />
    </FormField>
    <div class="d-flex ga-2">
      <v-btn
        type="submit"
        color="primary"
        :text="active ? '변경 적용' : `${label} 추가`"
        data-testid="wall-door-apply"
      />
      <v-btn
        v-if="active"
        type="button"
        :text="`${label} 제거`"
        @click="remove"
      />
    </div>
  </form>
</template>
