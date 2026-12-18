<!--
/**
  파일명: ModelDesigner.vue
  설명: 자유 부품 조합과 실시간 제작 화면 및 독립 이력을 제공하는 사용자 모델 편집기
  작성자: 이희원
  작성일자: 2026-11-04
 */
-->
<script setup lang="ts">
import {
  mdiVectorRectangle,
  mdiCircleOutline,
  mdiArrowExpandVertical,
  mdiMapMarkerPlusOutline,
  mdiUndo,
  mdiRedo,
  mdiCubeOutline,
  mdiCylinder,
} from '@mdi/js'
import type { SketchTool, SketchResult } from '../lib/modelSketch.ts'
import { confirmAction, userMessage } from '@/shared/lib/feedback.ts'
import FormField from '@/shared/ui/FormField.vue'
import AppDialog from '@/shared/ui/AppDialog.vue'
import { nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { useModelDraft } from '@/features/facility-editor/model/useModelDraft.ts'
import { useEditor } from '@/features/map-editor/model/editor.ts'
import { surfaceForPart, surfaceMaterials, type FacilityAsset } from '@bem/map3d'
import { interiorModels } from '@/entities/facility/interiorModels.ts'
import { createModelPreview } from '@/widgets/facility-studio/lib/ModelPreview.ts'

const props = defineProps<{
  asset: FacilityAsset | null
  apply: (asset: FacilityAsset, place: boolean) => void
}>()
const emit = defineEmits<{ close: []; dirty: [value: boolean] }>()
const map = useEditor()
const host = ref<HTMLElement>()
const {
  draft,
  selectedId,
  batchIds,
  selected,
  dirty,
  error,
  search,
  filtered,
  array,
  batch,
  batchSelection,
  batchParts,
  batchResult,
  past,
  future,
  undo,
  redo,
  select,
  toggleBatch,
  selectFiltered,
  selectCurrent,
  applyBatchPosition,
  addPart,
  removePart,
  duplicate,
  starter,
  patchPart,
  numberPart,
  textValue,
  setPartSurface,
  setPartTransparency,
  setWallPart,
  readAsset,
  beginGesture,
  endEdit,
} = useModelDraft(props.asset, () => void nextTick(() => preview?.fit()))
const surfaceOptions = [
  { title: '자동', value: '' },
  ...Object.entries(surfaceMaterials).map(([value, { label }]) => ({ title: label, value })),
]

// 편집기에서 직접 그리는 단면과 면 가공 도구
const sketchTools = [
  {
    id: 'rectangle',
    label: '사각형',
    icon: mdiVectorRectangle,
    hint: '바닥이나 평평한 면에서 모서리부터 반대편까지 드래그하세요.',
  },
  {
    id: 'circle',
    label: '원',
    icon: mdiCircleOutline,
    hint: '바닥이나 평평한 면에서 중심부터 바깥으로 드래그하세요.',
  },
  {
    id: 'pull',
    label: '밀기/당기기',
    icon: mdiArrowExpandVertical,
    hint: '움직일 면을 드래그하세요. 반대쪽 면은 고정됩니다.',
  },
] as const
const sketch = ref<SketchTool>()
const depth = ref(100)
const guide = ref('')
const mode = ref<'translate' | 'rotate' | 'scale'>('translate')

let preview: ReturnType<typeof createModelPreview> | undefined
/**
 * 기본 부품 추가 시 진행 중인 작도 해제
 * @param shape 기본 부품 종류
 */
const addDefaultPart = (shape: Parameters<typeof addPart>[0]) => {
  sketch.value = undefined
  addPart(shape)
}

/**
 * 스케치 종료 후 부품 핸들 활성화
 * @param tool 핸들 조작 방식
 */
const selectTransform = (tool: typeof mode.value) => {
  sketch.value = undefined
  mode.value = tool
}

/**
 * 스케치 완료 시 기존 편집 이력에 부품 추가 또는 선택한 면의 이동만 기록
 * @param result 평면에 투영한 부품 치수와 중심
 */
const commitSketch = ({ target, solid }: SketchResult) => {
  if (target) {
    select(target)
    beginGesture()
    patchPart(target, { position: solid.position, size: solid.size })
    endEdit()
  } else if (!addPart(solid.shape, solid)) return
  selectTransform('translate')
}

/** 진행 중인 스케치 도구만 해제하고 모델 편집 창 유지 */
const cancelSketch = (event: KeyboardEvent) => {
  if (!sketch.value) return
  event.preventDefault()
  event.stopPropagation()
  sketch.value = undefined
}

/**  입력 컨트롤의 백분율을 초안 명령으로 전달 */
const updateTransparency = (event: Event) => {
  if (event.target instanceof HTMLInputElement) setPartTransparency(event.target.valueAsNumber)
}
/**
 * 선택 부품의 바닥 정렬을 독립적인 제작 이력으로 적용하는 정렬 명령
 */
const groundPart = () => {
  beginGesture()
  preview?.groundSelected()
}
/**
 * 공유 파일 계약 검증 후 기존 모델 또는 새 모델로 적용하는 제작 완료
 * @param copy 기존 모델을 교체하지 않고 새 식별자로 저장할지 여부
 * @param place 저장 후 지도에서 배치를 시작할지 여부
 */
const apply = (copy = false, place = false) => {
  try {
    props.apply(readAsset(copy), place)
    emit('dirty', false)
    emit('close')
  } catch (cause) {
    error.value = userMessage(cause, '모델을 처리할 수 없습니다. 부품 설정을 확인해 주세요.')
  }
}
/**
 * 적용하지 않은 제작 변경의 폐기를 확인한 뒤 편집기를 닫는 종료 처리
 */
const close = async () => {
  if (
    dirty.value &&
    !(await confirmAction({
      title: '모델 편집 닫기',
      message: '적용하지 않은 모델 변경사항이 사라집니다.',
      action: '적용하지 않고 닫기',
      danger: true,
    }))
  )
    return
  emit('dirty', false)
  emit('close')
}
/**
 * 지도 단축키와 충돌하지 않도록 제작 이력과 삭제 및 저장 명령을 처리하는 키 입력
 * @param event 제작 대화상자에서 발생한 키보드 입력
 */
const keyboard = (event: KeyboardEvent) => {
  const mod = event.ctrlKey || event.metaKey
  // 포인터를 놓기 전에 단축키로 문서나 실행 이력을 변경하는 동작 차단
  if (preview?.drawing() && (mod || event.key === 'Delete')) {
    event.preventDefault()
    return
  }
  if (mod && event.key.toLowerCase() === 's') {
    event.preventDefault()
    apply()
    return
  }
  if (event.target instanceof HTMLElement && event.target.closest('input,textarea,select')) return
  if (mod && event.key.toLowerCase() === 'a') {
    event.preventDefault()
    selectFiltered()
    return
  }
  if (mod && event.key.toLowerCase() === 'z') {
    event.preventDefault()
    event.shiftKey ? redo() : undo()
  }
  if (mod && event.key.toLowerCase() === 'y') {
    event.preventDefault()
    redo()
  }
  if (event.key === 'Delete') {
    event.preventDefault()
    removePart()
  }
}
watch(sketch, (tool) => preview?.setSketch(tool))
watch(dirty, (value) => emit('dirty', value), { immediate: true })
watch(
  () => draft.parts,
  (parts) => preview?.setParts(parts),
  { deep: true },
)
watch(selectedId, (id) => preview?.setSelected(id))
watch(batchIds, (ids) => preview?.setBatchSelection(ids))
watch(mode, (value) => preview?.setMode(value))
watch(
  () => map.theme,
  (theme) => preview?.setTheme(theme),
)
watch(
  host,
  (element, _, cleanup) => {
    if (!element) return
    try {
      preview = createModelPreview(element, {
        select,
        change: patchPart,
        height: () => depth.value,
        commitSketch,
        guide: (value) => {
          guide.value = value
        },
        gesture: (active) => (active ? beginGesture() : endEdit()),
      })
      cleanup(() => {
        preview?.dispose()
        preview = undefined
      })
      preview.setParts(draft.parts)
      preview.setSelected(selectedId.value)
      preview.setBatchSelection(batchIds.value)
      preview.setTheme(map.theme)
      preview.fit()
    } catch (cause) {
      error.value = `제작 화면 초기화 실패: ${userMessage(cause, '모델을 처리할 수 없습니다. 부품 설정을 확인해 주세요.')}`
    }
  },
  { flush: 'post' },
)
onBeforeUnmount(() => {
  emit('dirty', false)
})
</script>

<template>
  <AppDialog
    :model-value="true"
    :title="asset ? '모델 디자인 편집' : '새 모델 디자인'"
    width="1480"
    height="min(920px, calc(100dvh - 48px))"
    card-test-id="model-designer"
    cancel-test-id="designer-close"
    apply-test-id="model-apply"
    :apply-disabled="!draft.parts.length"
    :apply-label="asset ? '모델 수정 적용' : '모델 만들기'"
    @update:model-value="close"
    @apply="apply()"
    @keydown.stop="keyboard"
    @focusout="endEdit()"
  >
    <div
      class="d-flex flex-column h-100"
      @keydown.esc.capture="cancelSketch"
    >
      <div class="designer-tools d-flex flex-wrap align-center ga-2 pb-3 border-b">
        <v-btn
          v-for="item in sketchTools"
          :key="item.id"
          :data-testid="`sketch-${item.id}`"
          :prepend-icon="item.icon"
          :aria-pressed="sketch === item.id"
          :variant="sketch === item.id ? 'tonal' : 'text'"
          :color="sketch === item.id ? 'primary' : undefined"
          :disabled="item.id === 'pull' && !draft.parts.length"
          @click="sketch = sketch === item.id ? undefined : item.id"
        >
          {{ item.label }}
        </v-btn>
        <v-divider
          vertical
          inset
        />
        <label class="d-flex align-center ga-2 text-caption">
          돌출 길이
          <v-text-field
            v-model.number="depth"
            type="number"
            suffix="mm"
            aria-label="돌출 길이 (mm)"
            data-testid="sketch-depth"
            density="compact"
            hide-details
            width="126"
            min="1"
            max="100000"
            :disabled="sketch === 'pull'"
          />
        </label>
        <v-spacer />
        <v-btn
          :prepend-icon="mdiUndo"
          data-testid="designer-undo"
          :disabled="!past.length"
          @click="undo"
        >
          실행 취소
        </v-btn>
        <v-btn
          :prepend-icon="mdiRedo"
          data-testid="designer-redo"
          :disabled="!future.length"
          @click="redo"
        >
          다시 실행
        </v-btn>
      </div>
      <div class="designer-layout">
        <aside class="designer-parts app-form-stack pt-3 pe-3 overflow-auto">
          <label class="app-form-field text-caption">
            <span class="app-form-field-label">모델 이름</span>
            <v-text-field
              :model-value="draft.name"
              maxlength="300"
              data-testid="model-name"
              @update:model-value="textValue('model', $event)"
            />
          </label>
          <div class="d-flex flex-wrap ga-2 my-3">
            <v-btn
              :prepend-icon="mdiCubeOutline"
              data-testid="part-box"
              @click="addDefaultPart('box')"
            >
              박스 추가
            </v-btn>
            <v-btn
              :prepend-icon="mdiCylinder"
              data-testid="part-cylinder"
              @click="addDefaultPart('cylinder')"
            >
              원통 추가
            </v-btn>
          </div>
          <div
            v-if="!draft.parts.length"
            class="designer-starters pa-3 mb-3"
          >
            <strong class="text-caption">시작 도면</strong>
            <p class="text-caption my-2">시작 도면의 모든 부품도 자유롭게 수정 가능</p>
            <div class="d-flex flex-wrap ga-1">
              <v-btn
                data-testid="starter-rack"
                @click="starter('rack')"
              >
                랙
              </v-btn>
              <v-btn
                data-testid="starter-shelf"
                @click="starter('shelf')"
              >
                선반
              </v-btn>
              <v-btn
                data-testid="starter-conveyor"
                @click="starter('conveyor')"
              >
                컨베이어
              </v-btn>
              <v-btn
                v-for="(label, type) in interiorModels"
                :key="type"
                :text="label"
                :data-testid="`starter-${type}`"
                @click="starter(type)"
              />
            </div>
          </div>
          <h3 class="text-subtitle-2 mb-2">
            부품
            <span data-testid="designer-part-count">{{ draft.parts.length }}</span>
          </h3>
          <FormField
            label="제작 부품 검색"
            v-slot="{ id: fieldId }"
          >
            <v-text-field
              :id="fieldId"
              v-model="search"
              placeholder="부품 검색"
              aria-label="제작 부품 검색"
            />
          </FormField>
          <div class="d-flex flex-wrap ga-1 my-2">
            <v-btn
              data-testid="batch-select-all"
              :disabled="!filtered.length"
              @click="selectFiltered"
            >
              {{ search ? '검색 결과 선택' : '전체 선택' }}
            </v-btn>
            <v-btn
              data-testid="batch-clear"
              :disabled="!batchIds.length"
              @click="batchIds = []"
            >
              선택 해제
            </v-btn>
          </div>
          <p class="text-caption ma-0">
            체크한 부품은 3D 화면에서 강조됩니다. Ctrl+A로 검색 결과를 선택할 수 있습니다.
          </p>
          <div class="d-flex flex-column ga-1 mt-2">
            <div
              v-for="part in filtered"
              :key="part.id"
              class="designer-part-row d-flex align-center ga-2"
            >
              <v-btn
                :data-part-id="part.id"
                class="designer-part flex-grow-1 text-start justify-start"
                :class="{ 'designer-part-selected': selectedId === part.id }"
                :aria-pressed="selectedId === part.id"
                @click="select(part.id)"
              >
                <span
                  class="part-swatch"
                  :style="{ background: part.color }"
                ></span>
                <span class="text-truncate">{{ part.name || '이름 없는 부품' }}</span>
              </v-btn>
              <input
                type="checkbox"
                :checked="batchSelection.has(part.id)"
                :data-batch-id="part.id"
                :aria-label="`${part.name || '이름 없는 부품'} 일괄 편집 선택`"
                @change="toggleBatch(part.id)"
              />
            </div>
          </div>
        </aside>
        <section class="designer-stage d-flex flex-column">
          <div class="d-flex flex-wrap align-center ga-1 px-3 py-2 border-b">
            <v-btn
              v-for="[value, label] in [
                ['translate', '이동'],
                ['rotate', '회전'],
                ['scale', '크기'],
              ] as const"
              :key="value"
              :data-testid="`part-tool-${value}`"
              :color="!sketch && mode === value ? 'primary' : undefined"
              :aria-pressed="!sketch && mode === value"
              @click="selectTransform(value)"
            >
              {{ label }}
            </v-btn>
            <v-btn
              class="ml-auto"
              data-testid="designer-fit"
              @click="preview?.fit()"
            >
              전체 보기
            </v-btn>
          </div>
          <div
            ref="host"
            class="designer-preview position-relative"
            data-testid="designer-preview"
          >
            <v-sheet
              v-if="sketch"
              rounded="lg"
              class="sketch-guide pa-2 text-center text-caption"
              elevation="2"
              role="status"
              data-testid="sketch-guide"
            >
              {{ guide || sketchTools.find((item) => item.id === sketch)?.hint }}
            </v-sheet>
            <p
              v-if="!draft.parts.length && !sketch"
              class="designer-empty ma-0"
            >
              사각형이나 원을 선택하고 이곳에 드래그하세요.
            </p>
          </div>
          <p
            v-if="sketch"
            class="text-caption ma-0 px-3 py-2 border-t"
          >
            10 mm 간격 · Alt 1 mm 간격 · Esc 취소
          </p>
          <p
            v-else
            class="text-caption ma-0 px-3 py-2 border-t"
          >
            클릭: 부품 선택 · 핸들: 이동/회전/크기 · 오른쪽 드래그: 시점 회전 · Space + 왼쪽 드래그:
            이동
          </p>
        </section>
        <aside class="designer-properties app-form-stack pt-3 ps-3 overflow-auto">
          <details
            class="batch-position pa-2 mb-3"
            aria-label="좌표 일괄 편집"
          >
            <summary class="text-caption cursor-pointer">
              좌표 일괄 편집
              <span data-testid="batch-count">{{ batchParts.length }}</span>
              개
            </summary>
            <p class="text-caption my-2">부품 목록에서 대상을 체크하고 변경할 축만 선택하세요.</p>
            <v-btn
              class="w-100 mb-2"
              data-testid="batch-select-current"
              :disabled="!selectedId"
              @click="selectCurrent"
            >
              현재 부품 추가 선택
            </v-btn>
            <div class="d-flex ga-1 mb-2">
              <v-btn
                data-testid="batch-offset-mode"
                :color="batch.mode === 'offset' ? 'primary' : undefined"
                :aria-pressed="batch.mode === 'offset'"
                @click="batch.mode = 'offset'"
              >
                상대 이동
              </v-btn>
              <v-btn
                data-testid="batch-set-mode"
                :color="batch.mode === 'set' ? 'primary' : undefined"
                :aria-pressed="batch.mode === 'set'"
                @click="batch.mode = 'set'"
              >
                값 지정
              </v-btn>
            </div>
            <p class="text-caption my-2">
              {{
                batch.mode === 'offset'
                  ? '현재 좌표에서 입력한 거리만큼 이동하며 부품 간 간격을 유지합니다.'
                  : '선택한 축을 입력한 동일 좌표로 맞춥니다. 나머지 축은 유지합니다.'
              }}
            </p>
            <div class="d-flex flex-column ga-2">
              <FormField
                v-for="axis in ['x', 'y', 'z'] as const"
                :key="axis"
                :label="`${axis.toUpperCase()} mm`"
                v-slot="{ id }"
              >
                <div class="d-flex align-center ga-2">
                  <input
                    v-model="batch.enabled[axis]"
                    type="checkbox"
                    :data-testid="`batch-axis-${axis}`"
                    :aria-label="`${axis.toUpperCase()} 축 변경`"
                  />
                  <v-text-field
                    :id="id"
                    v-model="batch.values[axis]"
                    type="number"
                    :disabled="!batch.enabled[axis]"
                    :data-testid="`batch-value-${axis}`"
                  />
                </div>
              </FormField>
            </div>
            <v-btn
              class="w-100 mt-3"
              variant="outlined"
              data-testid="batch-position-apply"
              :disabled="!batchParts.length || !Object.values(batch.enabled).some(Boolean)"
              @click="applyBatchPosition"
            >
              선택 부품에 좌표 적용
            </v-btn>
            <p
              v-if="batchResult"
              class="text-caption mt-2 mb-0"
              role="status"
              data-testid="batch-result"
            >
              {{ batchResult }}
            </p>
          </details>

          <template v-if="selected">
            <h3 class="text-subtitle-2 mb-3">개별 부품 편집</h3>
            <label class="app-form-field text-caption">
              <span class="app-form-field-label">부품 이름</span>
              <v-text-field
                :model-value="selected.name"
                maxlength="300"
                data-testid="part-name"
                @update:model-value="textValue('part', $event)"
              />
            </label>
            <div
              v-for="[group, label] in [
                ['size', '치수 mm'],
                ['position', '위치 mm'],
                ['angles', '회전 °'],
              ] as const"
              :key="group"
              class="my-3"
            >
              <strong class="text-caption">{{ label }}</strong>
              <div class="designer-numbers mt-1">
                <label
                  v-for="axis in ['x', 'y', 'z'] as const"
                  :key="axis"
                  class="app-form-field text-caption"
                >
                  <span class="app-form-field-label">
                    {{
                      group === 'size'
                        ? { x: '너비', y: '깊이', z: '높이' }[axis]
                        : axis.toUpperCase()
                    }}
                  </span>
                  <v-text-field
                    :model-value="
                      group === 'angles'
                        ? (selected[axis === 'x' ? 'tiltX' : axis === 'y' ? 'tiltY' : 'rotation'] ??
                          0)
                        : selected[group][axis]
                    "
                    type="number"
                    :min="group === 'size' ? 1 : undefined"
                    :max="group === 'size' ? 100000 : undefined"
                    :data-testid="`part-${group}-${axis}`"
                    @update:model-value="numberPart(group, axis, $event)"
                  />
                </label>
              </div>
            </div>
            <label class="app-form-field text-caption my-3">
              <span class="app-form-field-label">부품 색상</span>
              <input
                type="color"
                :value="selected.color"
                data-testid="part-color"
                @input="textValue('color', ($event.target as HTMLInputElement).value)"
              />
            </label>
            <FormField
              label="부품 재질"
              v-slot="{ id: fieldId }"
            >
              <v-select
                :id="fieldId"
                :model-value="selected.surface ?? ''"
                :items="surfaceOptions"
                :hint="
                  selected.surface ? undefined : surfaceMaterials[surfaceForPart(selected)].label
                "
                persistent-hint
                data-testid="part-surface"
                @update:model-value="setPartSurface"
              />
            </FormField>
            <label class="app-form-field text-caption ga-1">
              <span class="app-form-field-label">
                부품 투명도 {{ Math.round(100 * (1 - (selected.opacity ?? 1))) }} %
              </span>
              <input
                type="range"
                min="0"
                max="100"
                data-testid="part-transparency"
                :value="Math.round(100 * (1 - (selected.opacity ?? 1)))"
                @input="updateTransparency"
                @change="endEdit()"
              />
            </label>
            <FormField
              label="벽체 부품"
              v-slot="{ id: fieldId }"
            >
              <v-checkbox
                :id="fieldId"
                :model-value="selected.wall === true"
                hide-details
                density="compact"
                @update:model-value="setWallPart"
              />
            </FormField>
            <v-btn
              class="w-100 mb-2"
              variant="outlined"
              data-testid="part-ground"
              @click="groundPart"
            >
              바닥에 맞춤
            </v-btn>
            <div class="d-flex ga-2 mb-4">
              <v-btn
                data-testid="part-duplicate"
                @click="duplicate()"
              >
                부품 복제
              </v-btn>
              <v-btn
                color="error"
                data-testid="part-remove"
                @click="removePart"
              >
                부품 삭제
              </v-btn>
            </div>
            <h3 class="text-subtitle-2">반복 배치</h3>
            <p class="text-caption my-2">선택 부품에서 지정 간격으로 복사본 추가</p>
            <label class="app-form-field text-caption">
              <span class="app-form-field-label">추가 개수</span>
              <v-text-field
                v-model.number="array.count"
                type="number"
                min="1"
                max="100"
                data-testid="part-array-count"
              />
            </label>
            <div class="designer-numbers mt-2">
              <label
                v-for="axis in ['x', 'y', 'z'] as const"
                :key="axis"
                class="app-form-field text-caption"
              >
                <span class="app-form-field-label">{{ axis.toUpperCase() }} 간격 mm</span>
                <v-text-field
                  v-model.number="array[axis]"
                  type="number"
                  :data-testid="`part-array-${axis}`"
                />
              </label>
            </div>
            <v-btn
              class="w-100 mt-3"
              variant="outlined"
              data-testid="part-array"
              @click="duplicate(Number(array.count))"
            >
              반복 배치 적용
            </v-btn>
          </template>
          <p
            v-else
            class="text-caption"
          >
            <strong>빠른 제작</strong>
            <br />
            돌출 길이를 입력하고 사각형이나 원을 그리세요. 만든 부품의 면 위에 계속 그릴 수
            있습니다. 부품을 선택하면 정확한 치수와 재질을 조정할 수 있습니다.
          </p>
        </aside>
      </div>
      <footer
        class="pt-3 border-t text-caption"
        :class="{ 'designer-error': error }"
        role="status"
        data-testid="designer-status"
      >
        {{
          error ||
          (dirty
            ? '적용하지 않은 변경이 있습니다. 모델 만들기 또는 모델 수정 적용으로 라이브러리에 반영하세요.'
            : '모델 원점은 X 0 · Y 0 · 바닥 Z 0이며 좌표와 치수의 단위는 mm입니다.')
        }}
      </footer>
    </div>
    <template #secondary>
      <v-btn
        v-if="!asset"
        :disabled="!draft.parts.length"
        :prepend-icon="mdiMapMarkerPlusOutline"
        variant="tonal"
        color="primary"
        data-testid="model-apply-place"
        @click="apply(false, true)"
      >
        만들고 배치
      </v-btn>
    </template>
    <template #actions>
      <v-btn
        v-if="asset"
        data-testid="model-save-copy"
        @click="apply(true)"
      >
        새 모델로 저장
      </v-btn>
    </template>
  </AppDialog>
</template>

<style scoped lang="scss">
.designer-layout :is(p, small) {
  word-break: keep-all;
  overflow-wrap: anywhere;
}
.designer-layout {
  display: grid;
  grid-template-columns: 240px minmax(260px, 1fr) 300px;
  flex: 1;
  min-height: 0;
}
.designer-parts {
  border-right: 1px solid var(--border);
}
.designer-properties {
  border-left: 1px solid var(--border);
}
.designer-stage {
  min-width: 0;
  min-height: 0;
}
.designer-preview {
  flex: 1;
  min-height: 0;
  :deep(canvas) {
    display: block;
  }
}
.sketch-guide {
  position: absolute;
  top: 12px;
  left: 50%;
  transform: translateX(-50%);
  width: max-content;
  max-width: 92%;
  pointer-events: none;
  font-variant-numeric: tabular-nums;
}
.designer-empty {
  position: absolute;
  top: 45%;
  left: 0;
  right: 0;
  text-align: center;
  pointer-events: none;
  color: var(--text-secondary);
}
.batch-position {
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--surface-muted);
}
.designer-part-row {
  min-width: 0;
}
input[type='checkbox'] {
  width: 14px;
  height: 14px;
  accent-color: var(--accent);
  flex-shrink: 0;
}
.designer-part {
  max-width: 100%;
  min-width: 0;
  .text-truncate {
    min-width: 0;
  }
}
.designer-part-selected,
.designer-starters {
  background: var(--accent-soft);
}
.designer-numbers {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: var(--space-2);
  --field-padding: var(--space-1);
}
.part-swatch {
  flex-shrink: 0;
  width: 10px;
  height: 10px;
  border: 1px solid var(--border);
  border-radius: 2px;
}
input[type='color'] {
  width: 72px;
  height: 32px;
  border: 1px solid var(--border);
  border-radius: 4px;
}
.designer-error {
  color: rgb(var(--v-theme-error));
}
@media (max-width: 1100px) {
  .designer-layout {
    grid-template-columns: 190px minmax(220px, 1fr) 250px;
  }
}
</style>
