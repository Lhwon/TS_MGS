<!--
  파일명: DppTest.vue
  설명: 현재 지도 노드에 대한 원본 DPP 회피 방향 검사 및 후보 표시
  작성자: 이희원
  작성일자: 2026-12-13
-->
<script setup lang="ts">
import { computed, ref } from 'vue'
import AppDialog from '@/shared/ui/AppDialog.vue'
import FormField from '@/shared/ui/FormField.vue'
import { useEditor } from '../model/editor.ts'
import { avoidanceTest } from '../model/operations.ts'

const emit = defineEmits<{ close: [] }>()
const editor = useEditor()
const start = ref(editor.selectedIds.at(0))
const goal = ref(editor.selectedIds.at(1))
const direction = ref('북')
const ids = computed(() => editor.document.nodes.map((node) => node.id))
const result = computed(() =>
  avoidanceTest(editor.document, start.value, goal.value, direction.value),
)

/** 회피 후보가 존재하는 경우에만 선택 표시 갱신 */
const select = () => {
  const candidate = result.value.candidate
  if (candidate === undefined) return
  editor.clearSelection()
  editor.selectedId = candidate
  emit('close')
}
</script>
<template>
  <AppDialog
    :model-value="true"
    title="Make DPP"
    max-width="430"
    :show-apply="result.candidate !== undefined"
    apply-label="후보 선택"
    @apply="select"
    @update:model-value="emit('close')"
  >
    <div class="d-flex flex-column ga-2">
      <FormField label="출발 노드">
        <v-autocomplete
          v-model="start"
          :items="ids"
          hide-details
        />
      </FormField>
      <FormField label="도착 노드">
        <v-autocomplete
          v-model="goal"
          :items="ids"
          hide-details
        />
      </FormField>
      <FormField label="회피 방향">
        <v-select
          v-model="direction"
          :items="['북', '남', '동', '서']"
          hide-details
        />
      </FormField>
      <span data-testid="dpp-result">{{ result.message }}</span>
    </div>
  </AppDialog>
</template>
