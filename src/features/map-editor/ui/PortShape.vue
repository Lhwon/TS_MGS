<!--
/**
  파일명: PortShape.vue
  설명: 포트 및 그룹의 기준 노드 상대 위치와 표시 속성 편집
  작성자: 이희원
  작성일자: 2026-12-16
 */
-->
<script setup lang="ts">
import { computed } from 'vue'
import type { MapPort, MapPortGroup } from '@/entities/map/model/map.ts'
import { legacyColor } from '@/entities/map/model/view.ts'

const shape = defineModel<MapPort | MapPortGroup>({ required: true })
const colors = [
  ['strokeColor', 'Pen Color'],
  ['fillColor', 'Brush Color'],
  ['fontColor', 'Font Color'],
] as const
const positions = ['TOP', 'BOTTOM', 'RIGHT', 'LEFT', 'CENTER'].map((title, value) => ({
  title,
  value,
}))
const alignment = computed({
  get: () => ('portIds' in shape.value ? shape.value.nameAlign : shape.value.settings?.name_align),
  set: (value: number) => {
    if ('portIds' in shape.value) shape.value.nameAlign = value
    else (shape.value.settings ??= {}).name_align = value
  },
})

/** 원본 BGR 정수 색상을 입력 컨트롤의 RGB 문자열로 변환 */
const colorValue = (value = 0) => '#' + legacyColor(value).toString(16).padStart(6, '0')

/** 색상 선택 결과를 원본 포트 열 형식으로 복원 */
const updateColor = (key: (typeof colors)[number][0], value: string) => {
  shape.value[key] = legacyColor(parseInt(value.slice(1), 16))
}
</script>

<template>
  <v-text-field
    v-model.number="shape.width"
    type="number"
    min="0"
    label="Port Width"
    suffix="mm"
  />
  <v-text-field
    v-model.number="shape.height"
    type="number"
    min="0"
    label="Port Height"
    suffix="mm"
  />
  <v-text-field
    v-for="[key, label] in colors"
    :key="key"
    :model-value="colorValue(shape[key])"
    :label="label"
    type="color"
    @update:model-value="updateColor(key, $event)"
  />
  <v-text-field
    v-model.number="shape.fontSize"
    type="number"
    min="0"
    label="Font Size"
  />
  <v-text-field
    v-model.number="shape.nameDistance"
    type="number"
    label="Text Offset"
    suffix="mm"
  />
  <v-select
    v-model="shape.namePosition"
    :items="positions"
    label="Text Position"
  />
  <v-select
    v-model="shape.nameDirection"
    :items="['HORIZON', 'VERTICAL'].map((title, value) => ({ title, value }))"
    label="Text Direction"
  />
  <v-select
    v-model="alignment"
    :items="['LEFT→RIGHT', 'RIGHT→LEFT', 'CENTER'].map((title, value) => ({ title, value }))"
    label="Text Alignment"
  />
  <template v-if="'nodeId' in shape && !('portIds' in shape) && shape.settings">
    <v-text-field
      v-model.number="shape.settings.buffer_num"
      label="# of Buffer"
      type="number"
      min="0"
    />
    <v-select
      v-model="shape.settings.buffer_direction"
      :items="positions.slice(0, 4)"
      label="Buffer Position"
    />
  </template>
</template>
