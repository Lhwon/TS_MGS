<!--
  파일명: ContourPoints.vue
  설명: 외곽점 개별 편집과 원본 순서 보존 및 OBS · 분할 작업
  작성자: 이희원
  작성일자: 2026-12-13
-->
<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import FormField from '@/shared/ui/FormField.vue'
import { userMessage } from '@/shared/lib/feedback.ts'
import { divideContour, obstacleContour, pointPairs, pointText } from '../model/contourFiles.ts'
import { nativeInteger } from '../model/contextFiles.ts'

const props = defineProps<{ canDivide: boolean }>()
const text = defineModel<string>({ required: true })
const emit = defineEmits<{ obstacle: [value: string] }>()

// 원본 외곽선 도구의 검출 거리와 분할 기준값
const distance = ref(200)
const length = ref(300)
const index = ref(0)
const x = ref('0')
const y = ref('0')
const error = ref('')
const pairs = computed(() => {
  try {
    return text.value.trim() ? pointPairs(text.value) : []
  } catch {
    return undefined
  }
})
const selected = computed(() => pairs.value?.[index.value])

/** 좌표 목록 전체를 검증하고 편집 완료 후에만 원본 문자열 교체 */
const edit = (action: 'add' | 'modify' | 'delete' | 'up' | 'down' | 'obs' | 'divide') => {
  error.value = ''
  try {
    if (action === 'obs') {
      emit('obstacle', obstacleContour(text.value, Number(distance.value)))
      return
    }
    if (action === 'divide') {
      text.value = divideContour(text.value, Number(length.value))
      index.value = 0
      return
    }
    const rows = pairs.value?.slice()
    if (!rows) throw Error('먼저 좌표 입력 형식을 확인하세요.')
    let next = index.value
    if (action === 'add' || action === 'modify') {
      const row = [nativeInteger(String(x.value)), nativeInteger(String(y.value))]
      if (action === 'add') next = rows.push(row) - 1
      else rows[next] = row
    } else if (action === 'delete') {
      rows.splice(next, 1)
      next = Math.max(0, next - 1)
    } else {
      const to = next + (action === 'up' ? -1 : 1)
      if (to < 0 || to >= rows.length) return
      rows.splice(to, 0, ...rows.splice(next, 1))
      next = to
    }
    text.value = pointText(rows)
    index.value = next
  } catch (cause) {
    error.value = userMessage(cause, '외곽선 좌표를 확인하세요.')
  }
}

watch(
  selected,
  (row) => {
    if (!row) {
      index.value = 0
      return
    }
    x.value = String(row[0])
    y.value = String(row[1])
  },
  { immediate: true },
)
</script>
<template>
  <div
    v-if="props.canDivide"
    class="d-flex align-center flex-wrap ga-2"
  >
    <FormField
      label="검출 거리 mm"
      v-slot="{ id }"
    >
      <v-text-field
        :id="id"
        v-model="distance"
        type="number"
        min="0"
        hide-details
      />
    </FormField>
    <v-btn
      :disabled="!selected || String(distance) === ''"
      @click="edit('obs')"
    >
      OBS 생성
    </v-btn>
    <FormField
      label="분할 길이 mm"
      v-slot="{ id }"
    >
      <v-text-field
        :id="id"
        v-model="length"
        type="number"
        min="1"
        hide-details
      />
    </FormField>
    <v-btn
      :disabled="!selected"
      @click="edit('divide')"
    >
      외곽선 분할
    </v-btn>
  </div>
  <v-expansion-panels variant="accordion">
    <v-expansion-panel title="외곽점 편집">
      <v-expansion-panel-text>
        <div class="d-flex align-center flex-wrap ga-2">
          <FormField
            label="좌표 순서"
            v-slot="{ id }"
          >
            <v-select
              :id="id"
              v-model="index"
              :items="
                pairs?.map(([a, b], i) => ({ title: i + 1 + ' · ' + a + ', ' + b, value: i })) ?? []
              "
              hide-details
            />
          </FormField>
          <FormField
            label="X mm"
            v-slot="{ id }"
          >
            <v-text-field
              :id="id"
              v-model="x"
              type="number"
              hide-details
            />
          </FormField>
          <FormField
            label="Y mm"
            v-slot="{ id }"
          >
            <v-text-field
              :id="id"
              v-model="y"
              type="number"
              hide-details
            />
          </FormField>
          <v-btn
            :disabled="!pairs"
            @click="edit('add')"
          >
            점 추가
          </v-btn>
          <v-btn
            :disabled="!selected"
            @click="edit('modify')"
          >
            점 수정
          </v-btn>
          <v-btn
            :disabled="!index"
            @click="edit('up')"
          >
            점 위로
          </v-btn>
          <v-btn
            :disabled="!pairs || index >= pairs.length - 1"
            @click="edit('down')"
          >
            점 아래로
          </v-btn>
          <v-btn
            :disabled="!selected"
            color="error"
            @click="edit('delete')"
          >
            점 삭제
          </v-btn>
        </div>
      </v-expansion-panel-text>
    </v-expansion-panel>
  </v-expansion-panels>
  <v-alert
    v-if="error"
    type="error"
    density="compact"
  >
    {{ error }}
  </v-alert>
</template>
