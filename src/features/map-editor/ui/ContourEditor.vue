<!--
  파일명: ContourEditor.vue
  설명: 차량과 캐리어의 외곽선 및 ODS 필드별 다각형 좌표 편집과 미리보기
  작성자: 이희원
  작성일자: 2026-12-13
-->
<script setup lang="ts">
import { computed, ref } from 'vue'
import FormField from '@/shared/ui/FormField.vue'
import { userMessage } from '@/shared/lib/feedback.ts'
import { parseSettings, vehicleSections } from '../model/projectIni.ts'
import ContourPoints from './ContourPoints.vue'
import {
  blankOutline,
  longAxis,
  readOutlines,
  pointText,
  outlineLabels,
  pointPairs,
  type Outline,
  type ContourKind,
} from '../model/contourFiles.ts'

const props = defineProps<{ kind: ContourKind; carriers: Outline[]; vehicleIni: string }>()
const items = defineModel<Outline[]>({ required: true })

// 편집 중 이름을 바꾸더라도 선택을 유지하는 파일 내 순서
const index = ref(0)
const field = ref(0)
const area = ref(0)
const error = ref('')
const reference = ref<string>()
const source = ref<Outline[]>()
const vehicles = computed(() => {
  const data = parseSettings('agv', props.vehicleIni)
  return vehicleSections.flatMap((section) => {
    const value = data[section + '.poly_vhl']
    return value ? [{ value, title: data[section + '.name'] || section }] : []
  })
})
const current = computed(() => items.value[index.value])
const ods = computed(() => props.kind === 'ods')
const group = computed(() => current.value?.fields[field.value])
const areaOptions = computed(
  () =>
    group.value?.areas.map((_, i) => ({
      value: i,
      title: ods.value ? '영역 ' + (i + 1) : outlineLabels[i],
    })) ?? [],
)
const points = computed(() => {
  const text = group.value?.areas[area.value]
  if (!text) return
  try {
    const pairs = pointPairs(text)
    let x = Infinity
    let y = Infinity
    let right = -Infinity
    let top = -Infinity
    for (const [a, b] of pairs) {
      x = Math.min(x, a)
      y = Math.min(y, -b)
      right = Math.max(right, a)
      top = Math.max(top, -b)
    }
    const pad = Math.max(1, top - y, right - x) * 0.08
    return {
      box: [x - pad, y - pad, right - x + 2 * pad, top - y + 2 * pad].join(' '),
      shape: pairs.map(([a, b]) => a + ',' + -b).join(' '),
    }
  } catch {
    return undefined
  }
})

/** 배열의 인접 항목 또는 고정 너비의 Carrier 레코드 순서 교환 */
const reorder = <T,>(rows: T[], start: number, delta: number, width = 1) => {
  const next = start + delta * width
  if (next < 0 || next + width > rows.length) return start
  rows.splice(next, 0, ...rows.splice(start, width))
  return next
}

/** 차량 제어점에서 적재 상태까지 포함하는 장축 갱신 */
const calculate = () => {
  error.value = ''
  try {
    current.value.attribute = longAxis(current.value, source.value ?? props.carriers)
  } catch (cause) {
    error.value = userMessage(cause, 'Carrier 파일을 확인하세요.')
  }
}

/** 웹에서도 외곽선 계산에 사용할 별도 Carrier 자료 읽기 */
const openCarriers = async (event: Event) => {
  const input = event.target
  if (!(input instanceof HTMLInputElement)) return
  const file = input.files?.[0]
  input.value = ''
  if (!file) return
  error.value = ''
  source.value = undefined
  try {
    if (file.size > 32 * 1024 * 1024) throw Error('Carrier 자료는 32MB까지 열 수 있습니다.')
    source.value = readOutlines(await file.text(), 'carrier')
  } catch (cause) {
    error.value = userMessage(cause, 'Carrier 파일을 확인하세요.')
  }
}

/** AGV 설정의 세미콜론 좌표를 주행 외곽선에 적용 */
const useVehicle = () => {
  if (!reference.value || !group.value) return
  error.value = ''
  try {
    const values = reference.value.split(';').filter((value) => value !== '')
    if (!values.length || values.length % 2) throw Error('AGV 설정 좌표가 올바르지 않습니다.')
    group.value.areas[0] = pointText(
      pointPairs(
        Array.from({ length: values.length / 2 }, (_, i) =>
          values.slice(i * 2, i * 2 + 2).join(' '),
        ).join('\n'),
      ),
    )
    area.value = 0
  } catch (cause) {
    error.value = userMessage(cause, 'AGV 설정 좌표를 확인하세요.')
  }
}

/** 상위 도형 변경 시 이전 필드와 영역의 배열 위치 초기화 */
const select = (value: number) => {
  index.value = value
  field.value = 0
  area.value = 0
}

/** 선택한 원본 레코드 전체 복제 또는 새 레코드 추가 */
const add = (copy: boolean) => {
  const entry =
    copy && current.value ? JSON.parse(JSON.stringify(current.value)) : blankOutline(props.kind)
  entry.id = ''
  items.value.push(entry)
  select(items.value.length - 1)
}

/** 동일 항목을 선택한 상태로 원본 파일 내 순서 변경 */
const move = (delta: number) => {
  index.value = reorder(items.value, index.value, delta)
}

/** 선택한 도형에 속하는 하위 자료를 함께 제거 */
const remove = () => {
  items.value.splice(index.value, 1)
  select(Math.max(0, index.value - 1))
}

/** 현재 ODS에 새 필드를 추가하거나 선택한 필드 제거 */
const editField = (create: boolean) => {
  const fields = current.value.fields
  if (create) fields.push({ id: '', areas: [] })
  else fields.splice(field.value, 1)
  field.value = Math.max(0, fields.length - 1)
  area.value = 0
}

/** 생성한 회전선 또는 감지선을 지정한 윤곽 슬롯에 반영하고 선택 갱신 */
const setContour = (slot: number, text: string) => {
  if (!group.value || ods.value || slot >= group.value.areas.length) return
  group.value.areas[slot] = text
  area.value = slot
}

/** 한 필드의 감지 영역 목록 편집 */
const editArea = (create: boolean) => {
  const areas = group.value.areas
  if (create) areas.push('')
  else areas.splice(area.value, 1)
  area.value = Math.max(0, areas.length - 1)
}
</script>
<template>
  <div class="d-flex flex-column ga-2">
    <div class="d-flex ga-1 align-center flex-wrap">
      <v-select
        aria-label="항목"
        :items="items.map((item, i) => ({ value: i, title: item.id || String(i + 1) }))"
        :model-value="index"
        @update:model-value="select"
        hide-details
      />
      <v-btn
        data-testid="outline-add"
        @click="add(false)"
      >
        추가
      </v-btn>
      <v-btn
        :disabled="!current"
        @click="add(true)"
      >
        복사
      </v-btn>
      <v-btn
        :disabled="!index"
        @click="move(-1)"
      >
        위로
      </v-btn>
      <v-btn
        :disabled="index >= items.length - 1"
        @click="move(1)"
      >
        아래로
      </v-btn>
      <v-btn
        :disabled="!current"
        color="error"
        @click="remove"
      >
        삭제
      </v-btn>
    </div>
    <template v-if="current">
      <FormField
        label="ID"
        v-slot="{ id }"
      >
        <v-text-field
          :id="id"
          v-model="current.id"
          data-testid="outline-id"
          hide-details
        />
      </FormField>
      <FormField
        v-if="!ods"
        :label="kind === 'carrier' ? 'Carrier Type' : '장축'"
        v-slot="{ id }"
      >
        <v-text-field
          :id="id"
          v-model="current.attribute"
          hide-details
        />
      </FormField>
      <v-alert
        v-if="error"
        type="error"
        density="compact"
      >
        {{ error }}
      </v-alert>
      <div
        v-if="kind === 'contour'"
        class="d-flex align-center flex-wrap ga-2"
      >
        <FormField
          v-if="vehicles.length"
          label="참조 AGV"
          v-slot="{ id }"
        >
          <v-select
            :id="id"
            v-model="reference"
            :items="vehicles"
            hide-details
          />
        </FormField>
        <v-btn
          v-if="vehicles.length"
          :disabled="!reference"
          @click="useVehicle"
        >
          차량 외곽선 복사
        </v-btn>
        <v-btn tag="label">
          Carrier 참조 열기 ({{ (source ?? carriers).length }})
          <input
            type="file"
            accept=".bem"
            class="d-none"
            @change="openCarriers"
          />
        </v-btn>
        <v-btn @click="calculate">장축 계산</v-btn>
      </div>
      <template v-if="ods">
        <div class="d-flex ga-1 align-center">
          <v-select
            aria-label="필드 선택"
            v-model="field"
            :items="current.fields.map((f, i) => ({ value: i, title: f.id || String(i + 1) }))"
            @update:model-value="area = 0"
            hide-details
          />
          <v-btn @click="editField(true)">필드 추가</v-btn>
          <v-btn
            :disabled="!field"
            @click="field = reorder(current.fields, field, -1)"
          >
            필드 위로
          </v-btn>
          <v-btn
            :disabled="field >= current.fields.length - 1"
            @click="field = reorder(current.fields, field, 1)"
          >
            필드 아래로
          </v-btn>
          <v-btn
            :disabled="!group"
            color="error"
            @click="editField(false)"
          >
            필드 삭제
          </v-btn>
        </div>
        <FormField
          v-if="group"
          label="필드 ID"
          v-slot="{ id }"
        >
          <v-text-field
            :id="id"
            v-model="group.id"
            hide-details
          />
        </FormField>
      </template>
      <template v-if="group">
        <div class="d-flex ga-1 align-center">
          <v-select
            aria-label="외곽선 선택"
            v-model="area"
            :items="areaOptions"
            hide-details
          />
          <v-btn
            v-if="ods"
            @click="editArea(true)"
          >
            영역 추가
          </v-btn>
          <v-btn
            v-if="ods"
            :disabled="!group.areas.length"
            color="error"
            @click="editArea(false)"
          >
            영역 삭제
          </v-btn>
          <template v-if="ods">
            <v-btn
              :disabled="!area"
              @click="area = reorder(group.areas, area, -1)"
            >
              영역 위로
            </v-btn>
            <v-btn
              :disabled="area >= group.areas.length - 1"
              @click="area = reorder(group.areas, area, 1)"
            >
              영역 아래로
            </v-btn>
          </template>
          <v-btn
            v-else
            :disabled="!group.areas[0]"
            @click="setContour(2, group.areas[0])"
          >
            주행선으로 스핀턴 생성
          </v-btn>
          <v-btn
            v-if="area > 0"
            @click="group.areas[area] = group.areas[area - 1]"
          >
            이전 좌표 복사
          </v-btn>
        </div>
        <ContourPoints
          v-if="group.areas.length"
          :key="[index, field, area].join('-')"
          v-model="group.areas[area]"
          :can-divide="!ods && (area === 0 || area === 2)"
          @obstacle="setContour(area + 1, $event)"
        />
        <v-row
          v-if="group.areas.length"
          density="comfortable"
        >
          <v-col cols="6">
            <v-textarea
              aria-label="외곽선 좌표"
              v-model="group.areas[area]"
              hint="한 줄에 X, Y 정수 좌표 한 쌍 (mm)"
              persistent-hint
              :error="!points"
              rows="7"
            />
          </v-col>
          <v-col cols="6">
            <svg
              v-if="points"
              :viewBox="points.box"
              width="100%"
              height="180"
              role="img"
              aria-label="외곽선 미리보기"
              class="text-primary"
            >
              <polygon
                :points="points.shape"
                stroke="currentColor"
                stroke-width="2"
                fill="currentColor"
                fill-opacity=".12"
                vector-effect="non-scaling-stroke"
              />
            </svg>
          </v-col>
        </v-row>
      </template>
      <template v-if="kind === 'contour'">
        <v-btn @click="current.loads.push(['', '', '0', '0', '0', '', '0', '0', '0'])">
          LU 추가
        </v-btn>
        <div
          v-for="(load, i) in current.loads"
          :key="i"
          class="d-flex flex-column ga-1"
        >
          <div class="d-flex ga-1 align-center">
            <span>LU {{ i + 1 }}</span>
            <v-btn
              :disabled="!i"
              @click="reorder(current.loads, i, -1)"
            >
              LU 위로
            </v-btn>
            <v-btn
              :disabled="i >= current.loads.length - 1"
              @click="reorder(current.loads, i, 1)"
            >
              LU 아래로
            </v-btn>
            <v-btn @click="load.push('', '0', '0', '0')">Carrier 추가</v-btn>
            <v-btn
              color="error"
              @click="current.loads.splice(i, 1)"
            >
              LU 삭제
            </v-btn>
          </div>
          <div
            v-for="n in 1 + (load.length - 5) / 4"
            :key="n"
            class="d-flex ga-1 align-center"
          >
            <v-text-field
              v-for="(label, j) in n === 1
                ? ['LU ID', 'Type', 'X', 'Y', 'θ']
                : ['Carrier ID', 'X', 'Y', 'θ']"
              :key="label"
              :aria-label="label"
              :placeholder="label"
              v-model="load[n === 1 ? j : 5 + (n - 2) * 4 + j]"
              hide-details
            />
            <template v-if="n > 1">
              <v-btn
                :disabled="n === 2"
                @click="reorder(load, 5 + (n - 2) * 4, -1, 4)"
              >
                위로
              </v-btn>
              <v-btn
                :disabled="n === 1 + (load.length - 5) / 4"
                @click="reorder(load, 5 + (n - 2) * 4, 1, 4)"
              >
                아래로
              </v-btn>
            </template>
            <v-btn
              v-if="n > 1"
              color="error"
              @click="load.splice(5 + (n - 2) * 4, 4)"
            >
              삭제
            </v-btn>
          </div>
        </div>
      </template>
    </template>
  </div>
</template>
