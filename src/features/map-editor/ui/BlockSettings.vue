<!--
  파일명: BlockSettings.vue
  설명: 선택한 Blocking 유형과 소속 Block의 경로 제어값 편집 및 원본 열 보존
  작성자: 이희원
  작성일자: 2026-12-13
-->
<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { confirmAction, userMessage } from '@/shared/lib/feedback.ts'
import { downloadJson } from '@/shared/lib/files/fileDialogs.ts'
import FormField from '@/shared/ui/FormField.vue'
import { useEditor } from '../model/editor.ts'
import { DEFAULT_AES_VEHICLE, readAesVehicle } from '../model/aes.ts'
import {
  blockingTypes,
  editBlocks,
  readBlockReview,
  type BlockReviewType,
} from '../model/blockReview.ts'
import { nativeInteger } from '../model/contextFiles.ts'

type Review = ReturnType<typeof readBlockReview>
const props = defineProps<{
  format: BlockReviewType
  row?: Review['rows'][number]
  name: string
  project?: string
  version?: string
}>()
const text = defineModel<string>({ required: true })
const editor = useEditor()

// 두 파일은 기존 MGS의 저장 버튼과 동일하게 독립적으로 확정
const feature = ref('')
const featureName = ref('')
const version = ref(props.version)
const featureVersion = ref<string>()
const initial = ref(text.value)
const originalFeature = ref('')
const block = ref<number>()
const code = ref(0)
const field = ref(0)
const value = ref('0')
const busy = ref(false)
const message = ref('')
const fields = ['Push Node', 'Avoid Node', 'Wait Node', 'Limit Num VHL', 'Block Weight']
const grouped = computed(() => props.format === 'blk')
const ids = computed(() => (props.row ? (grouped.value ? props.row.blockIds : [props.row.id]) : []))
const records = computed(() => (feature.value ? readBlockReview(feature.value, 'fmd').rows : []))
const settings = computed(() =>
  grouped.value
    ? records.value.find((item) => item.id === block.value)?.settings
    : props.row?.settings,
)
const disabled = computed(() => busy.value || !!editor.editBlockReason)

/** 연동 대상 Feature Map의 유효성을 먼저 확인한 뒤 편집 버전 갱신 */
const loadFeature = (content: string, name: string, stamp?: string) => {
  if (content) readBlockReview(content, 'fmd')
  originalFeature.value = feature.value = content
  featureName.value = name
  featureVersion.value = stamp
}

/** 현재 검토 중인 Blocking과 함께 사용할 FMD 선택 */
const readFeature = async (event: Event) => {
  const input = event.target
  if (!(input instanceof HTMLInputElement)) return
  const file = input.files?.[0]
  input.value = ''
  if (!file || busy.value) return
  busy.value = true
  try {
    if (
      feature.value !== originalFeature.value &&
      !(await confirmAction({
        title: 'FMD 교체',
        message: '저장 전 FMD 변경을 버리고 다른 파일을 여시겠습니까?',
        action: '열기',
      }))
    )
      return
    if (file.size > 32 * 1024 * 1024 || !/\.fmd$/i.test(file.name))
      throw Error('32MB 이하의 FMD 파일을 선택하세요.')
    loadFeature(await file.text(), file.name)
    message.value = ''
  } catch (cause) {
    message.value = userMessage(cause, 'FMD 파일을 확인하세요.')
  } finally {
    busy.value = false
  }
}

/** DEPTH 진입 노드에서 차량 두 대 길이와 검출 거리를 넘는 일반 노드 검색 */
const depthPush = (entries: number[]) => {
  if (entries.length !== 1) return 0
  const vehicle = editor.vehicleIni ? readAesVehicle(editor.vehicleIni) : DEFAULT_AES_VEHICLE
  const distance = Math.max(vehicle.width, vehicle.height) * 2 + vehicle.detectionDistance
  const nodes = new Map(editor.document.nodes.map((node) => [node.id, node]))
  let fallback = -1
  for (const { traversal } of records.value) {
    if (!traversal || traversal.start !== entries[0] || traversal.type !== 0) continue
    const found = traversal.nodes.find((id, i) => {
      const point = nodes.get(id)
      return point && !point.virtual && !point.curve && traversal.distances[i] > distance
    })
    if (found !== undefined) return found
    if (fallback === -1) fallback = traversal.end
  }
  return fallback
}

/** 유형 변경 시 소속 Block의 수동 설정 초기화와 유형 변경을 한 번에 검증 */
const changeType = async () => {
  const row = props.row
  if (disabled.value || !row || !grouped.value) return
  if (
    !(await confirmAction({
      title: 'Blocking 유형 변경',
      message:
        '소속 Block의 Push, Avoid, Wait와 차량 한도를 초기화합니다. BLK와 FMD 변경은 별도로 저장하세요.',
      action: '변경',
    }))
  )
    return
  if (disabled.value || props.row !== row) return
  try {
    const push = code.value === 4 ? depthPush(row.entry ?? []) : 0
    const updated = editBlocks(text.value, 'blk', [row.id], [code.value])
    if (ids.value.length)
      feature.value = editBlocks(feature.value, 'fmd', ids.value, [push, 0, 0, 0])
    text.value = updated
    message.value = '유형과 소속 Block 설정을 편집본에 반영했습니다.'
  } catch (cause) {
    message.value = userMessage(cause, '소속 Block과 FMD를 확인하세요.')
  }
}

/** 소속 Block 전부 또는 선택 행에서 지정한 열만 갱신 */
const apply = (all: boolean) => {
  if (disabled.value || !block.value) return
  try {
    const updated = editBlocks(
      grouped.value ? feature.value : text.value,
      'fmd',
      all ? ids.value : [block.value],
      [nativeInteger(value.value)],
      field.value,
    )
    if (grouped.value) feature.value = updated
    else text.value = updated
    message.value = 'Block 설정을 편집본에 반영했습니다.'
  } catch (cause) {
    message.value = userMessage(cause, 'Block 설정을 확인하세요.')
  }
}

/** 직접 연 파일은 다운로드하고 현재 프로젝트 파일은 조회한 버전과 일치할 때만 교체 */
const save = async (related: boolean) => {
  if (disabled.value) return
  const name = related ? featureName.value : props.name
  const content = related ? feature.value : text.value
  const stamp = related ? featureVersion.value : version.value
  const kind = related ? 'fmd' : props.format
  const current = editor.captureMapContext()
  const source = editor.sourceName
  busy.value = true
  try {
    if (stamp && props.project && window.desktop?.writeMapData) {
      if (
        !(await confirmAction({
          title: 'Block 자료 저장',
          message: name + ' 파일에 변경사항을 저장하시겠습니까?',
          action: '저장',
        }))
      )
        return
      if (
        !current() ||
        editor.sourceName !== source ||
        editor.editBlockReason ||
        props.project !== editor.projectToken
      )
        return
      const next = await window.desktop.writeMapData(props.project, source, kind, content, stamp)
      if (related) featureVersion.value = next
      else version.value = next
      if (related) originalFeature.value = content
      else initial.value = content
      message.value = name + ' 저장 완료'
    } else {
      downloadJson(content, name)
      message.value = name + ' 다운로드 요청'
    }
  } catch (cause) {
    message.value = userMessage(cause, 'Block 자료를 저장하지 못했습니다.')
  } finally {
    busy.value = false
  }
}

watch(
  () => props.row,
  (row) => {
    code.value = row?.code ?? 0
    block.value = ids.value[0]
  },
  { immediate: true },
)
watch(
  [settings, field],
  () => {
    value.value = String(settings.value?.[field.value] ?? 0)
  },
  { immediate: true },
)
watch(
  () => props.project,
  async (token) => {
    if (!grouped.value || !token || !window.desktop?.readMapData) return
    busy.value = true
    try {
      const file = await window.desktop.readMapData(token, editor.sourceName, 'fmd')
      loadFeature(
        file.content,
        editor.sourceName.replace(/\.jmapx$/i, '.fmd'),
        file.version ?? undefined,
      )
    } catch (cause) {
      message.value = userMessage(cause, '소속 FMD 자료를 열 수 없습니다.')
    } finally {
      busy.value = false
    }
  },
  { immediate: true },
)
</script>
<template>
  <div class="d-flex align-center flex-wrap ga-2 my-2">
    <template v-if="grouped">
      <v-btn
        tag="label"
        :disabled="busy"
      >
        {{ featureName || '소속 FMD 열기' }}
        <input
          type="file"
          accept=".fmd"
          class="d-none"
          @change="readFeature"
        />
      </v-btn>
      <FormField
        label="Blocking 유형"
        v-slot="{ id }"
      >
        <v-select
          :id="id"
          v-model="code"
          :items="blockingTypes.map((title, value) => ({ title, value }))"
          hide-details
        />
      </FormField>
      <v-btn
        :disabled="disabled || !row || (!feature && !!ids.length)"
        @click="changeType"
      >
        유형 변경
      </v-btn>
      <FormField
        label="소속 Block"
        v-slot="{ id }"
      >
        <v-select
          :id="id"
          v-model="block"
          :items="ids"
          hide-details
        />
      </FormField>
    </template>
    <template v-if="settings">
      <FormField
        label="설정 항목"
        v-slot="{ id }"
      >
        <v-select
          :id="id"
          v-model="field"
          :items="fields.map((title, value) => ({ title, value }))"
          hide-details
        />
      </FormField>
      <FormField
        label="설정값"
        v-slot="{ id }"
      >
        <v-text-field
          :id="id"
          data-testid="block-value"
          v-model="value"
          type="number"
          hide-details
        />
      </FormField>
      <v-btn
        :disabled="disabled"
        @click="apply(false)"
      >
        Block 반영
      </v-btn>
      <v-btn
        v-if="grouped"
        :disabled="disabled"
        @click="apply(true)"
      >
        소속 전체 반영
      </v-btn>
    </template>
    <v-btn
      :disabled="disabled || text === initial"
      @click="save(false)"
    >
      {{ format.toUpperCase() }} 저장
    </v-btn>
    <v-btn
      v-if="grouped"
      :disabled="disabled || feature === originalFeature"
      @click="save(true)"
    >
      FMD 저장
    </v-btn>
    <span role="status">{{ message }}</span>
  </div>
</template>
