<!--
  파일명: CommandListEditor.vue
  설명: 운송 명령 순서와 포트 지정 및 SCMD 항목별 상태 편집
  작성자: 이희원
  작성일자: 2026-12-13
-->
<script setup lang="ts">
import { computed, ref } from 'vue'
import FormField from '@/shared/ui/FormField.vue'
import { confirmAction } from '@/shared/lib/feedback.ts'
import { useEditor } from '../model/editor.ts'
import { useMapDialogKeys } from '../model/useMapDialogKeys.ts'
import {
  commandFields,
  itemFields,
  newCommand,
  stateNames,
  stateSize,
  type CommandKind,
} from '../model/commandData.ts'

const props = defineProps<{ kind: CommandKind; disabled: boolean }>()
const rows = defineModel<string[][]>({ required: true })
const editor = useEditor()

// 원본 운송 명령 순서와 반복 추가 개수
const index = ref(0)
const repeat = ref(1)
const selection = ref<number[]>([])
const draft = ref(newCommand('repeat'))
const column = ref(0)
// 원본에서 다중 행 변경을 지원하는 열만 사용
const copyOptions = [0, 1, 4, 5, 6, 7, 8, 9].map((value) => ({
  title: commandFields[value],
  value,
}))
const item = computed(() => props.kind === 'scmd')
const current = computed(() => rows.value[index.value])
const fields = computed(() => (item.value ? itemFields : commandFields))
const choices = computed(() =>
  rows.value.map((row, i) => ({
    title: item.value
      ? row[4] + ' · ' + row[5]
      : i + 1 + ' · ' + row[1] + ' · ' + row[5] + ' → ' + row[7],
    value: i,
  })),
)

/** 포트 자료가 모두 있는 운송 명령을 동일한 좌표계에서 표시 */
const preview = computed(() => {
  if (item.value || !selection.value.length) return
  const ports = new Map(editor.document.ports.map((port) => [port.id, port]))
  const paths = selection.value.flatMap((i) => {
    const row = rows.value[i]
    const from = ports.get(row?.[5])
    const to = ports.get(row?.[7])
    return from && to ? [{ from, to, id: i }] : []
  })
  if (!paths.length) return
  let x = Infinity
  let y = Infinity
  let right = -Infinity
  let top = -Infinity
  for (const { from, to } of paths) {
    x = Math.min(x, from.x, to.x)
    right = Math.max(right, from.x, to.x)
    y = Math.min(y, from.y, to.y)
    top = Math.max(top, from.y, to.y)
  }
  const pad = Math.max(right - x, top - y, 1) * 0.1
  return {
    paths,
    pad,
    box: [x - pad, -top - pad, right - x + 2 * pad, top - y + 2 * pad].join(' '),
  }
})

/** 별도 입력란의 선택 열만 지정된 운송 명령에 반영 */
const setColumn = () => {
  const field = column.value
  for (const id of selection.value) rows.value[id][field] = draft.value[field]
}

/** 선택 항목을 한 번에 삭제하고 삭제 전 행 번호를 새 자료에 재사용하지 않도록 초기화 */
const removeRows = async (all: boolean) => {
  const selected = new Set(selection.value)
  const currentRows = rows.value
  if (
    !(await confirmAction({
      title: '운송 명령 삭제',
      message:
        (all ? '전체 ' + rows.value.length : '선택한 ' + selected.size) +
        '개 명령을 삭제하시겠습니까?',
      action: '삭제',
    }))
  )
    return
  if (currentRows !== rows.value) return
  rows.value = all ? [] : rows.value.filter((_, i) => !selected.has(i))
  selection.value = []
  index.value = 0
}

/** 선택한 운송 명령의 반복 복사 또는 새 항목 생성 */
const append = (copy: boolean) => {
  const source = copy && current.value ? current.value : newCommand(props.kind)
  const count = copy ? repeat.value : 1
  if (!Number.isInteger(count) || count < 1 || count > 1000) return
  const start = rows.value.length
  for (let i = 0; i < count; i++) rows.value.push([...source])
  index.value = start
}

/** 원본 삭제 보호 여부를 확인하고 현재 명령만 제거 */
const remove = () => {
  if (!current.value || (item.value && current.value[0] === '1')) return
  rows.value.splice(index.value, 1)
  selection.value = []
  index.value = Math.max(0, index.value - 1)
}

/** 운송 순서 이동 시 선택 항목 유지 */
const move = (offset: number) => {
  const next = index.value + offset
  if (next < 0 || next >= rows.value.length) return
  rows.value.splice(next, 0, ...rows.value.splice(index.value, 1))
  selection.value = selection.value.map((id) =>
    id === index.value ? next : id === next ? index.value : id,
  )
  index.value = next
}

/** 원본 정수 플래그 필드 구분 */
const isFlag = (i: number) => (item.value ? i < 4 || i >= 11 : i === 4 || i === 6)
useMapDialogKeys('map-data-dialog', (key, modifier) => {
  if (props.disabled || item.value || key !== 'a' || modifier) return false
  append(false)
  return true
})
</script>
<template>
  <div class="d-flex flex-column ga-2">
    <div class="d-flex align-center ga-2">
      <v-select
        v-model="index"
        aria-label="명령 선택"
        :items="choices"
        hide-details
      />
      <v-btn
        data-testid="command-add"
        :disabled="disabled"
        @click="append(false)"
      >
        추가
      </v-btn>
      <v-btn
        :disabled="!current || (item && current[0] === '1')"
        color="error"
        @click="remove"
      >
        삭제
      </v-btn>
    </div>
    <template v-if="current">
      <div
        v-if="!item"
        class="d-flex align-center ga-2"
      >
        <v-btn
          :disabled="!index"
          @click="move(-1)"
        >
          위로
        </v-btn>
        <v-btn
          :disabled="index >= rows.length - 1"
          @click="move(1)"
        >
          아래로
        </v-btn>
        <FormField
          label="반복 횟수"
          v-slot="{ id }"
          class="flex-grow-1"
        >
          <v-text-field
            :id="id"
            v-model.number="repeat"
            type="number"
            min="1"
            max="1000"
            hide-details
          />
        </FormField>
        <v-btn
          :disabled="!Number.isInteger(repeat) || repeat < 1 || repeat > 1000"
          @click="append(true)"
        >
          복사 추가
        </v-btn>
      </div>
      <v-expansion-panels
        v-if="!item"
        variant="accordion"
      >
        <v-expansion-panel title="운송 명령 일괄 편집">
          <v-expansion-panel-text>
            <FormField
              label="대상 명령"
              v-slot="{ id }"
            >
              <v-autocomplete
                :id="id"
                v-model="selection"
                :items="choices"
                multiple
                clearable
                hide-details
              />
            </FormField>
            <div class="d-flex align-center flex-wrap ga-2">
              <v-btn @click="selection = choices.map((option) => option.value)">
                명령 전체 선택
              </v-btn>
              <v-btn
                color="error"
                :disabled="!selection.length"
                @click="removeRows(false)"
              >
                선택 삭제
              </v-btn>
              <v-btn
                color="error"
                @click="removeRows(true)"
              >
                전체 삭제
              </v-btn>
            </div>
            <FormField
              label="변경 항목"
              v-slot="{ id }"
            >
              <v-select
                :id="id"
                v-model="column"
                :items="copyOptions"
                hide-details
              />
            </FormField>
            <FormField
              label="입력값"
              v-slot="{ id }"
            >
              <v-checkbox
                v-if="isFlag(column)"
                :id="id"
                v-model="draft[column]"
                true-value="1"
                false-value="0"
                hide-details
              />
              <v-autocomplete
                v-else-if="column === 5 || column === 7"
                :id="id"
                v-model="draft[column]"
                :items="editor.document.ports.map((port) => port.id)"
                hide-details
              />
              <v-text-field
                v-else
                :id="id"
                v-model="draft[column]"
                data-testid="command-bulk-value"
                hide-details
              />
            </FormField>
            <v-btn
              :disabled="!selection.length"
              @click="setColumn"
            >
              선택 명령에 반영
            </v-btn>
            <v-btn @click="draft = newCommand('repeat')">입력값 초기화</v-btn>
            <div v-if="selection.length">
              포트 연결 {{ preview?.paths.length ?? 0 }} / {{ selection.length }}
            </div>
            <svg
              v-if="preview"
              :viewBox="preview.box"
              width="100%"
              height="150"
              aria-label="선택한 명령의 출발 및 도착 포트"
            >
              <g
                v-for="{ from, to, id } in preview.paths"
                :key="id"
              >
                <title>{{ choices[id].title }}</title>
                <line
                  :x1="from.x"
                  :y1="-from.y"
                  :x2="to.x"
                  :y2="-to.y"
                  stroke="currentColor"
                  vector-effect="non-scaling-stroke"
                />
                <circle
                  :cx="from.x"
                  :cy="-from.y"
                  :r="preview.pad / 5"
                  fill="rgb(var(--v-theme-primary))"
                />
                <circle
                  :cx="to.x"
                  :cy="-to.y"
                  :r="preview.pad / 5"
                  fill="rgb(var(--v-theme-error))"
                />
              </g>
            </svg>
          </v-expansion-panel-text>
        </v-expansion-panel>
      </v-expansion-panels>
      <v-row density="comfortable">
        <v-col
          v-for="(label, i) in fields"
          :key="label"
          cols="12"
          sm="6"
        >
          <FormField
            :label="label"
            v-slot="{ id }"
          >
            <v-checkbox
              v-if="isFlag(i)"
              :id="id"
              v-model="current[i]"
              true-value="1"
              false-value="0"
              hide-details
            />
            <v-autocomplete
              v-else-if="!item && (i === 5 || i === 7)"
              :id="id"
              v-model="current[i]"
              :items="editor.document.ports.map((p) => p.id)"
              hide-details
            />
            <v-text-field
              v-else
              :id="id"
              v-model="current[i]"
              :data-testid="'field-' + i"
              hide-details
            />
          </FormField>
        </v-col>
      </v-row>
      <template v-if="item">
        <div
          v-for="(phase, n) in ['진행 중', '완료']"
          :key="phase"
        >
          <strong>{{ phase }}</strong>
          <div class="d-flex flex-wrap ga-2">
            <v-checkbox
              v-for="[i, label] in stateNames"
              :key="i"
              v-model="current[itemFields.length + n * stateSize + i]"
              :label="label"
              true-value="1"
              false-value="0"
              hide-details
            />
          </div>
        </div>
      </template>
    </template>
  </div>
</template>
