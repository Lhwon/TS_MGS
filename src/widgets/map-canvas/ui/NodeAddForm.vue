<!--
/**
  파일명: NodeAddForm.vue
  설명: 지도에서 좌표를 지정하며 연결과 노드 속성을 함께 편집하는 추가 창
  작성자: 이희원
  작성일자: 2026-12-16
*/
-->
<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useEditor } from '@/features/map-editor/model/editor.ts'
import { directions, drivingTypes, masks } from '@/features/map-editor/config/nodeFields.ts'
import type { MapDrafts } from '../model/useMapDrafts.ts'

const props = defineProps<{ drafts: MapDrafts }>()

const editor = useEditor()
const {
  draft,
  addError,
  draftCurve,
  draftPoint,
  draftId,
  hasCoordinates,
  distance,
  isCurve,
  endpoint,
  toggleOffset,
  draftKey,
  add,
} = props.drafts

const form = ref<HTMLFormElement>()
const axes = [
  { key: 'x', label: 'X', pick: 'pickX' },
  { key: 'y', label: 'Y', pick: 'pickY' },
] as const
// 기존 편집 화면과 같은 비트 순서로 예약 영역까지 표시
const groups = masks.map((group) => ({
  ...group,
  slots: Array.from({ length: 8 }, (_, index) =>
    group.flags.find((flag) => flag.mask === 1 << index),
  ),
}))

const units = computed(() => editor.document.units)
const connections = computed(() => [
  { title: '없음', value: null },
  ...editor.document.nodes
    .filter((node) => !node.curve)
    .map((node) => ({ title: String(node.id), value: node.id })),
])
const types = computed(() =>
  drivingTypes.filter(
    ({ value }) => value !== 0 && (units.value === 'mm' || ![2, 3].includes(value)),
  ),
)
const dimensions = computed(
  () =>
    [
      { key: 'radius', label: 'Radius', unit: units.value, max: 100000000 },
      { key: 'angle', label: 'Degree', unit: '°', max: 359 },
      { key: 'divide', label: 'Divide Degree', unit: '°', max: draft.angle },
    ] as const,
)

/** 좌표와 커브 입력란의 빈 값과 실제 0 구분 */
const numericValue = (value: string | null) => (value ? Number(value) : null)

onMounted(() => {
  form.value
    ?.querySelector<HTMLInputElement>(isCurve.value ? 'input[name="radius"]' : 'input[name="x"]')
    ?.select()
})
</script>

<template>
  <Teleport to=".v-application">
    <form
      ref="form"
      class="mgs-node-form position-fixed d-flex flex-column rounded-lg"
      aria-label="Node Add"
      data-draggable-popup
      @submit.prevent="add"
      @keydown.stop="draftKey"
    >
      <header class="popup-drag-handle d-flex align-center px-3 py-1 ga-2">
        <strong class="text-body-2 font-weight-bold">Node Add</strong>
        <v-spacer />
        <v-btn
          type="button"
          icon="mgs:close"
          aria-label="Close"
          size="small"
          variant="text"
          @click="draft.open = false"
        />
      </header>
      <v-divider />
      <div class="pa-3 overflow-y-auto">
        <div class="node-options">
          <div>
            Node ID
            <v-text-field
              :model-value="draftId"
              readonly
              aria-label="Node ID"
              density="compact"
              hide-details
            />
          </div>
          <div>
            Connected Node ID
            <v-select
              v-model="draft.connection"
              :items="connections"
              aria-label="Connected Node ID"
              data-testid="add-connection"
              density="compact"
              hide-details
            />
            <v-checkbox
              v-model="draft.virtual"
              label="Virtual Node"
              density="compact"
              color="primary"
              hide-details
            />
          </div>
          <div>
            (D) Direction Num.
            <v-select
              v-model="draft.direction"
              :items="directions"
              aria-label="Direction Num."
              density="compact"
              hide-details
            />
          </div>
          <div>
            Driving Type
            <v-select
              v-model="draft.drivingType"
              :items="types"
              aria-label="Driving Type"
              data-testid="add-driving"
              :disabled="draft.connection === null || (!hasCoordinates && !isCurve)"
              density="compact"
              hide-details
            />
          </div>
        </div>
        <v-divider class="my-3" />
        <div class="node-coordinates">
          <template
            v-for="axis in axes"
            :key="axis.key"
          >
            <v-btn
              type="button"
              variant="tonal"
              size="small"
              :active="draft[axis.pick]"
              :color="draft[axis.pick] ? 'primary' : undefined"
              @click="draft[axis.pick] = !draft[axis.pick]"
            >
              ({{ axis.label }}) Map Click
            </v-btn>
            <span>{{ axis.label }}</span>
            <v-text-field
              type="number"
              :name="axis.key"
              :aria-label="`${axis.label} ( ${units} )`"
              :data-testid="`add-${axis.key}`"
              :model-value="isCurve ? endpoint[axis.key] : draft[axis.key]"
              :readonly="isCurve"
              required
              density="compact"
              hide-details
              @update:model-value="draft[axis.key] = numericValue($event)"
            />
            <span>{{ units }}</span>
          </template>
          <v-btn
            class="offset"
            variant="tonal"
            type="button"
            size="small"
            :active="draft.offset"
            :disabled="draft.connection === null || isCurve || !hasCoordinates"
            @click="toggleOffset"
          >
            Offset
          </v-btn>
          <span class="dimension">Distance</span>
          <v-text-field
            aria-label="Distance"
            :model-value="distance"
            readonly
            :disabled="distance < 0"
            density="compact"
            hide-details
          />
          <span>{{ units }}</span>
          <template
            v-for="field in dimensions"
            :key="field.key"
          >
            <template v-if="field.key !== 'divide' || isCurve">
              <span class="dimension">{{ field.label }}</span>
              <v-text-field
                :name="field.key"
                type="number"
                :aria-label="field.label"
                :data-testid="`add-curve-${field.key}`"
                :model-value="isCurve ? draft[field.key] : -1"
                :disabled="!isCurve"
                required
                min="1"
                :max="field.max"
                density="compact"
                hide-details
                @update:model-value="draft[field.key] = numericValue($event)"
              />
              <span>{{ field.unit }}</span>
            </template>
          </template>
        </div>
        <small v-if="draft.offset && hasCoordinates">
          적용 좌표 X {{ draftPoint.x }}, Y {{ draftPoint.y }} {{ units }}
        </small>
        <small v-if="draftCurve">커브 가상 노드 {{ draftCurve.points.length - 2 }}개</small>
        <small
          v-else-if="isCurve"
          class="text-error"
        >
          연결 노드, 반경, 각도와 끝점을 확인하세요.
        </small>
        <v-divider class="my-3" />
        <div
          v-for="group in groups"
          :key="group.key"
          class="node-flags mb-1"
          role="group"
          :aria-label="group.label"
        >
          <span>{{ group.label }}</span>
          <v-btn
            v-for="(flag, index) in group.slots"
            :key="index"
            type="button"
            size="x-small"
            :disabled="!flag"
            :aria-pressed="!!(flag && draft[group.key] & flag.mask)"
            :variant="flag && draft[group.key] & flag.mask ? 'flat' : 'tonal'"
            :color="flag && draft[group.key] & flag.mask ? 'primary' : undefined"
            @click="flag && (draft[group.key] ^= flag.mask)"
          >
            {{ flag?.label ?? 'Reserve' }}
          </v-btn>
        </div>
      </div>
      <div class="px-3 pb-3 flex-shrink-0">
        <p
          v-if="addError"
          role="alert"
          class="text-error mb-2"
        >
          {{ addError }}
        </p>
        <v-btn
          type="submit"
          class="w-100"
          color="primary"
          variant="flat"
          data-testid="confirm-add"
          :disabled="!hasCoordinates || (isCurve && !draftCurve)"
        >
          Add
        </v-btn>
      </div>
    </form>
  </Teleport>
</template>
<style scoped lang="scss">
.mgs-node-form {
  z-index: 30;
  inset-block: 8px;
  margin-block: auto;
  height: fit-content;
  right: 8px;
  width: min(366px, calc(100% - 16px));
  max-height: calc(100% - 16px);
  background: var(--surface);
  color: var(--text);
  border: 1px solid var(--app-border);
  box-shadow: var(--shadow);
  font-size: 12px;
}
.node-options,
.node-coordinates,
.node-flags {
  display: grid;
  gap: 4px 8px;
}
.node-options {
  grid-template-columns: repeat(2, minmax(0, 1fr));
  :deep(.v-input) {
    margin-top: 3px;
  }
}
.node-coordinates {
  grid-template-columns: auto auto minmax(0, 1fr) auto auto;
  align-items: center;
  :deep(input) {
    text-align: right;
  }
  .offset {
    grid-area: 1 / 5 / 3 / 6;
    height: 100%;
  }
  .dimension {
    grid-column: 1 / 3;
    text-align: right;
  }
}
.node-flags {
  align-items: center;
  grid-template-columns: 58px repeat(4, minmax(0, 1fr));
  gap: 4px;
  span {
    grid-row: span 2;
  }
  .v-btn {
    min-width: 0;
    padding: 0;
    font-size: 11px;
  }
}
</style>
