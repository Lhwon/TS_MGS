<!--
/**
 * 파일명: MapObjectEditor.vue
 * 설명: 원본 지도 포트와 연결 경로 및 도형의 수치와 표시 속성을 편집하는 객체 편집창
 * 작성자: 이희원
 * 작성일자: 2026-11-18
 */
-->
<script setup lang="ts">
import { confirmDelete, userMessage } from '@/shared/lib/feedback.ts'
import FormField from '@/shared/ui/FormField.vue'
import AppDialog from '@/shared/ui/AppDialog.vue'
import { computed, reactive, ref, watch } from 'vue'
import { useEditor } from '@/features/map-editor/model/editor.ts'
import { createMapShape } from '@/entities/map/model/editing.ts'
import {
  PORT_SETTINGS,
  PORT_TAIL_FLAGS,
  PORT_RESERVATIONS,
} from '@/entities/map/model/portSettings.ts'
import { PATH_CONTROLS } from '@/entities/map/model/controls.ts'
import {
  type MapEdge,
  type MapPort,
  type MapPortGroup,
  type MapShape,
} from '@/entities/map/model/map.ts'

const props = defineProps<{
  initialCategory: 'ports' | 'edges' | 'shapes' | 'portGroups'
  target?: { id?: string; nodeId?: number; add?: boolean }
}>()
const editor = useEditor()
const open = defineModel<boolean>({ required: true })
const category = ref<'ports' | 'edges' | 'shapes' | 'portGroups'>('ports')
// 객체 유형별 상위 탭
const categoryTabs = [
  { value: 'ports', title: '포트' },
  { value: 'edges', title: '연결 경로' },
  { value: 'shapes', title: '도형' },
  { value: 'portGroups', title: '포트 그룹' },
] as const

// 각 객체 유형의 속성 그룹과 상세 탭 구성
const detailTabsByCategory = {
  ports: [
    { value: 'basic', title: '기본' },
    { value: 'geometry', title: '형상' },
    { value: 'appearance', title: '표시' },
    { value: 'settings', title: '설정' },
    { value: 'reservations', title: '예약' },
  ],
  edges: [
    { value: 'basic', title: '기본' },
    { value: 'forward', title: '정방향' },
    { value: 'backward', title: '역방향' },
  ],
  shapes: [
    { value: 'basic', title: '기본' },
    { value: 'geometry', title: '형상' },
    { value: 'appearance', title: '표시' },
  ],
  portGroups: [
    { value: 'basic', title: '기본' },
    { value: 'geometry', title: '형상' },
    { value: 'appearance', title: '표시' },
  ],
}

const detailTab = ref('basic')
const detailTabs = computed(() => detailTabsByCategory[category.value])

// 형상과 시각적 표시 속성의 분류 기준
const geometryFields = new Set([
  'x',
  'y',
  'width',
  'height',
  'offsetX',
  'offsetY',
  'x1',
  'y1',
  'x2',
  'y2',
  'centerX',
  'centerY',
  'radius',
])

const appearanceFields = new Set([
  'strokeColor',
  'fillColor',
  'fontColor',
  'fontSize',
  'nameDistance',
  'namePosition',
  'nameDirection',
  'nameAlign',
  'strokeStyle',
  'strokeWidth',
  'fillStyle',
  'fontAlign',
  'fontDirection',
])

// 기존 문자열 초안 형식을 유지하는 경로 방향 선택값
const directionOptions = [
  { title: '0 · 단방향', value: '0' },
  { title: '1 · 양방향', value: '1' },
]

const selected = ref('')
const query = ref('')
const fieldQuery = ref('')
const initialDraft = ref<Record<string, string>>({})
const error = ref('')
const draft = reactive<Record<string, string>>({})
const stringFields = new Set([
  'name',
  'text',
  'description',
  'bays',
  'portIds',
  ...PORT_RESERVATIONS.map((field) => `reservations.${field.key}`),
  ...PORT_SETTINGS.filter((field) => field.kind === 'text').map((field) => `settings.${field.key}`),
])
const fields = computed(() => {
  if (category.value === 'ports')
    return {
      nodeId: '연결 노드 ID',
      name: '포트 이름',
      x: 'X 좌표 mm',
      y: 'Y 좌표 mm',
      width: '폭 mm',
      height: '높이 mm',
      floor: '층',
      strokeColor: '테두리 색상 BGR',
      fillColor: '채움 색상 BGR',
      fontColor: '글자 색상 BGR',
      fontSize: '글자 크기',
      nameDistance: '이름 간격',
      namePosition: '이름 위치 상 하 우 좌',
      nameDirection: '이름 방향',
      bays: 'Bay 목록 쉼표 구분',
      ...Object.fromEntries(
        [...PORT_SETTINGS, ...PORT_TAIL_FLAGS].map((field) => [
          `settings.${field.key}`,
          field.label,
        ]),
      ),
      ...Object.fromEntries(
        PORT_RESERVATIONS.map((field) => [`reservations.${field.key}`, `${field.label} 쉼표 구분`]),
      ),
    }
  if (category.value === 'portGroups')
    return {
      nodeId: '기준 노드 ID',
      x: 'X 좌표 mm',
      y: 'Y 좌표 mm',
      width: '폭 mm',
      height: '높이 mm',
      offsetX: '노드 기준 X 간격',
      offsetY: '노드 기준 Y 간격',
      strokeColor: '테두리 색상 BGR',
      fillColor: '채움 색상 BGR',
      fontColor: '글자 색상 BGR',
      fontSize: '글자 크기',
      nameDistance: '이름 간격',
      namePosition: '이름 위치',
      nameDirection: '이름 방향',
      nameAlign: '이름 정렬',
      portIds: '소속 포트 ID 쉼표 구분',
    }
  if (category.value === 'edges')
    return {
      direction: '방향 단방향 영 양방향 일',
      distance: '주행 거리 mm',
      speed: '속도 cm/s',
      bays: 'Bay 목록 쉼표 구분',
      ...Object.fromEntries(
        ['forward', 'backward'].flatMap((direction) =>
          PATH_CONTROLS.map((field) => [
            `controls.${direction}.${field.key}`,
            `${direction === 'forward' ? '정방향' : '역방향'} ${field.label}`,
          ]),
        ),
      ),
    }
  return {
    description: '설명',
    text: '표시 문자열',
    type: '종류 사각 둥근사각 타원 원 선 문자',
    x1: '시작 X mm',
    y1: '시작 Y mm',
    x2: '끝 X mm',
    y2: '끝 Y mm',
    centerX: '중심 X mm',
    centerY: '중심 Y mm',
    radius: '반지름 mm',
    width: '폭 mm',
    height: '높이 mm',
    strokeColor: '선 색상 BGR',
    strokeStyle: '선 종류',
    strokeWidth: '선 두께',
    fillColor: '채움 색상 BGR',
    fontColor: '글자 색상 BGR',
    fontAlign: '글자 정렬',
    fontDirection: '글자 방향',
    fillStyle: '채움 종류',
  }
})
/**
 * 객체 속성 키를 현재 상세 설정의 분류로 연결
 *
 * @param key 원본 지도 객체 속성의 식별자
 * @returns 속성이 표시될 상세 설정 탭 식별자
 */
const resolveFieldTab = (key: string) => {
  if (category.value === 'edges') {
    if (key.startsWith('controls.forward.')) return 'forward'
    if (key.startsWith('controls.backward.')) return 'backward'
    return 'basic'
  }

  if (category.value === 'ports') {
    if (key.startsWith('settings.')) return 'settings'
    if (key.startsWith('reservations.')) return 'reservations'
  }

  if (geometryFields.has(key)) return 'geometry'
  if (appearanceFields.has(key)) return 'appearance'

  return 'basic'
}

// 검색어가 있는 경우 모든 상세 탭의 속성을 대상으로 검색
const visibleFields = computed(() => {
  const search = fieldQuery.value.trim().toLowerCase()

  return Object.fromEntries(
    Object.entries(fields.value).filter(([key, label]) =>
      search
        ? `${key} ${label}`.toLowerCase().includes(search)
        : resolveFieldTab(key) === detailTab.value,
    ),
  )
})

/**
 * 목록과 문자열 속성의 입력 영역을 넓게 표시할지 확인
 *
 * @param key 원본 지도 객체 속성의 식별자
 * @returns 전체 너비 입력 필드 사용 여부
 */
const isWideField = (key: string) =>
  key === 'bays' ||
  key === 'portIds' ||
  key === 'description' ||
  key === 'text' ||
  key.startsWith('reservations.')

const items = computed(() => {
  const values = editor.document[category.value] ?? []
  return values
    .filter(
      (value) =>
        !('from' in value) ||
        props.target?.nodeId === undefined ||
        value.from === props.target.nodeId ||
        value.to === props.target.nodeId,
    )
    .map((value) => ({
      id: String(value.id),
      label:
        'from' in value
          ? `${value.from} → ${value.to}`
          : `${value.id} ${'name' in value ? value.name : 'description' in value ? value.description : '포트 그룹'}`,
      value,
    }))
})
const filtered = computed(() =>
  items.value.filter((item) => item.label.toLowerCase().includes(query.value.toLowerCase())),
)
const current = computed(() => items.value.find((item) => item.id === selected.value))

/**
 * 선택 객체의 적용한 속성으로 입력 초안을 다시 구성하는 선택 복원
 */
const reset = () => {
  for (const key of Object.keys(draft)) delete draft[key]
  const value = current.value?.value as unknown as Record<string, unknown> | undefined
  for (const key of Object.keys(fields.value))
    draft[key] = String(
      key.startsWith('controls.')
        ? ((value as unknown as MapEdge)?.controls?.[key.split('.')[1] as 'forward' | 'backward']?.[
            key.split('.')[2]
          ] ?? 0)
        : key === 'bays' || key === 'portIds'
          ? ((value?.[key] as (number | string)[] | undefined)?.join(',') ?? '')
          : key.startsWith('reservations.')
            ? ((value as unknown as MapPort)?.reservations?.[
                key.split('.')[1] as (typeof PORT_RESERVATIONS)[number]['key']
              ]?.join(',') ?? '')
            : key.startsWith('settings.')
              ? ((value as unknown as MapPort)?.settings?.[key.split('.')[1]] ??
                (stringFields.has(key) ? '' : 0))
              : (value?.[key] ?? (stringFields.has(key) ? '' : 0)),
    )
  initialDraft.value = { ...draft }
  error.value = ''
}

/**
 * 객체 속성을 검증한 문서 복제에 적용하며 실패를 초안에 표시하는 변경 적용
 */
const apply = () => {
  if (!current.value) return
  try {
    const before = editor.document
    const changes: Record<string, string | number> = {}
    for (const key of Object.keys(fields.value)) {
      if (draft[key] === initialDraft.value[key]) continue
      if (!stringFields.has(key) && !draft[key]?.trim())
        throw new Error('빈 수치 입력을 확인하세요.')
      changes[key] = stringFields.has(key) ? draft[key] : Number(draft[key])
    }
    /** 선택 객체 편집 필드 적용 */
    const applyFields = (target: MapPort | MapEdge | MapPortGroup | MapShape) => {
      for (const [key, value] of Object.entries(changes)) {
        if (key.startsWith('controls.')) {
          const edge = target as MapEdge
          const [, direction, field] = key.split('.')
          edge.controls ??= {}
          const side = direction as 'forward' | 'backward'
          edge.controls[side] ??= {}
          edge.controls[side][field] = Number(value)
        } else if (key === 'portIds') {
          ;(target as MapPortGroup).portIds = String(value)
            .split(',')
            .map((part) => part.trim())
            .filter(Boolean)
        } else if (key === 'bays') {
          ;(target as MapEdge | MapPort).bays = String(value).trim()
            ? String(value)
                .split(',')
                .map((part) => Number(part.trim()))
            : []
        } else if (key.startsWith('reservations.')) {
          const port = target as MapPort
          port.reservations ??= {}
          port.reservations[key.split('.')[1] as (typeof PORT_RESERVATIONS)[number]['key']] =
            String(value).trim()
              ? String(value)
                  .split(',')
                  .map((part) => Number(part.trim()))
              : []
        } else if (key.startsWith('settings.')) {
          const port = target as MapPort
          port.settings ??= {}
          port.settings[key.split('.')[1]] = value
        } else Object.assign(target, { [key]: value })
      }
    }
    if (category.value === 'ports') {
      const port = structuredClone(current.value.value as MapPort)
      applyFields(port)
      const { id, ...patch } = port
      editor.updatePort(id, patch)
    } else {
      editor.commit((map) => {
        const target = map[category.value]?.find((item) => String(item.id) === selected.value)
        if (!target) throw new Error('편집할 객체가 없습니다.')
        if (
          category.value === 'edges' &&
          changes.direction !== undefined &&
          ![0, 1].includes(Number(changes.direction))
        )
          throw new Error('방향은 0 또는 1입니다.')
        applyFields(target)
        if (category.value === 'portGroups') {
          const group = target as MapPortGroup
          const node = map.nodes.find((item) => item.id === group.nodeId)
          if (!node) throw new Error('포트 그룹의 기준 노드를 확인하세요.')
          if (changes.offsetX !== undefined && changes.x === undefined)
            group.x = node.x + Number(changes.offsetX)
          if (changes.offsetY !== undefined && changes.y === undefined)
            group.y = node.y + Number(changes.offsetY)
          group.nodeX = node.x
          group.nodeY = node.y
          group.offsetX = group.x - node.x
          group.offsetY = group.y - node.y
        }
      })
    }
    editor.message =
      before === editor.document ? '변경할 내용이 없습니다.' : '지도 객체 속성을 적용했습니다.'
    error.value = ''
  } catch (cause) {
    error.value = userMessage(
      cause,
      '객체를 변경할 수 없습니다. 입력값과 연결 관계를 확인해 주세요.',
    )
  }
}

/**
 * 선택 노드에 기본 포트 또는 원본 도형을 추가하는 객체 생성
 */
const add = () => {
  try {
    const node =
      props.target?.add && category.value === 'portGroups'
        ? editor.document.nodes.find((item) => item.id === props.target?.nodeId)
        : (editor.selectedNode ?? editor.document.nodes[0])
    if (!node) throw new Error('먼저 기준 노드를 추가하세요.')
    if (category.value === 'ports') {
      selected.value = editor.addPort(node.id, node.x, node.y + 1000, true)
    } else if (category.value === 'portGroups') {
      let suffix = 1
      while (editor.document.portGroups?.some((group) => group.id === String(suffix))) suffix++
      const grouped = new Set(editor.document.portGroups?.flatMap((group) => group.portIds) ?? [])
      const group: MapPortGroup = {
        id: String(suffix),
        nodeId: node.id,
        nodeX: node.x,
        nodeY: node.y,
        offsetX: 0,
        offsetY: 0,
        x: node.x,
        y: node.y,
        width: 1000,
        height: 1000,
        strokeColor: 8421504,
        fillColor: 16777215,
        portIds: editor.document.ports
          .filter((port) => port.nodeId === node.id && !grouped.has(port.id))
          .map((port) => port.id),
      }
      editor.commit((map) => {
        map.portGroups ??= []
        map.portGroups.push(group)
      })
      selected.value = group.id
    } else if (category.value === 'shapes') {
      const shape = createMapShape(editor.document, {
        type: 1,
        x1: node.x,
        y1: node.y,
        x2: node.x + 2000,
        y2: node.y + 1000,
        centerX: node.x + 1000,
        centerY: node.y + 500,
        radius: 500,
        width: 2000,
        height: 1000,
        strokeColor: 8421504,
        strokeWidth: 1,
        fillColor: 16777215,
        fillStyle: 9,
      })
      editor.commit((map) => {
        map.shapes ??= []
        map.shapes.push(shape)
      })
      selected.value = String(shape.id)
    }
  } catch (cause) {
    error.value = userMessage(
      cause,
      '객체를 변경할 수 없습니다. 입력값과 연결 관계를 확인해 주세요.',
    )
  }
}

/**
 * 선택 객체를 제거하고 포트 그룹의 참조를 함께 정리하는 객체 삭제
 */
const remove = async () => {
  const item = current.value
  const valid = editor.captureMapContext()
  if (
    !item ||
    !(await confirmDelete(item.label)) ||
    !valid() ||
    current.value !== item ||
    editor.editBlockReason
  )
    return
  try {
    editor.commit((map) => {
      if (category.value === 'ports') {
        map.ports = map.ports.filter((item) => item.id !== selected.value)
        for (const group of map.portGroups ?? [])
          group.portIds = group.portIds.filter((id) => id !== selected.value)
      } else if (category.value === 'edges')
        map.edges = map.edges.filter((item) => item.id !== selected.value)
      else if (category.value === 'portGroups')
        map.portGroups = map.portGroups?.filter((group) => group.id !== selected.value)
      else map.shapes = map.shapes?.filter((item) => String(item.id) !== selected.value)
    })
    selected.value = ''
  } catch (cause) {
    error.value = userMessage(
      cause,
      '객체를 변경할 수 없습니다. 입력값과 연결 관계를 확인해 주세요.',
    )
  }
}

watch([current, fields], reset)

watch(
  category,
  () => {
    selected.value = ''
    query.value = ''
    detailTab.value = 'basic'
  },
  { flush: 'sync' },
)

watch([open, () => props.initialCategory, () => props.target], ([isOpen]) => {
  if (isOpen) {
    category.value = props.initialCategory
    detailTab.value = 'basic'
    selected.value = props.target?.id ?? ''
    query.value = ''
    fieldQuery.value = ''
    error.value = ''
  }
})
</script>

<template>
  <AppDialog
    v-model="open"
    title="2D 지도 객체 편집"
    max-width="1050"
    apply-form="map-object-form"
    apply-label="변경 사항 적용"
    apply-test-id="object-apply"
    :apply-disabled="!current || !!editor.editBlockReason"
  >
    <v-container
      fluid
      class="pa-0"
    >
      <!-- 편집할 객체 종류 선택 -->
      <v-tabs
        v-model="category"
        color="primary"
        density="compact"
        grow
        show-arrows
      >
        <v-tab
          v-for="item in categoryTabs"
          :key="item.value"
          :value="item.value"
        >
          {{ item.title }}
        </v-tab>
      </v-tabs>

      <v-divider />

      <v-row
        density="comfortable"
        class="mt-3"
      >
        <!-- 객체 검색과 선택 및 추가·삭제 -->
        <v-col
          cols="12"
          md="4"
        >
          <v-card
            variant="outlined"
            height="100%"
          >
            <v-card-item class="pa-3 object-card-heading">
              <v-card-title class="text-subtitle-2 font-weight-bold">편집 객체</v-card-title>

              <template #append>
                <v-chip
                  size="small"
                  color="primary"
                  variant="tonal"
                >
                  {{ filtered.length }} / {{ items.length }}
                </v-chip>
              </template>
            </v-card-item>

            <v-divider />

            <v-card-text class="pa-3">
              <v-row density="compact">
                <v-col cols="12">
                  <FormField
                    layout="auto"
                    label="객체 검색"
                    :label-width="76"
                    v-slot="{ id: fieldId }"
                  >
                    <v-text-field
                      :id="fieldId"
                      v-model="query"
                      placeholder="ID 또는 이름"
                    />
                  </FormField>
                </v-col>

                <v-col cols="12">
                  <FormField
                    layout="auto"
                    label="편집 객체"
                    :label-width="76"
                    v-slot="{ id: fieldId }"
                  >
                    <v-select
                      :id="fieldId"
                      v-model="selected"
                      :items="filtered"
                      item-title="label"
                      item-value="id"
                      placeholder="객체 선택"
                      data-testid="object-select"
                    />
                  </FormField>
                </v-col>
              </v-row>
            </v-card-text>

            <v-card-actions class="flex-wrap justify-end px-3">
              <v-btn
                v-if="category !== 'edges'"
                size="small"
                color="primary"
                variant="tonal"
                data-testid="object-add"
                :disabled="!!editor.editBlockReason"
                @click="add"
              >
                {{
                  category === 'ports'
                    ? '포트 추가'
                    : category === 'portGroups'
                      ? '포트 그룹 추가'
                      : '도형 추가'
                }}
              </v-btn>

              <v-btn
                size="small"
                color="error"
                variant="text"
                :disabled="!current || !!editor.editBlockReason"
                @click="remove"
              >
                선택 객체 삭제
              </v-btn>
            </v-card-actions>

            <v-divider />

            <v-card-text class="pa-3">
              <v-alert
                type="info"
                density="compact"
                variant="tonal"
              >
                <p class="text-caption">원본의 미편집 제어값과 예약 필드는 저장 시 보존됩니다.</p>
              </v-alert>
            </v-card-text>
          </v-card>
        </v-col>

        <!-- 선택 객체의 상세 속성 및 원본 폼 제출 -->
        <v-col
          cols="12"
          md="8"
        >
          <v-card
            variant="outlined"
            height="100%"
          >
            <v-card-item class="pa-3 object-card-heading">
              <v-card-title class="text-subtitle-2 font-weight-bold">상세 속성</v-card-title>

              <template #append>
                <v-chip
                  v-if="current"
                  size="small"
                  color="primary"
                  variant="tonal"
                >
                  {{ Object.keys(fields).length }}개 속성
                </v-chip>
              </template>
            </v-card-item>

            <v-divider />

            <form
              id="map-object-form"
              @submit.prevent="apply"
            >
              <template v-if="current">
                <!-- 전체 상세 속성 검색 -->
                <v-card-text class="pa-3">
                  <FormField
                    layout="auto"
                    label="속성 검색"
                    v-slot="{ id: fieldId }"
                  >
                    <v-text-field
                      :id="fieldId"
                      v-model="fieldQuery"
                      placeholder="속성 이름 또는 키"
                    />
                  </FormField>
                </v-card-text>

                <!-- 검색 중이 아닐 때 객체 속성별 상세 탭 표시 -->
                <v-tabs
                  v-if="!fieldQuery.trim()"
                  v-model="detailTab"
                  color="primary"
                  density="compact"
                  grow
                  show-arrows
                >
                  <v-tab
                    v-for="item in detailTabs"
                    :key="item.value"
                    :value="item.value"
                  >
                    {{ item.title }}
                  </v-tab>
                </v-tabs>

                <v-card-text
                  v-else
                  class="px-3 py-2"
                >
                  <v-chip
                    size="small"
                    color="primary"
                    variant="tonal"
                  >
                    전체 속성 검색 결과 {{ Object.keys(visibleFields).length }}개
                  </v-chip>
                </v-card-text>

                <v-divider />

                <!-- 높이가 긴 속성 입력 목록의 독립 스크롤 -->
                <v-sheet
                  color="transparent"
                  max-height="50vh"
                  class="overflow-y-auto"
                  role="tabpanel"
                  :aria-label="fieldQuery.trim() ? '속성 검색 결과' : '상세 속성'"
                >
                  <v-card-text class="pa-3">
                    <v-row
                      v-if="Object.keys(visibleFields).length"
                      density="compact"
                    >
                      <v-col
                        v-for="(label, key) in visibleFields"
                        :key="key"
                        cols="12"
                        :sm="isWideField(key) ? 12 : 6"
                      >
                        <FormField
                          layout="auto"
                          :label="key === 'direction' ? '경로 방향' : label"
                          v-slot="{ id: fieldId }"
                        >
                          <v-select
                            v-if="key === 'direction'"
                            :id="fieldId"
                            v-model="draft[key]"
                            :items="directionOptions"
                            :data-field="key"
                          />

                          <v-text-field
                            v-else
                            :id="fieldId"
                            v-model="draft[key]"
                            :type="stringFields.has(key) ? 'text' : 'number'"
                            :data-field="key"
                          />
                        </FormField>
                      </v-col>
                    </v-row>

                    <p
                      v-else
                      class="text-caption text-medium-emphasis text-center py-6"
                    >
                      {{ fieldQuery.trim() ? '검색 결과가 없습니다.' : '등록된 속성이 없습니다.' }}
                    </p>
                  </v-card-text>
                </v-sheet>
              </template>

              <v-card-text
                v-else
                class="text-caption text-medium-emphasis text-center py-8"
              >
                편집할 객체를 선택하세요.
              </v-card-text>
            </form>
          </v-card>
        </v-col>

        <!-- 속성 적용 및 객체 편집 오류 -->
        <v-col
          v-if="error"
          cols="12"
        >
          <v-alert
            type="error"
            variant="tonal"
            density="compact"
            role="alert"
            :text="error"
          />
        </v-col>
      </v-row>
    </v-container>
  </AppDialog>
</template>

<style scoped lang="scss">
// 좌우 카드 제목과 구분선의 높이 통일
.object-card-heading {
  min-height: 54px;
}
</style>
