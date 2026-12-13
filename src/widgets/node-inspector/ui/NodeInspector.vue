<!--
/**
  파일명: NodeInspector.vue
  설명: 선택한 노드의 속성과 경로 및 포트 연결을 편집하는 속성 패널
  작성자: 이희원
  작성일자: 2026-11-04
 */
-->
<script setup lang="ts">
import { userMessage } from '@/shared/lib/feedback.ts'
import { computed, reactive, ref, watch } from 'vue'
import { useEditor } from '@/features/map-editor/model/editor.ts'
const emit = defineEmits<{
  focus: [id: number]
}>()
const editor = useEditor()
const tab = ref('properties')
const draft = reactive({ name: '', x: 0, y: 0 })
const applyError = ref('')
const changed = computed(
  () =>
    !!editor.selectedNode &&
    (draft.name !== editor.selectedNode.name ||
      Number(draft.x) !== editor.selectedNode.x ||
      Number(draft.y) !== editor.selectedNode.y),
)
const connections = computed(() =>
  editor.document.edges.filter(
    (edge) => edge.from === editor.selectedId || edge.to === editor.selectedId,
  ),
)
const ports = computed(() =>
  editor.document.ports.filter((port) => port.nodeId === editor.selectedId),
)

/**
 * 입력한 노드 이름과 좌표를 저장소에 반영하는 속성 변경 적용
 */
const apply = () => {
  if (editor.selectedId === null || editor.editBlockReason || !changed.value) return
  try {
    editor.updateNode(editor.selectedId, {
      name: draft.name,
      x: Number(draft.x),
      y: Number(draft.y),
    })
    editor.message = '노드 속성을 적용했습니다. 연결 포트도 함께 이동했습니다.'
  } catch (error) {
    applyError.value = userMessage(error, '노드 속성을 변경할 수 없습니다. 입력값을 확인해 주세요.')
    editor.message = applyError.value
  }
}
/**
 * 선택한 노드 식별자를 저장하고 해당 위치로 화면 이동을 요청하는 노드 선택
 *
 * @param id 조회하거나 편집할 대상의 고유 식별자
 */
const select = (id: number) => {
  editor.selectedId = id
  emit('focus', id)
}

watch(
  () => editor.selectedNode,
  (node) => {
    applyError.value = ''
    if (node) Object.assign(draft, { name: node.name, x: node.x, y: node.y })
  },
  { immediate: true },
)
</script>
<template>
  <div
    v-if="editor.selectedNode"
    class="inspector-panel"
  >
    <div class="d-flex align-center justify-space-between pa-3">
      <strong
        class="text-truncate"
        data-testid="selected-name"
      >
        {{ editor.selectedNode.name || 'Node' }} · {{ editor.selectedId }}
      </strong>
      <v-btn
        data-testid="edit-map-objects"
        text="객체 편집"
        @click="editor.objectEditor = 'ports'"
      />
    </div>
    <v-expansion-panels
      v-model="tab"
      flat
    >
      <v-expansion-panel
        value="properties"
        title="기본 정보"
      >
        <v-expansion-panel-text>
          <form
            class="d-flex flex-column ga-2"
            @input="applyError = ''"
            @submit.prevent="apply"
          >
            <label>
              노드 이름
              <input
                v-model="draft.name"
                maxlength="300"
                :disabled="
                  editor.readOnly || !!editor.legacySource || editor.sourceName.endsWith('.jmapx')
                "
                data-testid="node-name"
              />
            </label>
            <span>Node ID　{{ editor.selectedId }}</span>
            <span>
              Real ID　
              <strong data-testid="real-id">{{ editor.selectedNode.realId ?? '—' }}</strong>
              　UID　
              <strong data-testid="unique-id">{{ editor.selectedNode.uid ?? '—' }}</strong>
            </span>
            <label
              v-for="axis in ['x', 'y'] as const"
              :key="axis"
            >
              {{ axis.toUpperCase() }} ({{ editor.document.units }})
              <input
                v-model.number="draft[axis]"
                type="number"
                step="any"
                required
                :aria-label="axis.toUpperCase() + ' 좌표'"
                :disabled="editor.readOnly"
                :data-testid="'node-' + axis"
              />
            </label>
            <span v-if="changed">미적용 변경 · 연결 포트도 함께 이동합니다.</span>
            <v-alert
              v-if="applyError"
              type="error"
              density="compact"
              :text="applyError"
            />
            <v-btn
              type="submit"
              variant="flat"
              color="primary"
              :disabled="!!editor.editBlockReason || !changed"
              data-testid="apply"
              text="변경 사항 적용"
            />
          </form>
        </v-expansion-panel-text>
      </v-expansion-panel>
      <v-expansion-panel
        value="control"
        title="주행 설정"
      >
        <v-expansion-panel-text>
          <div>Direction {{ editor.selectedNode.direction ?? '—' }}</div>
          <div>Property {{ editor.selectedNode.property ?? '—' }}</div>
          <div>Safety distance {{ editor.selectedNode.safetyDistance ?? '—' }}</div>
        </v-expansion-panel-text>
      </v-expansion-panel>
      <v-expansion-panel value="connections">
        <v-expansion-panel-title data-testid="connections-tab">
          연결 경로 {{ connections.length }} · 포트 {{ ports.length }}
        </v-expansion-panel-title>
        <v-expansion-panel-text>
          <v-btn
            v-for="edge in connections"
            :key="edge.id"
            block
            class="connection-row"
            :text="'N' + edge.from + ' → N' + edge.to"
            @click="select(edge.from === editor.selectedId ? edge.to : edge.from)"
          />
          <v-btn
            v-for="port in ports"
            :key="port.id"
            block
            prepend-icon="mgs:port"
            :text="port.id"
            :title="port.name"
            @click="editor.selectedPortId = port.id"
          />
        </v-expansion-panel-text>
      </v-expansion-panel>
    </v-expansion-panels>
  </div>
</template>
<style scoped>
.inspector-panel {
  font-size: var(--studio-body);
}
input {
  display: block;
  width: 100%;
  min-width: 0;
  height: var(--studio-button);
  padding: 0 8px;
  margin-top: 4px;
}
</style>
