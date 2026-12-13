<!--
  파일명: MapCopyDialog.vue
  설명: 지도 선택 범위와 기존 MGS 클립보드 사이의 복사 및 붙여넣기
  작성자: 이희원
  작성일자: 2026-12-13
-->
<script setup lang="ts">
import { computed, onBeforeUnmount, ref, shallowRef } from 'vue'
import { useMapDialogKeys } from '../model/useMapDialogKeys.ts'
import type { MapDocument } from '@/entities/map/model/map.ts'
import AppDialog from '@/shared/ui/AppDialog.vue'
import FormField from '@/shared/ui/FormField.vue'
import { userMessage } from '@/shared/lib/feedback.ts'
import { useEditor } from '../model/editor.ts'
import { copyMapSelection, pasteMapSelection, readMapSelection } from '../model/mapCopy.ts'

const emit = defineEmits<{ close: [] }>()
const editor = useEditor()
const current = editor.captureMapContext()
const clip = shallowRef<MapDocument>()
const error = ref('')
const busy = ref(false)
let closed = false
const dx = ref(0)
const dy = ref(0)
const prefix = ref('')
const selection = computed(() =>
  editor.selectedEdge ? editor.selectedIds : editor.selectedNodeIds,
)

/** 클립보드를 덮어쓰기 전에 생성한 자료의 왕복 변환 가능 여부 확인 */
const transfer = async (copy: boolean) => {
  busy.value = true
  error.value = ''
  try {
    const text = copy
      ? copyMapSelection(editor.document, selection.value)
      : await navigator.clipboard.readText()
    const data = readMapSelection(text)
    if (closed || !current()) return
    if (copy) await navigator.clipboard.writeText(text)
    clip.value = data
    if (copy && current() && !closed) editor.clearSelection()
    return true
  } catch (cause) {
    error.value = userMessage(cause, 'MGS 자료와 클립보드 접근 권한을 확인하세요.')
  } finally {
    busy.value = false
  }
}

/** 붙여넣기 전체를 한 번에 확정한 뒤 새 노드 선택 */
const paste = () => {
  const data = clip.value
  if (!data || !current() || editor.editBlockReason) return
  try {
    let added: number[] = []
    const lastPortUid = Number(editor.legacySource?.content.split('\n', 2)[1]?.split('\t')[7] ?? 0)
    editor.commit((map) => {
      added = pasteMapSelection(map, data, dx.value, dy.value, prefix.value, lastPortUid)
    })
    editor.clearSelection()
    editor.selectedIds = added
    editor.message = '지도 붙여넣기 · 노드 ' + added.length + '개'
    emit('close')
  } catch (cause) {
    error.value = userMessage(cause, '붙여넣기 대상과 이동량을 확인하세요.')
  }
}
useMapDialogKeys('map-copy-dialog', (key, modifier) => {
  if (!modifier || busy.value || !current()) return false
  if (key === 'c' && selection.value.length && window.getSelection()?.isCollapsed !== false) {
    void transfer(true)
    return true
  }
  if (key !== 'v' || editor.editBlockReason) return false
  // 외부 MGS에서 새 자료를 복사했을 수 있으므로 매번 클립보드 재검증
  void transfer(false).then((valid) => {
    if (valid && !closed) paste()
  })
  return true
})

onBeforeUnmount(() => {
  closed = true
})
</script>
<template>
  <AppDialog
    :model-value="true"
    title="Map Copy"
    card-test-id="map-copy-dialog"
    max-width="620"
    apply-label="Paste"
    apply-test-id="map-paste"
    :apply-disabled="!clip || !!editor.editBlockReason || busy || !current()"
    @update:model-value="emit('close')"
    @apply="paste"
  >
    <div class="d-flex flex-column ga-2">
      <div class="d-flex align-center ga-2 flex-wrap">
        <span>선택 노드 {{ selection.length }}개</span>
        <v-btn
          :disabled="busy || !selection.length"
          data-testid="map-copy"
          @click="transfer(true)"
        >
          Copy
        </v-btn>
        <v-btn
          :disabled="busy"
          @click="editor.clearSelection()"
        >
          Clear
        </v-btn>
        <v-btn
          :disabled="busy"
          data-testid="map-clipboard"
          @click="transfer(false)"
        >
          클립보드 읽기
        </v-btn>
      </div>
      <v-alert
        v-if="error"
        type="error"
        role="alert"
        density="compact"
      >
        {{ error }}
      </v-alert>
      <v-virtual-scroll
        :items="selection"
        :height="Math.min(110, selection.length * 26)"
        :item-height="26"
      >
        <template #default="{ item }">
          <div @dblclick="editor.clearSelection()">Node {{ item }}</div>
        </template>
      </v-virtual-scroll>
      <template v-if="clip">
        <p>
          복사 자료 · 노드 {{ clip.nodes.length }} · 경로 {{ clip.edges.length }} · 포트
          {{ clip.ports.length }}
        </p>
        <FormField
          label="X 이동 (mm)"
          v-slot="{ id }"
        >
          <v-text-field
            :id="id"
            data-testid="map-copy-x"
            v-model.number="dx"
            type="number"
            hide-details
          />
        </FormField>
        <FormField
          label="Y 이동 (mm)"
          v-slot="{ id }"
        >
          <v-text-field
            :id="id"
            v-model.number="dy"
            type="number"
            hide-details
          />
        </FormField>
        <FormField
          v-if="clip.ports.length"
          label="포트 ID 접두어"
          v-slot="{ id }"
        >
          <v-text-field
            :id="id"
            data-testid="map-copy-prefix"
            v-model="prefix"
            hide-details
          />
        </FormField>
      </template>
    </div>
  </AppDialog>
</template>
