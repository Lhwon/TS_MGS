<!--
  파일명: MapTray.vue
  설명: 지도 작업 기록과 검증 결과의 위치 탐색 및 일괄 편집 연결
  작성자: 이희원
  작성일자: 2026-12-12
-->
<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import WorkspaceTray from '@/shared/ui/WorkspaceTray.vue'
import { useEditor } from '@/features/map-editor/model/editor.ts'
import { mapIssues } from '@/entities/map/model/report.ts'
import { auditPortReferences } from '@/features/map-editor/model/portAudit.ts'
import { openMapOperation } from '@/features/map-editor/model/editorTools.ts'

const emit = defineEmits<{
  focus: [id: number]
  edit: [kind: 'node' | 'path' | 'port']
  verify: [name: string]
  review: [kind: 'fmd' | 'blk']
}>()
const editor = useEditor()
const messages = ref<string[]>([])
const selected = computed(() => new Set(editor.selectedNodeIds))
const paths = computed(() => editor.selectedEdges)
const ports = computed(() =>
  editor.document.ports.filter(
    (p) => p.id === editor.selectedPortId || selected.value.has(p.nodeId),
  ),
)
const problems = computed(() => {
  const { duplicatePositions, isolated, noRealId, repeatedPaths } = mapIssues(editor.document)
  return [
    ...duplicatePositions.map((n) => ({ id: n.id, label: '중복 위치 · Node ' + n.id })),
    ...isolated.map((n) => ({ id: n.id, label: '연결 없음 · Node ' + n.id })),
    ...noRealId.map((n) => ({ id: n.id, label: 'Real ID 없음 · Node ' + n.id })),
    ...repeatedPaths.map((e) => ({ id: e.from, label: '중복 방향 · ' + e.from + ' → ' + e.to })),
    ...auditPortReferences(editor.document).issues.map((p) => ({
      id: p.nodeId,
      label: p.portId + ' · ' + p.field + ' ' + p.reference,
    })),
  ]
})

/** 일괄 선택 범위를 유지하며 대상 노드로 이동 */
const focusSelected = (id: number) => {
  editor.selectedId = id
  emit('focus', id)
}
/** 검증 결과로 선택 범위 변경 */
const locate = (id: number) => {
  editor.clearSelection()
  editor.selectedId = id
  emit('focus', id)
}
watch(
  () => editor.message,
  (message) => {
    messages.value = [
      new Date().toLocaleTimeString() + '  ' + message,
      ...messages.value.slice(0, 99),
    ]
  },
  { immediate: true },
)
</script>
<template>
  <WorkspaceTray
    class="mgs-bottom"
    :issues="problems.length"
    data-testid="mgs-bottom"
    :count="selected.size + Number(!!editor.selectedPortId) + Number(!!editor.selectedEdge)"
  >
    <template #Output>
      <div aria-label="작업 내역">
        <div
          v-for="(message, index) in messages"
          :key="index"
          class="py-1"
        >
          {{ message }}
        </div>
      </div>
    </template>
    <template #Problems>
      <div class="d-flex ga-1 flex-wrap mb-1">
        <v-btn
          text="Verify Node"
          @click="emit('verify', 'Verify Node')"
        />
        <v-btn
          text="Verify Path"
          @click="emit('verify', 'Verify Path')"
        />
        <v-btn
          text="Verify Port"
          @click="openMapOperation(editor, 'port-audit')"
        />
        <v-btn
          text="Verify Block Data"
          @click="emit('review', 'fmd')"
        />
        <v-btn
          text="Verify Blocking Data"
          @click="emit('review', 'blk')"
        />
        <v-btn
          text="Verify Around Data"
          @click="openMapOperation(editor, 'around')"
        />
      </div>
      <v-virtual-scroll
        v-if="problems.length"
        :items="problems"
        height="108"
        :item-height="30"
      >
        <template #default="{ item }">
          <v-btn
            :text="item.label"
            @click="locate(item.id)"
          />
        </template>
      </v-virtual-scroll>
      <span
        v-else
        class="text-medium-emphasis"
      >
        노드 연결·중복 방향·포트 참조 경고 없음
      </span>
    </template>
    <template #Selection>
      <div class="d-flex align-center flex-wrap ga-2 mb-2 selected-actions">
        <v-btn
          text="Selected Node Edit"
          data-testid="edit-selected-node"
          @click="emit('edit', 'node')"
        />
        <v-btn
          text="Selected Path Edit"
          @click="emit('edit', 'path')"
        />
        <v-btn
          text="Selected Port Edit"
          data-testid="edit-selected-port"
          @click="emit('edit', 'port')"
        />
        <v-btn
          text="Clear"
          @click="editor.clearSelection()"
        />
      </div>
      <div class="d-flex flex-wrap ga-2">
        <div class="flex-grow-1">
          <strong>Node {{ selected.size }}</strong>
          <v-virtual-scroll
            height="94"
            :items="editor.selectedNodeIds"
            :item-height="30"
          >
            <template #default="{ item }">
              <v-btn
                :text="String(item)"
                @click="focusSelected(item)"
              />
            </template>
          </v-virtual-scroll>
        </div>
        <div class="flex-grow-1">
          <strong>
            Path {{ paths.length }} · {{ editor.selectedEdge ? '직접 선택' : '선택 노드 연결' }}
          </strong>
          <v-virtual-scroll
            height="94"
            :items="paths"
            :item-height="30"
          >
            <template #default="{ item }">
              <v-btn
                :text="item.from + ' → ' + item.to"
                @click="emit('focus', item.from)"
              />
            </template>
          </v-virtual-scroll>
        </div>
        <div class="flex-grow-1">
          <strong>
            Port {{ ports.length }} · {{ editor.selectedPortId ? '직접 선택' : '선택 노드 연결' }}
          </strong>
          <v-virtual-scroll
            height="94"
            :items="ports"
            :item-height="30"
          >
            <template #default="{ item }">
              <v-btn
                :text="item.id"
                @click="emit('focus', item.nodeId)"
              />
            </template>
          </v-virtual-scroll>
        </div>
      </div>
    </template>
  </WorkspaceTray>
</template>
