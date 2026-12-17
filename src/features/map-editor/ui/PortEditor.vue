<!--
/**
  파일명: PortEditor.vue
  설명: Edit Port 우클릭 편집과 그룹 구성, 지도 좌표 지정 및 저장 처리
  작성자: 이희원
  작성일자: 2026-12-16
 */
-->
<script setup lang="ts">
import { computed, ref, toRaw, watch } from 'vue'
import { PORT_DISPLAY_STYLES } from '@/entities/map/model/view.ts'
import type { MapPort, MapPortGroup } from '@/entities/map/model/map.ts'
import { VDefaultsProvider } from 'vuetify/components'
import AppDialog from '@/shared/ui/AppDialog.vue'
import { confirmAction, confirmDelete, userMessage } from '@/shared/lib/feedback.ts'
import { useMapDialogKeys } from '../model/useMapDialogKeys.ts'
import { useEditor } from '../model/editor.ts'
import {
  makePortArray,
  nextPortUid,
  portDraft,
  savePortDraft,
  type PortTarget,
} from '../model/portDraft.ts'
import SelectedMapEditor from './SelectedMapEditor.vue'
import type { Mode } from '../model/selectionFields.ts'
import PortSettings from './PortSettings.vue'
import PortShape from './PortShape.vue'

type Pick = 'member' | 'node' | 'offset' | 'position' | keyof NonNullable<MapPort['reservations']>
const props = defineProps<{ target: PortTarget }>()
const emit = defineEmits<{ close: []; focus: [id: number] }>()
const editor = useEditor()
const current = ref(props.target)
const draft = ref<MapPort | MapPortGroup>(
  portDraft(
    editor.document,
    current.value,
    nextPortUid(editor.document, editor.legacySource?.content),
  ),
)
const tab = ref('Main')
const picking = ref<Pick>()
const error = ref('')
const member = ref<string>()
const viewer = ref<HTMLElement>()
const batch = ref<Mode | null>(null)
const back = ref<PortTarget>()
const offset = ref({ x: 0, y: 0 })
const grid = ref({ columns: 2, rows: 5, dx: 1375, dy: 1375, prefix: '' })
const { Ready, ...otherFlags } = PORT_DISPLAY_STYLES
const flags = { Ready, ...otherFlags }
const numbers: readonly [string, string, number?, number?][] = [
  ['lu_shift', 'LU Shift', -127, 128],
  ['lu_height0', 'LU Height [0]'],
  ['lu_height1', 'LU Height [1]'],
  ['handshaking', 'PIO Type', 0, 255],
  ['ready_port_vhl_num', 'Ready VHL#'],
  ['limit_ports_idx', 'Limit Ports idx'],
  ['ucs_setting_idx', 'UCS setting idx'],
] as const
const directions = [0, 11, 21, 31, 41]
const orientations = directions.map((value, i) => ({
  value,
  title: ['NONE', 'FRONT', 'REAR', 'LEFT', 'RIGHT'][i] + ' (' + value + ')',
}))
const luDirections = directions.map((value, i) => ({
  value,
  title: ['NONE', '▶ EAST', '◀ WEST', '▼ SOUTH', '▲ NORTH'][i],
}))
let valid = editor.captureMapContext()

const port = computed(() => ('portIds' in draft.value ? undefined : draft.value))
const group = computed(() => ('portIds' in draft.value ? draft.value : undefined))
const node = computed(() => editor.document.nodes.find((item) => item.id === draft.value.nodeId))
const groupIndex = computed(
  () =>
    editor.document.portGroups?.findIndex((item) =>
      current.value.group
        ? item.id === current.value.id
        : item.id === current.value.parentGroup || item.portIds.includes(current.value.id ?? ''),
    ) ?? -1,
)
const settings = computed(() => port.value?.settings ?? {})
const bays = computed(
  () =>
    editor.document.areas?.bays.map((item, i) => ({
      id: i + 1,
      title: i + 1 + ' · ' + item.name,
    })) ?? [],
)
// 그룹 편집 사본을 버리지 않도록 하위 편집 전 저장 여부 확인
const groupPending = computed(() => {
  if (!group.value) return false
  const original = editor.document.portGroups?.find((item) => item.id === current.value.id)
  return (
    !original ||
    JSON.stringify(group.value) !== JSON.stringify(original) ||
    offset.value.x !== original.x - (node.value?.x ?? 0) ||
    offset.value.y !== original.y - (node.value?.y ?? 0)
  )
})
const locked = computed(() => !!editor.editBlockReason)
const hint = computed(() => {
  if (picking.value === 'member') return 'Add Port · 그룹에 넣을 포트를 클릭하세요.'
  if (picking.value === 'node') return 'Modify Node ID · 연결할 노드를 우클릭하세요.'
  if (picking.value === 'offset') return 'Map Click · 포트 중심을 클릭하세요.'
  if (picking.value === 'position') return 'LU Position · 노드를 클릭하세요.'
  return 'Connect · 연결할 포트를 클릭하세요.'
})

/** 선택된 문서의 원본 값과 오프셋으로 편집창 초기화 */
const open = (target: PortTarget) => {
  current.value = target
  draft.value = portDraft(
    editor.document,
    target,
    nextPortUid(editor.document, editor.legacySource?.content),
  )
  resetFields()
}

/** 현재 편집 대상의 입력칸과 선택 상태 초기화 */
const resetFields = () => {
  if (port.value) port.value.settings ??= {}
  offset.value = {
    x: draft.value.x - (node.value?.x ?? 0),
    y: draft.value.y - (node.value?.y ?? 0),
  }
  valid = editor.captureMapContext()
  tab.value = 'Main'
  picking.value = undefined
  member.value = undefined
  error.value = ''
}

/** 그룹에서 연 포트의 작업 종료 후 그룹 편집으로 복귀 */
const close = () => {
  if (batch.value) batch.value = null
  else if (picking.value) picking.value = undefined
  else if (back.value && valid()) {
    const id = current.value.id
    open(back.value)
    member.value = id
    back.value = undefined
  } else emit('close')
}

/** 지도 선택 중에는 편집창을 숨겨 캔버스 전체 영역에 접근 허용 */
const pickNode = (id: number | null) => {
  if (picking.value === 'node' && id !== null) {
    draft.value.nodeId = id
    if (port.value) delete port.value.anchorIssue
    picking.value = undefined
  }
  return true
}

/** 이미 소속된 포트를 제외한 지도 포트만 편집 중인 그룹에 추가 */
const addMember = (id: string) => {
  if (!group.value || locked.value || !current.value.id) return
  if (
    group.value.portIds.includes(id) ||
    editor.document.portGroups?.some((item) => item.portIds.includes(id))
  ) {
    error.value = '이미 그룹에 등록된 포트입니다.'
    return
  }
  group.value.portIds.push(id)
  member.value = id
}

/** 캔버스에서 시작된 포트 드래그가 그룹 목록 안에서 끝난 경우만 수용 */
const drop = (id: string | null, point?: { x: number; y: number }) => {
  if (!point || !id || !viewer.value) return
  const rect = viewer.value.getBoundingClientRect()
  if (
    point.x >= rect.left &&
    point.x <= rect.right &&
    point.y >= rect.top &&
    point.y <= rect.bottom
  )
    addMember(id)
}

/** 현재 선택 요청에 맞춰 지도상의 좌표 또는 연결 대상 UID만 편집 사본에 반영 */
const pick = (id: number | null, portId: string | null, x: number, y: number) => {
  const mode = picking.value
  if (!mode || mode === 'node') return true
  if (mode === 'member') {
    if (!portId) return true
    addMember(portId)
  } else if (mode === 'offset' && node.value)
    offset.value = { x: Math.round(x) - node.value.x, y: Math.round(y) - node.value.y }
  else if (mode === 'position') {
    const target = editor.document.nodes.find((item) => item.id === id)
    if (!target) return true
    const key = [0, 1, 2, 3]
      .map((i) => 'lu_position' + i)
      .find((field) => Number(settings.value[field] ?? -1) < 0)
    if (key) settings.value[key] = target.uid ?? target.id
    else error.value = 'LU Position에 빈 칸이 없습니다.'
  } else if (mode !== 'offset' && port.value) {
    const target = editor.document.ports.find((item) => item.id === portId)
    if (!target) return true
    const lists = (port.value.reservations ??= {})
    const list = (lists[mode] ??= [])
    if (target.uid === undefined || target.id === current.value.id || list.includes(target.uid))
      error.value = '대상 UID 또는 중복 연결을 확인하세요.'
    else list.push(target.uid)
  }
  picking.value = undefined
  return true
}

/** 원본 Bay 참조 번호를 정렬하여 중복 없이 저장 */
const addBay = (id: number) => {
  if (!port.value) return
  const list = (port.value.bays ??= [])
  if (!list.includes(id)) list.push(id)
  list.sort((a, b) => a - b)
}

/** 그룹의 표시 순서를 변경하고 선택한 포트 유지 */
const move = (delta: number) => {
  const ids = group.value?.portIds
  if (!ids || !member.value) return
  const i = ids.indexOf(member.value)
  if (i < 0 || i + delta < 0 || i + delta >= ids.length) return
  ids.splice(i, 1)
  ids.splice(i + delta, 0, member.value)
}

/** 그룹 내 포트 삭제 전 현재 문서와 선택 대상 재확인 */
const remove = async () => {
  const id = member.value
  if (
    !id ||
    !group.value?.portIds.includes(id) ||
    !valid() ||
    !(await confirmDelete('포트 ' + id)) ||
    !valid() ||
    locked.value
  )
    return
  try {
    editor.removePort(id)
    if (group.value) group.value.portIds = group.value.portIds.filter((item) => item !== id)
    member.value = undefined
    valid = editor.captureMapContext()
  } catch (cause) {
    error.value = userMessage(cause, '포트 연결을 확인하세요.')
  }
}

/** 편집창의 변경값을 하나의 실행 이력으로 저장 */
const save = async (array = false) => {
  if (locked.value) return false
  try {
    if (!valid() || !node.value)
      throw new Error('지도가 변경되었습니다. 편집창을 다시 열어 주세요.')
    const data = structuredClone(toRaw(draft.value))
    if (![offset.value.x, offset.value.y].every(Number.isSafeInteger))
      throw new Error('Offset은 정수로 입력하세요.')
    data.x = node.value.x + offset.value.x
    data.y = node.value.y + offset.value.y
    if ('name' in data) {
      const original = editor.document.ports.find((item) => item.id === current.value.id)
      if (
        data.floor !== original?.floor &&
        data.floor !== undefined &&
        (!Number.isInteger(data.floor) || data.floor < 1 || data.floor > 50)
      )
        throw new Error('Floor는 1~50 범위로 입력하세요.')
      if (data.x !== draft.value.x || data.y !== draft.value.y) delete data.anchorIssue
      for (const [key, label, min, max] of numbers) {
        const value = data.settings?.[key]
        if (
          typeof value === 'number' &&
          min !== undefined &&
          max !== undefined &&
          (value < min || value > max)
        )
          throw new Error(label + ' 범위를 확인하세요.')
      }
    }
    if (current.value.id && !array) {
      const target = current.value
      if (
        !(await confirmAction({
          title: target.group ? 'Port Group' : 'Port',
          message: target.id + ' 설정을 수정하시겠습니까?',
          action: '수정',
        })) ||
        current.value !== target ||
        locked.value ||
        !valid()
      )
        return false
    }
    const changed = editor.commit((map) => {
      if ('name' in data && array)
        makePortArray(map, data, grid.value, nextPortUid(map, editor.legacySource?.content))
      else savePortDraft(map, current.value, data)
    })
    if (!array) {
      open({ ...current.value, id: data.id })
      if ('name' in data) editor.selectedPortId = data.id
    } else valid = editor.captureMapContext()
    editor.message = changed ? '포트 설정을 지도에 반영했습니다.' : '변경된 설정이 없습니다.'
    return true
  } catch (cause) {
    error.value = userMessage(cause, '포트 설정을 확인하세요.')
    return false
  }
}

/** 저장한 그룹에서만 구성원을 추가하거나 편집하도록 대상 고정 */
const editMember = (id?: string) => {
  if (!group.value || groupPending.value || !valid()) return
  const nodeId =
    editor.document.ports.find((item) => item.id === id)?.nodeId ?? current.value.nodeId
  back.value = current.value
  open({ group: false, nodeId, id, parentGroup: back.value.id })
}

/** 한글 조합과 목록 선택을 제외한 입력창의 Enter 저장 처리 */
const enter = (event: KeyboardEvent) => {
  if (
    event.isComposing ||
    event.defaultPrevented ||
    event.repeat ||
    !(event.target instanceof HTMLInputElement) ||
    event.target.closest('.v-select,.v-checkbox')
  )
    return
  event.preventDefault()
  event.stopPropagation()
  void save()
}

useMapDialogKeys('port-editor', (key, modifier) => {
  if (modifier || locked.value || picking.value || batch.value) return false
  if (key === 'm' && port.value) picking.value = 'node'
  else if (key === 'enter' && !(document.activeElement instanceof HTMLButtonElement)) void save()
  else return false
  return true
})

resetFields()
defineExpose({ pickNode, pick, drop, close })
watch(() => props.target, open)
// 저장 성공 시 갱신한 문서만 유지하고 외부 작업과 실행 취소로 바뀐 대상 해제
watch(
  () => editor.document,
  () => {
    if (!valid() && !batch.value) emit('close')
  },
)
watch(batch, (value) => {
  if (value) return
  if (!editor.document.portGroups?.some((item) => item.id === current.value.id)) emit('close')
  else open(current.value)
})
</script>

<template>
  <v-sheet
    v-if="picking"
    class="port-pick d-flex align-center pa-2 ga-3"
    rounded
    elevation="4"
  >
    {{ hint }}
    <v-btn @click="close">취소</v-btn>
  </v-sheet>
  <SelectedMapEditor
    v-if="current.group && current.id"
    v-model="batch"
    :group-id="current.id"
    @focus="emit('focus', $event)"
  />
  <AppDialog
    v-if="!batch"
    :model-value="!picking"
    :content-props="{ style: { right: 0, top: 0 } }"
    eager
    :retain-focus="false"
    :title="group ? 'Port Group Add or Edit' : 'Port Add or Edit'"
    max-width="690"
    card-test-id="port-editor"
    :show-apply="false"
    @update:model-value="close"
  >
    <template #title-actions>
      <v-btn
        v-if="group"
        :disabled="!valid()"
        @click="open(current)"
      >
        Refresh
      </v-btn>
      <v-btn
        :data-testid="current.id ? 'port-save' : 'object-add'"
        :disabled="locked"
        variant="flat"
        color="primary"
        @click="save()"
      >
        Save
      </v-btn>
    </template>
    <VDefaultsProvider
      :defaults="{
        VTextField: { density: 'compact', hideDetails: true, variant: 'outlined' },
        VSelect: { density: 'compact', hideDetails: true, variant: 'outlined' },
        VCheckbox: { density: 'compact', hideDetails: true },
      }"
    >
      <div
        class="port-body d-flex flex-column ga-3"
        @keydown.enter="enter"
      >
        <v-alert
          v-if="error || editor.editBlockReason"
          type="warning"
          density="compact"
          role="alert"
        >
          {{ error || editor.editBlockReason }}
        </v-alert>
        <div class="d-flex ga-3">
          <v-text-field
            v-if="port"
            :model-value="port.uid"
            label="Port UID"
            readonly
          />
          <v-text-field
            v-model="draft.id"
            :label="group ? 'Port Group ID' : 'Port ID'"
            data-testid="port-id"
          />
          <v-text-field
            v-if="group"
            :model-value="groupIndex < 0 ? (editor.document.portGroups?.length ?? 0) : groupIndex"
            label="index"
            readonly
          />
        </div>

        <v-tabs
          v-model="tab"
          density="compact"
          color="primary"
        >
          <v-tab
            v-for="item in group ? ['Main', 'Shape'] : ['Main', 'Shape', 'Bay', 'Setting', 'Array']"
            :key="item"
            :value="item"
          >
            {{ item }}
          </v-tab>
        </v-tabs>
        <div
          v-if="tab === 'Main' && group"
          class="d-flex ga-4"
        >
          <div
            ref="viewer"
            class="flex-grow-1"
          >
            <strong>Viewer</strong>
            <p class="text-caption">
              {{
                groupPending
                  ? 'Save로 그룹을 저장한 뒤 구성원을 편집하세요.'
                  : '기존 포트를 지도에서 여기로 끌어온 뒤 Save로 저장하세요.'
              }}
            </p>
            <v-list
              density="compact"
              max-height="360"
            >
              <v-list-item
                v-for="id in [...group.portIds].reverse()"
                :key="id"
                :active="id === member"
                color="primary"
                :title="id"
                @click="member = id"
                :disabled="!current.id"
              >
                <template #append>
                  <v-btn
                    :disabled="groupPending"
                    @click.stop="editMember(id)"
                  >
                    Edit
                  </v-btn>
                </template>
              </v-list-item>
            </v-list>
          </div>
          <div class="d-flex flex-column ga-2">
            <strong>Function</strong>
            <v-btn
              color="primary"
              variant="tonal"
              :disabled="locked || groupPending"
              @click="editMember()"
            >
              New Port
            </v-btn>
            <v-btn
              :disabled="locked || !current.id"
              @click="picking = 'member'"
            >
              Add Exist Ports
            </v-btn>
            <v-btn
              :disabled="locked || groupPending || !group.portIds.length"
              @click="batch = 'port'"
            >
              Edit Selected Ports
            </v-btn>
            <div class="d-flex ga-2">
              <v-btn
                :disabled="!member"
                @click="move(-1)"
              >
                ▼
              </v-btn>
              <v-btn
                :disabled="!member"
                @click="move(1)"
              >
                ▲
              </v-btn>
            </div>
            <v-btn
              :disabled="locked || groupPending || !member"
              color="error"
              @click="remove"
            >
              Delete Port
            </v-btn>
          </div>
        </div>
        <div
          v-else-if="tab === 'Main' || tab === 'Shape'"
          class="port-layout"
        >
          <div
            v-if="port && tab === 'Main'"
            class="port-fields"
          >
            <v-btn
              :disabled="locked"
              variant="tonal"
              @click="picking = 'node'"
            >
              Modify Node ID
            </v-btn>
            <v-btn
              :active="settings.b_no_select === 1"
              variant="tonal"
              :color="settings.b_no_select ? 'primary' : undefined"
              @click="settings.b_no_select = settings.b_no_select ? 0 : 1"
            >
              No Select
            </v-btn>
            <small class="port-wide">※ Right Click MAP</small>
            <v-btn
              v-for="({ field }, label) in flags"
              :key="field"
              :aria-pressed="settings[field] === 1"
              :variant="settings[field] ? 'flat' : 'tonal'"
              :color="settings[field] ? 'primary' : undefined"
              @click="settings[field] = settings[field] ? 0 : 1"
            >
              {{ label }}
            </v-btn>
          </div>
          <div
            class="port-fields"
            :class="{ 'port-wide': tab === 'Shape' }"
          >
            <template v-if="tab === 'Main' || group">
              <v-text-field
                :model-value="node?.uid ?? node?.id"
                label="Node UID"
                readonly
              />
              <v-text-field
                :model-value="node?.id"
                label="Node ID"
                readonly
              />
              <v-text-field
                :model-value="node?.x"
                label="X"
                suffix="mm"
                readonly
              />
              <v-text-field
                :model-value="node?.y"
                label="Y"
                suffix="mm"
                readonly
              />
            </template>
            <template v-if="tab === 'Shape'">
              <v-btn
                v-if="port"
                class="port-wide"
                :disabled="locked"
                color="primary"
                variant="tonal"
                @click="picking = 'offset'"
              >
                Map Click
              </v-btn>
              <v-text-field
                v-model.number="offset.x"
                label="X - Offset"
                type="number"
                suffix="mm"
              />
              <v-text-field
                v-model.number="offset.y"
                label="Y - Offset"
                type="number"
                suffix="mm"
              />
              <PortShape v-model="draft" />
            </template>
            <template v-else-if="port">
              <v-text-field
                v-model="port.name"
                class="port-wide"
                label="Caption"
              />
              <v-text-field
                v-model="settings.report_id"
                class="port-wide"
                label="Report ID"
              />
              <v-text-field
                v-model.number="port.floor"
                type="number"
                label="Floor"
                min="1"
                max="50"
              />
              <v-select
                v-model="settings.orientation"
                label="Orientation"
                :items="orientations"
              />
              <v-select
                v-model="settings.lu_dir"
                label="LU Direction"
                :items="luDirections"
              />
              <v-text-field
                v-for="[key, label, min, max] in numbers"
                :key="key"
                v-model.number="settings[key]"
                :label="label"
                type="number"
                :min="min"
                :max="max"
              />
              <v-text-field
                label="Port Group Idx"
                :model-value="groupIndex"
                readonly
              />
            </template>
          </div>
        </div>
        <div
          v-else-if="port && tab === 'Bay'"
          class="port-fields"
        >
          <strong>Bay in Port</strong>
          <strong>Bay</strong>
          <v-list density="compact">
            <v-list-item
              v-for="id in port.bays"
              :key="id"
              :title="bays[id - 1]?.title ?? String(id)"
            >
              <template #append>
                <v-btn
                  color="error"
                  @click="port.bays = port.bays?.filter((item) => item !== id)"
                >
                  Delete
                </v-btn>
              </template>
            </v-list-item>
          </v-list>
          <v-list density="compact">
            <v-list-item
              v-for="bay in bays"
              :key="bay.id"
              :title="bay.title"
            >
              <template #prepend>
                <v-btn
                  :disabled="port.bays?.includes(bay.id)"
                  @click="addBay(bay.id)"
                >
                  ◀ Add
                </v-btn>
              </template>
            </v-list-item>
          </v-list>
          <v-btn @click="port.bays = []">Clear Setting</v-btn>
        </div>
        <PortSettings
          v-else-if="port && tab === 'Setting'"
          :model-value="port"
          @pick="picking = $event"
        />
        <div
          v-else-if="port && tab === 'Array'"
          class="port-fields"
        >
          <v-text-field
            v-model="settings.id_port_parent"
            class="port-wide"
            label="Parent ID"
          />
          <v-text-field
            v-model.number="grid.dx"
            label="Column Length"
            type="number"
            suffix="mm"
          />
          <v-text-field
            v-model.number="grid.columns"
            label="Column Num."
            type="number"
          />
          <v-text-field
            v-model.number="grid.dy"
            label="Row Length"
            type="number"
            suffix="mm"
          />
          <v-text-field
            v-model.number="grid.rows"
            label="Row Num."
            type="number"
          />
          <v-btn
            v-for="(label, prefix) in {
              C_: 'Charger Station',
              S_: 'Standby Station',
              W_: 'Wall',
              G_: 'Product Rack',
            }"
            :key="prefix"
            variant="tonal"
            :color="grid.prefix === prefix ? 'primary' : undefined"
            @click="grid.prefix = grid.prefix === prefix ? '' : prefix"
          >
            {{ label }}
          </v-btn>
          <v-btn
            class="port-wide"
            color="primary"
            :disabled="locked"
            @click="save(true)"
          >
            Make Port
          </v-btn>
        </div>
      </div>
    </VDefaultsProvider>
  </AppDialog>
</template>

<style scoped>
.port-body :deep(.v-field-label--floating) {
  color: var(--text-secondary);
  opacity: 1;
}
.port-pick {
  position: absolute;
  top: 12px;
  left: 50%;
  transform: translateX(-50%);
  z-index: 10;
}
.port-layout,
.port-fields {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
  align-content: start;
}
.port-layout {
  grid-template-columns: minmax(250px, 4fr) minmax(0, 6fr);
  gap: 16px;
}
.port-wide {
  grid-column: 1/-1;
}
.port-fields > .v-btn {
  height: auto;
  min-height: 36px;
  padding: 4px;
  white-space: normal;
}
@media (max-width: 650px) {
  .port-layout {
    grid-template-columns: 1fr;
  }
}
</style>
