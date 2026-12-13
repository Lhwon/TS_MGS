<!--
  파일명: TeachingEditor.vue
  설명: 원본 Teaching 시트의 검증 결과와 선택 행을 지도에 적용하는 가져오기 창
  작성자: 이희원
  작성일자: 2026-11-18
-->
<script setup lang="ts">
import { userMessage } from '@/shared/lib/feedback.ts'
import FormField from '@/shared/ui/FormField.vue'
import AppDialog from '@/shared/ui/AppDialog.vue'
import { ref, computed, watch } from 'vue'
import { useEditor } from '@/features/map-editor/model/editor.ts'
import {
  readTeachingFile,
  applyTeaching,
  type TeachingSheet,
} from '@/features/map-editor/model/teaching.ts'
const editor = useEditor()
const sheets = ref<TeachingSheet[]>([])
const selected = ref(0)
const selectedRows = ref<number[]>([])
const error = ref('')
const loading = ref(false)
const fileInput = ref<HTMLInputElement>()

const rows = computed(() => sheets.value[selected.value]?.rows ?? [])
const checks = computed(() =>
  rows.value.map((row, index) => {
    try {
      applyTeaching(editor.document, [row], true)
      return { index, valid: true, message: '검증 통과' }
    } catch (cause) {
      return {
        index,
        valid: false,
        message: userMessage(
          cause,
          'Teaching 데이터를 처리할 수 없습니다. 파일과 입력값을 확인해 주세요.',
        ),
      }
    }
  }),
)
/** Excel 또는 CSV를 읽고 실제 지도에 적용하기 전 행별 검증을 수행하는 파일 읽기 */
const load = async (event: Event) => {
  const input = event.target
  if (!(input instanceof HTMLInputElement)) return
  const file = input.files?.[0]
  if (!file) return
  loading.value = true
  error.value = ''
  const isCurrent = editor.captureMapContext()
  try {
    const result = await readTeachingFile(file)
    if (!isCurrent() || !editor.teachingOpen) return
    sheets.value = result
    selected.value = 0
    selectedRows.value = checks.value.filter((row) => row.valid).map((row) => row.index)
  } catch (cause) {
    if (isCurrent())
      error.value = userMessage(
        cause,
        'Teaching 데이터를 처리할 수 없습니다. 파일과 입력값을 확인해 주세요.',
      )
  } finally {
    loading.value = false
    input.value = ''
  }
}
/** 선택한 유효 행만 순서대로 반영하고 실행 취소 이력에 보관하는 Teaching 적용 */
const apply = () => {
  try {
    if (!selectedRows.value.length) throw new Error('적용할 유효 행을 선택하세요.')
    const result = applyTeaching(
      editor.document,
      rows.value.filter((_, index) => selectedRows.value.includes(index)),
    )
    const changed = editor.applyComputedMap(result.map)
    editor.message = changed
      ? `Teaching ${result.results.length}행 적용 · 저장 필요`
      : '변경할 내용이 없습니다.'
    error.value = ''
  } catch (cause) {
    error.value = userMessage(
      cause,
      'Teaching 데이터를 처리할 수 없습니다. 파일과 입력값을 확인해 주세요.',
    )
  }
}
/** 선택한 행의 적용 여부를 변경하는 행 선택 */
const selectRow = (index: number, checked: boolean) => {
  selectedRows.value = checked
    ? [...selectedRows.value, index]
    : selectedRows.value.filter((value) => value !== index)
}

watch(selected, () => {
  selectedRows.value = checks.value.filter((row) => row.valid).map((row) => row.index)
})

// 다른 지도로 전환한 뒤 기존 시트에서 선택한 행의 적용 방지
watch(
  () => editor.mapRevision,
  () => {
    sheets.value = []
    selectedRows.value = []
    selected.value = 0
    error.value = ''
  },
)
</script>
<template>
  <AppDialog
    v-model="editor.teachingOpen"
    title="Apply Teaching"
    max-width="1100"
    card-test-id="teaching-editor"
    :apply-label="'선택 행 적용 ' + selectedRows.length + '개'"
    :apply-disabled="loading || !!editor.editBlockReason || !selectedRows.length"
    apply-test-id="teaching-apply"
    @apply="apply"
  >
    <div class="d-flex ga-3 my-3 align-center">
      <v-btn
        :loading="loading"
        @click="fileInput?.click()"
      >
        XLSX / CSV 열기
      </v-btn>
      <input
        ref="fileInput"
        type="file"
        accept=".xlsx,.csv,.tsv"
        class="d-none"
        data-testid="teaching-file"
        @change="load"
      />
      <FormField
        v-if="sheets.length"
        label="시트"
        v-slot="{ id: fieldId }"
      >
        <v-select
          :id="fieldId"
          v-model="selected"
          :items="sheets.map((sheet, index) => ({ title: sheet.name, value: index }))"
        />
      </FormField>
    </div>
    <p class="text-caption mb-3">
      Node / To Node는 Real ID 기준 · X/Y와 Offset은 mm · ODS는 슬래시로 구분한 여덟 값 · 빈 값과
      대시는 기존 값 유지
    </p>
    <section class="pa-0">
      <div class="teaching-table">
        <table>
          <thead>
            <tr>
              <th>적용</th>
              <th>행</th>
              <th>결과</th>
              <th
                v-for="header in sheets[selected]?.headers ?? []"
                :key="header"
              >
                {{ header }}
              </th>
            </tr>
          </thead>
          <tbody>
            <tr
              v-for="check in checks"
              :key="check.index"
            >
              <td>
                <FormField
                  :label="`${check.index + 2}행 적용`"
                  v-slot="{ id: fieldId }"
                >
                  <input
                    :id="fieldId"
                    type="checkbox"
                    :checked="selectedRows.includes(check.index)"
                    :disabled="!check.valid"
                    :aria-label="`${check.index + 2}행 적용`"
                    @change="selectRow(check.index, ($event.target as HTMLInputElement).checked)"
                  />
                </FormField>
              </td>
              <td>{{ check.index + 2 }}</td>
              <td :class="{ 'text-error': !check.valid }">{{ check.message }}</td>
              <td
                v-for="header in sheets[selected]?.headers ?? []"
                :key="header"
              >
                {{ rows[check.index][header] }}
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <p
        v-if="error"
        class="text-error mt-3"
        role="alert"
      >
        {{ error }}
      </p>
    </section>
  </AppDialog>
</template>
<style scoped lang="scss">
.teaching-table {
  max-height: 55vh;
  overflow: auto;
}
table {
  border-collapse: collapse;
  min-width: 100%;
  white-space: nowrap;
}
th,
td {
  padding: 8px 12px;
  border-bottom: 1px solid rgba(var(--v-theme-on-surface), 0.15);
  text-align: left;
}
th {
  position: sticky;
  top: 0;
  background: rgb(var(--v-theme-surface));
}
</style>
