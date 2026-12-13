<!--
  파일명: DatabaseDialog.vue
  설명: DB 통합 문서 또는 클립보드의 원본 시트별 미리보기와 일괄 반영
  작성자: 이희원
  작성일자: 2026-12-13
-->
<script setup lang="ts">
import { computed, ref, shallowRef } from 'vue'
import AppDialog from '@/shared/ui/AppDialog.vue'
import { userMessage } from '@/shared/lib/feedback.ts'
import { useEditor } from '../model/editor.ts'
import { readTeachingFile, type TeachingSheet } from '../model/teaching.ts'
import { databaseTable, applyDatabase } from '../model/database.ts'

const emit = defineEmits<{ close: [] }>()
const editor = useEditor()
const valid = editor.captureMapContext()

// 여러 번 붙여넣을 때 동일 종류의 표만 교체
const tables = shallowRef(new Map<string, TeachingSheet>())
const fileInput = ref<HTMLInputElement>()
const selected = ref('')
const busy = ref(false)
const error = ref('')
const active = computed(() => tables.value.get(selected.value))

/** 전체 파싱 성공 후에만 표와 선택 탭 교체 */
const load = async (clipboard: boolean) => {
  if (busy.value) return
  busy.value = true
  error.value = ''
  try {
    const file = clipboard
      ? new File([await navigator.clipboard.readText()], 'clipboard.tsv')
      : fileInput.value?.files?.[0]
    if (!file) return
    const sheets = await readTeachingFile(file, 'database')
    const next = /\.xlsx$/i.test(file.name)
      ? new Map<string, TeachingSheet>()
      : new Map(tables.value)
    for (const sheet of sheets) next.set(databaseTable(sheet), sheet)
    tables.value = next
    selected.value = databaseTable(sheets[0])
  } catch (cause) {
    error.value = userMessage(cause, 'DB 자료를 읽을 수 없습니다.')
  } finally {
    busy.value = false
    if (fileInput.value) fileInput.value.value = ''
  }
}

/** 모든 표의 변경 내용을 하나의 실행 취소 단위로 적용 */
const apply = () => {
  if (!valid()) {
    error.value = '지도가 변경되었습니다. 창을 다시 열어 주세요.'
    return
  }
  try {
    let summary = ''
    const changed = editor.commit((map) => {
      const { matched, skipped } = applyDatabase(map, [...tables.value.values()])
      summary = '일치 ' + matched + '행 · 제외 ' + skipped + '행'
    })
    editor.message = (changed ? 'DB 자료 적용 · ' : '변경 없음 · ') + summary
    if (changed) emit('close')
    else error.value = editor.message
  } catch (cause) {
    error.value = userMessage(cause, 'DB 자료를 반영할 수 없습니다.')
  }
}
</script>
<template>
  <AppDialog
    :model-value="true"
    title="DB 자료 적용"
    max-width="940"
    :apply-disabled="!tables.size || busy || !!editor.editBlockReason"
    apply-test-id="db-apply"
    @apply="apply"
    @update:model-value="emit('close')"
  >
    <div class="d-flex ga-2 flex-wrap align-center">
      <input
        ref="fileInput"
        data-testid="db-file"
        type="file"
        class="d-none"
        accept=".xlsx,.csv,.tsv"
        @change="load(false)"
      />
      <v-btn
        :disabled="busy"
        @click="fileInput?.click()"
      >
        Excel 파일 열기
      </v-btn>
      <v-btn
        :disabled="busy"
        @click="load(true)"
      >
        클립보드에서 붙여넣기
      </v-btn>
      <span>SD_O_NODE · SD_O_PATH · SD_O_PORT</span>
    </div>
    <v-alert
      v-if="error"
      type="warning"
      density="compact"
    >
      {{ error }}
    </v-alert>
    <v-tabs v-model="selected">
      <v-tab
        v-for="[name, table] in tables"
        :key="name"
        :value="name"
      >
        {{ name }} ({{ table.rows.length }})
      </v-tab>
    </v-tabs>
    <v-virtual-scroll
      v-if="active"
      :key="selected"
      :items="active.rows"
      height="340"
      :item-height="40"
    >
      <template #default="{ item }">
        <div class="d-flex ga-4 py-2 text-no-wrap">
          <span
            v-for="key in active.headers.filter(Boolean)"
            :key="key"
          >
            <strong>{{ key }}</strong>
            {{ item[key] }}
          </span>
        </div>
      </template>
    </v-virtual-scroll>
  </AppDialog>
</template>
