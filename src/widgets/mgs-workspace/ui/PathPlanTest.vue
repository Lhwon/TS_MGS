<!--
 * 파일명: PathPlanTest.vue
 * 설명: 지도에서 출발과 도착 노드를 선택하고 계획 경로와 차량 Bay를 확인하는 작업창
 * 작성자: 이희원
 * 작성일자: 2026-11-23
-->
<script setup lang="ts">
import { userMessage } from '@/shared/lib/feedback.ts'
import { computed, onBeforeUnmount, ref, toRef, watch } from 'vue'
import { mdiArrowRight, mdiDeleteOutline, mdiPlus, mdiSkipNext } from '@mdi/js'
import AppDialog from '@/shared/ui/AppDialog.vue'
import FormField from '@/shared/ui/FormField.vue'
import { blockPlanner, buildFeatureMap } from '@/features/map-editor/model/blockPath.ts'
import {
  pathConnections,
  shortestMapPath,
  vehicleHeading,
} from '@/features/map-editor/model/operations.ts'
import { useEditor } from '@/features/map-editor/model/editor.ts'
import { useMapDialogKeys } from '@/features/map-editor/model/useMapDialogKeys.ts'

// 지도 편집 상태 및 경로 시험 기능
const editor = useEditor()

// 가상 노드 및 곡선 노드의 결과 목록 표시 여부
const showVirtual = ref(false)
const showCurve = ref(false)

// 경로 자동 재생 및 단계별 표시 여부
const useBlocks = ref(!!editor.document.legacy)
const savedBlocks = ref('')
const loadingBlocks = ref(false)
const blockError = ref('')
const animate = ref(true)
const stepByStep = ref(false)

// 차량 Bay 입력값과 시험에 적용할 Bay 목록
const bay = ref<string | number | null>(null)
const vehicleBays = ref<number[]>([])

// 현재 지도에 표시된 경로 노드 수
const shownNodes = toRef(editor, 'pathPlanShown')

// 식별자 기준 지도 노드 조회 정보
const nodesById = computed(() => new Map(editor.document.nodes.map((node) => [node.id, node])))

// 원본 지도는 Block PP 해제 시에도 JMAPX의 계획 방향 유지
const basis = computed(() => (useBlocks.value || editor.document.legacy ? 'planning' : 'editor'))
const connections = computed(() => pathConnections(editor.document, basis.value))

/** 경로별 제어각을 계산하고 도착 차량에는 직전 구간의 방향 적용 */
const vehicleRoute = (ids: number[]) => {
  let heading = 0
  return ids.map((id, index) => {
    const node = nodesById.value.get(id)
    if (!node) throw Error('경로에 포함된 노드를 찾을 수 없습니다.')
    const nextId = ids[index + 1]
    const links = connections.value.get(id)
    const link = ids.length === 1 ? links?.[0] : links?.find((item) => item.target === nextId)
    const next = nodesById.value.get(link?.target ?? nextId)
    if (next) {
      const control = link?.edge.controls?.[link.reverse ? 'backward' : 'forward']
      heading = vehicleHeading(node, next, control)
    }
    return { id, x: node.x, y: node.y, heading }
  })
}

// 출발 및 도착 노드 변경 시 동일한 구간 자료 재사용
const planner = computed(() =>
  blockPlanner(
    editor.document,
    savedBlocks.value || buildFeatureMap(editor.document, editor.legacySource),
  ),
)

// 출발 및 도착 노드와 차량 Bay를 기준으로 계산한 경로 시험 결과
const result = computed(() => {
  const [start, goal] = editor.pathPlanTargets

  if (start === undefined || goal === undefined) return null

  try {
    if (start === goal) throw new Error('출발 노드와 도착 노드가 같습니다.')

    if (useBlocks.value) {
      if (loadingBlocks.value) return null
      if (blockError.value) throw Error(blockError.value)
      return { path: planner.value(start, goal, vehicleBays.value), error: '' }
    }
    return {
      path: shortestMapPath(editor.document, start, goal, vehicleBays.value, basis.value),
      error: '',
    }
  } catch (cause) {
    return {
      path: null,
      error: userMessage(
        cause,
        '경로를 계산할 수 없습니다. 출발 노드와 도착 노드를 확인해 주세요.',
      ),
    }
  }
})

// 가상 노드와 곡선 노드 표시 설정을 반영한 결과 목록
const rows = computed(() =>
  (result.value?.path?.nodes ?? []).flatMap((id) => {
    const node = nodesById.value.get(id)

    if (
      !node ||
      (node.curve && !showCurve.value) ||
      (node.virtual && !node.curve && !showVirtual.value)
    ) {
      return []
    }

    return [node]
  }),
)

// Bay 입력 범위 및 중복 여부 검증
const canAddBay = computed(() => {
  const value = Number(bay.value)

  return (
    Number.isSafeInteger(value) && value >= 1 && value <= 999 && !vehicleBays.value.includes(value)
  )
})

/**
 * 경로 시험에 선택한 노드 및 지도에 표시한 경로 초기화
 */
const clear = () => {
  editor.pathPlanTargets = []
  editor.pathPlanRoute = []
  shownNodes.value = 0
}

/**
 * 유효한 차량 Bay 번호를 숫자로 변환하여 중복 없이 시험 범위에 추가
 */
const addBay = () => {
  if (!canAddBay.value) return

  vehicleBays.value = [...vehicleBays.value, Number(bay.value)].sort((a, b) => a - b)
}

// 문서 전환 시 원본 지도에서만 Block PP 기본 활성화
watch(
  () => editor.sourceName,
  () => {
    useBlocks.value = !!editor.document.legacy
  },
)

// 편집 후 오래된 FMD 재사용 방지 및 이전 문서의 지연 응답 무효화
watch(
  [
    () => editor.pathPlanOpen,
    () => editor.mapRevision,
    () => editor.projectToken,
    () => editor.sourceName,
    useBlocks,
  ],
  async ([open, , token, name, enabled], _, cleanup) => {
    let stale = false
    cleanup(() => {
      stale = true
    })
    savedBlocks.value = ''
    blockError.value = ''
    loadingBlocks.value = false
    if (
      !enabled ||
      !open ||
      editor.dirty ||
      !token ||
      !name.toLowerCase().endsWith('.jmapx') ||
      !window.desktop?.readProjectBlockData
    )
      return
    loadingBlocks.value = true
    try {
      const file = await window.desktop.readProjectBlockData(token, name, 'fmd')
      if (!stale && file) savedBlocks.value = file.content
    } catch (cause) {
      if (!stale) blockError.value = userMessage(cause, '프로젝트 FMD를 확인하세요.')
    } finally {
      if (!stale) loadingBlocks.value = false
    }
  },
  { immediate: true },
)

// 경로 계산 결과와 재생 설정에 따른 지도 표시 범위 및 타이머 갱신
watch(
  [() => editor.pathPlanOpen, result, animate, stepByStep, () => editor.pathPlanTargets],
  ([open, route, , , targets], _, onCleanup) => {
    const nodes = open ? (route?.path?.nodes ?? targets.slice(0, 1)) : []
    try {
      editor.pathPlanRoute = vehicleRoute(nodes)
    } catch (cause) {
      editor.pathPlanRoute = []
      shownNodes.value = 0
      editor.message = userMessage(cause, '차량의 진행 방향을 확인하세요.')
      return
    }

    shownNodes.value = animate.value || stepByStep.value ? Math.min(nodes.length, 1) : nodes.length

    // 단계별 표시가 아닌 자동 재생 모드에서만 경로 노드를 순차적으로 표시
    if (!stepByStep.value && animate.value && nodes.length > shownNodes.value) {
      const timer = window.setInterval(() => {
        shownNodes.value++

        if (shownNodes.value >= nodes.length) window.clearInterval(timer)
      }, 100)

      // 재생 설정 변경 또는 팝업 종료 시 이전 타이머 해제
      onCleanup(() => window.clearInterval(timer))
    }
  },
  { immediate: true },
)

// 닫은 시험의 출발점과 도착점이 다음 실행에 남지 않도록 초기화
watch(
  () => editor.pathPlanOpen,
  (open) => {
    if (!open) clear()
  },
)

useMapDialogKeys('path-plan-test', (key, modifier) => {
  if (key !== 'p' || modifier || !editor.pathPlanOpen) return false
  editor.pathPlanOpen = false
  return true
})

// 지도 변경 시 이전 경로 시험 결과 초기화
watch(() => editor.mapRevision, clear)

// 컴포넌트 해제 시 경로 시험 종료 및 지도 표시 초기화
onBeforeUnmount(() => {
  editor.pathPlanOpen = false
  clear()
})
</script>

<template>
  <AppDialog
    v-model="editor.pathPlanOpen"
    title="경로 계획 시험"
    max-width="352"
    :retain-focus="false"
    scroll-strategy="none"
    content-class="mgs-path-plan-overlay"
    card-test-id="path-plan-test"
    cancel-label="Close"
    :show-apply="false"
  >
    <v-container
      fluid
      class="pa-0"
    >
      <!-- 출발 및 도착 노드 선택 상태 -->
      <v-sheet
        border
        rounded="lg"
        color="transparent"
        class="pa-3 mb-3"
      >
        <v-row
          no-gutters
          align="center"
        >
          <v-col class="pa-0">
            <v-list-item
              :subtitle="
                editor.pathPlanTargets[0] !== undefined ? `N${editor.pathPlanTargets[0]}` : '미선택'
              "
              density="compact"
              class="pa-0"
            >
              <template #title>
                <span class="text-caption text-medium-emphasis">Start Node</span>
              </template>
            </v-list-item>
          </v-col>

          <v-col
            cols="auto"
            class="px-3"
          >
            <v-icon
              :icon="[mdiArrowRight]"
              class="text-medium-emphasis"
              size="20"
            />
          </v-col>

          <v-col class="pa-0">
            <v-list-item
              :subtitle="
                editor.pathPlanTargets[1] !== undefined ? `N${editor.pathPlanTargets[1]}` : '미선택'
              "
              density="compact"
              class="pa-0"
            >
              <template #title>
                <span class="text-caption text-medium-emphasis">End Node</span>
              </template>
            </v-list-item>
          </v-col>
        </v-row>

        <v-divider class="my-2" />

        <v-card-text class="pa-0 text-caption text-medium-emphasis">
          {{
            editor.pathPlanTargets.length === 0
              ? '출발 노드는 좌클릭, 도착 노드는 우클릭하세요.'
              : editor.pathPlanTargets.length === 1
                ? '도착 노드를 우클릭하세요.'
                : '출발점 변경은 좌클릭, 도착점 변경은 우클릭하세요.'
          }}
        </v-card-text>
        <div
          v-if="editor.document.units !== 'mm'"
          class="text-caption text-warning"
        >
          차량 외곽을 표시하려면 도면 축척을 mm로 지정하세요.
        </div>
      </v-sheet>

      <v-row density="comfortable">
        <!-- 경로 계산 결과 및 노드 목록 -->
        <v-col cols="12">
          <v-card
            variant="outlined"
            rounded="lg"
            height="100%"
          >
            <v-card-item class="px-3 py-2">
              <v-card-title class="text-caption font-weight-bold">Path Result</v-card-title>

              <template #append>
                <v-chip
                  v-if="result?.path"
                  size="x-small"
                  variant="tonal"
                  color="primary"
                >
                  {{ rows.length }} Nodes
                </v-chip>
              </template>
            </v-card-item>

            <v-divider />

            <v-card-text
              v-if="result?.error"
              class="pa-3"
            >
              <v-alert
                type="error"
                variant="tonal"
                density="compact"
                :text="result.error"
              />
            </v-card-text>

            <template v-else-if="result?.path">
              <v-card-text class="pa-3">
                <v-sheet
                  color="transparent"
                  class="d-flex align-center justify-space-between flex-wrap ga-1"
                >
                  <span class="text-caption text-medium-emphasis">Total Distance</span>
                  <span class="text-body-2 font-weight-bold text-primary">
                    {{ Math.round(result.path.distance).toLocaleString() }} {{ result.path.units }}
                  </span>
                </v-sheet>
              </v-card-text>

              <v-divider />

              <v-table
                density="compact"
                fixed-header
                height="144"
                class="text-caption"
              >
                <thead>
                  <tr>
                    <th class="text-center">Order</th>
                    <th class="text-center">Node ID</th>
                    <th class="text-center">Real ID</th>
                  </tr>
                </thead>
                <tbody>
                  <tr
                    v-for="(node, index) in rows"
                    :key="node.id"
                  >
                    <td class="text-center">{{ index + 1 }}</td>
                    <td class="text-center">{{ node.id }}</td>
                    <td class="text-center">{{ node.realId ?? '—' }}</td>
                  </tr>
                  <tr v-if="!rows.length">
                    <td
                      colspan="3"
                      class="text-center text-medium-emphasis"
                    >
                      표시할 노드가 없습니다.
                    </td>
                  </tr>
                </tbody>
              </v-table>
            </template>

            <v-sheet
              v-else
              min-height="68"
              color="transparent"
              class="d-flex align-center justify-center pa-4"
            >
              <v-card-text class="pa-0 text-center text-caption text-medium-emphasis">
                출발 및 도착 노드를 선택하면
                <br />
                경로 결과가 표시됩니다.
              </v-card-text>
            </v-sheet>
          </v-card>
        </v-col>

        <!-- 경로 시험 옵션 및 차량 Bay 설정 -->
        <v-col cols="12">
          <v-card
            variant="outlined"
            rounded="lg"
          >
            <v-card-item class="px-3 py-2">
              <v-card-title class="text-caption font-weight-bold">Planning Options</v-card-title>
            </v-card-item>

            <v-divider />

            <v-card-text class="pa-2">
              <div class="plan-options">
                <v-checkbox
                  label="Use Block PP"
                  v-model="useBlocks"
                  data-testid="use-block-pp"
                  :disabled="editor.document.units !== 'mm'"
                />
                <v-checkbox
                  v-model="animate"
                  label="Use Animation"
                />
                <v-checkbox
                  v-model="stepByStep"
                  label="One step by step"
                />
                <v-checkbox
                  v-model="showVirtual"
                  label="Show Virtual Node"
                />
                <v-checkbox
                  v-model="showCurve"
                  label="Show Curve Node"
                />
              </div>

              <v-sheet
                v-if="stepByStep"
                color="transparent"
                class="d-flex align-center ga-2 mt-2"
              >
                <v-chip
                  size="small"
                  variant="text"
                >
                  {{ result?.path ? shownNodes : 0 }} / {{ result?.path?.nodes.length ?? 0 }}
                </v-chip>
                <v-spacer />
                <v-btn
                  :prepend-icon="[mdiSkipNext]"
                  size="small"
                  variant="tonal"
                  color="primary"
                  :disabled="!result?.path || shownNodes >= result.path.nodes.length"
                  @click="shownNodes++"
                >
                  Next
                </v-btn>
              </v-sheet>
            </v-card-text>

            <v-divider />

            <v-card-item class="px-3 py-2">
              <v-card-title class="text-caption font-weight-bold">Vehicle Bay</v-card-title>

              <template #append>
                <v-btn
                  :icon="[mdiDeleteOutline]"
                  size="small"
                  density="compact"
                  variant="text"
                  title="차량 Bay 비우기"
                  aria-label="Clear Vehicle Bay"
                  :disabled="!vehicleBays.length"
                  @click="vehicleBays = []"
                />
              </template>
            </v-card-item>

            <v-card-text class="px-3 pt-0 pb-3">
              <v-sheet
                color="transparent"
                class="d-flex flex-wrap ga-1 mb-2"
              >
                <v-chip
                  v-if="!vehicleBays.length"
                  size="small"
                  variant="tonal"
                >
                  All
                </v-chip>
                <v-chip
                  v-for="id in vehicleBays"
                  :key="id"
                  size="small"
                  variant="tonal"
                  color="primary"
                >
                  {{ id }}
                </v-chip>
              </v-sheet>

              <FormField
                label="Bay No."
                :label-width="56"
                v-slot="{ id: fieldId }"
              >
                <v-text-field
                  :id="fieldId"
                  v-model="bay"
                  type="number"
                  min="1"
                  max="999"
                  step="1"
                  density="compact"
                  variant="outlined"
                  hide-details
                  placeholder="1–999"
                  @keydown.enter.prevent="addBay"
                >
                  <template #append-inner>
                    <v-btn
                      :icon="[mdiPlus]"
                      size="small"
                      density="compact"
                      variant="text"
                      color="primary"
                      title="차량 Bay 추가"
                      aria-label="Add Vehicle Bay"
                      :disabled="!canAddBay"
                      @click="addBay"
                    />
                  </template>
                </v-text-field>
              </FormField>
            </v-card-text>
          </v-card>
        </v-col>
      </v-row>
    </v-container>

    <!-- 경로 초기화 버튼을 공통 팝업 하단 액션 영역에 배치 -->
    <template #actions>
      <v-btn
        :prepend-icon="[mdiDeleteOutline]"
        size="small"
        variant="text"
        :disabled="!editor.pathPlanTargets.length"
        @click="clear"
      >
        Path Clear
      </v-btn>
    </template>
  </AppDialog>
</template>

<style scoped lang="scss">
.plan-options {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(140px, 1fr));
}

// 지도 선택을 위한 기존 경로 시험 팝업 위치 유지
:global(.mgs-path-plan-overlay) {
  align-self: flex-end;
  inset-inline-start: 0;
  margin-block-end: 36px;
}
</style>
