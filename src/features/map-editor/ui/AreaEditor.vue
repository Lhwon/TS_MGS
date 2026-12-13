<!--
  파일명: AreaEditor.vue
  설명: 원본 Bay와 Zone 및 그룹과 Offset과 Port Limit을 참조 일관성과 함께 편집하는 설정창
  작성자: 이희원
  작성일자: 2026-11-18
-->
<script setup lang="ts">
import { confirmDelete, userMessage } from '@/shared/lib/feedback.ts'
import FormField from '@/shared/ui/FormField.vue'
import AppDialog from '@/shared/ui/AppDialog.vue'
import { computed, ref, reactive, watch } from 'vue'
import { emptyAreas, validateAreas, type AreaData } from '@/entities/map/model/areas.ts'
import { useEditor } from '@/features/map-editor/model/editor.ts'

const editor = useEditor()
const data = ref<AreaData>(emptyAreas())
const category = ref<keyof AreaData>('bays')
const selected = ref(0)
const error = ref('')
const fields = reactive<Record<string, string>>({})

// 편집 시작 이후 교체된 문서에 이전 초안을 덮어쓰지 않도록 원본 비교
let source: typeof editor.document | undefined
let bayReferences: number[] = []
let limitReferences: number[] = []

const titles = {
  bays: 'Bay',
  groups: 'Bay Group',
  zones: 'Zone',
  offsets: 'Bay Offset',
  limits: 'Port Limit',
}
const definitions: Record<keyof AreaData, Record<string, string>> = {
  bays: { name: 'Bay 이름', zone: 'Zone 이름' },
  groups: {
    name: '그룹 이름',
    zone: 'Zone 이름',
    loadLimit: 'Load 차량 제한 수',
    unloadLimit: 'Unload 차량 제한 수',
    agvType: 'AGV Type 영부터 아홉',
    bays: 'Bay 번호 목록 쉼표 구분',
  },
  zones: { name: 'Zone 이름', groups: 'Bay Group 번호 목록 쉼표 구분' },
  offsets: {
    name: 'Offset 이름',
    realId: '기준 Real ID',
    offset: 'Offset 거리 mm',
    groups: 'Bay Group 번호 목록 쉼표 구분',
  },
  limits: { name: '제한 이름', loadLimit: 'Load 차량 제한 수', unloadLimit: 'Unload 차량 제한 수' },
}
const columns = computed(() => definitions[category.value])
const rows = computed(() => data.value[category.value] as unknown as Record<string, unknown>[])

/** 현재 행을 원본 값과 구분되는 입력 초안으로 구성하는 선택 복원 */
const reset = () => {
  for (const key of Object.keys(fields)) delete fields[key]
  const row = rows.value[selected.value]
  if (!row) return
  for (const key of Object.keys(columns.value))
    fields[key] = Array.isArray(row[key])
      ? (row[key] as number[]).join(',')
      : String(row[key] ?? '')
}
/** 입력 행의 수치와 목록을 검증하고 Zone 이름 참조를 같이 바꾸는 행 편집 */
const applyRow = () => {
  const row = rows.value[selected.value]
  if (!row) return
  const oldName = String(row.name)
  const patch: Record<string, unknown> = {}
  for (const key of Object.keys(columns.value)) {
    if (key === 'name' || key === 'zone') patch[key] = fields[key].trim()
    else if (key === 'groups' || key === 'bays')
      patch[key] = fields[key].trim()
        ? fields[key].split(',').map((value) => Number(value.trim()))
        : []
    else patch[key] = Number(fields[key])
  }
  Object.assign(row, patch)
  if (category.value === 'zones' && oldName !== row.name) {
    for (const bay of data.value.bays) if (bay.zone === oldName) bay.zone = String(row.name)
    for (const group of data.value.groups) if (group.zone === oldName) group.zone = String(row.name)
  }
}

/** 이름과 참조를 검증한 전체 설정을 지도와 함께 하나의 실행 취소 단위로 반영하는 적용 */
const apply = () => {
  try {
    if (source !== editor.document)
      throw new Error('지도가 변경되었습니다. 설정창을 다시 열어 주세요.')
    applyRow()
    const checked = validateAreas(data.value, true)
    const previousBayCount = editor.document.areas?.bays.length ?? 0
    const previousLimitCount = editor.document.areas?.limits.length ?? 0
    const bayRefs = new Map(
      bayReferences.map((old, index) => [old, index + 1] as const).filter(([old]) => old > 0),
    )
    const limitRefs = new Map(
      limitReferences.map((old, index) => [old, index + 1] as const).filter(([old]) => old > 0),
    )
    const changed = editor.commit((map) => {
      map.areas = checked
      for (const edge of map.edges)
        if (edge.bays)
          edge.bays = edge.bays.flatMap((id) =>
            bayRefs.has(id) ? [bayRefs.get(id)!] : id > previousBayCount ? [id] : [],
          )
      for (const port of map.ports) {
        if (port.bays)
          port.bays = port.bays.flatMap((id) =>
            bayRefs.has(id) ? [bayRefs.get(id)!] : id > previousBayCount ? [id] : [],
          )
        if (port.settings?.limit_ports_idx !== undefined)
          port.settings.limit_ports_idx =
            limitRefs.get(Number(port.settings.limit_ports_idx)) ??
            (Number(port.settings.limit_ports_idx) > previousLimitCount ||
            Number(port.settings.limit_ports_idx) < 1
              ? port.settings.limit_ports_idx
              : 0)
      }
    })
    source = editor.document
    bayReferences = checked.bays.map((_, index) => index + 1)
    limitReferences = checked.limits.map((_, index) => index + 1)
    error.value = ''
    editor.message = changed ? '영역 및 제한 데이터 적용 · 저장 필요' : '변경할 내용이 없습니다.'
  } catch (cause) {
    error.value = userMessage(cause, '영역을 변경할 수 없습니다. 이름과 연결 관계를 확인해 주세요.')
  }
}

/** 실제 설정이 없는 값은 제한 없음과 빈 목록으로 초기화하는 새 행 추가 */
const add = () => {
  const name = `${titles[category.value].replaceAll(' ', '_').toUpperCase()}_${rows.value.length + 1}`
  const zone = data.value.zones[0]?.name ?? 'ZONE_1'
  const row =
    category.value === 'bays'
      ? { name, zone }
      : category.value === 'groups'
        ? { name, zone, loadLimit: -1, unloadLimit: -1, agvType: 0, bays: [] }
        : category.value === 'zones'
          ? { name, groups: [] }
          : category.value === 'offsets'
            ? { name, realId: editor.selectedNode?.realId ?? 1, offset: 0, groups: [] }
            : { name, loadLimit: -1, unloadLimit: -1 }
  rows.value.push(row)
  if (category.value === 'bays') bayReferences.push(0)
  if (category.value === 'limits') limitReferences.push(0)
  selected.value = rows.value.length - 1
  reset()
}

/** 행 제거로 변경되는 한 기반 참조를 소속 목록에서 다시 계산하는 삭제 */
const remove = async () => {
  try {
    const row = rows.value[selected.value]
    if (!row) return
    const id = selected.value + 1
    if (
      category.value === 'zones' &&
      (data.value.bays.some((bay) => bay.zone === row.name) ||
        data.value.groups.some((group) => group.zone === row.name))
    )
      throw new Error('소속 Bay와 Group의 Zone을 먼저 변경하세요.')
    const valid = editor.captureMapContext()
    if (
      !(await confirmDelete(String(row.name || id), '적용하면 연결된 영역 참조도 정리됩니다.')) ||
      rows.value[selected.value] !== row ||
      !valid()
    )
      return
    /** 편집 후 영역 참조 번호 변환 */
    const remap = (ids: number[]) =>
      ids.filter((value) => value !== id).map((value) => (value > id ? value - 1 : value))
    if (category.value === 'bays') {
      for (const group of data.value.groups) group.bays = remap(group.bays)
      bayReferences.splice(selected.value, 1)
    }
    if (category.value === 'groups') {
      for (const zone of data.value.zones) zone.groups = remap(zone.groups)
      for (const offset of data.value.offsets) offset.groups = remap(offset.groups)
    }
    if (category.value === 'limits') limitReferences.splice(selected.value, 1)
    rows.value.splice(selected.value, 1)
    selected.value = -1
    reset()
    error.value = ''
  } catch (cause) {
    error.value = userMessage(cause, '영역을 변경할 수 없습니다. 이름과 연결 관계를 확인해 주세요.')
  }
}

/**
 * 현재 입력 초안을 반영한 후 영역 설정 탭 전환
 *
 * @param key 변경할 탭의 영역 분류 식별자
 */
const changeCategory = (key: unknown) => {
  // 유효하지 않은 탭 값과 현재 탭에 대한 중복 전환 방지
  if (
    typeof key !== 'string' ||
    !Object.prototype.hasOwnProperty.call(titles, key) ||
    key === category.value
  ) {
    return
  }

  applyRow()

  category.value = key as keyof AreaData
  selected.value = 0

  reset()
}

/** 다른 행으로 이동하기 전에 현재 초안을 반영하는 행 선택 */
const choose = (index: number) => {
  applyRow()
  selected.value = index
  reset()
}

watch([category, selected, columns], reset)
watch(
  () => editor.areaEditorOpen,
  (open) => {
    if (!open) {
      source = undefined
      return
    }
    source = editor.document
    category.value = editor.areaCategory
    const target = editor.areaTarget
    const index = target
      ? (source.areas?.[category.value].findIndex((row) => row === target) ?? -1)
      : 0
    if (index < 0) {
      editor.areaEditorOpen = false
      editor.message = '선택한 영역이 현재 지도에 없습니다.'
      return
    }
    data.value = structuredClone(source.areas ?? emptyAreas())
    bayReferences = data.value.bays.map((_, index) => index + 1)
    limitReferences = data.value.limits.map((_, index) => index + 1)
    selected.value = index
    error.value = ''
    reset()
  },
)
</script>

<template>
  <AppDialog
    v-model="editor.areaEditorOpen"
    title="Bay / Zone 설정"
    max-width="900"
    card-test-id="area-editor"
    apply-label="적용"
    :apply-disabled="!!editor.editBlockReason"
    @apply="apply"
  >
    <!-- 영역 설정 종류 선택 -->
    <v-tabs
      :model-value="category"
      color="primary"
      density="compact"
      grow
      show-arrows
      @update:model-value="changeCategory"
    >
      <v-tab
        v-for="(title, key) in titles"
        :key="key"
        :value="key"
        class="text-none"
      >
        {{ title }}
      </v-tab>
    </v-tabs>

    <!-- 선택한 영역의 목록 및 상세 설정 -->
    <v-container
      fluid
      class="pa-0 pt-3"
      role="tabpanel"
      :aria-label="titles[category]"
    >
      <v-row density="comfortable">
        <!-- 영역 목록 및 추가·삭제 -->
        <v-col
          cols="12"
          md="4"
        >
          <v-card
            variant="outlined"
            height="100%"
          >
            <v-card-item class="pa-3">
              <v-card-title class="text-subtitle-2 font-weight-bold">
                {{ titles[category] }} 목록
              </v-card-title>

              <template #append>
                <v-btn
                  size="small"
                  color="primary"
                  variant="tonal"
                  class="mr-2"
                  @click="add"
                >
                  추가
                </v-btn>

                <v-btn
                  size="small"
                  color="error"
                  variant="text"
                  :disabled="selected < 0 || !rows.length"
                  @click="remove"
                >
                  삭제
                </v-btn>
              </template>
            </v-card-item>

            <v-divider />

            <v-divider />

            <v-list
              v-if="rows.length"
              density="compact"
              max-height="45vh"
              class="overflow-y-auto"
              nav
            >
              <v-list-item
                v-for="(row, index) in rows"
                :key="index"
                :title="`${index + 1} · ${row.name ?? ''}`"
                :active="selected === index"
                color="primary"
                rounded="sm"
                @click="choose(index)"
              />
            </v-list>

            <v-card-text
              v-else
              class="text-caption text-medium-emphasis text-center py-6"
            >
              등록된 항목이 없습니다.
            </v-card-text>
          </v-card>
        </v-col>

        <!-- 선택한 영역의 상세 속성 -->
        <v-col
          cols="12"
          md="8"
        >
          <v-card
            variant="outlined"
            height="100%"
          >
            <v-card-item class="pa-3">
              <v-card-title class="text-subtitle-2 font-weight-bold">
                {{ titles[category] }} 상세 설정
              </v-card-title>

              <template #append>
                <v-chip
                  v-if="selected >= 0 && rows.length"
                  size="small"
                  color="primary"
                  variant="tonal"
                >
                  No. {{ selected + 1 }}
                </v-chip>
              </template>
            </v-card-item>

            <v-divider />

            <v-card-text>
              <v-row density="comfortable">
                <v-col
                  v-for="(label, key) in columns"
                  :key="key"
                  cols="12"
                  :sm="['groups', 'bays'].includes(key) ? 12 : 6"
                >
                  <FormField
                    layout="auto"
                    :label="label"
                    v-slot="{ id: fieldId }"
                  >
                    <v-text-field
                      :id="fieldId"
                      v-model="fields[key]"
                      :disabled="selected < 0 || !rows.length"
                      :type="['name', 'zone', 'groups', 'bays'].includes(key) ? 'text' : 'number'"
                      density="compact"
                      variant="outlined"
                      hide-details="auto"
                    />
                  </FormField>
                </v-col>
              </v-row>
            </v-card-text>
          </v-card>
        </v-col>

        <!-- 설정 오류 안내 -->
        <v-col
          v-if="error"
          cols="12"
        >
          <v-alert
            type="error"
            density="compact"
            variant="tonal"
            :text="error"
          />
        </v-col>
      </v-row>
    </v-container>
  </AppDialog>
</template>
