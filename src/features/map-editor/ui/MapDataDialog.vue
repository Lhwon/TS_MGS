<!--
  파일명: MapDataDialog.vue
  설명: 현재 지도에 연결된 운행 부가 자료의 조회와 편집 및 저장
  작성자: 이희원
  작성일자: 2026-12-13
-->
<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import AppDialog from '@/shared/ui/AppDialog.vue'
import FormField from '@/shared/ui/FormField.vue'
import { confirmAction, userMessage } from '@/shared/lib/feedback.ts'
import { downloadJson } from '@/shared/lib/files/fileDialogs.ts'
import { useEditor } from '../model/editor.ts'
import { readCommandRows, writeCommandRows, type CommandKind } from '../model/commandData.ts'
import { readScheduleGroups, writeScheduleGroups, scheduleTypes } from '../model/contextFiles.ts'
import {
  readTrafficAreas,
  trafficMembers,
  writeTrafficAreas,
  type TrafficArea,
  type TrafficKind,
} from '../model/trafficData.ts'
import CommandListEditor from './CommandListEditor.vue'
import ContourEditor from './ContourEditor.vue'
import {
  readOutlines,
  writeOutlines,
  type Outline,
  type ContourKind,
} from '../model/contourFiles.ts'
import ScheduleCommands from './ScheduleCommands.vue'
import ScheduleTools from './ScheduleTools.vue'
import TrafficAreaEditor from './TrafficAreaEditor.vue'

export type DataTool = TrafficKind | CommandKind | 'schedule' | ContourKind
const props = defineProps<{ kind: DataTool; portId?: string }>()
const emit = defineEmits<{ close: [] }>()
const editor = useEditor()

// 부가 파일이 다른 지도에 적용되지 않도록 열 때의 문서와 프로젝트 고정
const current = editor.captureMapContext()
const token = editor.projectToken
const name = editor.sourceName
const kind = props.kind
const stem = name.replace(/\.[^.]+$/, '')
const title = {
  vla: '차량 제한 영역',
  pof: '선점 경로 설정',
  repeat: '반복 명령 목록',
  scmd: 'SCMD 항목 설정',
  schedule: 'SCMD Group Setting',
  carrier: 'Carrier 외곽선',
  contour: '차량 외곽선 및 LU 설정',
  ods: 'ODS 필드 영역',
}[kind]
const filename = {
  vla: stem + '.vla',
  pof: stem + '.pof',
  repeat: stem + '.txt',
  scmd: 'scmd_item.dat',
  schedule: 'scmd_group.dat',
  carrier: 'contour_carrier.bem',
  contour: 'contour_vhl_and_lu.bem',
  ods: 'ods_field_area.bem',
}[kind]
const desktop = window.desktop
const project =
  token &&
  desktop?.readMapData &&
  desktop.writeMapData &&
  kind !== 'repeat' &&
  (kind !== 'ods' || editor.activeProject?.agv) &&
  ((kind !== 'vla' && kind !== 'pof') || /\.jmapx$/i.test(name))
    ? token
    : undefined
const input = ref<HTMLInputElement>()
const version = ref<string | null>()
const areas = ref<TrafficArea[]>([])
const rows = ref<string[][]>([])
const outlines = ref<Outline[]>([])
const carriers = ref<Outline[]>([])
const groups = ref(readScheduleGroups())
const section = ref(0)
const uid = ref<number>()
const busy = ref(false)
const error = ref('')
const revision = ref(0)

const blocked = computed(
  () => busy.value || !!editor.editBlockReason || (!!project && version.value === undefined),
)
const ports = computed(() => {
  const options = new Map<number, string>()
  for (const port of editor.document.ports) {
    if (port.uid !== undefined) options.set(port.uid, port.id + ' · UID ' + port.uid)
  }
  for (const key of groups.value[section.value].keys()) {
    if (!options.has(key)) options.set(key, 'UID ' + key + ' · 지도에 없음')
  }
  return [...options].map(([value, title]) => ({ value, title }))
})
/** 선택 포트의 네 가지 운행 스케줄을 한 단위로 제거 */
const clearPortSchedules = async () => {
  const id = uid.value
  const source = groups.value
  if (
    id === undefined ||
    blocked.value ||
    !(await confirmAction({
      title: '포트 SCMD 삭제',
      message: 'UID ' + id + '의 모든 명령을 편집 목록에서 삭제하시겠습니까?',
      action: '삭제',
    }))
  )
    return
  if (!current() || blocked.value || source !== groups.value) return
  for (const group of source) group.delete(id)
}

const commands = computed(() =>
  uid.value === undefined ? undefined : groups.value[section.value].get(uid.value),
)

/** 동일 포트의 다른 그룹에 영향을 주지 않고 명령 목록 생성 또는 삭제 */
const toggleGroup = () => {
  if (uid.value === undefined || blocked.value) return
  const group = groups.value[section.value]
  if (group.has(uid.value)) group.delete(uid.value)
  else group.set(uid.value, [])
}

/** 파싱에 성공한 경우에만 화면의 편집 자료 교체 */
const load = (content: string) => {
  if (kind === 'vla' || kind === 'pof') areas.value = readTrafficAreas(content, kind)
  else if (kind === 'schedule') {
    groups.value = readScheduleGroups(content || undefined)
    uid.value =
      props.portId === undefined
        ? ports.value[0]?.value
        : editor.document.ports.find((port) => port.id === props.portId)?.uid
    if (props.portId !== undefined && uid.value === undefined)
      throw new Error('원본 포트 UID가 필요합니다.')
  } else if (kind === 'scmd' || kind === 'repeat') rows.value = readCommandRows(content, kind)
  else outlines.value = readOutlines(content, kind)
  revision.value++
}

/** 선택한 자료를 프로젝트 원본과 구별하여 편집 창으로 가져오기 */
const open = async () => {
  const file = input.value?.files?.[0]
  if (!file || !input.value || busy.value) return
  input.value.value = ''
  busy.value = true
  error.value = ''
  try {
    if (file.size > 32 * 1024 * 1024) throw Error('부가 자료는 32MB까지 열 수 있습니다.')
    load(await file.text())
  } catch (cause) {
    error.value = userMessage(cause, '부가 자료를 읽을 수 없습니다.')
  } finally {
    busy.value = false
  }
}

/** 프로젝트에서 차량과 Carrier 사이에 끊어진 참조가 생기지 않도록 상대 파일 대조 */
const serialize = async () => {
  if (kind === 'vla' || kind === 'pof')
    return writeTrafficAreas(areas.value, kind, trafficMembers(editor.document, kind))
  if (kind === 'schedule') return writeScheduleGroups(groups.value)
  if (kind === 'scmd' || kind === 'repeat') return writeCommandRows(rows.value, kind)
  if (project && desktop?.readMapData && (kind === 'carrier' || kind === 'contour')) {
    const related = kind === 'carrier' ? 'contour' : 'carrier'
    const other = readOutlines((await desktop.readMapData(project, name, related)).content, related)
    const carriers = new Set((kind === 'carrier' ? outlines.value : other).map((item) => item.id))
    if (kind === 'contour') return writeOutlines(outlines.value, kind, carriers)
    if (other.length) writeOutlines(other, 'contour', carriers)
  }
  return writeOutlines(outlines.value, kind)
}

/** 지도 참조와 파일 형식 검증 후 선택한 RCS에 저장하거나 브라우저에서 내보내기 */
const save = async () => {
  if (blocked.value || !current() || name !== editor.sourceName) return
  busy.value = true
  error.value = ''
  try {
    const content = await serialize()
    if (!current() || name !== editor.sourceName || editor.editBlockReason) return
    if (project && kind !== 'repeat' && desktop?.writeMapData && version.value !== undefined) {
      if (
        !(await confirmAction({
          title,
          message: filename + ' 파일을 현재 프로젝트에 저장하시겠습니까?',
          action: '저장',
        }))
      )
        return
      if (!current() || editor.editBlockReason || editor.sourceName !== name) return
      version.value = await desktop.writeMapData(project, name, kind, content, version.value)
    } else downloadJson(content, filename)
    if (current()) editor.message = filename + (project ? ' 저장 완료' : ' 내보내기 요청')
    if (!props.portId || project) emit('close')
  } catch (cause) {
    error.value = userMessage(cause, '부가 자료를 저장할 수 없습니다.')
  } finally {
    busy.value = false
  }
}

watch(
  () => [editor.projectToken, editor.sourceName, editor.mapRevision],
  () => {
    if (!current() || name !== editor.sourceName) emit('close')
  },
)
// 지도에서 같은 작업창의 포트를 바꾸더라도 아직 저장하지 않은 다른 명령 보존
watch(
  () => props.portId,
  (id) => {
    if (!id || kind !== 'schedule') return
    const next = editor.document.ports.find((port) => port.id === id)?.uid
    if (next === undefined) {
      error.value = '포트 UID가 없습니다.'
      return
    }
    uid.value = next
  },
)
onMounted(async () => {
  if (!project || kind === 'repeat' || !desktop?.readMapData) {
    try {
      load('')
    } catch (cause) {
      error.value = userMessage(cause, '부가 자료를 열 수 없습니다.')
    }
    return
  }
  busy.value = true
  try {
    const file = await desktop.readMapData(project, name, kind)
    load(file.content)
    version.value = file.version
    if (kind === 'contour')
      carriers.value = readOutlines(
        (await desktop.readMapData(project, name, 'carrier')).content,
        'carrier',
      )
  } catch (cause) {
    error.value = userMessage(cause, '프로젝트 부가 자료를 열 수 없습니다.')
  } finally {
    busy.value = false
  }
})
</script>
<template>
  <AppDialog
    :model-value="true"
    :title="title"
    card-test-id="map-data-dialog"
    :max-width="kind === 'schedule' ? 1080 : 810"
    :apply-label="project ? '저장' : '파일 내보내기'"
    apply-test-id="map-data-save"
    :apply-disabled="blocked"
    :close-disabled="busy"
    @update:model-value="emit('close')"
    @apply="save"
  >
    <div class="d-flex flex-column ga-2">
      <div class="d-flex ga-2 align-center">
        <v-btn
          :disabled="busy"
          @click="input?.click()"
        >
          기존 파일 열기
        </v-btn>
        <input
          ref="input"
          type="file"
          class="d-none"
          :accept="filename.slice(filename.lastIndexOf('.'))"
          @change="open"
        />
        <v-btn
          v-if="
            props.portId &&
            !project &&
            !commands &&
            uid !== undefined &&
            !groups.some((group) => group.size)
          "
          :disabled="blocked"
          @click="toggleGroup"
        >
          빈 파일로 시작
        </v-btn>
        <span>{{ filename }} · {{ project ? '현재 프로젝트' : '다운로드' }}</span>
      </div>
      <v-alert
        v-if="error"
        role="alert"
        type="error"
        density="compact"
      >
        {{ error }}
      </v-alert>
      <v-progress-linear
        v-if="busy"
        indeterminate
      />
      <div
        :inert="blocked"
        class="d-flex flex-column ga-2"
      >
        <TrafficAreaEditor
          v-if="kind === 'vla' || kind === 'pof'"
          :key="revision"
          v-model="areas"
          :kind="kind"
        />
        <CommandListEditor
          v-else-if="kind === 'repeat' || kind === 'scmd'"
          :key="revision"
          v-model="rows"
          :kind="kind"
          :disabled="blocked"
        />
        <ContourEditor
          v-else-if="kind === 'carrier' || kind === 'contour' || kind === 'ods'"
          :key="revision"
          v-model="outlines"
          :carriers="carriers"
          :vehicle-ini="editor.vehicleIni"
          :kind="kind"
        />
        <template v-else>
          <v-row density="compact">
            <v-col
              cols="12"
              md="3"
            >
              <strong>Port List</strong>
              <FormField
                label="포트"
                v-slot="{ id }"
              >
                <v-autocomplete
                  :id="id"
                  v-model="uid"
                  :items="ports"
                  hide-details
                />
              </FormField>
              <v-virtual-scroll
                :items="ports"
                height="260"
                :item-height="36"
              >
                <template #default="{ item }">
                  <v-list-item
                    :title="item.title"
                    density="compact"
                    color="primary"
                    :active="uid === item.value"
                    @click="uid = item.value"
                  />
                </template>
              </v-virtual-scroll>
              <v-btn
                block
                color="error"
                :disabled="
                  uid === undefined ||
                  blocked ||
                  !groups.some((group) => uid !== undefined && group.has(uid))
                "
                @click="clearPortSchedules"
              >
                선택 포트 전체 명령 삭제
              </v-btn>
            </v-col>
            <v-col
              cols="12"
              md="9"
              class="d-flex flex-column ga-2"
            >
              <strong>SCMD Group List</strong>
              <v-tabs
                v-model="section"
                show-arrows
                density="compact"
              >
                <v-tab
                  v-for="(label, index) in scheduleTypes"
                  :key="label"
                  :value="index"
                >
                  {{ label }} ({{ uid === undefined ? 0 : (groups[index].get(uid)?.length ?? 0) }})
                </v-tab>
              </v-tabs>
              <v-btn
                class="align-self-start"
                :disabled="blocked || uid === undefined"
                @click="toggleGroup"
              >
                {{ commands ? '그룹 삭제' : '그룹 추가' }}
              </v-btn>
              <ScheduleCommands
                v-if="commands"
                :model-value="commands"
                :section="groups[section]"
                :disabled="blocked"
              />
            </v-col>
          </v-row>
          <ScheduleTools
            v-model="groups"
            :map="editor.document"
            :source="uid"
            :disabled="blocked"
            @select="uid = $event"
          />
        </template>
      </div>
    </div>
  </AppDialog>
</template>
