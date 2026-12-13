<!--
  파일명: MapOperations.vue
  설명: 선택 노드의 일괄 속성과 연결 간격 및 경로 거리를 편집하는 지도 작업창
  작성자: 이희원
  작성일자: 2026-11-18
-->
<script setup lang="ts">
import { confirmDelete } from '@/shared/lib/feedback.ts'
import FormField from '@/shared/ui/FormField.vue'
import AppDialog from '@/shared/ui/AppDialog.vue'
import { computed } from 'vue'
import { useEditor } from '@/features/map-editor/model/editor.ts'
import { NODE_FLAGS, PATH_CONTROLS } from '@/entities/map/model/controls.ts'

import { MAP_CONTROL_ACTIONS } from '../model/automaticControls.ts'
import { useMapOperations } from '../model/useMapOperations.ts'
import { useMapBulkEdit } from '../model/useMapBulkEdit.ts'
import { useAesReview } from '../model/useAesReview.ts'
import { usePortOperations } from '../model/usePortOperations.ts'
import PortOperations from './PortOperations.vue'
import AesReview from './AesReview.vue'
// 작업별 탐색 항목과 적용 범위 표시 조건
interface OperationMenuItem {
  id: ReturnType<typeof useEditor>['operationTab']
  label: string
  description: string
  usesScope?: boolean
}

interface OperationGroup {
  id: string
  label: string
  items: OperationMenuItem[]
}

const emit = defineEmits<{ focus: [nodeId: number] }>()

const editor = useEditor()
const {
  tab,
  scope,
  error,
  result,
  selected,
  ids,
  aroundRadius,
  nearbyRadius,
  start,
  end,
  viewOnly,
  run,
  checkNearby,
  exportAround,
  distance,
} = useMapOperations()
const {
  flags,
  numbers,
  control,
  controlValue,
  realIds,
  automaticAction,
  grid,
  spacing,
  dx,
  dy,
  applyAutomatic,
  applyNodes,
  move,
  subdivide,
  applyControls,
  generateGrid,
  applyRealIds,
  editSelection,
} = useMapBulkEdit(scope, ids, run, (count) =>
  confirmDelete('노드 ' + count + '개', '연결된 경로와 포트도 함께 삭제됩니다.'),
)
const aes = useAesReview(run, error, result)
const ports = usePortOperations(run, (id) => emit('focus', id))
const { approachRoute } = ports
const operationGroups: OperationGroup[] = [
  {
    id: 'node',
    label: '노드 편집',
    items: [
      { id: 'nodes', label: '노드 속성', description: '노드 속성의 일괄 변경', usesScope: true },
      { id: 'move', label: '이동', description: '노드와 연결 포트의 위치 이동', usesScope: true },
      {
        id: 'ids',
        label: 'Real ID',
        description: '정렬 순서와 간격에 따른 Real ID 지정',
        usesScope: true,
      },
      {
        id: 'duplicate',
        label: '복제',
        description: '선택 노드와 연결 구조 복제',
        usesScope: true,
      },
      {
        id: 'delete',
        label: '삭제',
        description: '노드와 종속 경로 및 포트 삭제',
        usesScope: true,
      },
    ],
  },
  {
    id: 'path',
    label: '경로 · 포트',
    items: [
      {
        id: 'spacing',
        label: '노드 간격',
        description: '직선 경로의 노드 간격 조정',
        usesScope: true,
      },
      {
        id: 'control',
        label: '경로 제어',
        description: '경로별 운행 제어값 설정',
        usesScope: true,
      },
      { id: 'automatic', label: '자동 제어 설정', description: '전체 지도에 자동 제어 명령 적용' },
      { id: 'approach', label: '포트 진입', description: '포트 진입 경로와 차량 방향 설정' },
    ],
  },
  {
    id: 'data',
    label: '생성 · 데이터',
    items: [
      { id: 'grid', label: '격자 생성', description: '행과 열 및 간격에 따른 노드 생성' },
      { id: 'around', label: '주변 데이터', description: '주변 노드 데이터 파일 생성' },
      { id: 'aes', label: 'AES 생성', description: '차량 치수에 따른 충돌 참조 검토 및 파일 생성' },
    ],
  },
  {
    id: 'inspection',
    label: '조회 · 검사',
    items: [
      { id: 'bays', label: 'Bay 필터', description: 'Bay에 속한 경로와 객체 표시' },
      { id: 'distance', label: '경로 거리', description: '두 노드 사이의 최단 경로 계산' },
      { id: 'nearby', label: '근접 노드 검사', description: '지정 거리 이내의 노드 검색' },
      { id: 'port-audit', label: '포트 참조 점검', description: '포트에 연결된 누락 참조 검사' },
    ],
  },
]

// 외부에서 작업 종류를 변경하는 경우에도 상위 탭과 메뉴를 동기화
const activeGroup = computed(
  () =>
    operationGroups.find((group) => group.items.some((item) => item.id === tab.value)) ??
    operationGroups[0],
)
const activeOperation = computed(() =>
  activeGroup.value.items.find((item) => item.id === tab.value),
)
const showScope = computed(() => !activeOperation.value || activeOperation.value.usesScope === true)
/**
 * 상위 작업 그룹 선택 시 해당 그룹의 첫 작업으로 전환
 *
 * @param groupId 선택한 작업 그룹 식별자
 */
const selectOperationGroup = (groupId: unknown) => {
  const group = operationGroups.find((item) => item.id === groupId)

  if (!group || group.id === activeGroup.value.id) return

  const firstOperation = group.items[0]
  if (firstOperation) tab.value = firstOperation.id
}

/** 선택한 작업의 입력과 검증을 명시적인 처리 목록에 연결하는 적용 명령 */
const applyOperation = () => {
  const commands: Record<string, () => void> = {
    nodes: applyNodes,
    automatic: applyAutomatic,
    approach: ports.applyApproach,
    move,
    spacing: subdivide,
    control: applyControls,
    grid: generateGrid,
    ids: applyRealIds,
    around: exportAround,
    aes: aes.exportAes,
    nearby: checkNearby,
    distance,
    duplicate: () => editSelection('duplicate'),
    delete: () => editSelection('delete'),
    bays: () => {
      result.value = 'Bay 표시 적용'
    },
  }
  commands[tab.value]?.()
}
</script>

<template>
  <AppDialog
    v-model="editor.operationsOpen"
    title="지도 일괄 편집"
    max-width="1000"
    card-test-id="map-operations"
    :show-apply="tab !== 'port-audit'"
    :danger="tab === 'delete'"
    :apply-label="tab === 'distance' ? '거리 계산' : tab === 'delete' ? '삭제' : '적용'"
    :apply-disabled="
      (!viewOnly && !!editor.editBlockReason) || (tab === 'approach' && !approachRoute)
    "
    apply-test-id="apply-map-operation"
    @apply="applyOperation"
  >
    <!-- 작업 그룹 선택 -->
    <v-tabs
      :model-value="activeGroup.id"
      color="primary"
      density="compact"
      grow
      show-arrows
      @update:model-value="selectOperationGroup"
    >
      <v-tab
        v-for="group in operationGroups"
        :key="group.id"
        :value="group.id"
        class="text-none"
      >
        {{ group.label }}
      </v-tab>
    </v-tabs>

    <v-container
      fluid
      class="pa-0 pt-3"
      role="tabpanel"
      :aria-label="activeGroup.label"
    >
      <v-row density="compact">
        <!-- 현재 작업에 필요한 입력값 및 검토 결과 -->
        <v-col cols="12">
          <v-card variant="outlined">
            <v-card-item
              class="pa-3"
              :subtitle="activeOperation?.description"
            >
              <template #title>
                {{ activeOperation?.label ?? '지도 작업' }}
              </template>
            </v-card-item>

            <v-divider />

            <v-card-text>
              <!-- 일괄 편집 작업의 적용 범위 -->
              <template v-if="showScope">
                <v-row
                  density="compact"
                  align="center"
                  class="mb-2"
                >
                  <v-col
                    cols="12"
                    sm="8"
                  >
                    <FormField
                      layout="auto"
                      label="적용 범위"
                      v-slot="{ id: fieldId }"
                    >
                      <v-select
                        :id="fieldId"
                        v-model="scope"
                        :items="[
                          { title: `선택 노드 ${selected.length}개`, value: 'selection' },
                          { title: '전체 노드', value: 'all' },
                        ]"
                      />
                    </FormField>
                  </v-col>

                  <v-col
                    cols="12"
                    sm="4"
                    class="d-flex justify-sm-end"
                  >
                    <v-chip
                      color="primary"
                      size="small"
                      variant="tonal"
                    >
                      대상 {{ ids.length }}개
                    </v-chip>
                  </v-col>
                </v-row>

                <v-divider class="mb-4" />
              </template>

              <!-- 노드 속성 -->
              <v-row
                v-if="tab === 'nodes'"
                density="compact"
              >
                <v-col
                  v-for="field in NODE_FLAGS"
                  :key="field.key"
                  cols="12"
                  sm="6"
                >
                  <FormField
                    layout="auto"
                    :label="field.label"
                    v-slot="{ id: fieldId }"
                  >
                    <v-select
                      :id="fieldId"
                      :model-value="flags[field.key] ?? -1"
                      :items="[
                        { title: '기존 값 유지', value: -1 },
                        { title: '설정', value: 1 },
                        { title: '해제', value: 0 },
                      ]"
                      @update:model-value="flags[field.key] = $event"
                    />
                  </FormField>
                </v-col>

                <v-col
                  v-for="field in [
                    { key: 'property', label: 'Property' },
                    { key: 'addressType', label: 'Address Type' },
                    { key: 'safetyDistance', label: 'Safety Distance mm' },
                    { key: 'safetyViewDistance', label: 'Safety View Distance mm' },
                  ]"
                  :key="field.key"
                  cols="12"
                  sm="6"
                >
                  <FormField
                    layout="auto"
                    :label="field.label"
                    v-slot="{ id: fieldId }"
                  >
                    <v-text-field
                      :id="fieldId"
                      v-model="numbers[field.key]"
                      type="number"
                      placeholder="기존 값 유지"
                    />
                  </FormField>
                </v-col>
              </v-row>

              <!-- 이동 및 복제 -->
              <v-row
                v-else-if="tab === 'move' || tab === 'duplicate'"
                density="compact"
              >
                <v-col
                  cols="12"
                  sm="6"
                >
                  <FormField
                    layout="auto"
                    label="X 이동량"
                    v-slot="{ id: fieldId }"
                  >
                    <v-text-field
                      :id="fieldId"
                      v-model="dx"
                      type="number"
                    />
                  </FormField>
                </v-col>

                <v-col
                  cols="12"
                  sm="6"
                >
                  <FormField
                    layout="auto"
                    label="Y 이동량"
                    v-slot="{ id: fieldId }"
                  >
                    <v-text-field
                      :id="fieldId"
                      v-model="dy"
                      type="number"
                    />
                  </FormField>
                </v-col>
              </v-row>

              <!-- 노드 간격 -->
              <v-row
                v-else-if="tab === 'spacing'"
                density="compact"
              >
                <v-col
                  cols="12"
                  sm="6"
                >
                  <FormField
                    layout="auto"
                    label="직선 노드 간격 mm"
                    v-slot="{ id: fieldId }"
                  >
                    <v-text-field
                      :id="fieldId"
                      v-model="spacing"
                      type="number"
                      min="1"
                      data-testid="path-spacing"
                    />
                  </FormField>
                </v-col>

                <v-col cols="12">
                  <v-alert
                    type="info"
                    variant="tonal"
                    density="compact"
                  >
                    <p class="text-caption">
                      실제 축척이 확정된 mm 지도에 적용하며 끝점, 분기 및 포트 접속점을 유지합니다.
                      마지막 구간은 지정 간격 이하로 유지합니다.
                    </p>
                  </v-alert>
                </v-col>
              </v-row>

              <!-- 경로 제어 -->
              <v-row
                v-else-if="tab === 'control'"
                density="compact"
              >
                <v-col
                  cols="12"
                  sm="8"
                >
                  <FormField
                    layout="auto"
                    label="경로 제어 속성"
                    v-slot="{ id: fieldId }"
                  >
                    <v-select
                      :id="fieldId"
                      v-model="control"
                      :items="
                        PATH_CONTROLS.map((field) => ({ title: field.label, value: field.key }))
                      "
                    />
                  </FormField>
                </v-col>

                <v-col
                  cols="12"
                  sm="4"
                >
                  <FormField
                    layout="auto"
                    label="값"
                    v-slot="{ id: fieldId }"
                  >
                    <v-text-field
                      :id="fieldId"
                      v-model="controlValue"
                      type="number"
                    />
                  </FormField>
                </v-col>
              </v-row>

              <!-- Real ID 지정 -->
              <v-row
                v-else-if="tab === 'ids'"
                density="compact"
              >
                <v-col
                  cols="12"
                  sm="6"
                >
                  <FormField
                    layout="auto"
                    label="시작 Real ID"
                    v-slot="{ id: fieldId }"
                  >
                    <v-text-field
                      :id="fieldId"
                      v-model="realIds.start"
                      type="number"
                    />
                  </FormField>
                </v-col>

                <v-col
                  cols="12"
                  sm="6"
                >
                  <FormField
                    layout="auto"
                    label="증가 간격"
                    v-slot="{ id: fieldId }"
                  >
                    <v-text-field
                      :id="fieldId"
                      v-model="realIds.step"
                      type="number"
                    />
                  </FormField>
                </v-col>

                <v-col cols="12">
                  <FormField
                    layout="auto"
                    label="정렬 순서"
                    v-slot="{ id: fieldId }"
                  >
                    <v-select
                      :id="fieldId"
                      v-model="realIds.order"
                      :items="[
                        { title: 'Node ID 순서', value: 'id' },
                        { title: 'X 증가 후 Y 감소', value: 'xy' },
                        { title: 'Y 감소 후 X 증가', value: 'yx' },
                      ]"
                    />
                  </FormField>
                </v-col>

                <v-col cols="12">
                  <FormField
                    layout="auto"
                    label="기존 번호 사이에 삽입"
                    v-slot="{ id: fieldId }"
                  >
                    <v-checkbox
                      :id="fieldId"
                      v-model="realIds.insert"
                    />
                  </FormField>
                </v-col>
              </v-row>

              <!-- 주변 노드 데이터 -->
              <v-row
                v-else-if="tab === 'around'"
                density="compact"
              >
                <v-col
                  cols="12"
                  sm="6"
                >
                  <FormField
                    layout="auto"
                    label="주변 조회 반경 mm"
                    v-slot="{ id: fieldId }"
                  >
                    <v-text-field
                      :id="fieldId"
                      v-model="aroundRadius"
                      type="number"
                    />
                  </FormField>
                </v-col>

                <v-col cols="12">
                  <v-alert
                    type="info"
                    variant="tonal"
                    density="compact"
                  >
                    <p class="text-caption">
                      원본 path_around.bem 형식으로 정수 직선 거리를 계산하고 가까운 노드 순서로
                      저장합니다.
                    </p>
                  </v-alert>
                </v-col>
              </v-row>

              <PortOperations
                v-else-if="tab === 'port-audit' || tab === 'approach'"
                :state="ports"
              />

              <!-- 자동 제어 설정 -->
              <v-row
                v-else-if="tab === 'automatic'"
                density="compact"
              >
                <v-col cols="12">
                  <FormField
                    layout="auto"
                    label="Control Map Data 명령"
                    v-slot="{ id: fieldId }"
                  >
                    <v-select
                      :id="fieldId"
                      v-model="automaticAction"
                      :items="MAP_CONTROL_ACTIONS"
                    />
                  </FormField>
                </v-col>

                <v-col cols="12">
                  <v-alert
                    type="info"
                    density="compact"
                    variant="tonal"
                  >
                    <p class="text-caption">
                      원본 기준으로 전체 지도에 적용하며 실행 취소를 지원합니다.
                    </p>
                  </v-alert>
                </v-col>
              </v-row>

              <!-- 근접 노드 검사 -->
              <v-row
                v-else-if="tab === 'nearby'"
                density="compact"
              >
                <v-col
                  cols="12"
                  sm="6"
                >
                  <FormField
                    layout="auto"
                    label="근접 검사 거리 mm"
                    v-slot="{ id: fieldId }"
                  >
                    <v-text-field
                      :id="fieldId"
                      v-model="nearbyRadius"
                      type="number"
                    />
                  </FormField>
                </v-col>

                <v-col cols="12">
                  <v-alert
                    type="info"
                    density="compact"
                    variant="tonal"
                  >
                    <p class="text-caption">
                      지정 거리 이하의 노드를 검사하고 지도에서 선택합니다.
                    </p>
                  </v-alert>
                </v-col>
              </v-row>

              <AesReview
                v-else-if="tab === 'aes'"
                :state="aes"
              />

              <!-- Bay 표시 필터 -->
              <v-row
                v-else-if="tab === 'bays'"
                density="compact"
              >
                <v-col cols="12">
                  <FormField
                    layout="auto"
                    label="표시할 Bay · 빈 선택은 전체 표시"
                    v-slot="{ id: fieldId }"
                  >
                    <v-select
                      :id="fieldId"
                      v-model="editor.bayFilter"
                      :items="
                        editor.availableBays.map((id) => ({
                          value: id,
                          title: `${id} · ${editor.document.areas?.bays[id - 1]?.name ?? '이름 미지정'}`,
                        }))
                      "
                      multiple
                      chips
                    />
                  </FormField>
                </v-col>

                <v-col cols="12">
                  <v-alert
                    type="info"
                    density="compact"
                    variant="tonal"
                  >
                    <p class="text-caption">
                      지도 데이터를 변경하지 않고 선택한 Bay에 속한 경로와 연결 객체를 표시합니다.
                    </p>
                  </v-alert>
                </v-col>
              </v-row>

              <!-- 격자 생성 -->
              <v-row
                v-else-if="tab === 'grid'"
                density="compact"
              >
                <v-col
                  v-for="field in [
                    { key: 'rows', label: '행 수' },
                    { key: 'columns', label: '열 수' },
                    { key: 'spacingX', label: 'X 간격' },
                    { key: 'spacingY', label: 'Y 간격' },
                    { key: 'x', label: '시작 X' },
                    { key: 'y', label: '시작 Y' },
                  ]"
                  :key="field.key"
                  cols="12"
                  sm="6"
                >
                  <FormField
                    layout="auto"
                    :label="field.label"
                    v-slot="{ id: fieldId }"
                  >
                    <v-text-field
                      :id="fieldId"
                      v-model="grid[field.key as keyof typeof grid]"
                      type="number"
                    />
                  </FormField>
                </v-col>
              </v-row>

              <!-- 노드 및 종속 객체 삭제 -->
              <v-alert
                v-else-if="tab === 'delete'"
                type="warning"
                variant="tonal"
                density="compact"
                title="노드 삭제"
              >
                선택한 적용 범위의 노드 {{ ids.length }}개와 종속 경로 및 포트를 삭제합니다. 삭제
                실행 전에 확인 창이 표시됩니다.
              </v-alert>

              <!-- 경로 거리 계산 -->
              <v-row
                v-else
                density="compact"
              >
                <v-col
                  cols="12"
                  sm="6"
                >
                  <FormField
                    layout="auto"
                    label="출발 노드 ID"
                    v-slot="{ id: fieldId }"
                  >
                    <v-text-field
                      :id="fieldId"
                      v-model="start"
                      type="number"
                    />
                  </FormField>
                </v-col>

                <v-col
                  cols="12"
                  sm="6"
                >
                  <FormField
                    layout="auto"
                    label="도착 노드 ID"
                    v-slot="{ id: fieldId }"
                  >
                    <v-text-field
                      :id="fieldId"
                      v-model="end"
                      type="number"
                    />
                  </FormField>
                </v-col>
              </v-row>
            </v-card-text>
          </v-card>
        </v-col>

        <!-- 작업 실행 오류 -->
        <v-col
          v-if="error"
          cols="12"
        >
          <v-alert
            type="error"
            variant="tonal"
            density="compact"
            :text="error"
          />
        </v-col>

        <!-- 줄 단위로 표시하는 작업 실행 결과 -->
        <v-col
          v-if="result"
          cols="12"
        >
          <v-alert
            type="info"
            variant="tonal"
            density="compact"
            title="작업 결과"
          >
            <v-sheet
              color="transparent"
              max-height="200"
              class="overflow-y-auto"
            >
              <p
                v-for="(line, index) in result.split('\n')"
                :key="index"
                class="text-body-2 text-break"
              >
                {{ line }}
              </p>
            </v-sheet>
          </v-alert>
        </v-col>
      </v-row>
    </v-container>
  </AppDialog>
</template>
