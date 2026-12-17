<!--
  파일명: ScheduleCommands.vue
  설명: 포트별 운행 명령 순서와 상위 메시지 편집
  작성자: 이희원
  작성일자: 2026-12-13
-->
<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { confirmAction } from '@/shared/lib/feedback.ts'
import FormField from '@/shared/ui/FormField.vue'
import { useMapDialogKeys } from '../model/useMapDialogKeys.ts'

const props = defineProps<{ disabled: boolean; section?: Map<number, string[][]> }>()
const commands = defineModel<string[][]>({ required: true })

// 그룹 안의 편집 대상 명령 순서
const commandIndex = ref(0)
const commandLabels = [
  '명령 ID',
  '명령 종류 코드',
  '각도',
  '노드 UID',
  '노드 Real ID',
  '거리 mm',
  '높이 인덱스',
  '캐리어 장착',
  '역진입 확인',
  '출발 메시지 전송',
]
const selectedCommand = computed(() => commands.value[commandIndex.value])
const commandOptions = computed(() =>
  commands.value.map((row, index) => ({
    title: `${index + 1} · ID ${row[0]} · 종류 ${row[1]}`,
    value: index,
  })),
)

const messages = computed(() => {
  const row = selectedCommand.value
  if (!row) return ''
  return Array.from({ length: Number(row[10]) }, (_, index) =>
    row.slice(11 + index * 3, 14 + index * 3).join('\t'),
  ).join('\n')
})

/** 선택 그룹의 다음 명령 ID로 편집 가능한 원본 명령 행 생성 */
const addCommand = () => {
  const id = Math.max(0, ...commands.value.map((row) => Number(row[0]))) + 1
  commands.value.push([String(id), '0', '0', '-1', '-1', '0', '0', '0', '0', '0', '0'])
  commandIndex.value = commands.value.length - 1
}
/** 선택한 명령을 제거하고 앞선 명령을 선택 */
const removeCommand = () => {
  commands.value.splice(commandIndex.value, 1)
  commandIndex.value = Math.max(0, commandIndex.value - 1)
}
/** 기존 상위 메시지를 기능 식별자와 메시지 식별자 및 응답 여부로 편집 */
const setMessages = (value: string) => {
  const command = selectedCommand.value
  if (!command) return
  const messages = value.split(/\r?\n/).filter((row) => row.trim())
  command.splice(
    10,
    command.length,
    String(messages.length),
    ...messages.flatMap((row) => row.split('\t')),
  )
}
/** 선택한 명령의 상위 메시지 순서와 원본 개수 열 동기화 */
const editMessage = (index: number, action: 'add' | 'remove' | 'up' | 'down') => {
  const row = selectedCommand.value
  if (!row || props.disabled) return
  const count = Number(row[10])
  if (action === 'add') row.push('', '', '0')
  else {
    if (index < 0 || index >= count) return
    const start = 11 + index * 3
    const fields = row.splice(start, 3)
    if (action !== 'remove') row.splice(start + (action === 'up' ? -3 : 3), 0, ...fields)
  }
  row[10] = String((row.length - 11) / 3)
}

/** 동일 명령의 상위 메시지와 함께 실행 순서 변경 */
const move = (delta: number) => {
  const next = commandIndex.value + delta
  if (!selectedCommand.value || next < 0 || next >= commands.value.length) return
  const [row] = commands.value.splice(commandIndex.value, 1)
  commands.value.splice(next, 0, row)
  commandIndex.value = next
}

/** 현재 종류에서 같은 명령 ID를 사용하는 행의 출발 메시지 전송 여부만 동기화 */
const applyDeparture = async () => {
  const group = props.section
  const row = selectedCommand.value
  if (props.disabled || !group || !row || !['0', '1'].includes(row[9])) return
  if (
    !(await confirmAction({
      title: '출발 메시지 일괄 변경',
      message: `현재 그룹 종류에서 명령 ID ${row[0]}의 출발 메시지 전송 여부를 모두 변경하시겠습니까?`,
      action: '적용',
    }))
  )
    return
  if (props.disabled || props.section !== group || selectedCommand.value !== row) return
  for (const rows of group.values()) {
    for (const item of rows) if (item[0] === row[0]) item[9] = row[9]
  }
}

useMapDialogKeys('map-data-dialog', (key, modifier) => {
  if (props.disabled || key !== 'a' || modifier) return false
  addCommand()
  return true
})

watch(commands, () => {
  commandIndex.value = 0
})
</script>
<template>
  <div class="d-flex flex-wrap align-center ga-2">
    <FormField
      label="명령 순서"
      v-slot="{ id: fieldId }"
    >
      <v-select
        :id="fieldId"
        v-model="commandIndex"
        :items="commandOptions"
        hide-details
      />
    </FormField>
    <v-btn
      :disabled="disabled"
      @click="addCommand"
    >
      명령 추가
    </v-btn>
    <v-btn
      :disabled="disabled || !selectedCommand"
      @click="removeCommand"
    >
      명령 삭제
    </v-btn>
    <v-btn
      :disabled="disabled || !commandIndex"
      @click="move(-1)"
    >
      위로
    </v-btn>
    <v-btn
      :disabled="disabled || commandIndex >= commands.length - 1"
      @click="move(1)"
    >
      아래로
    </v-btn>
  </div>
  <template v-if="selectedCommand">
    <v-btn
      v-if="section"
      :disabled="disabled || !['0', '1'].includes(selectedCommand[9])"
      @click="applyDeparture"
    >
      같은 명령 ID에 출발 전송 설정 적용
    </v-btn>
    <strong>Add SCMD Unit</strong>
    <div class="context-data-fields">
      <FormField
        v-for="(label, index) in commandLabels"
        :key="label"
        :label="label"
        v-slot="{ id: fieldId }"
      >
        <v-checkbox
          v-if="index >= 7 && ['0', '1'].includes(selectedCommand[index])"
          :id="fieldId"
          v-model="selectedCommand[index]"
          true-value="1"
          false-value="0"
          :readonly="disabled"
          hide-details
          density="compact"
        />
        <v-text-field
          v-else
          :id="fieldId"
          v-model="selectedCommand[index]"
          type="number"
          :readonly="disabled"
          hide-details
        />
      </FormField>
    </div>
    <div class="d-flex align-center">
      <strong>Upper Message</strong>
      <v-spacer />
      <v-btn
        :disabled="disabled"
        @click="editMessage(0, 'add')"
      >
        상위 메시지 추가
      </v-btn>
    </div>
    <div
      v-for="n in Number(selectedCommand[10])"
      :key="n"
      class="d-flex flex-wrap align-center ga-2"
    >
      <v-text-field
        v-model="selectedCommand[11 + (n - 1) * 3]"
        label="Func ID"
        density="compact"
        hide-details
        :readonly="disabled"
      />
      <v-text-field
        v-model="selectedCommand[12 + (n - 1) * 3]"
        label="MSG ID"
        density="compact"
        hide-details
        :readonly="disabled"
      />
      <v-checkbox
        v-model="selectedCommand[13 + (n - 1) * 3]"
        label="Must Ack"
        true-value="1"
        false-value="0"
        hide-details
        :readonly="disabled"
      />
      <v-btn
        :disabled="disabled || n === 1"
        aria-label="상위 메시지 위로"
        @click="editMessage(n - 1, 'up')"
      >
        ▲
      </v-btn>
      <v-btn
        :disabled="disabled || n === Number(selectedCommand[10])"
        aria-label="상위 메시지 아래로"
        @click="editMessage(n - 1, 'down')"
      >
        ▼
      </v-btn>
      <v-btn
        :disabled="disabled"
        color="error"
        @click="editMessage(n - 1, 'remove')"
      >
        Delete
      </v-btn>
    </div>
    <FormField
      label="상위 메시지"
      v-slot="{ id: fieldId }"
    >
      <v-textarea
        :id="fieldId"
        :model-value="messages"
        variant="outlined"
        density="compact"
        hint="한 줄에 기능 ID, 메시지 ID, 응답 여부를 탭으로 구분"
        persistent-hint
        :readonly="disabled"
        rows="2"
        @change="setMessages($event.target.value)"
      />
    </FormField>
  </template>
</template>
<style scoped>
.context-data-fields {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(180px, 1fr));
  gap: 8px;
}
</style>
