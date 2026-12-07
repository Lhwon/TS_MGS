<!--
  ● 파일명: MapOperations.vue
  ● 설명: 선택 노드의 일괄 속성과 연결 간격 및 경로 거리를 편집하는 지도 작업창
  ● 작성자: 이희원
  ● 작성일자: 2026-11-18
-->
<script setup lang="ts">
import FormField from '@/shared/ui/FormField.vue'
import AppDialog from '@/shared/ui/AppDialog.vue'
import { computed, reactive, ref, shallowRef, watch } from 'vue'
import { useEditor } from '@/features/map-editor/model/editor.ts'
import { shortestMapPath } from '@/features/map-editor/model/operations.ts'
import { NODE_FLAGS, PATH_CONTROLS } from '@/entities/map/model/controls.ts'
import { createGrid } from '@/features/map-editor/model/grid.ts'
import { makeAroundData } from '@/features/map-editor/model/around.ts'
import { downloadJson } from '@/shared/lib/files/fileDialogs.ts'
import { assignRealIds } from '@/features/map-editor/model/realIds.ts'
import { findNearbyNodes } from '@/features/map-editor/model/nearby.ts'
import { auditPortReferences } from '@/features/map-editor/model/portAudit.ts'
import { inspectPortApproach } from '@/features/map-editor/model/portApproach.ts'
import {
  MAP_CONTROL_ACTIONS,
  applyAutomaticControls,
} from '@/features/map-editor/model/automaticControls.ts'
import {
  DEFAULT_AES_VEHICLE,
  makeAesData,
  readAesVehicle,
} from '@/features/map-editor/model/aes.ts'
const editor = useEditor(),
  tab = computed({
    get: () => editor.operationTab,
    set: (value) => {
      editor.operationTab = value
    },
  }),
  scope = ref('selection'),
  error = ref(''),
  result = ref('')

// 작업별 탐색 항목과 적용 범위 표시 조건
interface OperationMenuItem {
  id: typeof editor.operationTab
  label: string
  description: string
  usesScope?: boolean
}

interface OperationGroup {
  id: string
  label: string
  items: OperationMenuItem[]
}

const operationGroups: OperationGroup[] = [
  {
    id: 'node',
    label: '노드 편집',
    items: [
      { id: 'nodes', label: '노드 속성', description: '노드 속성의 일괄 변경', usesScope: true },
      { id: 'move', label: '이동', description: '노드와 연결 포트의 위치 이동', usesScope: true },
      { id: 'ids', label: 'Real ID', description: '정렬 순서와 간격에 따른 Real ID 지정', usesScope: true },
      { id: 'duplicate', label: '복제', description: '선택 노드와 연결 구조 복제', usesScope: true },
      { id: 'delete', label: '삭제', description: '노드와 종속 경로 및 포트 삭제', usesScope: true },
    ],
  },
  {
    id: 'path',
    label: '경로 · 포트',
    items: [
      { id: 'spacing', label: '노드 간격', description: '직선 경로의 노드 간격 조정', usesScope: true },
      { id: 'control', label: '경로 제어', description: '경로별 운행 제어값 설정', usesScope: true },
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
const activeGroup = computed(() =>
  operationGroups.find((group) => group.items.some((item) => item.id === tab.value)) ??
  operationGroups[0],
)
const activeOperation = computed(() =>
  activeGroup.value.items.find((item) => item.id === tab.value),
)
const showScope = computed(() => !activeOperation.value || activeOperation.value.usesScope === true)

// 입력 요소의 공통 스타일을 현재 팝업에만 적용
const inputDefaults = {
  density: 'compact',
  variant: 'outlined',
  hideDetails: 'auto',
} as const

const operationFormDefaults = {
  VTextField: inputDefaults,
  VSelect: inputDefaults,
  VAutocomplete: inputDefaults,
  VFileInput: inputDefaults,
  VCheckbox: { density: 'compact', hideDetails: true },
}

const selected = computed(() => editor.selectedNodeIds)
const ids = computed(() =>
  scope.value === 'all' ? editor.document.nodes.map((node) => node.id) : selected.value,
)
const flags = reactive<Record<string, number>>({}),
  numbers = reactive<Record<string, string>>({}),
  control = ref('manualDegree'),
  controlValue = ref(0)
const realIds = reactive({ start: 1, step: 1, order: 'id' as 'id' | 'xy' | 'yx', insert: false })
const aroundRadius = ref(30000)
const automaticAction = ref('spin-junction')
const approachPort = ref(''),
  approachEdge = ref(''),
  approachReverse = ref(false)
const emit = defineEmits<{ focus: [nodeId: number] }>()
const portAudit = computed(() =>
  tab.value === 'port-audit' && editor.operationsOpen ? auditPortReferences(editor.document) : null,
)
const auditPage = ref(0)
watch(portAudit, () => {
  auditPage.value = 0
})
/** 검토 대상 포트를 현재 선택으로 연결하는 지도 탐색 */
const focusPortIssue = (portId: string, nodeId: number) => {
  editor.selectedPortId = portId
  editor.selectedId = nodeId
  editor.selectedIds = [nodeId]
  editor.operationsOpen = false
  emit('focus', nodeId)
}
const approach = computed(() =>
  editor.document.ports.some((port) => port.id === approachPort.value)
    ? inspectPortApproach(editor.document, approachPort.value)
    : null,
)
const approachRoute = computed(() =>
  approach.value?.approaches.find((row) => row.edgeId === approachEdge.value),
)
watch(
  () => [editor.operationsOpen, tab.value] as const,
  ([open, current]) => {
    if (open && current === 'approach') {
      approachPort.value = editor.selectedPortId ?? ''
      approachEdge.value = ''
    }
  },
)
watch(approach, (current) => {
  if (!current?.approaches.some((row) => row.edgeId === approachEdge.value))
    approachEdge.value = current?.approaches.length === 1 ? current.approaches[0].edgeId : ''
})
watch(approachRoute, (row) => {
  approachReverse.value = row?.reverse ?? false
})
/** 확인한 진입 방향의 후진 플래그만 변경하는 포트 경로 적용 */
const applyApproach = () =>
  run(() => {
    if (!approachRoute.value) throw new Error('포트와 진입 경로를 선택하세요.')
    const { changed } = editor.applyPortApproachReverse(
      approachPort.value, approachEdge.value, approachReverse.value,
    )
    if (!changed) return '현재 설정과 같습니다.'
    return `${approachPort.value} 진입 · ${approachReverse.value ? '후진' : '기본 차량 방향'} 적용`
  })
/** 원본 Control Map Data의 선택 명령을 전체 지도에 하나의 이력으로 반영하는 자동 설정 */
const applyAutomatic = () =>
  run(() => {
    editor.commit((map) =>
      Object.assign(map, applyAutomaticControls(map, automaticAction.value, editor.legacySource)),
    )
    return '전체 지도 자동 제어 설정 적용'
  })
const nearbyRadius = ref(300)
/** 원본 검사 거리 안의 근접 노드를 목록과 지도 선택에 함께 표시하는 진단 실행 */
const checkNearby = () =>
  run(() => {
    const output = findNearbyNodes(editor.document, Number(nearbyRadius.value))
    editor.selectedIds = output.nodes.map((node) => node.id)
    editor.selectedId = editor.selectedIds[0] ?? null
    return (
      `${output.nodes.length}개 근접 노드 · ${output.pairs}개 노드 쌍\n` +
      output.nodes
        .slice(0, 200)
        .map((node) => `N${node.id} ↔ N${node.other} · ${node.distance.toFixed(2)} mm`)
        .join('\n')
    )
  })
// 차량 설정 파일 입력값
const vehicleFile = shallowRef<File | File[] | null>(null)
const aesVehicle = reactive({ ...DEFAULT_AES_VEHICLE })
const aesReview = shallowRef<ReturnType<typeof makeAesData>>()
const aesIndex = ref(1),
  aesPhase = ref(2)
const aesRow = computed(() => aesReview.value?.review[Number(aesIndex.value) - 1])
watch([() => editor.document, aesVehicle], () => {
  aesReview.value = undefined
})
/** 현재 지도와 차량 설정으로 충돌 목록을 다시 계산하는 검토 실행 */
const reviewAes = () =>
  run(() => {
    const vehicle = { ...aesVehicle }
    for (const key of Object.keys(vehicle) as (keyof typeof vehicle)[])
      vehicle[key] = Number(vehicle[key])
    const data = makeAesData(editor.document, vehicle, editor.legacySource)
    aesReview.value = data
    aesIndex.value = 1
    return `계획 경로 ${data.paths}개 · 충돌 참조 ${data.collisions}개`
  })
/** 선택 AES 경로와 충돌 노드를 지도 선택으로 표시 */
const selectAesNodes = () => {
  const row = aesRow.value
  if (!row) return
  editor.selectedId = row.head
  editor.selectedIds = [...new Set([row.head, row.target, ...row.nodes[aesPhase.value]])]
  editor.operationsOpen = false
}
/**
 * 차량 설정 파일에서 첫 번째 AGV의 AES 생성 치수 로드
 *
 * @param value 파일 입력 컴포넌트에서 선택한 파일
 */
const importVehicle = async (value: File | File[] | null | undefined) => {
  // 단일 파일 및 배열 형태의 선택값 처리
  const file = Array.isArray(value) ? value[0] : value
  vehicleFile.value = value ?? null

  if (!file) return
  try {
    if (file.size > 1024 * 1024) throw new Error('차량 설정 파일은 일 MB 이하여야 합니다.')
    Object.assign(aesVehicle, readAesVehicle(await file.text()))
    error.value = ''
    result.value = `${file.name} · AGV_TYPE_01 적용`
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : String(cause)
  } finally {
    // 동일한 차량 설정 파일을 다시 선택할 수 있도록 입력값 초기화
    vehicleFile.value = null
  }
}
const grid = reactive({ rows: 3, columns: 3, spacingX: 1000, spacingY: 1000, x: 0, y: 0 })
const spacing = ref(1000),
  dx = ref(0),
  dy = ref(0),
  start = ref(1),
  end = ref(2)
/** 실패한 변경을 원본에 남기지 않고 결과를 표시하는 작업 실행 */
const run = (work: () => string) => {
  try {
    error.value = ''
    result.value = work()
    editor.message = result.value
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : String(cause)
  }
}
/** 선택한 속성만 일괄 적용하여 서로 다른 기존 값을 유지하는 노드 편집 */
const applyNodes = () =>
  run(() => {
    if (!ids.value.length) throw new Error('노드를 선택하세요.')
    const target = new Set(ids.value)
    editor.commit((map) => {
      for (const node of map.nodes)
        if (target.has(node.id)) {
          for (const field of NODE_FLAGS)
            if (flags[field.key] !== undefined && flags[field.key] !== -1)
              node[field.key] = flags[field.key] === 1
          for (const key of [
            'property',
            'addressType',
            'safetyDistance',
            'safetyViewDistance',
          ] as const)
            if (numbers[key]?.trim()) {
              const value = Number(numbers[key])
              if (!Number.isSafeInteger(value) || value < 0)
                throw new Error('속성은 영 이상의 정수로 입력하세요.')
              node[key] = value
            }
        }
    })
    return `${target.size}개 노드 속성 적용`
  })
/** 노드와 연결 포트의 상대 위치를 유지하는 이동 */
const move = () =>
  run(() => {
    if (!ids.value.length) throw new Error('노드를 선택하세요.')
    editor.moveNodes(ids.value, Number(dx.value), Number(dy.value))
    return `${ids.value.length}개 노드 이동`
  })
/** 지정 범위에서 끝점과 분기를 보존하는 직선 간격 적용 */
const subdivide = () =>
  run(() => {
    if (scope.value === 'selection' && !ids.value.length) throw new Error('노드를 선택하세요.')
    const output = editor.applyPathSpacing(
      Number(spacing.value),
      scope.value === 'all' ? undefined : ids.value,
    )
    return `노드 ${output.added}개 추가 · 직선 ${output.changed}개 분할 · 곡선 원형 유지`
  })
/** 선택 노드 사이의 경로에 방향별 운행 제어값을 일괄 적용하는 경로 편집 */
const applyControls = () =>
  run(() => {
    const target = new Set(ids.value)
    let count = 0
    const value = Number(controlValue.value)
    if (!Number.isSafeInteger(value)) throw new Error('제어값은 정수로 입력하세요.')
    editor.commit((map) => {
      for (const edge of map.edges)
        if (target.has(edge.from) && target.has(edge.to)) {
          edge.controls ??= {}
          for (const direction of ['forward', 'backward'] as const) {
            if (direction === 'backward' && (edge.direction ?? 1) === 0) continue
            edge.controls[direction] ??= {}
            edge.controls[direction][control.value] = value
          }
          count++
        }
    })
    return `경로 ${count}개 제어값 적용`
  })
/** 입력한 행과 열 및 간격으로 직교 노드를 생성하는 격자 적용 */
const generateGrid = () =>
  run(() => {
    const map = createGrid(
      editor.document,
      Object.fromEntries(
        Object.entries(grid).map(([key, value]) => [key, Number(value)]),
      ) as typeof grid,
    )
    editor.commit((document) => Object.assign(document, map))
    return '격자 생성 완료'
  })
/** 원본 주변 노드 형식의 파일을 실제 길이로 계산하여 추출하는 데이터 생성 */
const exportAround = () =>
  run(() => {
    const data = makeAroundData(editor.document, Number(aroundRadius.value))
    downloadJson(
      data.content,
      editor.sourceName.replace(/\.(jmapx|tsmgs\.json|json)$/i, '') + '_path_around.bem',
    )
    return `주변 데이터 생성 · ${data.nodes}개 노드 · ${data.pairs}개 참조`
  })
/** 현재 저장 대상의 계획 경로 순서로 충돌 인덱스를 계산하는 AES 파일 추출 */
const exportAes = () =>
  run(() => {
    const vehicle = Object.fromEntries(
      Object.entries(aesVehicle).map(([key, value]) => [key, Number(value)]),
    ) as typeof aesVehicle
    const data = makeAesData(editor.document, vehicle, editor.legacySource)
    downloadJson(
      data.content,
      editor.sourceName.replace(/\.(jmapx|tsmgs\.json|json)$/i, '') + '.aesx',
    )
    return `AES 생성 · 계획 경로 ${data.paths}개 · 충돌 참조 ${data.collisions}개`
  })
/** 선택 범위의 Real ID를 순서와 삽입 옵션에 따라 지정하는 실제 식별자 적용 */
const applyRealIds = () =>
  run(() => {
    const output = assignRealIds(editor.document, ids.value, {
      start: Number(realIds.start),
      step: Number(realIds.step),
      order: realIds.order,
      insert: realIds.insert,
    })
    editor.commit((map) => Object.assign(map, output.map))
    return `실제 노드 ${output.changed}개 Real ID 적용`
  })
/** 선택한 연결 구조를 보존하는 복제와 종속 참조를 함께 정리하는 삭제 */
const editSelection = (operation: 'duplicate' | 'delete') =>
  run(() => {
    if (!ids.value.length) throw new Error('노드를 선택하세요.')
    if (
      operation === 'delete' &&
      !window.confirm(`${ids.value.length}개 노드와 종속 경로·포트를 삭제하시겠습니까?`)
    )
      return '삭제 취소'
    editor.applyNodeSelectionEdit(ids.value, {
      operation,
      dx: Number(dx.value),
      dy: Number(dy.value),
    })
    return operation === 'delete' ? '선택 노드 삭제 완료' : '선택 연결 구조 복제 완료'
  })
/** 경로 방향을 반영하는 출발과 도착 사이 거리 계산 */
const distance = () =>
  run(() => {
    const path = shortestMapPath(editor.document, Number(start.value), Number(end.value))
    return `${Math.round(path.distance)} ${path.units} · ${path.nodes.join(' → ')}`
  })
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
    approach: applyApproach,
    move,
    spacing: subdivide,
    control: applyControls,
    grid: generateGrid,
    ids: applyRealIds,
    around: exportAround,
    aes: exportAes,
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
    :apply-label="tab === 'distance' ? '거리 계산' : tab === 'delete' ? '삭제' : '적용'"
    :apply-disabled="editor.readOnly || (tab === 'approach' && !approachRoute)"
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

    <v-defaults-provider :defaults="operationFormDefaults">
      <v-container fluid class="pa-0 pt-4" role="tabpanel" :aria-label="activeGroup.label">
        <v-row dense>
          <!-- 현재 작업에 필요한 입력값 및 검토 결과 -->
          <v-col cols="12" md="9">
            <v-card
              variant="outlined" 
              min-height="300" 
              class="mt-2"
            >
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
                  <v-row dense align="center" class="mb-2">
                    <v-col cols="12" sm="8">
                      <FormField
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

                    <v-col cols="12" sm="4" class="d-flex justify-sm-end">
                      <v-chip color="primary" size="small" variant="tonal">
                        대상 {{ ids.length }}개
                      </v-chip>
                    </v-col>
                  </v-row>

                  <v-divider class="mb-4" />
                </template>

                <!-- 노드 속성 -->
                <v-row v-if="tab === 'nodes'" dense>
                  <v-col
                    v-for="field in NODE_FLAGS"
                    :key="field.key"
                    cols="12"
                    sm="6"
                  >
                    <FormField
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
                <v-row v-else-if="tab === 'move' || tab === 'duplicate'" dense>
                  <v-col cols="12" sm="6">
                    <FormField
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

                  <v-col cols="12" sm="6">
                    <FormField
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
                <v-row v-else-if="tab === 'spacing'" dense>
                  <v-col cols="12" sm="6">
                    <FormField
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
                    <v-alert type="info" variant="tonal" density="compact">
                      <p class="text-caption">
                        실제 축척이 확정된 mm 지도에 적용하며 끝점, 분기 및 포트 접속점을 유지합니다.
                        마지막 구간은 지정 간격 이하로 유지합니다.
                      </p>
                    </v-alert>
                  </v-col>
                </v-row>

                <!-- 경로 제어 -->
                <v-row v-else-if="tab === 'control'" dense>
                  <v-col cols="12" sm="8">
                    <FormField
                      label="경로 제어 속성"
                      v-slot="{ id: fieldId }"
                    >
                      <v-select
                        :id="fieldId"
                        v-model="control"
                        :items="PATH_CONTROLS.map((field) => ({ title: field.label, value: field.key }))"
                      />
                    </FormField>
                  </v-col>

                  <v-col cols="12" sm="4">
                    <FormField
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
                <v-row v-else-if="tab === 'ids'" dense>
                  <v-col cols="12" sm="6">
                    <FormField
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

                  <v-col cols="12" sm="6">
                    <FormField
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
                <v-row v-else-if="tab === 'around'" dense>
                  <v-col cols="12" sm="6">
                    <FormField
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
                    <v-alert type="info" variant="tonal" density="compact">
                      <p class="text-caption">
                        원본 path_around.bem 형식으로 정수 직선 거리를 계산하고 가까운 노드 순서로 저장합니다.
                      </p>
                    </v-alert>
                  </v-col>
                </v-row>

                <!-- 포트 참조 점검 -->
                <template v-else-if="tab === 'port-audit' && portAudit">
                  <v-row dense class="mb-3">
                    <v-col cols="6">
                      <v-card variant="tonal" color="primary">
                        <v-card-text class="pa-3">
                          <p class="text-caption">검사 포트</p>
                          <p class="text-h6">{{ portAudit.checked }}개</p>
                        </v-card-text>
                      </v-card>
                    </v-col>

                    <v-col cols="6">
                      <v-card variant="tonal" :color="portAudit.issues.length ? 'warning' : 'success'">
                        <v-card-text class="pa-3">
                          <p class="text-caption">누락 참조</p>
                          <p class="text-h6">{{ portAudit.issues.length }}건</p>
                        </v-card-text>
                      </v-card>
                    </v-col>
                  </v-row>

                  <template v-if="portAudit.issues.length">
                    <v-table
                      density="compact"
                      :height="portAudit.issues.length > 8 ? 320 : undefined"
                      fixed-header
                      class="border rounded"
                    >
                      <thead>
                        <tr>
                          <th>포트 ID</th>
                          <th>참조 항목</th>
                          <th>누락 참조</th>
                        </tr>
                      </thead>

                      <tbody>
                        <tr
                          v-for="(issue, index) in portAudit.issues.slice(auditPage * 25, auditPage * 25 + 25)"
                          :key="index"
                        >
                          <td>
                            <v-btn
                              color="primary"
                              size="small"
                              variant="text"
                              class="text-none"
                              @click="focusPortIssue(issue.portId, issue.nodeId)"
                            >
                              {{ issue.portId }}
                            </v-btn>
                          </td>
                          <td>{{ issue.field }}</td>
                          <td class="text-break">{{ issue.reference }}</td>
                        </tr>
                      </tbody>
                    </v-table>

                    <v-pagination
                      v-if="portAudit.issues.length > 25"
                      :model-value="auditPage + 1"
                      :length="Math.ceil(portAudit.issues.length / 25)"
                      :total-visible="5"
                      density="compact"
                      class="mt-3"
                      @update:model-value="auditPage = $event - 1"
                    />
                  </template>

                  <v-alert
                    v-else
                    type="success"
                    variant="tonal"
                    density="compact"
                    text="누락된 포트 참조가 없습니다."
                  />
                </template>

                <!-- 포트 진입 방향 -->
                <v-row v-else-if="tab === 'approach'" dense>
                  <v-col cols="12">
                    <FormField
                      label="포트"
                      v-slot="{ id: fieldId }"
                    >
                      <v-autocomplete
                        :id="fieldId"
                        v-model="approachPort"
                        :items="
                          editor.document.ports.map((port) => ({
                            value: port.id,
                            title: port.name ? `${port.id} · ${port.name}` : port.id,
                          }))
                        "
                      />
                    </FormField>
                  </v-col>

                  <v-col v-if="approach?.approaches.length" cols="12">
                    <FormField
                      label="진입 경로"
                      v-slot="{ id: fieldId }"
                    >
                      <v-select
                        :id="fieldId"
                        v-model="approachEdge"
                        :items="
                          approach.approaches.map((row) => ({
                            value: row.edgeId,
                            title: `N${row.fromNodeId} → N${row.toNodeId} · ${row.reverse ? 'Reverse 사용' : '기본 차량 방향'}`,
                          }))
                        "
                      />
                    </FormField>
                  </v-col>

                  <v-col v-else-if="approach" cols="12">
                    <v-alert type="warning" density="compact" variant="tonal">
                      연결 노드 N{{ approach.nodeId }}로 들어오는 경로가 없습니다.
                    </v-alert>
                  </v-col>

                  <template v-if="approachRoute">
                    <v-col cols="12">
                      <v-sheet rounded="sm" class="pa-3 border">
                        <v-row dense align="center">
                          <v-col cols="12" sm="5">
                            <p class="text-caption text-medium-emphasis">차량 유지각</p>
                            <p class="text-subtitle-2">
                              {{
                                approachRoute.vehicleDegree === null
                                  ? '미지정'
                                  : `${approachRoute.vehicleDegree}°`
                              }}
                            </p>
                          </v-col>

                          <v-col cols="12" sm="7">
                            <p class="text-caption text-medium-emphasis mb-2">진입 방향</p>
                            <v-btn-toggle
                              v-model="approachReverse"
                              mandatory
                              color="primary"
                              density="compact"
                              aria-label="포트 진입 차량 방향"
                            >
                              <v-btn :value="false" class="text-none">기본 차량 방향</v-btn>
                              <v-btn :value="true" class="text-none">후진 · Reverse</v-btn>
                            </v-btn-toggle>
                          </v-col>
                        </v-row>
                      </v-sheet>
                    </v-col>
                  </template>
                </v-row>

                <!-- 자동 제어 설정 -->
                <v-row v-else-if="tab === 'automatic'" dense>
                  <v-col cols="12">
                    <FormField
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
                    <v-alert type="info" density="compact" variant="tonal">
                      <p class="text-caption">원본 기준으로 전체 지도에 적용하며 실행 취소를 지원합니다.</p>
                    </v-alert>
                  </v-col>
                </v-row>

                <!-- 근접 노드 검사 -->
                <v-row v-else-if="tab === 'nearby'" dense>
                  <v-col cols="12" sm="6">
                    <FormField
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
                    <v-alert type="info" density="compact" variant="tonal">
                      <p class="text-caption">지정 거리 이하의 노드를 검사하고 지도에서 선택합니다.</p>
                    </v-alert>
                  </v-col>
                </v-row>

                <!-- AES 생성 및 충돌 참조 검토 -->
                <template v-else-if="tab === 'aes'">
                  <v-row dense>
                    <v-col cols="12">
                      <FormField
                        label="AGV_TYPE.INI 열기"
                        v-slot="{ id: fieldId }"
                      >
                        <v-file-input
                          :id="fieldId"
                          :model-value="vehicleFile"
                          accept=".ini"
                          @update:model-value="importVehicle"
                        />
                      </FormField>
                    </v-col>

                    <v-col
                      v-for="field in [
                        { key: 'width', label: '차량 폭 mm' },
                        { key: 'height', label: '차량 높이 mm' },
                        { key: 'leftWidth', label: '왼쪽 중심 Offset mm' },
                        { key: 'topHeight', label: '위쪽 중심 Offset mm' },
                        { key: 'sampleLength', label: '외곽 표본 간격 mm' },
                        { key: 'detectionDistance', label: '검출 여유 mm' },
                        { key: 'searchRatio', label: '탐색 반경의 차량 폭 배율' },
                      ]"
                      :key="field.key"
                      cols="12"
                      sm="6"
                    >
                      <FormField
                        :label="field.label"
                        v-slot="{ id: fieldId }"
                      >
                        <v-text-field
                          :id="fieldId"
                          v-model="aesVehicle[field.key as keyof typeof aesVehicle]"
                          type="number"
                        />
                      </FormField>
                    </v-col>

                    <v-col cols="12">
                      <v-alert type="info" density="compact" variant="tonal">
                        <p class="text-caption">
                          원본의 첫 번째 AGV 치수로 현재 위치, 다음 위치 및 합집합을 계산합니다.
                          현재 지도와 동일한 버전의 AES 파일로 사용합니다.
                        </p>
                      </v-alert>
                    </v-col>
                  </v-row>

                  <v-divider class="my-4" />

                  <v-row dense align="center">
                    <v-col>
                      <p class="text-subtitle-2 font-weight-bold">충돌 참조 검토</p>
                    </v-col>

                    <v-col cols="auto">
                      <v-btn
                        size="small"
                        color="primary"
                        variant="tonal"
                        @click="reviewAes"
                      >
                        충돌 참조 계산
                      </v-btn>
                    </v-col>
                  </v-row>

                  <template v-if="aesReview?.paths">
                    <v-row dense class="mt-2">
                      <v-col cols="12" sm="6">
                        <FormField
                          label="AES 경로 인덱스"
                          v-slot="{ id: fieldId }"
                        >
                          <v-text-field
                            :id="fieldId"
                            v-model="aesIndex"
                            type="number"
                            min="1"
                            :max="aesReview.paths"
                          />
                        </FormField>
                      </v-col>

                      <v-col cols="12" sm="6">
                        <FormField
                          label="비교 위치"
                          v-slot="{ id: fieldId }"
                        >
                          <v-select
                            :id="fieldId"
                            v-model="aesPhase"
                            :items="[
                              { value: 0, title: '현재 · Pre' },
                              { value: 1, title: '다음 · Next' },
                              { value: 2, title: '합집합 · Both' },
                              { value: 3, title: 'All' },
                            ]"
                          />
                        </FormField>
                      </v-col>
                    </v-row>

                    <v-card v-if="aesRow" variant="outlined" class="mt-3">
                      <v-card-title class="text-subtitle-2">
                        계획 경로 N{{ aesRow.head }} / N{{ aesRow.target }}
                      </v-card-title>

                      <v-divider />

                      <v-card-text class="text-body-2">
                        <p class="text-caption text-medium-emphasis">충돌 경로</p>
                        <p class="text-break mb-3">
                          {{ aesRow.paths[aesPhase].join(', ') || '없음' }}
                        </p>

                        <p class="text-caption text-medium-emphasis">충돌 노드</p>
                        <p class="text-break">
                          {{ aesRow.nodes[aesPhase].join(', ') || '없음' }}
                        </p>
                      </v-card-text>

                      <v-divider />

                      <v-card-actions class="justify-end">
                        <v-btn
                          color="primary"
                          size="small"
                          variant="text"
                          @click="selectAesNodes"
                        >
                          지도에서 선택
                        </v-btn>
                      </v-card-actions>
                    </v-card>
                  </template>
                </template>

                <!-- Bay 표시 필터 -->
                <v-row v-else-if="tab === 'bays'" dense>
                  <v-col cols="12">
                    <FormField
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
                    <v-alert type="info" density="compact" variant="tonal">
                      <p class="text-caption">
                        지도 데이터를 변경하지 않고 선택한 Bay에 속한 경로와 연결 객체를 표시합니다.
                      </p>
                    </v-alert>
                  </v-col>
                </v-row>

                <!-- 격자 생성 -->
                <v-row v-else-if="tab === 'grid'" dense>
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
                  선택한 적용 범위의 노드 {{ ids.length }}개와 종속 경로 및 포트를 삭제합니다.
                  삭제 실행 전에 확인 창이 표시됩니다.
                </v-alert>

                <!-- 경로 거리 계산 -->
                <v-row v-else dense>
                  <v-col cols="12" sm="6">
                    <FormField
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

                  <v-col cols="12" sm="6">
                    <FormField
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
          <v-col v-if="error" cols="12">
            <v-alert
              type="error"
              variant="tonal"
              density="compact"
              :text="error"
            />
          </v-col>

          <!-- 줄 단위로 표시하는 작업 실행 결과 -->
          <v-col v-if="result" cols="12">
            <v-alert
              type="info"
              variant="tonal"
              density="compact"
              title="작업 결과"
            >
              <v-sheet color="transparent" max-height="200" class="overflow-y-auto">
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
    </v-defaults-provider>
  </AppDialog>
</template>
