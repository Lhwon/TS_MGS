<!--
  파일명: FloorMarkingEditor.vue
  설명: 바닥 표식 속성 편집
  작성자: hwlee
  작성일자: 2026-12-02
-->
<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { floorMarkingLabels, type FloorMarking, type FloorMarkingStyle } from '@bem/map3d'

const props = defineProps<{
  drawing: boolean
  pointCount: number
  canFinish: boolean
  markings: readonly FloorMarking[]
  busy: boolean
}>()
const settings = defineModel<FloorMarkingStyle>('settings', { required: true })
const selectedId = defineModel<string>('selectedId', { required: true })
const emit = defineEmits<{
  finish: []
  removeLast: []
  cancel: []
  applyAppearance: [style: FloorMarkingStyle]
  remove: []
}>()

const selected = computed(() => props.markings.find(({ id }) => id === selectedId.value))
const editStyle = ref<FloorMarkingStyle>()
const style = computed(() => (props.drawing ? settings.value : editStyle.value))

const guide = computed(() => {
  const { pointCount } = props
  switch (settings.value.shape) {
    case 'rectangle':
      return pointCount ? '맞은편 모서리를 클릭하세요.' : '첫 번째 모서리를 클릭하세요.'
    case 'circle':
      return pointCount ? '원의 가장자리를 클릭하세요.' : '원의 중심을 클릭하세요.'
    case 'triangle':
      return '삼각형의 꼭짓점 3개를 차례로 클릭하세요.'
    case 'line':
      return '선이 지나갈 점을 클릭하세요. 두 점 이상 찍은 뒤 Enter로 적용하세요.'
  }
})

watch(
  selected,
  (marking) => {
    if (!marking) {
      editStyle.value = undefined
      return
    }
    const { shape, color, widthMm, filled } = marking
    editStyle.value = { shape, color, widthMm, filled }
  },
  { immediate: true },
)
</script>

<template>
  <section
    class="paint-controls d-flex flex-column ga-2 mb-3"
    aria-label="바닥 페인트"
    data-testid="floor-marking-editor"
  >
    <h3 class="text-subtitle-2">바닥 페인트</h3>
    <template v-if="!drawing && markings.length">
      <label class="app-form-field">
        <span class="app-form-field-label">적용된 표식</span>
        <select
          v-model="selectedId"
          data-testid="floor-marking-select"
          :disabled="busy"
        >
          <option value="">선택</option>
          <option
            v-for="marking in markings"
            :key="marking.id"
            :value="marking.id"
          >
            {{ marking.name }}
          </option>
        </select>
      </label>
      <v-btn
        text="선택 표식 삭제"
        data-testid="floor-marking-remove"
        :disabled="busy || !markings.some(({ id }) => id === selectedId)"
        @click="emit('remove')"
      />
    </template>
    <template v-if="style">
      <label
        v-if="drawing"
        class="app-form-field"
      >
        <span class="app-form-field-label">도형</span>
        <select
          v-model="style.shape"
          data-testid="floor-marking-shape"
          :disabled="busy"
        >
          <option
            v-for="(label, shape) in floorMarkingLabels"
            :key="shape"
            :value="shape"
          >
            {{ label }}
          </option>
        </select>
      </label>
      <label class="app-form-field">
        <span class="app-form-field-label">색상</span>
        <input
          v-model="style.color"
          type="color"
          aria-label="페인트 색상"
          data-testid="floor-marking-color"
          :disabled="busy"
        />
      </label>
      <label
        v-if="style.shape !== 'line'"
        class="app-form-field"
      >
        <span class="app-form-field-label">표현</span>
        <select
          v-model="style.filled"
          data-testid="floor-marking-fill"
          :disabled="busy"
        >
          <option :value="true">채움</option>
          <option :value="false">테두리</option>
        </select>
      </label>
      <label
        v-if="style.shape === 'line' || !style.filled"
        class="app-form-field"
      >
        <span class="app-form-field-label">폭 (mm)</span>
        <v-text-field
          v-model.number="style.widthMm"
          type="number"
          min="1"
          max="10000"
          step="any"
          aria-label="페인트 폭 (mm)"
          data-testid="floor-marking-width"
          :disabled="busy"
        />
      </label>
      <template v-if="drawing">
        <p
          class="text-caption"
          role="status"
        >
          {{ guide }}
        </p>
        <v-btn
          v-if="style.shape === 'line'"
          text="라인 적용"
          data-testid="floor-marking-finish"
          :disabled="busy || !canFinish"
          @click="emit('finish')"
        />
        <v-btn
          text="마지막 점 취소"
          :disabled="busy || !pointCount"
          @click="emit('removeLast')"
        />
        <v-btn
          text="그리기 종료"
          @click="emit('cancel')"
        />
      </template>
      <v-btn
        v-else
        text="표식 설정 적용"
        data-testid="floor-marking-apply"
        :disabled="busy"
        @click="emit('applyAppearance', style)"
      />
    </template>
  </section>
</template>

<style scoped>
select {
  display: block;
  width: 100%;
  margin-top: 4px;
}
</style>
