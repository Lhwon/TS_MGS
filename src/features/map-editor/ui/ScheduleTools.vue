<!--
  파일명: ScheduleTools.vue
  설명: 운행 그룹 일괄 편집과 포트별 스케줄 참조 확인
  작성자: 이희원
  작성일자: 2026-12-13
-->
<script setup lang="ts">
import { computed, ref } from 'vue'
import { confirmAction } from '@/shared/lib/feedback.ts'
import FormField from '@/shared/ui/FormField.vue'
import type { MapDocument } from '@/entities/map/index.ts'
import type { ScheduleGroups } from '../model/contextFiles.ts'
import {
  assignScheduleNodes,
  copySchedules,
  copyTargets,
  portFilters,
  scheduleIssues,
} from '../model/scheduleOperations.ts'

const props = defineProps<{ map: MapDocument; source?: number; disabled: boolean }>()
const groups = defineModel<ScheduleGroups>({ required: true })
const emit = defineEmits<{ select: [uid: number] }>()

// 저장 전 그룹 자료에만 적용되는 편집 기준
const destination = ref<number>()
const filter = ref(-1)
const keep = ref(false)
const atPort = ref(false)
const feedback = ref('')
const filters = [
  { title: '개별 포트', value: -1 },
  ...portFilters.map(({ title }, value) => ({ title, value })),
]
const ports = computed(() =>
  props.map.ports.flatMap((port) =>
    port.uid === undefined ? [] : [{ value: port.uid, title: port.id + ' · UID ' + port.uid }],
  ),
)
const available = computed(
  () =>
    props.source !== undefined &&
    ports.value.some((port) => port.value === props.source) &&
    groups.value.some((group) => props.source !== undefined && group.has(props.source)),
)
const targets = computed(() => {
  if (props.source === undefined || !available.value) return []
  const rule = portFilters[filter.value]
  if (rule) return copyTargets(props.map.ports, props.source, rule.keys)
  const uid = destination.value
  return uid !== undefined && uid !== props.source && ports.value.some((port) => port.value === uid)
    ? [uid]
    : []
})

/** 복사 대상 확정 후 현재 열려 있는 스케줄 자료에만 덮어쓰기 */
const copy = async () => {
  const source = props.source
  const list = targets.value
  const draft = groups.value
  const include = keep.value
  if (props.disabled || source === undefined || !list.length) return
  const to =
    list.length === 1
      ? 'UID ' + list[0]
      : portFilters[filter.value].title + ' ' + list.length + '개'
  if (
    !(await confirmAction({
      title: '포트 스케줄 복사',
      message: `UID ${source}의 스케줄로 ${to} 포트의 기존 네 그룹을 교체하시겠습니까? ${include ? '노드 UID와 Real ID도 복사합니다.' : '노드 UID와 Real ID는 초기화됩니다.'}`,
      action: '복사',
    }))
  )
    return
  if (props.disabled || draft !== groups.value || source !== props.source || list !== targets.value)
    return

  copySchedules(draft, source, list, include)
  if (list.length === 1) emit('select', list[0])
  feedback.value = list.length + '개 포트 복사 · 저장 전'
}

/** 그룹 전체 참조를 검사하고 빠진 포트 또는 명령 목록 제공 */
const inspect = (empty: boolean) => {
  const issues = scheduleIssues(groups.value, props.map, empty)
  feedback.value = [
    (empty ? '미등록 포트' : '목적지 오류') + ' ' + issues.length + '건',
    ...issues,
  ].join('\n')
}

/** 이동 명령의 연결 노드 적용 결과와 미지정 건수 갱신 */
const assign = () => {
  if (props.disabled) return
  const { updated, unresolved } = assignScheduleNodes(groups.value, props.map, atPort.value)
  feedback.value = `노드 연결 ${updated}건 · 미지정 ${unresolved}건`
}

/** 전체 삭제 확인 후 편집본의 모든 포트 스케줄 초기화 */
const clear = async () => {
  const draft = groups.value
  if (
    props.disabled ||
    !(await confirmAction({
      title: '전체 스케줄 삭제',
      message: '모든 포트의 스케줄을 비우시겠습니까? 저장하면 파일에 반영됩니다.',
      action: '전체 삭제',
    }))
  )
    return
  if (props.disabled || draft !== groups.value) return
  for (const group of draft) group.clear()
  feedback.value = '전체 삭제 · 저장 전'
}
</script>
<template>
  <v-expansion-panels variant="accordion">
    <v-expansion-panel title="스케줄 복사 및 일괄 관리">
      <v-expansion-panel-text>
        <div class="d-flex flex-wrap align-center ga-2">
          <FormField
            label="복사 대상"
            v-slot="{ id }"
          >
            <v-select
              :id="id"
              v-model="filter"
              :items="filters"
              hide-details
            />
          </FormField>
          <FormField
            v-if="filter === -1"
            label="대상 포트"
            v-slot="{ id }"
          >
            <v-autocomplete
              :id="id"
              v-model="destination"
              :items="ports"
              hide-details
            />
          </FormField>
          <v-checkbox
            v-model="keep"
            label="Real ID 포함"
            hide-details
          />
          <v-btn
            :disabled="disabled || !targets.length"
            @click="copy"
          >
            스케줄 복사 ({{ targets.length }})
          </v-btn>
        </div>
        <div class="d-flex flex-wrap align-center ga-2">
          <v-checkbox
            v-model="atPort"
            label="포트 노드 기준"
            hide-details
          />
          <v-btn
            :disabled="disabled"
            @click="assign"
          >
            Real ID 자동 설정
          </v-btn>
          <v-btn @click="inspect(true)">미등록 포트 검사</v-btn>
          <v-btn @click="inspect(false)">No Send Goal 검사</v-btn>
          <v-btn
            color="error"
            :disabled="disabled"
            @click="clear"
          >
            스케줄 전체 삭제
          </v-btn>
        </div>
        <v-sheet
          v-if="feedback"
          role="status"
          max-height="140"
          class="overflow-y-auto text-pre-wrap"
        >
          {{ feedback }}
        </v-sheet>
      </v-expansion-panel-text>
    </v-expansion-panel>
  </v-expansion-panels>
</template>
