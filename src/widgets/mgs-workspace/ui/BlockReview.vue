<!--
  파일명: BlockReview.vue
  설명: 원본 Block과 Blocking 검토 자료의 조회 및 지도 노드 표시
  작성자: 이희원
  작성일자: 2026-11-23
-->
<script setup lang="ts">
import { userMessage } from '@/shared/lib/feedback.ts'
import FormField from '@/shared/ui/FormField.vue'
import AppDialog from '@/shared/ui/AppDialog.vue'
import { computed, ref, shallowRef, watch } from 'vue'
import { MAX_FILE_BYTES } from '@/entities/map/model/map.ts'
import {
  readBlockReview,
  occupationExceptions,
  type BlockReviewType,
} from '@/features/map-editor/model/blockReview.ts'
import {
  makeAesData,
  readAesVehicle,
  DEFAULT_AES_VEHICLE,
} from '@/features/map-editor/model/aes.ts'
import { buildFeatureMap } from '@/features/map-editor/model/blockPath.ts'
import BlockSettings from '@/features/map-editor/ui/BlockSettings.vue'
import { useEditor } from '@/features/map-editor/model/editor.ts'

const props = defineProps<{ exceptions?: boolean }>()
const type = defineModel<BlockReviewType | null>({ required: true })
const emit = defineEmits<{ focus: [nodeId: number] }>()
const editor = useEditor()
const fileInput = ref<HTMLInputElement>()
const search = ref('')
const selectedId = ref<number>()
const fileName = ref('')
const content = ref('')
const version = ref<string>()
const record = ref(0)
const error = ref('')
const loading = ref(false)
const currentPage = ref(0)
const pageSize = 60
const review = shallowRef<ReturnType<typeof readBlockReview>>()
const vehicleFile = ref<HTMLInputElement>()
const vehicle = ref(DEFAULT_AES_VEHICLE)
let request = 0

const open = computed({
  get: () => type.value !== null,
  set: (value) => {
    if (!value) type.value = null
  },
})
const filtered = computed(() => {
  const query = search.value.trim().toLowerCase()
  return (review.value?.rows ?? []).filter(
    (row) => !query || row.cells.some((value) => String(value).toLowerCase().includes(query)),
  )
})
const totalPages = computed(() => Math.max(1, Math.ceil(filtered.value.length / pageSize)))
const pageRows = computed(() =>
  filtered.value.slice(currentPage.value * pageSize, (currentPage.value + 1) * pageSize),
)
const selected = computed(() => review.value?.rows.find((row) => row.id === selectedId.value))
const nodes = computed(() => new Set(editor.document.nodes.map((node) => node.id)))
const knownUids = computed(() => new Set(editor.document.nodes.map((node) => node.uid ?? node.id)))
const validSelection = computed(
  () => selected.value?.nodeIds.filter((id) => nodes.value.has(id)) ?? [],
)
const missingNodes = computed(
  () => selected.value?.nodeIds.filter((id) => id > 0 && !nodes.value.has(id)) ?? [],
)
const missingUids = computed(
  () => selected.value?.nodeUids.filter((uid) => uid > 0 && !knownUids.value.has(uid)) ?? [],
)

/** 현재 화면이 요구한 자료에만 읽기 결과 반영 */
const applyReview = (
  file: { name: string; content: string; version?: string },
  format: BlockReviewType,
  id: number,
) => {
  if (request !== id) return
  review.value = readBlockReview(file.content, format)
  content.value = file.content
  version.value = file.version
  record.value++
  fileName.value = file.name
  currentPage.value = 0
  selectedId.value = undefined
}

/** 직접 선택한 원본 자료의 확장자와 크기 확인 후 검토 */
const openReviewFile = async (event: Event) => {
  const input = event.currentTarget as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  const format = type.value
  if (!file || !format) return
  const id = ++request
  loading.value = true
  error.value = ''
  try {
    if (!file.name.toLowerCase().endsWith('.' + format))
      throw new Error('원본 자료의 확장자를 확인하세요.')
    if (file.size > MAX_FILE_BYTES) throw new Error('Block 자료가 32MB를 초과합니다.')
    applyReview({ name: file.name, content: await file.text() }, format, id)
  } catch (cause) {
    if (request === id)
      error.value = userMessage(
        cause,
        'Block 데이터를 불러올 수 없습니다. 프로젝트 파일을 확인해 주세요.',
      )
  } finally {
    if (request === id) loading.value = false
  }
}

/** AGV 유형별 치수와 충돌 판정용 거리 불러오기 */
const importVehicle = async () => {
  const file = vehicleFile.value?.files?.[0]
  if (!file) return
  try {
    if (file.size > 1024 * 1024) throw Error('AGV 설정은 1MB까지 지원합니다.')
    vehicle.value = readAesVehicle(await file.text())
    error.value = ''
  } catch (cause) {
    error.value = userMessage(cause, '차량 설정을 읽을 수 없습니다.')
  }
}

/** 현재 차량 치수와 End Block으로 선점 제외 표시만 갱신 */
const calculateExceptions = () => {
  if (!review.value) return
  try {
    const aes = makeAesData(editor.document, vehicle.value, editor.legacySource)
    editor.exceptionNodes = occupationExceptions(review.value.rows, aes.review)
    editor.boundaryNodes = []
    error.value = ''
  } catch (cause) {
    error.value = userMessage(cause, '현재 지도와 FMD를 확인하세요.')
  }
}

/** 일반 Block만 편집 대상으로 선택하고 선점 제외 검사는 표시 상태 유지 */
const showOnMap = () => {
  if (props.exceptions) {
    type.value = null
    return
  }
  const ids = validSelection.value
  if (!ids.length) return
  editor.clearSelection()
  editor.selectedIds = ids
  emit('focus', ids[0])
  type.value = null
}

watch(search, () => {
  currentPage.value = 0
})

/** 검토 창의 편집본과 목록 및 강조 대상 동기화 */
const updateReview = (value: string) => {
  if (!type.value) return
  review.value = readBlockReview(value, type.value)
  content.value = value
}

watch([type, () => editor.projectToken, () => editor.sourceName], async ([format, token, name]) => {
  const id = ++request
  review.value = undefined
  vehicle.value = editor.vehicleIni ? readAesVehicle(editor.vehicleIni) : DEFAULT_AES_VEHICLE
  selectedId.value = undefined
  fileName.value = error.value = search.value = ''
  loading.value = false
  if (!format) return
  loading.value = true
  try {
    const project =
      token && name.toLowerCase().endsWith('.jmapx') && (!props.exceptions || !editor.dirty)
    const saved =
      project && window.desktop?.readMapData
        ? await window.desktop.readMapData(token, name, format)
        : undefined
    const result = saved?.version
      ? {
          name: name.replace(/\.jmapx$/i, '.' + format),
          content: saved.content,
          version: saved.version,
        }
      : project && !saved
        ? await window.desktop?.readProjectBlockData?.(token, name, format)
        : undefined
    if (result) applyReview(result, format, id)
    else if (request === id && props.exceptions && format === 'fmd')
      applyReview(
        { name: '현재 지도', content: buildFeatureMap(editor.document, editor.legacySource) },
        format,
        id,
      )
  } catch (cause) {
    if (request === id)
      error.value = userMessage(
        cause,
        'Block 데이터를 불러올 수 없습니다. 프로젝트 파일을 확인해 주세요.',
      )
  } finally {
    if (request === id) loading.value = false
  }
})
</script>

<template>
  <AppDialog
    v-model="open"
    :title="
      props.exceptions
        ? '선점 제외 노드'
        : type === 'blk'
          ? 'Verify Blocking Data'
          : 'Verify Block Data'
    "
    max-width="990"
    card-test-id="mgs-block-review"
    apply-label="Draw"
    :apply-disabled="!props.exceptions && !validSelection.length"
    @apply="showOnMap"
  >
    <div
      v-if="props.exceptions"
      class="d-flex align-center ga-2"
    >
      <input
        type="file"
        class="d-none"
        accept=".ini"
        ref="vehicleFile"
        @change="importVehicle"
      />
      <v-btn @click="vehicleFile?.click()">AGV_TYPE.INI 열기</v-btn>
      <v-btn
        :disabled="!review || loading"
        @click="calculateExceptions"
      >
        AES 기준 재계산
      </v-btn>
      <v-btn
        :disabled="!editor.exceptionNodes.length"
        @click="editor.exceptionNodes = []"
      >
        표시 지우기
      </v-btn>
      <span>
        차량 {{ vehicle.width }} × {{ vehicle.height }} mm · 감지 거리
        {{ vehicle.detectionDistance }} mm
      </span>
    </div>
    <p
      v-if="props.exceptions"
      class="text-caption mt-1"
      role="status"
    >
      선점 제외 표시 {{ editor.exceptionNodes.length }}개 · 현재 지도에서 계산한 결과만 표시합니다.
      FMD에는 제외 표시가 저장되지 않습니다.
    </p>
    <div class="review-toolbar d-flex align-center flex-wrap ga-2 my-3">
      <v-btn
        size="small"
        :loading="loading"
        @click="fileInput?.click()"
      >
        {{ type === 'blk' ? 'BLK Open' : 'FMD Open' }}
      </v-btn>
      <input
        ref="fileInput"
        class="d-none"
        type="file"
        :accept="'.' + type"
        @change="openReviewFile"
      />
      <span class="text-caption">{{ fileName || '원본 DATA 파일을 선택하세요' }}</span>
      <FormField
        v-if="review"
        label="Block 검색"
        v-slot="{ id: fieldId }"
      >
        <input
          :id="fieldId"
          v-model="search"
          class="review-search ml-auto"
          type="search"
          placeholder="IDX 또는 노드 검색"
          aria-label="Block 검색"
        />
      </FormField>
    </div>
    <BlockSettings
      v-if="type && review && !props.exceptions"
      :key="record"
      :format="type"
      :row="selected"
      :name="fileName"
      :project="version ? editor.projectToken : undefined"
      :version="version"
      :model-value="content"
      @update:model-value="updateReview"
    />
    <p
      v-if="error"
      class="text-error"
      role="alert"
    >
      {{ error }}
    </p>
    <div
      v-if="review"
      class="review-table"
    >
      <table>
        <thead>
          <tr>
            <th
              v-for="header in review.headers"
              :key="header"
            >
              {{ header }}
            </th>
          </tr>
        </thead>
        <tbody>
          <tr
            v-for="row in pageRows"
            :key="row.id"
            :class="{ 'selected-review': row.id === selectedId }"
          >
            <td>
              <button
                type="button"
                @click="selectedId = row.id"
              >
                {{ row.id }}
              </button>
            </td>
            <td
              v-for="(cell, index) in row.cells.slice(1)"
              :key="index"
              @click="selectedId = row.id"
            >
              {{ cell }}
            </td>
          </tr>
        </tbody>
      </table>
    </div>
    <div
      v-if="selected"
      class="review-selection mt-2"
    >
      <span>{{ selected.description }} · Node {{ selected.nodeIds.join(', ') || '—' }}</span>
      <p
        v-if="missingNodes.length || missingUids.length"
        class="text-error"
      >
        없는 Node ID {{ missingNodes.join(', ') || '—' }} · 없는 UID
        {{ missingUids.join(', ') || '—' }}
      </p>
    </div>
    <div
      v-if="review"
      class="d-flex align-center justify-space-between flex-wrap ga-2 mt-3"
    >
      <div class="d-flex align-center ga-2">
        <v-btn
          size="x-small"
          :disabled="currentPage <= 0"
          @click="currentPage--"
        >
          Prev
        </v-btn>
        <span>{{ currentPage + 1 }} / {{ totalPages }} · {{ filtered.length }}</span>
        <v-btn
          size="x-small"
          :disabled="currentPage + 1 >= totalPages"
          @click="currentPage++"
        >
          Next
        </v-btn>
      </div>
    </div>
  </AppDialog>
</template>

<style scoped lang="scss">
.review-table {
  max-height: min(52vh, 400px);
  overflow: auto;
  border: 1px solid var(--border);
}

.review-table table {
  min-width: 100%;
  border-collapse: collapse;
  font-size: 12px;
  text-align: center;
  white-space: nowrap;
}

.review-table th {
  position: sticky;
  top: 0;
  background: var(--surface-muted);
}

.review-table :is(th, td) {
  padding: 5px 8px;
  border-bottom: 1px solid var(--border);
}

.review-table button {
  color: var(--accent);
}

.selected-review {
  background: var(--accent-soft);
}

.review-search {
  width: min(210px, 100%);
  padding: 4px 7px;
  border: 1px solid var(--border);
  border-radius: 5px;
  background: var(--input-bg);
  color: var(--text);
}

.review-selection {
  overflow-wrap: anywhere;
  font-size: 12px;
}
</style>
