<!--
  파일명: MapInspector.vue
  설명: 지도 선택 범위에 따른 단일 속성 적용과 전문 편집창 연결
  작성자: 이희원
  작성일자: 2026-12-12
-->
<script setup lang="ts">
import { userMessage } from '@/shared/lib/feedback.ts'
import { computed, ref, watch } from 'vue'
import { useEditor } from '@/features/map-editor/model/editor.ts'
import FormField from '@/shared/ui/FormField.vue'
import ToolButton from '@/shared/ui/ToolButton.vue'

const emit = defineEmits<{ edit: [kind: 'node' | 'path' | 'port']; close: [] }>()
const editor = useEditor()
const name = ref('')
const speed = ref<number | string>('')
const error = ref('')
const port = computed(() => editor.document.ports.find((item) => item.id === editor.selectedPortId))
const path = computed(() => {
  if (port.value) return
  if (editor.selectedEdge) return editor.selectedEdge
  if (editor.selectedNodeIds.length !== 2) return
  return editor.selectedEdges.length === 1 ? editor.selectedEdges[0] : undefined
})

/** 단일 포트 및 경로의 변경값 검증 후 기존 편집 이력에 반영 */
const apply = () => {
  try {
    if (editor.editBlockReason) return
    if (port.value) editor.updatePort(port.value.id, { name: name.value })
    else if (path.value) {
      if (speed.value === '' || !Number.isFinite(Number(speed.value)) || Number(speed.value) < 0)
        throw new Error('속도를 확인하세요.')
      editor.updateEdge(path.value.id, { speed: Number(speed.value) })
    }
  } catch (cause) {
    error.value = userMessage(cause, '선택한 객체의 속성을 확인해 주세요.')
  }
}

/** 단일 대상으로 기존 상세 설정 창 열기 */
const details = () => {
  editor.objectEditorTarget = { id: port.value?.id ?? path.value?.id }
  editor.objectEditor = port.value ? 'ports' : 'edges'
}
defineExpose({ details })
watch(
  [path, port],
  () => {
    name.value = port.value?.name ?? ''
    speed.value = path.value?.speed ?? ''
    error.value = ''
  },
  { immediate: true },
)
</script>
<template>
  <aside
    class="map-inspector app-panel h-100 overflow-y-auto"
    aria-label="Inspector"
  >
    <div class="d-flex align-center py-1 px-3">
      <strong>Inspector</strong>
      <v-spacer />
      <ToolButton
        icon="mgs:close"
        label="속성 닫기"
        @click="emit('close')"
      />
    </div>
    <v-divider />
    <v-expansion-panels
      v-if="port || path"
      :model-value="0"
      flat
    >
      <v-expansion-panel>
        <v-expansion-panel-title>
          {{ port ? 'Port · ' + port.id : 'Path · ' + path?.from + ' → ' + path?.to }}
        </v-expansion-panel-title>
        <v-expansion-panel-text>
          <form
            class="d-flex flex-column ga-2"
            @submit.prevent="apply"
          >
            <template v-if="port">
              <span>Node {{ port.nodeId }}</span>
              <span v-if="port.width != null && port.height != null">
                크기 {{ port.width }} × {{ port.height }} {{ editor.document.units }}
              </span>
              <span>X {{ port.x }}　Y {{ port.y }}</span>
              <FormField
                label="포트 이름"
                layout="vertical"
                v-slot="{ id }"
              >
                <input
                  :id="id"
                  v-model="name"
                  class="w-100 px-2"
                  maxlength="300"
                  :disabled="editor.readOnly"
                />
              </FormField>
            </template>
            <template v-else-if="path">
              <span>
                Direction {{ path.direction ?? '—' }}　Distance {{ path.distance ?? '—' }}
              </span>
              <FormField
                label="Speed"
                layout="vertical"
                v-slot="{ id }"
              >
                <input
                  :id="id"
                  v-model.number="speed"
                  type="number"
                  min="0"
                  step="any"
                  required
                  class="w-100 px-2"
                  :disabled="editor.readOnly"
                />
              </FormField>
            </template>
            <span
              v-if="error"
              class="text-error"
            >
              {{ error }}
            </span>
            <v-btn
              type="submit"
              variant="flat"
              color="primary"
              text="변경 사항 적용"
              :disabled="
                !!editor.editBlockReason || (port ? name === port.name : speed === path?.speed)
              "
            />
            <v-btn
              type="button"
              text="상세 설정"
              @click="details"
            />
          </form>
        </v-expansion-panel-text>
      </v-expansion-panel>
      <v-expansion-panel title="연결 및 제어">
        <v-expansion-panel-text>
          <div>Bay {{ (port ?? path)?.bays?.join(', ') || '—' }}</div>
          <div
            v-for="(value, key) in port?.settings"
            :key="key"
            class="text-break py-1"
          >
            {{ key }} · {{ value }}
          </div>
          <div v-if="path?.drivingType != null">Driving Type {{ path.drivingType }}</div>
          <div
            v-for="(entries, direction) in path?.controls"
            :key="direction"
            class="py-1 text-break"
          >
            <strong>{{ direction }}</strong>
            <div
              v-for="(value, field) in entries"
              :key="field"
            >
              {{ field }} · {{ value }}
            </div>
          </div>
        </v-expansion-panel-text>
      </v-expansion-panel>
    </v-expansion-panels>
    <slot v-else-if="editor.selectedNodeIds.length === 1 && editor.selectedNode" />
    <div
      v-else-if="!editor.selectedNodeIds.length"
      class="pa-3"
    >
      <div class="d-flex ga-2 align-center mb-3">
        <v-icon icon="mgs:layers" />
        <strong class="text-truncate">{{ editor.sourceName }}</strong>
      </div>
      <p class="text-medium-emphasis">
        지도나 탐색기에서 객체를 선택하면 속성을 편집할 수 있습니다.
      </p>
      <v-btn
        class="mt-3"
        prepend-icon="mgs:panel"
        text="객체 편집"
        @click="editor.objectEditor = 'ports'"
      />
    </div>
    <div
      v-else
      class="d-flex flex-column ga-1 pa-3"
    >
      <strong>선택 노드 {{ editor.selectedNodeIds.length }}</strong>
      <span class="text-medium-emphasis">
        연결 경로 {{ editor.selectedEdges.length }} · 일괄 편집에서 적용할 항목을 선택하세요.
      </span>
      <v-btn
        text="노드 속성 편집"
        @click="emit('edit', 'node')"
      />
      <v-btn
        text="경로 일괄 편집"
        @click="emit('edit', 'path')"
      />
      <v-btn
        text="포트 일괄 편집"
        @click="emit('edit', 'port')"
      />
      <v-btn
        text="선택 해제"
        @click="editor.clearSelection()"
      />
    </div>
  </aside>
</template>
<style scoped>
.map-inspector {
  overflow-wrap: anywhere;
}
</style>
