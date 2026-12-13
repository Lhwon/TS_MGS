<!--
  파일명: WallElevation.vue
  설명: 벽면 개구부 및 부착물 정면 편집
  작성자: hwlee
  작성일자: 2026-11-25
-->
<script setup lang="ts">
import { computed, ref, shallowRef, watch } from 'vue'
import type { WallDoor } from '@bem/map3d'
import { snapToStep } from '../lib/transformSnap'

type Point = { x: number; y: number }
type MountedObject = Point & { id: string; name: string; width: number; height: number }

const props = defineProps<{
  name: string
  doors: WallDoor[]
  width: number
  height: number
  focus: string
  snap: number
  disabled: boolean
  mountedObjects: MountedObject[]
  selectedObject: string | null
  pending: string
  mountDimensions?: { x: number; y: number }
  mountKind: 'surface' | 'door' | 'window'
}>()
const emit = defineEmits<{
  focus: [id: string]
  apply: [doors: WallDoor[], focus: string]
  select: [id: string]
  'move-object': [id: string, delta: Point]
  place: [point: { x: number; y: number }, free: boolean]
  'cancel-mount': []
  'drag-over': [event: DragEvent]
  'drop-fixture': [event: DragEvent, point: { x: number; y: number }]
}>()
const board = ref<HTMLElement>()
const handles = ['nw', 'n', 'ne', 'w', 'e', 'sw', 's', 'se'] as const
type Handle = (typeof handles)[number]
let gesture:
  | {
      id: number
      startX: number
      startY: number
      original: WallDoor | MountedObject
      handle?: Handle
    }
  | undefined
const preview = shallowRef<WallDoor>()
const objectPreview = shallowRef<MountedObject>()
const mountCursor = shallowRef<{ x: number; y: number; free: boolean }>()
const invalid = computed(() => {
  const door = preview.value
  return (
    !!door &&
    props.doors.some(
      (other) =>
        other.id !== door.id &&
        door.offset - door.width / 2 < other.offset + other.width / 2 &&
        other.offset - other.width / 2 < door.offset + door.width / 2,
    )
  )
})
const selected = computed(
  () => preview.value ?? props.doors.find((door) => door.id === props.focus),
)
/** 벽면 객체 치수 계산 */
const dimensions = (value: number) => Math.round(value * 10) / 10
/** 편집 중인 벽면 대상 조회 */
const current = (door: WallDoor) => (preview.value?.id === door.id ? preview.value : door)

/** 포인터 조작의 시작 상태 기록 */
const begin = (event: PointerEvent, original: WallDoor | MountedObject, handle?: Handle) => {
  if (props.disabled || props.pending || event.button !== 0 || gesture || !board.value) return
  event.preventDefault()
  board.value.focus({ preventScroll: true })
  if ('x' in original) emit('select', original.id)
  else emit('focus', original.id)
  gesture = { id: event.pointerId, startX: event.clientX, startY: event.clientY, original, handle }
  board.value.setPointerCapture(event.pointerId)
}

/** 벽면 경계에 맞춰 값 제한 */
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))

/** 드래그에 따른 임시 위치 갱신 */
const move = (event: PointerEvent) => {
  const drag = gesture
  if (!drag || event.pointerId !== drag.id || !board.value) return
  if (
    !preview.value &&
    !objectPreview.value &&
    Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) < 3
  )
    return
  const rect = board.value.getBoundingClientRect()
  const dx = ((event.clientX - drag.startX) * props.width) / rect.width
  const dz = ((drag.startY - event.clientY) * props.height) / rect.height
  /** 현재 간격 기준 좌표 정렬 */
  const snap = (value: number) => snapToStep(value, event.altKey ? 1 : props.snap)
  const { original, handle } = drag
  if ('x' in original) {
    const limit = Math.max(0, (props.width - original.width) / 2)
    const halfHeight = Math.min(original.height, props.height) / 2
    objectPreview.value = {
      ...original,
      x: dx === 0 ? original.x : clamp(snap(original.x + dx), -limit, limit),
      y:
        dz === 0 ? original.y : clamp(snap(original.y + dz), halfHeight, props.height - halfHeight),
    }
    return
  }
  const window = original.kind === 'window'
  const canLift = window || !!original.modelId
  const sill = original.sill ?? 0
  const half = props.width / 2
  if (!handle) {
    const limit = half - original.width / 2
    preview.value = {
      ...original,
      offset: dx === 0 ? original.offset : clamp(snap(original.offset + dx), -limit, limit),
      ...(canLift && dz !== 0
        ? { sill: clamp(snap(sill + dz), 0, Math.max(0, props.height - original.height)) }
        : {}),
    }
    return
  }
  let left = original.offset - original.width / 2
  let right = original.offset + original.width / 2
  let bottom = sill
  let top = sill + original.height
  if (handle.includes('w')) left = clamp(snap(left + dx), -half, right - 100)
  if (handle.includes('e')) right = clamp(snap(right + dx), left + 100, half)
  if (handle.includes('n')) top = clamp(snap(top + dz), bottom + 200, props.height)
  if (window && handle.includes('s')) bottom = clamp(snap(bottom + dz), 0, top - 200)
  preview.value = {
    ...original,
    offset: (right + left) / 2,
    width: right - left,
    height: top - bottom,
    ...(window ? { sill: bottom } : {}),
  }
}

/** 포인터 조작 결과 확정 */
const end = (event: PointerEvent) => {
  const drag = gesture
  if (!drag || event.pointerId !== drag.id) return
  if (
    event.type === 'pointerup' &&
    !props.disabled &&
    !props.pending &&
    (preview.value || objectPreview.value)
  ) {
    move(event)
    const { original } = drag
    if ('x' in original && objectPreview.value) {
      const delta = { x: objectPreview.value.x - original.x, y: objectPreview.value.y - original.y }
      if (delta.x || delta.y) emit('move-object', original.id, delta)
    } else if (!('x' in original) && preview.value && !invalid.value) {
      const door = preview.value
      if (
        door.offset !== original.offset ||
        door.width !== original.width ||
        door.height !== original.height ||
        (door.sill ?? 0) !== (original.sill ?? 0)
      )
        emit(
          'apply',
          props.doors.map((item) => (item.id === door.id ? door : item)),
          door.id,
        )
    }
  }
  cancel()
}

/** 진행 중인 드래그와 임시 위치 초기화 */
const cancel = () => {
  const id = gesture?.id
  gesture = undefined
  preview.value = undefined
  objectPreview.value = undefined
  if (id !== undefined && board.value?.hasPointerCapture(id)) board.value.releasePointerCapture(id)
}

/** 드래그와 미확정 벽면 부착을 함께 취소 */
const cancelMount = () => {
  cancel()
  emit('cancel-mount')
}

/** 벽면 부착 기준점 환산 */
const mountPoint = (event: MouseEvent) => {
  const rect = board.value!.getBoundingClientRect()
  return {
    x: clamp(
      ((event.clientX - rect.left) / rect.width - 0.5) * props.width,
      -props.width / 2,
      props.width / 2,
    ),
    y: clamp((1 - (event.clientY - rect.top) / rect.height) * props.height, 0, props.height),
  }
}

/** 부착 위치와 조작 키를 기억하여 확정 직전의 면 배치 표시 */
const movePointer = (event: PointerEvent) => {
  if (props.pending && !props.disabled && board.value)
    mountCursor.value = { ...mountPoint(event), free: event.altKey }
  move(event)
}

// 모델 폭과 높이에 맞춘 벽 정면 부착 범위 표시
const mountRectangle = computed(() => {
  const point = mountCursor.value
  const model = props.mountDimensions
  if (
    !point ||
    !model ||
    !props.pending ||
    props.disabled ||
    model.x > props.width ||
    model.y > props.height
  )
    return
  /** 현재 간격 기준 좌표 정렬 */
  const snap = (value: number) => (point.free ? value : snapToStep(value, props.snap))
  const limit = (props.width - model.x) / 2
  const offset = clamp(snap(point.x), -limit, limit)
  const sill =
    props.mountKind === 'door' ? 0 : clamp(snap(point.y - model.y / 2), 0, props.height - model.y)
  const invalid =
    props.mountKind !== 'surface' &&
    props.doors.some((opening) => Math.abs(opening.offset - offset) < (opening.width + model.x) / 2)
  return {
    invalid,
    style: {
      left: `${((offset - model.x / 2 + props.width / 2) * 100) / props.width}%`,
      bottom: `${(sill * 100) / props.height}%`,
      width: `${(model.x * 100) / props.width}%`,
      height: `${(model.y * 100) / props.height}%`,
    },
  }
})

/** 개구부의 화면 표시 영역 계산 */
const rectangle = (door: WallDoor) => {
  const item = current(door)
  return {
    left: `${((item.offset - item.width / 2 + props.width / 2) * 100) / props.width}%`,
    bottom: `${((item.sill ?? 0) * 100) / props.height}%`,
    width: `${(item.width * 100) / props.width}%`,
    height: `${(item.height * 100) / props.height}%`,
  }
}

/** 벽면 객체 표시 위치 계산 */
const objectPosition = (object: MountedObject) => {
  const item = objectPreview.value?.id === object.id ? objectPreview.value : object
  return {
    left: `${(item.x / props.width + 0.5) * 100}%`,
    bottom: `${(item.y * 100) / props.height}%`,
  }
}

watch(
  () => props.pending,
  (value) => {
    mountCursor.value = undefined
    if (!value) return
    cancel()
    board.value?.focus()
  },
)
</script>

<template>
  <section
    class="wall-elevation"
    data-testid="wall-elevation"
    @keydown.esc.stop="cancelMount"
  >
    <header>
      <strong>{{ name }} · 정면</strong>
      <span>{{ dimensions(width) }} × {{ dimensions(height) }} mm</span>
    </header>
    <div class="board-space">
      <div
        ref="board"
        class="wall-board"
        data-testid="wall-elevation-board"
        :style="{ '--ratio': width / height }"
        :class="{ pending }"
        tabindex="0"
        @click.self="!disabled && pending && emit('place', mountPoint($event), $event.altKey)"
        @dragover="emit('drag-over', $event)"
        @drop="emit('drop-fixture', $event, mountPoint($event))"
        @pointermove="movePointer"
        @pointerleave="mountCursor = undefined"
        @pointerup="end"
        @pointercancel="end"
        @lostpointercapture="end"
      >
        <div
          v-if="mountRectangle"
          class="mounted-preview"
          :class="{ invalid: mountRectangle.invalid }"
          :style="mountRectangle.style"
          data-testid="wall-mount-preview"
          aria-hidden="true"
        />
        <div
          v-for="door in doors"
          :key="door.id"
          class="opening"
          :class="{
            selected: focus === door.id,
            window: door.kind === 'window',
            invalid: preview?.id === door.id && invalid,
          }"
          :style="rectangle(door)"
        >
          <button
            type="button"
            class="opening-body"
            data-testid="wall-opening-move"
            :aria-label="door.kind === 'window' ? '창문 선택 또는 이동' : '문 선택 또는 이동'"
            :aria-pressed="focus === door.id"
            :disabled="disabled"
            @click="emit('focus', door.id)"
            @pointerdown="begin($event, door)"
          >
            {{ door.kind === 'window' ? '창문' : '문' }}{{ door.modelId ? ' · GLB' : '' }}
            <span v-if="door.open">· 열림</span>
          </button>
          <template v-if="focus === door.id && !disabled">
            <span
              v-for="handle in door.kind === 'window' ? handles : handles.slice(0, 5)"
              :key="handle"
              class="handle"
              :class="handle"
              :data-testid="`wall-opening-resize-${handle}`"
              aria-hidden="true"
              @pointerdown.stop="begin($event, door, handle)"
            />
          </template>
        </div>
        <button
          v-for="item in mountedObjects"
          :key="item.id"
          type="button"
          class="mounted-object"
          data-testid="wall-mounted-object"
          :style="objectPosition(item)"
          :title="item.name"
          :aria-label="item.name"
          :aria-pressed="selectedObject === item.id"
          :disabled="disabled"
          @click.stop="emit('select', item.id)"
          @pointerdown="begin($event, item)"
        >
          {{ item.name }}
        </button>
      </div>
    </div>
    <footer
      :class="{ warning: invalid }"
      aria-live="polite"
    >
      <template v-if="invalid">같은 벽에서 문과 창문의 가로 위치가 겹칩니다.</template>
      <template v-else-if="mountRectangle?.invalid">
        기존 개구부와 겹치지 않는 위치를 선택하세요.
      </template>
      <template v-else-if="pending">
        {{ pending }} · 벽에 놓을 위치를 클릭하세요. Alt 자유 배치 · Esc 취소
      </template>
      <template v-else-if="selected">
        {{ dimensions(selected.width) }} × {{ dimensions(selected.height) }} mm
        <span v-if="selected.kind === 'window' || selected.modelId">
          · 하단 {{ dimensions(selected.sill ?? 0) }} mm
        </span>
      </template>
      <template v-else-if="mountedObjects.length">
        부착 객체를 끌어 위치를 옮기세요. Alt를 누르면 스냅 없이 이동합니다.
      </template>
      <template v-else>
        문이나 창문을 추가한 뒤 본체를 끌어 이동하고 손잡이를 끌어 크기를 조절하세요.
      </template>
    </footer>
  </section>
</template>

<style scoped>
/** 부착 모델의 벽 정면 외곽과 배치 불가 상태 표시 */
.mounted-preview {
  position: absolute;
  z-index: 3;
  pointer-events: none;
  border: 1px solid #009f8c;
  background: #00bd9e48;
}
.mounted-preview.invalid {
  border-color: var(--app-danger);
  background: #ec555649;
}
.wall-elevation {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-height: 0;
  padding: 16px;
  gap: 12px;
  background: var(--surface);
}
header {
  display: flex;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
}
header span,
footer {
  color: var(--text-secondary);
  font-size: 12px;
}
.board-space {
  flex: 1;
  min-height: 160px;
  display: grid;
  place-items: center;
  container-type: size;
}
.wall-board {
  position: relative;
  width: min(96cqw, calc(94cqh * var(--ratio)));
  aspect-ratio: var(--ratio);
  background: var(--surface-muted);
  box-shadow:
    0 0 0 1px var(--border),
    0 3px 0 var(--text-secondary);
  touch-action: none;
  user-select: none;
}
.wall-board.pending {
  cursor: crosshair;
}
.mounted-object {
  position: absolute;
  transform: translate(-50%, 50%);
  border-radius: 4px;
  padding: 2px 5px;
  font-size: 11px;
  background: var(--surface);
  color: var(--text);
  cursor: move;
}
.mounted-object[aria-pressed='true'] {
  z-index: 2;
  outline: 2px solid var(--accent);
}
.opening {
  position: absolute;
  border: 1px solid var(--text-secondary);
  background: var(--surface);
}
.opening.window {
  background: color-mix(in srgb, var(--accent) 13%, var(--surface));
}
.opening.selected {
  z-index: 1;
  outline: 2px solid var(--accent);
}
.opening.invalid {
  outline-color: #d05252;
}
.opening-body {
  width: 100%;
  height: 100%;
  border: 0;
  cursor: move;
  overflow: hidden;
  color: var(--text);
  font-size: 12px;
}
.handle {
  position: absolute;
  width: 12px;
  height: 12px;
  border-radius: 3px;
  background: var(--accent);
  border: 1px solid var(--surface);
}
.nw,
.n,
.ne {
  top: -6px;
}
.sw,
.s,
.se {
  bottom: -6px;
}
.nw,
.w,
.sw {
  left: -6px;
}
.ne,
.e,
.se {
  right: -6px;
}
.n,
.s {
  left: calc(50% - 6px);
  cursor: ns-resize;
}
.w,
.e {
  top: calc(50% - 6px);
  cursor: ew-resize;
}
.nw,
.se {
  cursor: nwse-resize;
}
.ne,
.sw {
  cursor: nesw-resize;
}
.warning {
  color: #d05252;
}
</style>
