<!--
/**
  ● 파일명: MgsSummary.vue
  ● 설명: 원본 Summary의 미니맵과 프로젝트 정보 및 노드와 포트 검색 화면
  ● 작성자: 이희원
  ● 작성일자: 2026-11-18
 */
-->
<script setup lang="ts">
import FormField from '@/shared/ui/FormField.vue'
import { computed, ref, watch } from 'vue'
import { mapObjectColor } from '@/entities/map/lib/createMapLabels.ts'
import { useEditor } from '@/features/map-editor/model/editor.ts'
import { downloadJson } from '@/shared/lib/files/fileDialogs.ts'
const emit = defineEmits<{ focus: [id: number] }>()
const editor = useEditor()
const miniatureSvg = ref<SVGSVGElement>()
const findBy = ref<'id' | 'realId' | 'uid'>('realId')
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

// 좁은 사이드 패널에 적용할 입력 컨트롤 공통 스타일
const inputDefaults = {
  density: 'compact',
  variant: 'outlined',
  hideDetails: true,
} as const

const formDefaults = {
  VTextField: inputDefaults,
  VSelect: inputDefaults,
}

// 현재 프로젝트의 주요 정보와 검색 선택 항목
const projectInformation = computed(() => [
  { label: 'Project Name', value: editor.activeProject?.project ?? editor.document.name },
  { label: 'AGV Type', value: editor.activeProject?.agv ?? '—' },
  { label: 'ACS Name', value: editor.activeProject?.rcs ?? '—' },
  { label: 'Map Name', value: editor.sourceName },
  { label: 'Map Version', value: editor.document.legacy?.version ?? 25 },
])

const portOptions = computed(() => editor.document.ports.map((port) => port.id))
const bayOptions = computed(() => editor.availableBays.filter((value) => value > 0))

const viewTransform = computed(() => `rotate(${editor.viewTurns * 90} 130 135)`)
const bounds = computed(() => {
  const nodes = editor.document.nodes
  const minX = nodes.length ? Math.min(...nodes.map((node) => node.x)) : 0
  const minY = nodes.length ? Math.min(...nodes.map((node) => node.y)) : 0
  const width = Math.max(1000, ...nodes.map((node) => node.x - minX))
  const height = Math.max(1000, ...nodes.map((node) => node.y - minY))
  const scale = 230 / Math.max(width, height)
  return { minX, minY, width, height, scale }
})
const nodesById = computed(() => new Map(editor.document.nodes.map((node) => [node.id, node])))
const miniature = computed(() =>
  editor.document.edges
    .map((edge) => {
      const from = nodesById.value.get(edge.from)!,
        to = nodesById.value.get(edge.to)!
      const b = bounds.value
      return `M${10 + (from.x - b.minX) * b.scale},${250 - (from.y - b.minY) * b.scale}L${10 + (to.x - b.minX) * b.scale},${250 - (to.y - b.minY) * b.scale}`
    })
    .join(''),
)

watch(
  () => editor.projectToken,
  async (token) => {
    bay.value = selectedBay.value = undefined
    pendingBays.value = []
    if (!token || !window.desktop?.readProjectBayFilter) return
    try {
      const list = await window.desktop.readProjectBayFilter(token)
      if (editor.projectToken === token) pendingBays.value = list
    } catch (cause) {
      if (editor.projectToken === token)
        editor.message = cause instanceof Error ? cause.message : String(cause)
    }
  },
  { immediate: true },
)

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
      editor.message = 'SYSTEM.INI Bay 목록 저장 완료'
    } else {
      const list = pendingBays.value.map((id) => `${id};`).join('')
      downloadJson(`[Bay]\r\nbay_to_use=${list}\r\n`, 'bay-filter.ini')
      editor.message = 'Bay Filter 설정 파일 내보내기 완료'
    }
  } catch (cause) {
    editor.message = cause instanceof Error ? cause.message : String(cause)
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
    editor.message = '찾는 객체가 없습니다.'
    return
  }
  editor.selectedId = id
  emit('focus', id)
}

/**
 * 원본 식별자 종류에 따라 노드를 조회하는 노드 검색
 */
const findNode = () =>
  focus(editor.document.nodes.find((node) => node[findBy.value] === Number(findId.value))?.id)

/**
 * 입력한 포트 식별자의 연결 노드로 이동하는 포트 검색
 */
const findPort = () => focus(editor.document.ports.find((port) => port.id === portId.value)?.nodeId)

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
    editor.message = cause instanceof Error ? cause.message : String(cause)
  } finally {
    URL.revokeObjectURL(url)
  }
}

defineExpose({ capture })
</script>

<template>
  <aside
    class="mgs-summary d-flex flex-column overflow-y-auto"
    data-testid="mgs-summary"
  >
    <!-- 사이드 패널 제목 -->
    <v-sheet
      height="30"
      class="summary-tab d-flex align-center px-3 flex-shrink-0"
    >
      <span class="text-caption font-weight-bold">Summary</span>
    </v-sheet>

    <!-- 전체 지도 미니맵 및 클릭 위치 탐색 -->
    <v-sheet class="mini-map ma-2 flex-shrink-0 overflow-hidden" rounded="lg">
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
          <rect
            v-for="port in editor.document.ports"
            :key="port.id"
            :x="10 + (port.x - bounds.minX) * bounds.scale - 2"
            :y="250 - (port.y - bounds.minY) * bounds.scale - 2"
            width="4"
            height="4"
            fill="none"
            :stroke="
              '#' +
              mapObjectColor(port.strokeColor ?? 0, editor.theme)
                .toString(16)
                .padStart(6, '0')
            "
            stroke-width="0.6"
          />
        </g>
      </svg>
    </v-sheet>

    <v-defaults-provider :defaults="formDefaults">
      <v-container fluid class="pa-2 flex-shrink-0">
        <!-- 프로젝트 정보 -->
        <v-card variant="outlined" class="mb-2">
          <v-card-title class="text-caption font-weight-medium px-3 py-2">
            Project Information
          </v-card-title>

          <v-divider />

          <v-card-text class="pa-3">
            <v-row
              v-for="item in projectInformation"
              :key="item.label"
              no-gutters
              align="start"
              class="py-1"
            >
              <v-col cols="5" class="summary-info-text text-medium-emphasis pe-2">
                {{ item.label }}
              </v-col>

              <v-col cols="7" class="summary-info-text text-break">
                {{ item.value }}
              </v-col>
            </v-row>
          </v-card-text>
        </v-card>

        <!-- 지도 객체 검색 -->
        <v-card variant="outlined" class="mb-2">
          <v-card-title class="text-caption font-weight-medium px-3 py-2">
            Node Search
          </v-card-title>

          <v-divider />

          <v-card-text class="pa-3">
            <form @submit.prevent="findNode">
              <v-btn-toggle
                v-model="findBy"
                mandatory
                color="primary"
                variant="outlined"
                density="compact"
                divided
                class="w-100 mb-3"
                aria-label="노드 식별자 종류"
              >
                <v-btn
                  v-for="item in nodeSearchTypes"
                  :key="item.value"
                  :value="item.value"
                  size="x-small"
                  min-width="0"
                  class="flex-grow-1 text-none text-caption px-1"
                >
                  {{ item.title }}
                </v-btn>
              </v-btn-toggle>

              <v-row dense align="center">
                <v-col>
                  <FormField
                    :label="nodeSearchTypes.find((item) => item.value === findBy)?.title ?? 'Node ID'"
                    :label-width="64"
                    v-slot="{ id: fieldId }"
                  >
                    <v-text-field
                      :id="fieldId"
                      v-model.number="findId"
                      aria-label="노드 식별자 검색"
                      type="number"
                      min="1"
                    />
                  </FormField>
                </v-col>

                <v-col cols="auto">
                  <v-btn
                    type="submit"
                    size="small"
                    width="48"
                    min-width="48"
                    color="primary"
                    variant="tonal"
                    data-testid="mgs-find-node"
                    class="text-none text-caption"
                  >
                    Find
                  </v-btn>
                </v-col>
              </v-row>
            </form>
          </v-card-text>
        </v-card>

        <v-card variant="outlined" class="mb-2">
          <v-card-title class="text-caption font-weight-medium px-3 py-2">
            Port Search
          </v-card-title>

          <v-divider />

          <v-card-text class="pa-3">
            <form @submit.prevent="findPort">
              <v-row dense align="center">
                <v-col>
                  <FormField
                    label="Port ID"
                    input-id="mgs-port-id"
                    :label-width="64"
                    v-slot="{ id: fieldId }"
                  >
                    <v-text-field
                      :id="fieldId"
                      v-model="portId"
                      list="mgs-port-list"
                    />
                  </FormField>
                </v-col>

                <v-col cols="auto">
                  <v-btn
                    type="submit"
                    size="small"
                    width="48"
                    min-width="48"
                    color="primary"
                    variant="tonal"
                    class="text-none text-caption"
                  >
                    Find
                  </v-btn>
                </v-col>
              </v-row>
              <datalist id="mgs-port-list">
                <option
                  v-for="id in portOptions"
                  :key="id"
                  :value="id"
                />
              </datalist>
            </form>
          </v-card-text>
        </v-card>

        <!-- Bay 표시 및 프로젝트 설정 관리 -->
        <v-card variant="outlined">
          <v-card-item class="px-3 py-2">
            <v-card-title class="text-caption font-weight-medium">
              Bay Filter
            </v-card-title>

            <template #append>
              <v-chip size="x-small" color="primary" variant="tonal">
                적용 {{ editor.bayFilter.length }}개
              </v-chip>
            </template>
          </v-card-item>

          <v-divider />

          <v-card-text class="pa-3">
            <v-row dense align="center">
              <v-col>
                <FormField
                  label="추가할 Bay"
                  :label-width="64"
                  v-slot="{ id: fieldId }"
                >
                  <v-select
                    :id="fieldId"
                    :model-value="bay"
                    :items="bayOptions"
                    @update:model-value="bay = $event ?? undefined"
                  />
                </FormField>
              </v-col>

              <v-col cols="auto">
                <v-btn
                  size="small"
                  width="48"
                  min-width="48"
                  color="primary"
                  variant="tonal"
                  :disabled="bay === undefined"
                  class="text-none text-caption"
                  @click="addBay"
                >
                  Add
                </v-btn>
              </v-col>
            </v-row>

            <v-row dense align="center" class="mt-3 mb-1">
              <v-col>
                <span class="text-caption font-weight-medium">
                  선택한 Bay {{ pendingBays.length }}개
                </span>
              </v-col>

              <v-col cols="auto">
                <v-btn
                  size="small"
                  color="error"
                  variant="text"
                  :disabled="selectedBay === undefined"
                  class="text-none text-caption"
                  @click="removeBay"
                >
                  Remove
                </v-btn>
              </v-col>
            </v-row>

            <v-sheet border rounded="sm" color="transparent">
              <v-list
                v-if="pendingBays.length"
                density="compact"
                max-height="132"
                class="overflow-y-auto pa-1"
                nav
                aria-label="선택한 Bay 목록"
              >
                <v-list-item
                  v-for="id in pendingBays"
                  :key="id"
                  :title="String(id)"
                  :active="selectedBay === id"
                  color="primary"
                  rounded="sm"
                  @click="selectedBay = id"
                  @dblclick="removeBay"
                />
              </v-list>

              <v-card-text v-else class="text-caption text-medium-emphasis text-center py-4">
                선택한 Bay가 없습니다.
              </v-card-text>
            </v-sheet>
          </v-card-text>

          <v-divider />

          <!-- 화면 적용 및 설정 파일 저장 -->
          <v-card-actions class="pa-2">
            <v-row dense>
              <v-col cols="6">
                <v-btn
                  block
                  size="small"
                  color="primary"
                  variant="tonal"
                  :disabled="!pendingBays.length"
                  class="text-none text-caption"
                  @click="editor.bayFilter = [...pendingBays]"
                >
                  Apply
                </v-btn>
              </v-col>

              <v-col cols="6">
                <v-btn
                  block
                  size="small"
                  variant="outlined"
                  :disabled="!editor.bayFilter.length"
                  class="text-none text-caption"
                  @click="editor.bayFilter = []"
                >
                  Reset
                </v-btn>
              </v-col>

              <v-col cols="12">
                <v-btn
                  block
                  size="small"
                  color="primary"
                  variant="flat"
                  :loading="savingBays"
                  class="text-none text-caption"
                  @click="saveBays"
                >
                  Save to File
                </v-btn>
              </v-col>
            </v-row>
          </v-card-actions>
        </v-card>
      </v-container>
    </v-defaults-provider>
  </aside>
</template>

<style scoped lang="scss">
// 기존 지도 작업 공간의 테마와 사이드 패널 영역 유지
.mgs-summary {
  min-height: 0;
  min-width: 0;
  font-size: 12px;
  border-right: 1px solid var(--mgs-border);
  background: var(--mgs-panel);
}

// 요약 패널 제목을 스크롤 중에도 상단에 표시
.summary-tab {
  position: sticky;
  top: 0;
  z-index: 1;
  color: var(--text-secondary);
  border-bottom: 1px solid var(--mgs-border);
  background: var(--mgs-tab);
}

// 화면 높이에 따라 미니맵 크기를 조절하고 지도 테마 유지
.mini-map {
  height: clamp(104px, 22vh, 214px);
  background: var(--canvas);
  border: 1px solid var(--mgs-border);
}

.mini-map svg {
  cursor: crosshair;
}

// 사이드 패널의 프로젝트 정보 글자 크기
.summary-info-text {
  font-size: 11px;
  line-height: 16px;
}

// 전역 카드 제목 스타일과 분리된 사이드 패널 전용 크기
.mgs-summary :deep(.v-card-title) {
  font-size: 12px !important;
  line-height: 18px !important;
}

// 좁은 사이드 패널의 공통 라벨과 버튼 글자 크기
.mgs-summary :deep(.app-form-field-label) {
  font-size: 11px;
  line-height: 16px;
}

.mgs-summary :deep(.v-btn) {
  font-size: 11px !important;
}

// 입력 컨트롤 및 목록 항목의 글자 크기 통일
.mgs-summary :deep(.v-field__input),
.mgs-summary :deep(.v-field-label),
.mgs-summary :deep(.v-list-item-title) {
  font-size: 12px;
}
</style>
