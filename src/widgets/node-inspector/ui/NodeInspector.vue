<!--
/**
  파일명: NodeInspector.vue
  설명: 선택한 노드의 속성과 경로 및 포트 연결을 편집하는 속성 패널
  작성자: 이희원
  작성일자: 2026-11-04
 */
-->
<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue'
import { NODE_FLAGS } from '@/entities/map/model/controls.ts'
import { useEditor } from '@/features/map-editor/model/editor.ts'
import { userMessage } from '@/shared/lib/feedback.ts'
import FormField from '@/shared/ui/FormField.vue'

type Axis = 'x' | 'y'
type NodeFlag = (typeof NODE_FLAGS)[number]
type EditableFlag = Exclude<NodeFlag, { key: 'removable' | 'changeable' }>

const emit = defineEmits<{ focus: [id: number] }>()
const editor = useEditor()

// 기존 MGS의 저장 비트와 활성 주소 속성 순서
const masks = [
  {
    key: 'property',
    label: 'Property',
    flags: [
      { mask: 1, label: 'Overlap' },
      { mask: 2, label: 'Separator' },
      { mask: 4, label: 'DA Enable' },
      { mask: 32, label: 'BLK Separ' },
    ],
  },
  {
    key: 'addressType',
    label: 'Address Type',
    flags: [
      { mask: 1, label: 'Barcode' },
      { mask: 2, label: 'Magnet' },
    ],
  },
] as const

// 원본 주행 타입 인덱스와 같은 순서의 표시값
const drivingTypes = [
  '미지정',
  'Straight',
  'Left Curve',
  'Right Curve',
  'Left Diagonal',
  'Right Diagonal',
  'Left Orthogonal',
  'Right Orthogonal',
  'Left Crab',
  'Right Crab',
].map((title, value) => ({ title, value }))
const directions = [
  { title: 'ONE-WAY', value: 0 },
  { title: 'BOTH-WAY', value: 1 },
]
const flags = [
  { key: 'curveStart', label: 'Curve Start Node' },
  { key: 'virtual', label: 'Virtual Node' },
  ...NODE_FLAGS.filter(
    (flag): flag is EditableFlag => flag.key !== 'removable' && flag.key !== 'changeable',
  ),
] as const
const distances = [
  { key: 'safetyViewDistance', label: 'View Safety Dist.' },
  { key: 'safetyDistance', label: 'Safety Dist.' },
] as const
const draft = reactive({
  name: '',
  x: '',
  y: '',
  realId: '',
  safetyDistance: '',
  safetyViewDistance: '',
  property: 0,
  addressType: 0,
  curveStart: false,
  virtual: false,
  bayChange: false,
  spinturnable: false,
  noSendGoal: false,
  noSendGoalLoaded: false,
  dontRemoveCmd: false,
})
const applyError = ref('')
const edgeId = ref<string>()
const direction = ref(0)
const drivingType = ref(0)
const offset = ref(false)

const node = computed(() => editor.selectedNode)
const dialog = computed(() => editor.nodeEditorOpen)
const native = computed(() => !!editor.legacySource || /\.jmapx$/i.test(editor.sourceName))
const blocked = computed(() => !!editor.editBlockReason)
const connections = computed(() =>
  editor.document.edges.filter(
    (edge) => edge.from === node.value?.id || edge.to === node.value?.id,
  ),
)
const outgoing = computed(() => connections.value.filter((edge) => edge.from === node.value?.id))
const edge = computed(() => outgoing.value.find((item) => item.id === edgeId.value))
const edgeChoices = computed(() =>
  outgoing.value.map((item) => ({
    title:
      'N' +
      (item.realConnection != null && item.realConnection >= 0 ? item.realConnection : item.to),
    value: item.id,
  })),
)
const ports = computed(() => editor.document.ports.filter((port) => port.nodeId === node.value?.id))
const allowOffset = computed(() => !!edge.value && ![2, 3].includes(drivingType.value))
const distance = computed(() => {
  const target = editor.document.nodes.find((item) => item.id === edge.value?.to)
  if (!target || !node.value || draft.x === '' || draft.y === '') return undefined
  if (edge.value?.distance !== undefined && !coordinatesChanged.value) return edge.value.distance
  const x = Number(draft.x) + (offset.value ? node.value.x : 0)
  const y = Number(draft.y) + (offset.value ? node.value.y : 0)
  return Math.round(Math.hypot(x - target.x, y - target.y))
})
const coordinatesChanged = computed(
  () =>
    !!node.value &&
    (draft.x !== String(offset.value ? 0 : node.value.x) ||
      draft.y !== String(offset.value ? 0 : node.value.y)),
)
const quickChanged = computed(
  () => !!node.value && (draft.name !== node.value.name || coordinatesChanged.value),
)

/**
 * 지도에서 좌표를 가져올 축을 선택하고 다음 클릭까지 대기
 * @param axis 지도에서 가져올 좌표 축
 */
const togglePick = (axis: Axis) => {
  if (!node.value || blocked.value) return
  const next = new Set(editor.nodeCoordinatePick?.axes)
  if (next.has(axis)) next.delete(axis)
  else next.add(axis)
  editor.nodeCoordinatePick = next.size ? { nodeId: node.value.id, axes: [...next] } : undefined
  if (next.size && editor.tool === 'pan') editor.tool = 'select'
}

/** 기존 좌표를 기준으로 상대 이동량 입력 전환 */
const toggleOffset = () => {
  if (!node.value || blocked.value || (!allowOffset.value && !offset.value)) return
  offset.value = !offset.value
  draft.x = String(offset.value ? 0 : node.value.x)
  draft.y = String(offset.value ? 0 : node.value.y)
}

/**
 * 좌표와 정수 입력을 빈 값 및 허용 범위와 함께 검증
 * @param raw 사용자가 입력한 문자열
 * @param label 오류에 표시할 항목명
 * @param min 허용하는 최솟값
 * @param max 허용하는 최댓값
 * @param integer 정수 제한 여부
 * @returns 유효한 입력 수치
 */
const numeric = (raw: string, label: string, min: number, max: number, integer = true) => {
  const value = Number(raw)
  if (
    raw.trim() === '' ||
    !Number.isFinite(value) ||
    (integer && !Number.isSafeInteger(value)) ||
    value < min ||
    value > max
  )
    throw new Error(label + ' 값을 확인해 주세요. 허용 범위는 ' + min + '–' + max + '입니다.')
  return value
}

/** 변경 항목만 노드와 선택한 진출 경로의 한 편집 이력에 반영 */
const apply = () => {
  const source = node.value
  if (!source || blocked.value) return

  try {
    const patch: Parameters<typeof editor.updateNode>[1] = {}
    if (coordinatesChanged.value)
      for (const axis of ['x', 'y'] as const) {
        const relative = offset.value ? source[axis] : 0
        patch[axis] =
          numeric(
            draft[axis],
            axis.toUpperCase(),
            -6000000 - relative,
            6000000 - relative,
            native.value,
          ) + relative
      }
    if (!native.value && draft.name !== source.name) patch.name = draft.name

    let connection: Parameters<typeof editor.updateNode>[2]
    if (dialog.value) {
      if (draft.realId !== String(source.realId ?? ''))
        patch.realId = numeric(draft.realId, 'Real ID', -1, 2147483647)
      for (const { key, label } of distances)
        if (draft[key] !== String(source[key] ?? 0))
          patch[key] = numeric(draft[key], label, 0, 100000)
      for (const { key } of masks) if (draft[key] !== (source[key] ?? 0)) patch[key] = draft[key]
      for (const { key } of flags) if (draft[key] !== !!source[key]) patch[key] = draft[key]

      const originalDirection = edge.value?.direction ?? source.direction ?? 0
      if (edge.value) {
        const change: NonNullable<typeof connection> = { id: edge.value.id }
        if (direction.value !== originalDirection) change.direction = direction.value
        if (drivingType.value !== Math.abs(edge.value.drivingType ?? 0))
          change.drivingType = drivingType.value
        if (change.direction !== undefined || change.drivingType !== undefined) connection = change
      } else if (direction.value !== originalDirection) {
        patch.direction = direction.value
      }
    }

    const hasChanges = Object.keys(patch).length > 0 || connection !== undefined
    const changed = hasChanges && editor.updateNode(source.id, patch, connection)
    if (changed) editor.message = 'N' + source.id + ' 노드 속성을 적용했습니다.'
    else editor.message = '변경할 내용이 없습니다.'
    if (dialog.value) {
      editor.nodeCoordinatePick = undefined
      editor.nodeEditorOpen = false
    }
  } catch (error) {
    applyError.value = userMessage(error, '노드 속성을 변경할 수 없습니다. 입력값을 확인해 주세요.')
    editor.message = applyError.value
  }
}

/**
 * 연결된 노드를 선택하고 해당 지도 위치로 이동 요청
 * @param id 조회하거나 편집할 대상 노드의 식별자
 */
const select = (id: number) => {
  editor.clearSelection()
  editor.selectedId = id
  emit('focus', id)
}

/**
 * 텍스트 입력과 선택 컨트롤의 기본 조작을 보존하면서 기존 단일 키 단축키 처리
 * @param event 노드 편집 폼에서 받은 키보드 이벤트
 */
const shortcut = (event: KeyboardEvent) => {
  if (!dialog.value || blocked.value || event.ctrlKey || event.altKey || event.metaKey) return
  if (!(event.target instanceof HTMLElement)) return
  if (event.target.closest('input, textarea, [role="combobox"], [contenteditable="true"]')) return

  const key = event.key.toLowerCase()
  if (key === 'd') direction.value = direction.value === 0 ? 1 : 0
  else if (key === 'r' && edge.value) drivingType.value = (drivingType.value % 9) + 1
  else if (key === 's' && edge.value) drivingType.value = 1
  else if (key === 'v') draft.virtual = !draft.virtual
  else if (key === 'f') toggleOffset()
  else if (key === 'x' || key === 'y') togglePick(key)
  else return

  event.preventDefault()
  event.stopPropagation()
}

watch(
  node,
  (source, previous) => {
    applyError.value = ''
    offset.value = false
    editor.nodeCoordinatePick = undefined
    if (!source) return
    if (source.id !== previous?.id || !edge.value) edgeId.value = outgoing.value[0]?.id
    Object.assign(draft, {
      name: source.name,
      x: String(source.x),
      y: String(source.y),
      realId: String(source.realId ?? ''),
      property: source.property ?? 0,
      addressType: source.addressType ?? 0,
      ...Object.fromEntries(flags.map(({ key }) => [key, !!source[key]])),
      ...Object.fromEntries(distances.map(({ key }) => [key, String(source[key] ?? 0)])),
    })
  },
  { immediate: true },
)
watch(
  [node, edge],
  ([source, current]) => {
    direction.value = current?.direction ?? source?.direction ?? 0
    drivingType.value = Math.abs(current?.drivingType ?? 0)
    applyError.value = ''
  },
  { immediate: true },
)
watch(allowOffset, (allowed) => {
  if (!allowed && offset.value) toggleOffset()
})
watch(
  () => editor.nodeCoordinatePick?.point,
  (point) => {
    const pick = editor.nodeCoordinatePick
    const source = node.value
    if (!point || !pick || !source || pick.nodeId !== source.id || !dialog.value) return
    for (const axis of pick.axes)
      draft[axis] = String(point[axis] - (offset.value ? source[axis] : 0))
    editor.nodeCoordinatePick = undefined
    applyError.value = ''
  },
)
</script>

<template>
  <form
    v-if="node"
    :id="dialog ? 'map-node-edit-form' : undefined"
    class="d-flex flex-column ga-3"
    :class="{ 'pa-3': !dialog }"
    novalidate
    @input="applyError = ''"
    @keydown="shortcut"
    @submit.prevent="apply"
  >
    <div class="d-flex align-center justify-space-between flex-wrap ga-2">
      <strong
        class="text-truncate"
        data-testid="selected-name"
      >
        {{ dialog ? 'Node ID ' + node.id : (node.name || 'Node') + ' · ' + node.id }}
      </strong>
      <span>
        UID
        <strong data-testid="unique-id">{{ node.uid ?? '—' }}</strong>
      </span>
      <v-btn
        v-if="!dialog"
        data-testid="edit-map-objects"
        text="노드 편집"
        variant="tonal"
        color="primary"
        @click="editor.nodeEditorOpen = true"
      />
    </div>

    <v-alert
      v-if="dialog && blocked"
      type="info"
      density="compact"
      :text="editor.editBlockReason || undefined"
    />

    <div class="d-flex flex-column ga-2">
      <FormField
        v-if="!native"
        label="노드 이름"
        :label-width="112"
        v-slot="{ id }"
      >
        <v-text-field
          :id="id"
          v-model="draft.name"
          data-testid="node-name"
          maxlength="300"
          :disabled="blocked"
          hide-details
        />
      </FormField>

      <FormField
        v-if="dialog"
        label="Real ID"
        :label-width="112"
        v-slot="{ id }"
      >
        <v-text-field
          :id="id"
          v-model="draft.realId"
          data-testid="real-id"
          type="number"
          step="1"
          :disabled="blocked || (node.changeable === false && node.realId !== -1)"
          hide-details
        />
      </FormField>
      <span v-else>
        Real ID
        <strong data-testid="real-id">{{ node.realId ?? '—' }}</strong>
      </span>

      <FormField
        v-for="axis in ['x', 'y'] as const"
        :key="axis"
        :label="axis.toUpperCase() + (offset ? ' Offset' : '')"
        :label-width="dialog ? 112 : 34"
        :layout="dialog ? 'auto' : 'horizontal'"
        v-slot="{ id }"
      >
        <div class="d-flex align-center ga-2">
          <v-text-field
            :id="id"
            v-model="draft[axis]"
            type="number"
            :step="native ? '1' : 'any'"
            :suffix="editor.document.units"
            :data-testid="'node-' + axis"
            :disabled="blocked"
            :autofocus="dialog && axis === 'x'"
            hide-details
          />
          <v-btn
            v-if="dialog"
            :text="axis.toUpperCase() + ' Map Click'"
            :variant="editor.nodeCoordinatePick?.axes.includes(axis) ? 'tonal' : 'text'"
            :aria-pressed="!!editor.nodeCoordinatePick?.axes.includes(axis)"
            :disabled="blocked"
            @click="togglePick(axis)"
          />
        </div>
      </FormField>
      <span
        v-if="dialog && editor.nodeCoordinatePick?.axes.length"
        class="text-caption"
        role="status"
      >
        지도에서 좌표를 가져올 위치를 클릭하세요.
      </span>
      <FormField
        v-if="dialog"
        label="Distance"
        :label-width="112"
        v-slot="{ id }"
      >
        <div class="d-flex align-center justify-space-between ga-2">
          <output :id="id">
            {{ distance === undefined ? '—' : distance + ' ' + editor.document.units }}
          </output>
          <v-btn
            text="Offset"
            :variant="offset ? 'tonal' : 'text'"
            :aria-pressed="offset"
            :disabled="blocked || !allowOffset"
            @click="toggleOffset"
          />
        </div>
      </FormField>
    </div>

    <template v-if="dialog">
      <v-divider />
      <div class="d-flex flex-column ga-2">
        <!-- 팝업을 여는 동안 선택 목록의 크기가 반복 측정되지 않도록 메뉴 사전 렌더링 -->
        <FormField
          label="Connected Node"
          :label-width="112"
          v-slot="{ id }"
        >
          <v-select
            :id="id"
            v-model="edgeId"
            :items="edgeChoices"
            eager
            :disabled="edgeChoices.length < 2"
            placeholder="연결된 진출 경로 없음"
            hide-details
          />
        </FormField>
        <FormField
          label="Direction Num."
          :label-width="112"
          v-slot="{ id }"
        >
          <v-select
            :id="id"
            v-model="direction"
            :items="directions"
            eager
            :disabled="blocked"
            hide-details
          />
        </FormField>
        <FormField
          label="Driving Type"
          :label-width="112"
          v-slot="{ id }"
        >
          <v-select
            :id="id"
            v-model="drivingType"
            :items="drivingTypes"
            eager
            :disabled="blocked || !edge"
            hide-details
          />
        </FormField>
        <FormField
          v-for="{ key, label } in distances"
          :key="key"
          :label="label"
          :label-width="112"
          v-slot="{ id }"
        >
          <v-text-field
            :id="id"
            v-model="draft[key]"
            type="number"
            step="1"
            min="0"
            max="100000"
            suffix="mm"
            :disabled="blocked"
            hide-details
          />
        </FormField>
        <div class="node-flags">
          <v-checkbox
            v-for="{ key, label } in flags"
            :key="key"
            v-model="draft[key]"
            :label="label"
            :disabled="blocked"
            density="compact"
            hide-details
          />
        </div>
      </div>

      <v-divider />
      <FormField
        v-for="group in masks"
        :key="group.key"
        :label="group.label"
        :label-width="112"
      >
        <div
          class="d-flex flex-wrap ga-1"
          role="group"
          :aria-label="group.label"
        >
          <v-btn
            v-for="flag in group.flags"
            :key="flag.mask"
            :text="flag.label"
            :variant="draft[group.key] & flag.mask ? 'tonal' : 'text'"
            :aria-pressed="!!(draft[group.key] & flag.mask)"
            :disabled="blocked"
            @click="draft[group.key] ^= flag.mask"
          />
        </div>
      </FormField>
    </template>
    <template v-else>
      <v-btn
        type="submit"
        variant="flat"
        color="primary"
        :disabled="blocked || !quickChanged"
        data-testid="apply"
        text="변경 사항 적용"
      />

      <v-expansion-panels
        v-if="connections.length || ports.length"
        flat
      >
        <v-expansion-panel>
          <v-expansion-panel-title data-testid="connections-tab">
            연결 경로 {{ connections.length }} · 포트 {{ ports.length }}
          </v-expansion-panel-title>
          <v-expansion-panel-text>
            <v-btn
              v-for="item in connections"
              :key="item.id"
              block
              variant="text"
              :text="'N' + item.from + ' → N' + item.to"
              @click="select(item.from === node.id ? item.to : item.from)"
            />
            <v-btn
              v-for="port in ports"
              :key="port.id"
              block
              variant="text"
              prepend-icon="mgs:port"
              :text="port.id"
              :title="port.name"
              @click="editor.selectedPortId = port.id"
            />
          </v-expansion-panel-text>
        </v-expansion-panel>
      </v-expansion-panels>
    </template>

    <v-alert
      v-if="applyError"
      type="error"
      density="compact"
      :text="applyError"
    />
  </form>
</template>

<style scoped>
.node-flags {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 188px), 1fr));
}
</style>
