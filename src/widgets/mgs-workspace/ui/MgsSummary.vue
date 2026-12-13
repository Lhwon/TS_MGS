<!--
/**
  파일명: MgsSummary.vue
  설명: 원본 Summary의 미니맵과 프로젝트 정보 및 노드와 포트 검색 화면
  작성자: 이희원
  작성일자: 2026-11-18
 */
-->
<script setup lang="ts">
import { userMessage } from '@/shared/lib/feedback.ts'
import ToolButton from '@/shared/ui/ToolButton.vue'
import {
  mdiEyeOutline,
  mdiEyeOffOutline,
  mdiFilterVariant,
  mdiVectorPolyline,
  mdiShapeOutline,
  mdiVectorPolygon,
} from '@mdi/js'
import type { AreaData } from '@/entities/map/model/areas.ts'
import type { Layers } from '@/entities/map/model/view.ts'
import { computed, ref, watch } from 'vue'
import { mapObjectColor } from '@/entities/map/lib/createMapLabels.ts'
import { useEditor } from '@/features/map-editor/model/editor.ts'
import { downloadJson } from '@/shared/lib/files/fileDialogs.ts'

interface ExplorerRow {
  key: number | string
  label: string
  ids: number[]
  area?: AreaData[keyof AreaData][number]
}

const props = defineProps<{ activity?: string; layers: Layers }>()
const emit = defineEmits<{ focus: [id: number]; layer: [key: keyof Layers, visible: boolean] }>()
const editor = useEditor()
const miniatureSvg = ref<SVGSVGElement>()
const findBy = ref<'id' | 'realId' | 'uid' | 'port'>('realId')
const findId = ref(1)
const portId = ref('')
const bay = ref<number>()
const selectedBay = ref<number>()
const pendingBays = ref<number[]>([])
const savingBays = ref(false)
// 노드 검색 시 사용할 원본 식별자 종류
const nodeSearchTypes = [
  { value: 'id', title: 'Node ID' },
  { value: 'realId', title: 'Real ID' },
  { value: 'uid', title: 'UID' },
] as const

const showInfo = computed(() => props.activity === 'Project')
const showBay = ref(false)
const showOverview = ref(true)
const group = ref('')
const filter = ref('')
const selected = computed(() => new Set(editor.selectedNodeIds))
const groups = computed(() => {
  const { nodes, edges, ports, shapes, areas } = editor.document
  return [
    { name: 'Node', icon: 'mgs:node', layer: 'nodes', length: nodes.length },
    { name: 'Path', icon: mdiVectorPolyline, layer: 'edges', length: edges.length },
    { name: 'Port', icon: 'mgs:port', layer: 'ports', length: ports.length },
    { name: 'Shape', icon: mdiShapeOutline, length: shapes?.length ?? 0 },
    { name: 'Bay', icon: mdiVectorPolygon, length: areas?.bays.length ?? 0 },
    { name: 'Zone', icon: mdiVectorPolygon, length: areas?.zones.length ?? 0 },
    { name: 'Bay Group', icon: 'mgs:layers', length: areas?.groups.length ?? 0 },
    { name: 'Bay Offset', icon: 'mgs:layers', length: areas?.offsets.length ?? 0 },
    { name: 'Port Limit', icon: 'mgs:port', length: areas?.limits.length ?? 0 },
  ] as const satisfies readonly {
    name: string
    layer?: keyof Layers
    icon: string
    length: number
  }[]
})

// 원본 배열 참조를 편집기에 전달하기 위한 영역 분류
const categories: Record<string, keyof AreaData> = {
  Bay: 'bays',
  Zone: 'zones',
  'Bay Group': 'groups',
  'Bay Offset': 'offsets',
  'Port Limit': 'limits',
}

// 펼친 분류만 검색 목록으로 변환하여 대량 노드의 DOM 생성 방지
const rows = computed<ExplorerRow[]>(() => {
  const { nodes, edges, ports, shapes, areas } = editor.document
  const name = group.value
  const term = filter.value.trim().toLowerCase()
  /** 현재 탐색 대상 목록 구성 */
  const entries = () => {
    switch (name) {
      case 'Node':
        return nodes.map((n) => ({ label: n.id + ' · ' + n.name, ids: [n.id], key: n.id }))
      case 'Path':
        return edges.map((e) => ({
          label: e.from + ' → ' + e.to + ' · ' + e.id,
          ids: [e.from, e.to],
          key: e.id,
        }))
      case 'Port':
        return ports.map((p) => ({ label: p.id + ' · ' + p.name, ids: [p.nodeId], key: p.id }))
      case 'Shape':
        return shapes?.map((p) => ({ label: p.id + ' · ' + p.text, ids: [], key: p.id })) ?? []
      default:
        return (
          areas?.[categories[name]]?.map((a, i) => ({
            label: i + 1 + ' · ' + a.name,
            ids: [],
            key: i,
            area: a,
          })) ?? []
        )
    }
  }
  return entries().filter((row) => !term || row.label.toLowerCase().includes(term))
})

// 현재 프로젝트의 주요 정보와 검색 선택 항목
const projectInformation = computed(() => [
  { label: 'Project Name', value: editor.activeProject?.project ?? editor.document.name },
  { label: 'AGV Type', value: editor.activeProject?.agv ?? '—' },
  { label: 'ACS Name', value: editor.activeProject?.rcs ?? '—' },
  { label: 'Map Name', value: editor.sourceName },
  { label: 'Map Version', value: editor.document.legacy?.version ?? 25 },
])

const portOptions = computed(() =>
  editor.document.ports
    .map((port) => port.id)
    .filter((id) => id.toLowerCase().includes(portId.value.toLowerCase())),
)
const bayOptions = computed(() => editor.availableBays.filter((value) => value > 0))

const bounds = computed(() => {
  const nodes = editor.document.nodes
  const minX = nodes.length ? Math.min(...nodes.map((node) => node.x)) : 0
  const minY = nodes.length ? Math.min(...nodes.map((node) => node.y)) : 0
  const width = Math.max(1000, ...nodes.map((node) => node.x - minX))
  const height = Math.max(1000, ...nodes.map((node) => node.y - minY))
  const scale = 230 / Math.max(width, height)
  return { minX, minY, width, height, scale }
})
const viewTransform = computed(() => {
  const { width, height, scale } = bounds.value
  return (
    'rotate(' +
    editor.viewTurns * 90 +
    ' 130 135) translate(' +
    (120 - (width * scale) / 2) +
    ' ' +
    ((height * scale) / 2 - 115) +
    ')'
  )
})
// 대규모 맵에서 포트마다 SVG 요소를 만들지 않도록 색상별 경로 병합
const portPaths = computed(() => {
  const { minX, minY, scale } = bounds.value
  const paths = new Map<string, string>()
  for (const port of editor.document.ports) {
    const color =
      '#' +
      mapObjectColor(port.strokeColor ?? 0, editor.theme)
        .toString(16)
        .padStart(6, '0')
    const rect =
      'M' + (8 + (port.x - minX) * scale) + ',' + (248 - (port.y - minY) * scale) + 'h4v4h-4Z'
    paths.set(color, (paths.get(color) ?? '') + rect)
  }
  return Array.from(paths, ([color, d]) => ({ color, d }))
})
const nodesById = computed(() => new Map(editor.document.nodes.map((node) => [node.id, node])))
const miniature = computed(() =>
  editor.document.edges
    .map((edge) => {
      const from = nodesById.value.get(edge.from)
      const to = nodesById.value.get(edge.to)
      if (!from || !to) return ''
      const b = bounds.value
      return `M${10 + (from.x - b.minX) * b.scale},${250 - (from.y - b.minY) * b.scale}L${10 + (to.x - b.minX) * b.scale},${250 - (to.y - b.minY) * b.scale}`
    })
    .join(''),
)

/** 분류 전환 시 이전 목록의 검색 조건 초기화 */
const toggleGroup = (name: string) => {
  group.value = group.value === name ? '' : name
  filter.value = ''
}

/** 탐색 목록의 선택을 기존 편집기와 캔버스에 동기화 */
const choose = (row: ExplorerRow) => {
  const { ids, key } = row
  if (row.area) {
    const category = categories[group.value]
    editor.openAreaEditor(category, row.area)
    return
  }
  if (group.value === 'Path') {
    if (editor.selectEdge(String(key))) emit('focus', ids[0])
    return
  }
  if (group.value === 'Shape') {
    editor.clearSelection()
    editor.objectEditorTarget = { id: String(key) }
    editor.objectEditor = 'shapes'
  } else if (ids.length) {
    editor.clearSelection()
    if (group.value === 'Port') editor.selectedPortId = String(key)
    else if (ids.length === 1) editor.selectedId = ids[0]
    else editor.selectedIds = ids
    emit('focus', ids[0])
  }
}

/** 선택한 Bay 번호를 중복 없이 적용 후보 목록에 추가 */
const addBay = () => {
  if (bay.value === undefined || pendingBays.value.includes(bay.value)) return
  pendingBays.value = [...pendingBays.value, bay.value].sort((a, b) => a - b)
}

/** 선택한 Bay 번호를 적용 후보 목록에서 제외 */
const removeBay = () => {
  pendingBays.value = pendingBays.value.filter((id) => id !== selectedBay.value)
  selectedBay.value = undefined
}

/** 프로젝트의 Bay 설정 키를 갱신하거나 웹에 호환되는 설정 파일을 내보내기 */
const saveBays = async () => {
  savingBays.value = true
  try {
    if (editor.projectToken && window.desktop?.saveProjectBayFilter) {
      await window.desktop.saveProjectBayFilter(editor.projectToken, [...pendingBays.value])
      editor.message = '프로젝트에 Bay 목록을 저장했습니다.'
    } else {
      const list = pendingBays.value.map((id) => `${id};`).join('')
      downloadJson(`[Bay]\r\nbay_to_use=${list}\r\n`, 'bay-filter.ini')
      editor.message = 'Bay 필터 파일 다운로드를 요청했습니다.'
    }
  } catch (cause) {
    editor.message = userMessage(
      cause,
      '프로젝트 정보를 처리할 수 없습니다. 파일과 접근 권한을 확인해 주세요.',
    )
  } finally {
    savingBays.value = false
  }
}

/**
 * 검색한 객체의 노드를 선택하고 지도 중심으로 이동하는 검색 결과 적용
 * @param id 검색한 노드 식별자
 */
const focus = (id: number | undefined) => {
  if (id === undefined) {
    editor.message = '검색 결과가 없습니다. ID와 검색 조건을 확인해 주세요.'
    return
  }
  editor.clearSelection()
  editor.selectedId = id
  emit('focus', id)
}

/**
 * 원본 식별자 종류에 따라 노드를 조회하는 노드 검색
 */
const findNode = () =>
  focus(
    editor.document.nodes.find(
      (node) => node[findBy.value === 'port' ? 'id' : findBy.value] === Number(findId.value),
    )?.id,
  )

/**
 * 입력한 포트 식별자의 연결 노드로 이동하는 포트 검색
 */
const findPort = () => {
  const port = editor.document.ports.find((item) => item.id === portId.value)
  if (!port) return focus(undefined)
  editor.clearSelection()
  editor.selectedPortId = port.id
  emit('focus', port.nodeId)
}

/**
 * 미니맵에서 클릭한 지점과 가장 가까운 노드를 찾는 전체 지도 탐색
 * @param event 미니맵 클릭 좌표
 */
const overview = (event: MouseEvent) => {
  const svg = event.currentTarget as SVGSVGElement
  const transform = svg.querySelector('g')?.getScreenCTM()
  if (!transform) return
  const { x, y } = new DOMPoint(event.clientX, event.clientY).matrixTransform(transform.inverse())
  const b = bounds.value
  const nearest = editor.document.nodes.reduce<{ id: number; distance: number } | undefined>(
    (best, node) => {
      const distance = Math.hypot(
        10 + (node.x - b.minX) * b.scale - x,
        250 - (node.y - b.minY) * b.scale - y,
      )
      return !best || distance < best.distance ? { id: node.id, distance } : best
    },
    undefined,
  )
  focus(nearest?.id)
}
/** 미니맵의 현재 축척과 밝기를 PNG로 추출하는 원본 캡처 */
const capture = async () => {
  if (!miniatureSvg.value) return
  const clone = miniatureSvg.value.cloneNode(true) as SVGSVGElement
  clone.setAttribute('width', '260')
  clone.setAttribute('height', '270')
  const url = URL.createObjectURL(
    new Blob([new XMLSerializer().serializeToString(clone)], { type: 'image/svg+xml' }),
  )
  try {
    const image = new Image()
    image.src = url
    await image.decode()
    const canvas = document.createElement('canvas')
    canvas.width = 520
    canvas.height = 540
    const context = canvas.getContext('2d')!
    context.fillStyle = '#' + editor.theme.background.toString(16).padStart(6, '0')
    context.fillRect(0, 0, 520, 540)
    context.drawImage(image, 0, 0, 520, 540)
    const anchor = document.createElement('a')
    anchor.href = canvas.toDataURL('image/png')
    anchor.download = editor.sourceName.replace(/\.[^.]+$/, '') + '_minimap.png'
    anchor.click()
  } catch (cause) {
    editor.message = userMessage(
      cause,
      '프로젝트 정보를 처리할 수 없습니다. 파일과 접근 권한을 확인해 주세요.',
    )
  } finally {
    URL.revokeObjectURL(url)
  }
}

defineExpose({ capture })

watch(
  () => editor.projectToken,
  async (token) => {
    bay.value = undefined
    selectedBay.value = undefined
    pendingBays.value = []
    if (!token || !window.desktop?.readProjectBayFilter) return
    try {
      const list = await window.desktop.readProjectBayFilter(token)
      if (editor.projectToken === token) pendingBays.value = list
    } catch (cause) {
      if (editor.projectToken === token)
        editor.message = userMessage(
          cause,
          '프로젝트 정보를 처리할 수 없습니다. 파일과 접근 권한을 확인해 주세요.',
        )
    }
  },
  { immediate: true },
)
</script>

<template>
  <aside
    class="mgs-summary app-panel d-flex flex-column overflow-hidden"
    data-testid="mgs-summary"
  >
    <div class="overflow-y-auto flex-grow-1">
      <div class="d-flex align-center px-3 py-1">
        <strong>{{ activity ?? 'Explorer' }}</strong>
        <v-spacer />

        <ToolButton
          :icon="mdiFilterVariant"
          label="Bay Filter"
          :active="showBay"
          @click="showBay = !showBay"
        />
      </div>
      <div
        v-show="showInfo"
        class="px-3 py-2"
      >
        <div
          v-for="row in projectInformation"
          :key="row.label"
          class="d-flex ga-2 justify-space-between py-1"
        >
          <span class="summary-info-text text-medium-emphasis text-no-wrap">{{ row.label }}</span>
          <strong class="summary-info-text text-break">{{ row.value }}</strong>
        </div>
      </div>
      <div v-if="showBay">
        <div class="pa-2">
          <div class="d-flex align-center ga-2 mb-2">
            <label class="flex-grow-1">
              추가할 Bay
              <select
                v-model="bay"
                class="w-100"
              >
                <option
                  v-for="number in bayOptions"
                  :key="number"
                  :value="number"
                >
                  {{ number }}
                </option>
              </select>
            </label>
            <v-btn
              :disabled="bay === undefined"
              text="Add"
              @click="addBay"
            />
          </div>
          <div class="d-flex align-center justify-space-between">
            <span>선택 {{ pendingBays.length }} · 적용 {{ editor.bayFilter.length }}</span>
            <v-btn
              color="error"
              :disabled="selectedBay === undefined"
              text="Remove"
              @click="removeBay"
            />
          </div>
          <v-list
            v-if="pendingBays.length"
            density="compact"
            max-height="110"
            class="overflow-y-auto pa-1"
            aria-label="선택한 Bay 목록"
          >
            <v-list-item
              v-for="id in pendingBays"
              :key="id"
              :title="String(id)"
              :active="selectedBay === id"
              color="primary"
              @click="selectedBay = id"
              @dblclick="removeBay"
            />
          </v-list>
          <div class="d-flex ga-1 flex-wrap">
            <v-btn
              :disabled="!pendingBays.length"
              text="Apply"
              color="primary"
              variant="flat"
              @click="editor.bayFilter = [...pendingBays]"
            />
            <v-btn
              :disabled="!editor.bayFilter.length"
              text="Reset"
              @click="editor.bayFilter = []"
            />
            <v-btn
              :loading="savingBays"
              text="Save to File"
              @click="saveBays"
            />
          </div>
        </div>
      </div>
      <v-divider />
      <form
        v-if="activity === 'Search'"
        class="px-3 py-2 d-flex align-center ga-2"
        @submit.prevent="findBy === 'port' ? findPort() : findNode()"
      >
        <select
          v-model="findBy"
          aria-label="노드 식별자 종류"
          class="px-1"
        >
          <option
            v-for="kind in nodeSearchTypes"
            :key="kind.value"
            :value="kind.value"
          >
            {{ kind.title }}
          </option>
          <option value="port">Port ID</option>
        </select>
        <input
          v-if="findBy === 'port'"
          v-model="portId"
          class="px-2 flex-grow-1"
          placeholder="Port ID"
          aria-label="포트 식별자 검색"
          list="port-ids"
        />
        <input
          v-else
          v-model="findId"
          type="number"
          class="px-2 flex-grow-1"
          aria-label="노드 식별자 검색"
        />
        <datalist
          v-if="findBy === 'port'"
          id="port-ids"
        >
          <option
            v-for="id in portOptions.slice(0, 100)"
            :key="id"
            :value="id"
          />
        </datalist>
        <ToolButton
          icon="mgs:search"
          type="submit"
          label="검색"
          data-testid="mgs-find-node"
        />
      </form>
      <div
        v-for="item in groups"
        v-show="activity !== 'Layers' || 'layer' in item"
        :key="item.name"
      >
        <div class="d-flex align-center pr-3">
          <v-btn
            class="flex-grow-1 justify-start"
            :disabled="!item.length"
            :aria-expanded="group === item.name"
            @click="toggleGroup(item.name)"
          >
            <v-icon
              :icon="group === item.name ? 'mgs:down' : 'mgs:chevron'"
              size="13"
              class="mr-1"
            />
            <v-icon
              :icon="item.icon"
              size="16"
              class="mr-1"
            />
            {{ item.name }}
            <span class="text-medium-emphasis ml-1">{{ item.length }}</span>
          </v-btn>
          <ToolButton
            v-if="'layer' in item"
            :icon="props.layers[item.layer] ? mdiEyeOutline : mdiEyeOffOutline"
            :label="item.name + ' 표시 전환'"
            @click="emit('layer', item.layer, !props.layers[item.layer])"
          />
        </div>
        <div
          v-if="group === item.name"
          class="px-2"
        >
          <input
            v-model="filter"
            class="w-100 px-2 mb-1"
            :aria-label="item.name + ' 필터'"
            :placeholder="item.name + ' 검색'"
          />
          <v-virtual-scroll
            :items="rows"
            :height="Math.min(220, rows.length * 30)"
            :item-height="30"
          >
            <template #default="{ item: row }">
              <v-btn
                block
                height="30"
                class="justify-start"
                :aria-pressed="
                  group === 'Port'
                    ? editor.selectedPortId === row.key
                    : group === 'Path' && editor.selectedEdge
                      ? editor.selectedEdge.id === row.key
                      : row.ids.length > 0 && row.ids.every((id) => selected.has(id))
                "
                :title="row.label"
                @click="choose(row)"
              >
                <span class="text-truncate">{{ row.label }}</span>
              </v-btn>
            </template>
          </v-virtual-scroll>
        </div>
      </div>
    </div>
    <v-divider />
    <v-btn
      class="justify-start flex-shrink-0"
      :prepend-icon="showOverview ? 'mgs:down' : 'mgs:chevron'"
      text="Overview"
      :aria-expanded="showOverview"
      @click="showOverview = !showOverview"
    />
    <v-sheet
      v-show="showOverview"
      class="mini-map mx-3 mb-3 flex-shrink-0 overflow-hidden"
      rounded="lg"
    >
      <svg
        ref="miniatureSvg"
        class="d-block w-100 h-100"
        viewBox="0 0 260 270"
        role="img"
        aria-label="전체 지도 미니맵"
        @click="overview"
      >
        <g :transform="viewTransform">
          <path
            :d="miniature"
            fill="none"
            :stroke="'#' + editor.theme.bothWays.toString(16).padStart(6, '0')"
            stroke-width="1"
          />
          <path
            v-for="path in portPaths"
            :key="path.color"
            :d="path.d"
            fill="none"
            stroke-width="0.6"
            :stroke="path.color"
          />
        </g>
      </svg>
    </v-sheet>
  </aside>
</template>
<style scoped lang="scss">
.mgs-summary {
  height: 100%;
  min-width: 0;
}
.mgs-summary form input {
  width: 0;
  min-width: 0;
}
.mgs-summary select,
.mgs-summary input {
  height: var(--field-height);
  font-size: var(--studio-body);
}
.mini-map {
  height: min(21dvh, 190px);
  background: var(--canvas);
  cursor: crosshair;
}
</style>
