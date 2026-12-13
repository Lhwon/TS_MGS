<!--
  파일명: ManualIntegrity.vue
  설명: 저장 전 원본 지도와 프로젝트 부가 자료의 수동 검사 및 대상 선택
  작성자: 이희원
  작성일자: 2026-12-13
-->
<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import FormField from '@/shared/ui/FormField.vue'
import { userMessage } from '@/shared/lib/feedback.ts'
import { useEditor } from '../model/editor.ts'
import { openMapOperation } from '../model/editorTools.ts'
import {
  inspections,
  inspectConnections,
  inspectSchedules,
  inspectBlocking,
  type Inspection,
  type InspectionRow,
} from '../model/manualIntegrity.ts'

const props = defineProps<{ token?: string }>()
const emit = defineEmits<{ close: [] }>()
const editor = useEditor()
const kind = ref<Inspection>('emptyPath')
const options = Object.entries(inspections).map(([value, title]) => ({ value, title }))
const rows = ref<InspectionRow[]>()
const files = ref<Record<string, File>>({})
const message = ref('')
const busy = ref(false)
let request = 0
const needs = computed(() => {
  if (kind.value === 'blocking') return ['blk'] as const
  if (kind.value === 'noGoal') return ['schedule'] as const
  if (kind.value === 'emptyHeight' || kind.value === 'missingIndex')
    return ['schedule', 'scmd'] as const
  return []
})
const names = { blk: 'Blocking (.blk)', schedule: 'scmd_group.dat', scmd: 'scmd_item.dat' }

/** 현재 프로젝트의 파일이 없을 때 사용자가 직접 지정한 검사 자료 우선 사용 */
const read = async (key: keyof typeof names) => {
  const file = files.value[key]
  if (file) {
    if (file.size > 32 * 1024 * 1024) throw Error('검사 파일은 32MB까지 지원합니다.')
    return file.text()
  }
  const token = props.token
  const name = editor.sourceName
  if (token && token === editor.projectToken) {
    const result =
      key === 'blk'
        ? await window.desktop?.readProjectBlockData?.(token, name, 'blk')
        : await window.desktop?.readMapData?.(token, name, key)
    if (result?.content) return result.content
  }
  throw Error(names[key] + ' 파일을 지정하세요.')
}

/** 지도 또는 검사 항목 변경 시 이전 결과와 지연된 응답 무효화 */
const reset = () => {
  request++
  rows.value = undefined
  message.value = ''
  busy.value = false
}

/** 선택한 검사 종류에 필요한 자료만 읽고 실행 실패와 결과 없음 구분 */
const run = async () => {
  reset()
  const revision = request
  busy.value = true
  try {
    const [source, items] = await Promise.all(needs.value.map(read))
    if (request !== revision) return
    const map = editor.document
    if (kind.value === 'blocking') rows.value = inspectBlocking(source)
    else if (source !== undefined)
      rows.value = inspectSchedules(map, kind.value, source, items ?? '')
    else rows.value = inspectConnections(map, kind.value)
  } catch (cause) {
    message.value = userMessage(cause, '수동 검사 자료를 확인하세요.')
  } finally {
    if (request === revision) busy.value = false
  }
}

/** 검사 대상 선택 후 저장 없이 편집 화면으로 복귀 */
const select = (row: InspectionRow) => {
  if (row.edge !== undefined) editor.selectEdge(row.edge)
  else {
    editor.clearSelection()
    if (row.port !== undefined) editor.selectedPortId = row.port
    else if (row.node !== undefined && editor.document.nodes.some((node) => node.id === row.node))
      editor.selectedId = row.node
  }
  emit('close')
}

/** 검사 전용 창으로 이동하면서 저장 요청 취소 */
const review = (tool: 'port' | 'path' | 'vehicle' | 'blocking') => {
  emit('close')
  if (tool === 'port') openMapOperation(editor, 'port-audit')
  if (tool === 'path') editor.openPathPlan()
  if (tool === 'vehicle') editor.vehicleInspection = [...editor.selectedNodeIds]
  if (tool === 'blocking') {
    editor.showExceptions = false
    editor.blockReview = 'blk'
  }
}

watch([kind, () => editor.mapRevision, () => editor.sourceName, () => props.token], reset)
watch(files, reset, { deep: true })
</script>
<template>
  <v-expansion-panels
    variant="accordion"
    class="mb-2"
  >
    <v-expansion-panel
      title="수동 무결성 검사 (Manual Integrity)"
      data-testid="manual-integrity"
    >
      <v-expansion-panel-text>
        <FormField
          label="검사 항목"
          v-slot="{ id }"
        >
          <v-select
            v-model="kind"
            :id="id"
            :items="options"
            hide-details
          />
        </FormField>
        <v-file-input
          v-for="key in needs"
          :key="key"
          v-model="files[key]"
          :label="names[key]"
          :accept="key === 'blk' ? '.blk' : '.dat'"
          hide-details
          clearable
        />
        <div class="d-flex flex-wrap ga-2 my-2">
          <v-btn
            data-testid="manual-check"
            color="primary"
            :loading="busy"
            @click="run"
          >
            조회
          </v-btn>
          <v-btn @click="review('port')">포트 검사 열기</v-btn>
          <v-btn
            :disabled="!editor.selectedNodeIds.length || editor.document.units !== 'mm'"
            @click="review('vehicle')"
          >
            선택 노드 차량 각도
          </v-btn>
          <v-btn @click="review('path')">경로 시험 열기</v-btn>
          <v-btn @click="review('blocking')">Blocking 유형 확인</v-btn>
        </div>
        <v-alert
          v-if="message"
          type="error"
          density="compact"
        >
          {{ message }}
        </v-alert>
        <template v-if="rows">
          <div role="status">해당 항목 {{ rows.length }}건 · 선택 시 저장하지 않고 지도로 이동</div>
          <v-virtual-scroll
            v-if="rows.length"
            :items="rows"
            max-height="200"
            :item-height="36"
          >
            <template #default="{ item }">
              <v-list-item
                :title="item.text"
                density="compact"
                @click="select(item)"
              />
            </template>
          </v-virtual-scroll>
        </template>
      </v-expansion-panel-text>
    </v-expansion-panel>
  </v-expansion-panels>
</template>
