<!--
  파일명: TrafficAreaEditor.vue
  설명: 차량 제한 영역 및 선점 경로 편집과 지도 선택 동기화
  작성자: 이희원
  작성일자: 2026-12-13
-->
<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { makeTraffic } from '@/entities/map/model/map-traffic.ts'
import { serializeLegacy } from '@/entities/map/model/legacyWriter.ts'
import { confirmAction, userMessage } from '@/shared/lib/feedback.ts'
import FormField from '@/shared/ui/FormField.vue'
import { useEditor } from '../model/editor.ts'
import {
  readTrafficAreas,
  writeTrafficAreas,
  trafficMembers,
  type TrafficArea,
  type TrafficKind,
} from '../model/trafficData.ts'

const props = defineProps<{ kind: TrafficKind }>()
const areas = defineModel<TrafficArea[]>({ required: true })
const editor = useEditor()

// 영역을 바꿀 때 이전 경로의 삭제 선택 해제
const index = ref(0)
const picked = ref<string[]>([])
const query = ref('')
const error = ref('')
const rebuilding = ref(false)
const current = computed(() => areas.value[index.value])
const occupation = computed(() => props.kind === 'pof')
const referenceState = computed(() => {
  try {
    return { members: trafficMembers(editor.document, props.kind, false), error: '' }
  } catch (cause) {
    return {
      members: new Map<string, number[]>(),
      error: userMessage(cause, '연결 상태를 확인하세요.'),
    }
  }
})
const references = computed(() => referenceState.value.members)
const choices = computed(() =>
  areas.value.map((area, i) => ({ title: i + 1 + ' · ' + area.members.length + '개', value: i })),
)
const entries = computed(
  () =>
    current.value?.members.map((key) => ({
      title: 'UID ' + key + ' · ' + (references.value.get(key)?.join(' → ') ?? '참조 없음'),
      value: key,
    })) ?? [],
)
const available = computed(() => {
  const selection = new Set(editor.selectedNodeIds)
  const edge = editor.selectedEdge
  return [...references.value]
    .filter(([, ids]) =>
      edge && occupation.value
        ? ids.length === 2 && ids[0] === edge.to && ids[1] === edge.from
        : ids.every((id) => selection.has(id)),
    )
    .map(([key]) => key)
})

/** 현재 선택 범위에 관계없이 지도 전체의 Blocking 기준으로 자동 선점 구간만 재구성 */
const rebuild = async () => {
  if (rebuilding.value || editor.editBlockReason || !occupation.value) return
  const current = editor.captureMapContext()
  const source = editor.sourceName
  const token = editor.projectToken
  const draft = JSON.stringify(areas.value)
  rebuilding.value = true
  error.value = ''
  try {
    if (
      areas.value.length &&
      !(await confirmAction({
        title: '선점 경로 재계산',
        message: '수동 보호 구간을 유지하고 자동 구간을 다시 계산하시겠습니까?',
        action: '재계산',
      }))
    )
      return
    const saved =
      token && /\.jmapx$/i.test(source)
        ? await window.desktop?.readProjectBlockData?.(token, source, 'blk')
        : undefined
    if (
      !current() ||
      editor.editBlockReason ||
      source !== editor.sourceName ||
      draft !== JSON.stringify(areas.value)
    )
      throw Error('지도 또는 편집 내용이 변경되었습니다. 다시 계산하세요.')
    const previous = writeTrafficAreas(areas.value, 'pof', trafficMembers(editor.document, 'pof'))
    const { content } = serializeLegacy(editor.document, editor.legacySource)
    const { pof } = makeTraffic(content, saved?.content, previous)
    areas.value = readTrafficAreas(pof, 'pof')
    index.value = 0
    picked.value = []
  } catch (cause) {
    error.value = userMessage(cause, '선점 구간과 Blocking 연결을 확인하세요.')
  } finally {
    rebuilding.value = false
  }
}

/** 신규 제한 영역 또는 수동 선점 구간 추가 */
const add = () => {
  areas.value.push({ setting: occupation.value ? 1 : -1, members: [] })
  index.value = areas.value.length - 1
}

/** 현재 선택한 영역만 제거하고 다음 유효 번호 선택 */
const remove = () => {
  areas.value.splice(index.value, 1)
  index.value = Math.max(0, Math.min(index.value, areas.value.length - 1))
  picked.value = []
}

/** 기존 항목을 유지하거나 현재 지도 선택으로 대상 영역 구성 */
const assign = (append: boolean) => {
  if (!current.value || !available.value.length) return
  current.value.members = [
    ...new Set([...(append ? current.value.members : []), ...available.value]),
  ]
  picked.value = []
}

/** 저장 순서를 보존하면서 선택한 UID 및 경로만 제거 */
const removeMembers = () => {
  const selected = new Set(picked.value)
  current.value.members = current.value.members.filter((key) => !selected.has(key))
  picked.value = []
}

/** 현재 영역의 유효한 UID를 지도 노드 번호로 변환하여 강조 */
const highlight = (all = false) => {
  const keys = all ? areas.value.flatMap((area) => area.members) : current.value.members
  const ids = [...new Set(keys.flatMap((key) => references.value.get(key) ?? []))]
  editor.clearSelection()
  editor.selectedIds = ids
}

/** UID 검색 결과에서 다음 일치 영역으로 이동 */
const findNext = () => {
  for (let offset = 1; offset <= areas.value.length; offset++) {
    const i = (index.value + offset) % areas.value.length
    if (areas.value[i].members.some((key) => key.split(',').includes(query.value.trim()))) {
      index.value = i
      highlight()
      return
    }
  }
  editor.message = '일치하는 영역이 없습니다.'
}

/** 선점 구간 내 경로 중복 정리 및 빈 구간 제거 */
const clean = () => {
  areas.value = areas.value
    .filter((area) => area.members.length)
    .map((area) => ({ ...area, members: [...new Set(area.members)] }))
  index.value = 0
  picked.value = []
}

watch(index, () => {
  picked.value = []
})
</script>
<template>
  <div class="d-flex flex-column ga-2">
    <v-alert
      v-if="error || referenceState.error"
      type="error"
      density="compact"
    >
      {{ error || referenceState.error }}
    </v-alert>
    <div
      v-if="occupation"
      class="d-flex ga-2 align-center flex-wrap"
    >
      <v-btn
        data-testid="po-generate"
        :loading="rebuilding"
        @click="rebuild"
      >
        선점 경로 생성
      </v-btn>
      <v-btn
        :disabled="!areas.length"
        @click="highlight(true)"
      >
        전체 표시
      </v-btn>
      <span class="text-caption">자동 구간 재계산 시 기존 번호와 수동 보호 경로 유지</span>
    </div>
    <div class="d-flex ga-2 align-center">
      <v-select
        aria-label="영역 선택"
        v-model="index"
        :items="choices"
        hide-details
      />
      <v-btn
        data-testid="traffic-add"
        @click="add"
      >
        영역 추가
      </v-btn>
      <v-btn
        :disabled="!current"
        color="error"
        @click="remove"
      >
        영역 삭제
      </v-btn>
      <v-btn
        v-if="occupation"
        @click="clean"
      >
        중복·빈 구간 정리
      </v-btn>
    </div>
    <div class="d-flex ga-2 align-center">
      <FormField
        label="노드 UID"
        v-slot="{ id }"
        class="flex-grow-1"
      >
        <v-text-field
          :id="id"
          v-model="query"
          hide-details
          @keydown.enter.prevent="findNext"
        />
      </FormField>
      <v-btn
        :disabled="!query"
        @click="findNext"
      >
        다음 찾기
      </v-btn>
    </div>
    <template v-if="current">
      <FormField
        v-if="!occupation"
        label="최대 차량 대수"
        v-slot="{ id }"
      >
        <v-text-field
          :id="id"
          v-model.number="current.setting"
          data-testid="traffic-limit"
          type="number"
          min="-1"
          hide-details
        />
      </FormField>
      <v-checkbox
        v-else
        v-model="current.setting"
        :true-value="1"
        :false-value="0"
        label="수동 설정 보호"
        hide-details
      />
      <div class="d-flex flex-wrap ga-1">
        <v-btn @click="highlight()">지도에 표시</v-btn>
        <v-btn
          :disabled="!available.length"
          @click="assign(false)"
        >
          지도 선택으로 교체
        </v-btn>
        <v-btn
          data-testid="traffic-append"
          :disabled="!available.length"
          @click="assign(true)"
        >
          선택 추가 ({{ available.length }})
        </v-btn>
        <v-btn
          color="error"
          :disabled="!picked.length"
          @click="removeMembers"
        >
          선택 삭제
        </v-btn>
      </div>
      <v-list
        v-model:selected="picked"
        select-strategy="independent"
        max-height="300"
        density="compact"
      >
        <v-virtual-scroll
          :items="entries"
          :height="Math.min(264, entries.length * 40)"
          :item-height="40"
        >
          <template #default="{ item }">
            <v-list-item
              :title="item.title"
              :value="item.value"
            />
          </template>
        </v-virtual-scroll>
      </v-list>
      <span
        v-if="!entries.length"
        class="text-caption"
      >
        지도에서 UID가 있는 {{ occupation ? '경로' : '노드' }}를 선택한 후 추가하세요.
      </span>
    </template>
  </div>
</template>
