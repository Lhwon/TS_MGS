<!--
  파일명: ProjectIniDialog.vue
  설명: 선택 프로젝트의 격자 및 차량과 주행선 설정 편집
  작성자: 이희원
  작성일자: 2026-12-13
-->
<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import type { ProjectIni } from '@/shared/desktop/bridge.d.ts'
import { confirmAction, userMessage } from '@/shared/lib/feedback.ts'
import { downloadJson } from '@/shared/lib/files/fileDialogs.ts'
import AppDialog from '@/shared/ui/AppDialog.vue'
import FormField from '@/shared/ui/FormField.vue'
import { useEditor } from '../model/editor.ts'
import {
  encodeSettings,
  parseSettings,
  settingFiles,
  settingTitles,
  vehicleSections,
} from '../model/projectIni.ts'

const props = defineProps<{ kind: ProjectIni }>()
const emit = defineEmits<{ close: [] }>()
const editor = useEditor()
const kind = props.kind
const token = editor.projectToken
const name = editor.sourceName
const desktop = window.desktop
const project = desktop?.readMapData && desktop.writeMapData ? token : undefined
const file = settingFiles[kind]
const title = settingTitles[kind]

// 프로젝트의 최초 조회본과 현재 입력값 분리
const section = ref(vehicleSections[0])
const input = ref<HTMLInputElement>()
const busy = ref(false)
const version = ref<string | null>()
const original = ref(parseSettings(kind, ''))
const values = ref({ ...original.value })
const error = ref('')
const disabled = computed(
  () => busy.value || !!editor.editBlockReason || (!!project && version.value === undefined),
)
const fields = computed(() =>
  Object.keys(values.value).filter(
    (key) => kind !== 'agv' || key.startsWith(section.value + '.') || key.startsWith('common.'),
  ),
)
const gridNames: Record<string, string> = {
  start_x: '시작 X',
  start_y: '시작 Y',
  len_col: '열 간격',
  len_row: '행 간격',
  num_col: '열 수',
  num_row: '행 수',
  draw_grid_width: '표시 폭',
  draw_grid_height: '표시 높이',
  draw_grid_col: '표시 열 수',
  draw_grid_row: '표시 행 수',
}

/** 원본 설정의 키를 확인할 수 있는 구분 라벨 반환 */
const label = (id: string) => {
  const key = id.split('.')[1]
  return gridNames[key] ?? key.replaceAll('_', ' ')
}

/** 원본 자료 일부만 불러올 때 다른 섹션의 기존 값을 보존 */
const open = async () => {
  const source = input.value?.files?.[0]
  if (!source || !input.value) return
  input.value.value = ''
  busy.value = true
  try {
    if (source.size > 1024 * 1024) throw Error('1MB 이하 설정 파일을 선택하세요.')
    const text = await source.text()
    const entries = parseSettings(kind, text)
    if (!text.toLowerCase().includes('[' + (kind === 'agv' ? vehicleSections[0] : kind) + ']'))
      throw Error(file + '의 설정 구역이 없습니다.')
    values.value = entries
    error.value = ''
  } catch (cause) {
    error.value = userMessage(cause, '설정 파일을 열 수 없습니다.')
  } finally {
    busy.value = false
  }
}

/** 활성 프로젝트와 최초 파일 버전이 유지될 때에만 저장 후 작업 화면 갱신 */
const apply = async () => {
  if (disabled.value || token !== editor.projectToken) return
  busy.value = true
  try {
    const content = encodeSettings(kind, values.value)
    if (project && desktop?.writeMapData && version.value !== undefined) {
      const changes =
        version.value === null ? content : encodeSettings(kind, values.value, original.value)
      if (changes) {
        if (
          !(await confirmAction({
            title,
            message: file + ' 변경 사항을 저장하시겠습니까?',
            action: '저장',
          }))
        )
          return
        if (token !== editor.projectToken || editor.editBlockReason) return
        await desktop.writeMapData(project, name, kind, changes, version.value)
      }
    } else if (kind !== 'draw') downloadJson(content, file)
    if (token !== editor.projectToken) return
    editor.applyProjectSettings(kind, content)
    editor.message = title + ' 적용'
    emit('close')
  } catch (cause) {
    error.value = userMessage(cause, '설정값을 확인하세요.')
  } finally {
    busy.value = false
  }
}

watch(
  () => editor.projectToken,
  () => emit('close'),
)
onMounted(async () => {
  busy.value = true
  try {
    let text = editor.projectSettings[kind]
    if (project && desktop?.readMapData) {
      const data = await desktop.readMapData(project, name, kind)
      text = data.content
      version.value = data.version
    }
    original.value = parseSettings(kind, text)
    values.value = { ...original.value }
  } catch (cause) {
    error.value = userMessage(cause, '프로젝트 설정을 읽을 수 없습니다.')
  } finally {
    busy.value = false
  }
})
</script>
<template>
  <AppDialog
    :model-value="true"
    :title="title"
    max-width="840"
    :apply-disabled="disabled"
    :close-disabled="busy"
    apply-test-id="project-settings-apply"
    :apply-label="project ? '저장 및 적용' : kind === 'draw' ? '화면에 적용' : '내보내기 및 적용'"
    @update:model-value="emit('close')"
    @apply="apply"
  >
    <div class="d-flex align-center ga-2 mb-2">
      <input
        ref="input"
        type="file"
        class="d-none"
        accept=".ini"
        @change="open"
      />
      <v-btn
        :disabled="busy"
        @click="input?.click()"
      >
        {{ file }} 열기
      </v-btn>
      <v-btn
        :disabled="disabled"
        @click="values = parseSettings(kind, '')"
      >
        기본값
      </v-btn>
      <v-select
        v-if="kind === 'agv'"
        aria-label="차량 유형"
        v-model="section"
        :items="vehicleSections"
        hide-details
      />
    </div>
    <v-alert
      v-if="error"
      role="alert"
      type="error"
      density="compact"
    >
      {{ error }}
    </v-alert>
    <v-row density="comfortable">
      <v-col
        v-for="key in fields"
        :key="key"
        cols="12"
        :md="key.includes('poly_') ? 12 : 6"
      >
        <FormField
          :label="label(key)"
          v-slot="{ id }"
        >
          <v-text-field
            :id="id"
            v-model="values[key]"
            :data-testid="'ini-' + key"
            :readonly="disabled"
            :placeholder="key.includes('poly_') ? 'X;Y;X;Y;…' : undefined"
            hide-details
          />
        </FormField>
      </v-col>
    </v-row>
  </AppDialog>
</template>
