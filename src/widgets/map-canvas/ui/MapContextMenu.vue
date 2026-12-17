<!--
  파일명: MapContextMenu.vue
  설명: 원본 MGS의 대상별 지도 메뉴와 공통 마우스 및 키보드 조작
  작성자: 이희원
  작성일자: 2026-12-16
-->
<script setup lang="ts">
import { computed, nextTick, ref, shallowRef, watch } from 'vue'
import { useEditor } from '@/features/map-editor/model/editor.ts'
import type { MapContextMenu } from '../model/useMapContextMenu.ts'
import type { MapPicking } from '../model/useMapPicking.ts'
import type { useVehiclePreview } from '../model/useVehiclePreview.ts'

interface Entry {
  label: string
  key?: string
  disabled?: boolean
  separator?: boolean
  testId?: string
  children?: Entry[]
  run?: () => void
}

const props = defineProps<{
  context: MapContextMenu
  picking: MapPicking
  vehicles: ReturnType<typeof useVehiclePreview>
}>()

const editor = useEditor()
const {
  menu,
  portMenu,
  shapeMenu,
  menuElement,
  canAdd,
  canFit,
  insertTarget,
  chooseNode,
  closeMenu,
  menuAction,
  portAction,
  shapeAction,
} = props.context
const { nodesById, routes, repeatRoutes, hasIncoming } = props.picking
const {
  vehicleName,
  vehicleConfig,
  vehicleDegrees,
  vehicleCount,
  placeVehicle,
  placeSelected,
  clearVehicles,
} = props.vehicles
const submenu = ref<HTMLElement>()
const expanded = shallowRef<Entry>()
const target = computed(() => menu.value ?? portMenu.value ?? shapeMenu.value)

// 원본의 헤더 유형과 실제 우클릭 대상 정보
const title = computed(() => {
  const port = portMenu.value
  if (port) {
    if (port.groupId !== null) return 'Port Group ID : ' + port.groupId
    if (port.id !== null) {
      const item = editor.visibleDocument.ports.find((item) => item.id === port.id)
      return `Port ID : ${port.id} / Caption : ${item?.name ?? ''}`
    }
    return port.nodeId === null ? 'Port' : `Node[id=${port.nodeId}] is selected.`
  }
  if (shapeMenu.value) {
    const shape = editor.visibleDocument.shapes?.find((item) => item.id === shapeMenu.value?.id)
    return shape ? `Figure[id=${shape.id} / desc=${shape.description ?? ''}]` : 'Figure'
  }
  if (menu.value && menu.value.candidates.length > 1) return '겹친 노드 선택'
  return menu.value?.id == null ? 'You can add a node.' : `Node[${menu.value.id}] is selected.`
})

// 화면과 단축키가 같은 명령과 실행 조건을 사용하도록 대상별 항목 구성
const entries = computed<Entry[]>(() => {
  const locked = !!editor.editBlockReason
  const port = portMenu.value
  if (port) {
    const noNode = port.nodeId === null
    const noPort = port.id === null
    const noGroup = port.groupId === null
    return [
      { key: 'A', label: 'Add', disabled: locked || noNode, run: () => portAction('add') },
      { key: 'E', label: 'Edit', disabled: noPort, run: () => portAction('edit') },
      { key: 'D', label: 'Delete', disabled: locked || noPort, run: () => portAction('delete') },
      {
        key: 'R',
        label: 'Sort',
        disabled: locked || noPort,
        children: [
          { key: 'F', label: 'Bring to Front', run: () => portAction('front') },
          { key: 'B', label: 'Send to Back', run: () => portAction('back') },
          { label: 'Bring Forward', run: () => portAction('forward') },
          { label: 'Send Backward', run: () => portAction('backward') },
        ],
      },
      { key: 'S', label: 'Add Schedule', disabled: noPort, run: () => portAction('schedule') },
      {
        key: 'G',
        label: 'Add Port Group',
        disabled: locked || noNode,
        run: () => portAction('addGroup'),
      },
      { key: 'T', label: 'Edit Port Group', disabled: noGroup, run: () => portAction('editGroup') },
      {
        key: 'U',
        label: 'Delete Port Group',
        disabled: locked || noGroup,
        run: () => portAction('deleteGroup'),
      },
    ]
  }
  if (shapeMenu.value) {
    const missing = shapeMenu.value.id === null
    return [
      { key: 'E', label: 'Edit', disabled: missing, run: () => shapeAction('edit') },
      { key: 'M', label: 'Move', disabled: locked || missing, run: () => shapeAction('move') },
      { key: 'D', label: 'Delete', disabled: locked || missing, run: () => shapeAction('delete') },
    ]
  }
  const current = menu.value
  if (!current) return []
  const { id, connection, candidates } = current
  if (editor.vehiclePreviewMode) {
    const canPlace = editor.document.units === 'mm'
    return [
      { label: vehicleName.value || 'VHL Name', run: () => vehicleConfig.value?.click() },
      { key: 'A', label: 'Add', disabled: !canPlace || id === null, run: () => placeVehicle(id) },
      {
        key: 'S',
        label: 'Add to Selected Node',
        disabled: !canPlace || !editor.selectedNodeIds.length,
        run: () => placeSelected(editor.selectedNodeIds),
      },
      {
        key: 'D',
        label: 'Use Degree',
        disabled: !canPlace || id === null,
        children: vehicleDegrees.map((degree, index) => ({
          key: String(index + 1),
          label: degree + '°',
          run: () => placeVehicle(id, degree),
        })),
      },
      { key: 'C', label: 'Clear', disabled: !vehicleCount.value, run: clearVehicles },
    ]
  }
  if (candidates.length > 1)
    return candidates.map((candidate) => {
      const node = nodesById.value.get(candidate)
      return {
        label: `N${candidate} · ${node?.name} (${node?.x}, ${node?.y})`,
        run: () => chooseNode(candidate),
      }
    })

  const node = id === null ? undefined : nodesById.value.get(id)
  const editable = node && !node.curve
  return [
    {
      key: 'A',
      label: 'Add (Node)',
      disabled: !canAdd.value,
      testId: 'context-add',
      run: () => menuAction('add'),
    },
    {
      key: 'E',
      label: 'Edit (Node)',
      separator: true,
      disabled: !editable,
      run: () => menuAction('edit'),
    },
    {
      key: 'Q',
      label: 'Edit (Path)',
      disabled: !node || !routes.value.some(({ from, to }) => from.id === id || to.id === id),
      run: () => menuAction('path'),
    },
    {
      key: 'S',
      label: 'Setting (Connected Path)',
      disabled: id === null || !hasIncoming(id),
      run: () => menuAction('pathSetting'),
    },
    {
      key: 'D',
      label: 'Delete',
      separator: true,
      disabled: locked || !editable,
      run: () => menuAction('delete'),
    },
    {
      key: 'R',
      label: 'Repeat Insert',
      separator: true,
      disabled: locked || !editable || !repeatRoutes(id).length,
      run: () => menuAction('repeat'),
    },
    {
      key: 'I',
      label: 'Insert (1)',
      disabled: locked || !!node?.curve || !insertTarget.value,
      run: () => menuAction('insert'),
    },
    {
      key: 'F',
      label: 'Fit and Connect',
      separator: true,
      disabled: !canFit.value,
      children: [
        { key: 'C', label: 'Current Node Fit to Target', run: () => menuAction('fitCurrent') },
        { key: 'T', label: 'Target Node Fit to Current', run: () => menuAction('fitTarget') },
      ],
    },
    {
      key: 'C',
      label: 'Connect',
      separator: true,
      disabled:
        locked ||
        !editable ||
        connection === null ||
        id === connection ||
        current.distance >= current.connectDistance,
      run: () => menuAction('connect'),
    },
  ]
})

/** 원본 액세스 키와 명령 이름을 한 줄로 표시 */
const caption = (item: Entry) => (item.key ? `[${item.key}] ${item.label}` : item.label)

/**
 * 화면 가장자리에서 열리는 하위 메뉴 위치 보정
 * @param item 포인터 또는 단축키로 지정한 상위 항목
 * @param button 메뉴 위치를 결정할 기준 버튼
 */
const expand = async (item: Entry, button: EventTarget | null) => {
  expanded.value = item.children && !item.disabled ? item : undefined
  if (!expanded.value || !(button instanceof HTMLElement)) return
  await nextTick()
  const child = submenu.value
  if (!child) return
  const rect = button.getBoundingClientRect()
  const left =
    rect.right + child.offsetWidth <= window.innerWidth ? rect.right : rect.left - child.offsetWidth
  child.style.left = Math.max(0, left) + 'px'
  child.style.top = Math.max(0, Math.min(rect.top, window.innerHeight - child.offsetHeight)) + 'px'
}

/** 하위 메뉴 선택과 일반 항목의 명령 실행 분리 */
const activate = (item: Entry, event: MouseEvent) => {
  if (item.disabled) return
  if (item.children) void expand(item, event.currentTarget)
  else item.run?.()
}

/** 현재 메뉴의 활성 항목에만 원본 단축키를 전달하고 상하 이동 지원 */
const menuKey = (event: KeyboardEvent) => {
  if (event.altKey || event.ctrlKey || event.metaKey || event.isComposing) return
  const key = event.key
  if (key === 'Escape' || key === 'ArrowLeft') {
    event.preventDefault()
    if (expanded.value) {
      expanded.value = undefined
      menuElement.value?.focus()
    } else if (key === 'Escape') closeMenu()
    return
  }
  const current = expanded.value ? submenu.value : menuElement.value
  if (!current) return
  const buttons = Array.from(current.querySelectorAll<HTMLButtonElement>(':scope > button:enabled'))
  if (!buttons.length) return
  const index = buttons.findIndex((button) => button === document.activeElement)
  if (key === 'ArrowDown' || key === 'ArrowUp') {
    event.preventDefault()
    const next = key === 'ArrowDown' ? index + 1 : index <= 0 ? buttons.length - 1 : index - 1
    buttons[next % buttons.length]?.focus()
    return
  }
  if (key === 'ArrowRight' && buttons[index]?.hasAttribute('aria-haspopup')) {
    event.preventDefault()
    buttons[index].click()
    return
  }
  if (key.length !== 1 || key === ' ') return
  event.preventDefault()
  if (!event.repeat) buttons.find((button) => button.dataset.key === key.toUpperCase())?.click()
}

// 대상이나 실행 조건이 바뀌면 이전 대상의 하위 명령 해제
watch(entries, () => {
  expanded.value = undefined
})
</script>

<template>
  <div
    v-if="target"
    ref="menuElement"
    class="mgs-context-menu position-absolute pa-1"
    role="menu"
    tabindex="-1"
    :style="{ left: `${target.left}px`, top: `${target.top}px` }"
    @keydown.stop="menuKey"
    @pointerdown.stop
    @scroll.self="expanded = undefined"
  >
    <template v-if="!editor.vehiclePreviewMode">
      <strong class="d-block pa-2">{{ title }}</strong>
      <v-divider class="my-1" />
    </template>
    <template
      v-for="item in entries"
      :key="item.label"
    >
      <v-divider
        v-if="item.separator"
        class="my-1"
      />
      <v-btn
        type="button"
        role="menuitem"
        variant="text"
        size="small"
        :data-testid="item.testId"
        :data-key="item.key"
        :disabled="item.disabled"
        :aria-haspopup="item.children ? 'menu' : undefined"
        :aria-expanded="item.children ? expanded === item : undefined"
        @pointerenter="expand(item, $event.currentTarget)"
        @click="activate(item, $event)"
      >
        {{ caption(item) }}
      </v-btn>
    </template>
    <div
      v-if="expanded"
      ref="submenu"
      class="mgs-context-menu position-fixed pa-1"
      role="group"
      :aria-label="expanded.label"
    >
      <v-btn
        v-for="item in expanded.children"
        :key="item.label"
        type="button"
        role="menuitem"
        variant="text"
        size="small"
        :data-key="item.key"
        @click="activate(item, $event)"
      >
        {{ caption(item) }}
      </v-btn>
    </div>
  </div>
</template>

<style scoped lang="scss">
.mgs-context-menu {
  z-index: 30;
  width: min(244px, 100%);
  max-height: 100%;
  overflow: auto;
  background: var(--surface);
  color: var(--text);
  border: 1px solid var(--app-border);
  box-shadow: var(--shadow);
  border-radius: 8px;
  font:
    12px 'Pretendard',
    sans-serif;
  overflow-wrap: anywhere;
  &:focus-visible {
    outline-offset: 0;
  }
  .v-btn {
    display: flex;
    justify-content: flex-start;
    padding-inline: var(--space-2);
    width: 100%;
    font-size: 12px;
    text-transform: none;
  }
  .v-btn[aria-expanded='true'] {
    background: rgba(var(--v-theme-primary), 0.12);
  }
  .v-btn[aria-haspopup]::after {
    content: '';
    position: absolute;
    inset: auto 12px auto auto;
    width: 6px;
    height: 6px;
    border: solid currentColor;
    border-width: 1px 1px 0 0;
    transform: rotate(45deg);
    opacity: 1;
  }
  :deep(.v-btn__content) {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
  }
}
</style>
