<!--
  파일명: BuildingModelTools.vue
  설명: 건물 스케치와 가공 및 배치 도구의 실측 입력
  작성자: 이희원
  작성일자: 2026-12-17
-->
<script setup lang="ts">
import FormField from '@/shared/ui/FormField.vue'
import { computed } from 'vue'
import type { useBuildingModel } from '../../model/useBuildingModel.ts'

const props = defineProps<{ model: ReturnType<typeof useBuildingModel> }>()
const {
  mode,
  options,
  delta,
  operation,
  pickMode,
  planeMode,
  drawing,
  selected,
  indices,
  surface,
  region,
  radial,
  continuous,
  arcWall,
  opening,
  openingAnchor,
  shift,
  busy,
  status,
  typed,
  count,
  apply,
  finish,
  align,
  clear,
  editable,
} = props.model

// 선택 배치의 축을 기준으로 가려진 면에 접근하는 시점
const views = [
  ['앞', 'y', -1],
  ['뒤', 'y', 1],
  ['왼쪽', 'x', -1],
  ['오른쪽', 'x', 1],
  ['위', 'z', 1],
  ['아래', 'z', -1],
] as const
const openingInputs = [
  { key: 'width', label: '개구부 폭 (mm)' },
  { key: 'height', label: '개구부 높이 (mm)' },
  { key: 'sill', label: '하단 높이 (mm)' },
] as const

// 작업 도중 확인할 수 있는 입력 순서
const help = computed(
  () =>
    ({
      opening:
        '벽면을 클릭해 중심을 옮기고 하단 높이와 크기를 조정하세요. 폭은 접선 방향의 직선 치수입니다.',
      line: '시작점과 끝점 · 폭을 가진 선분',
      rectangle: '대각선의 두 점 · 가로,세로 입력 가능',
      circle: '중심과 둘레 · 반지름 입력 가능',
      polygon: '점을 잇고 첫 점 클릭 또는 Enter로 닫기',
      arc: '시작점, 중간점, 끝점 · 곡면 벽은 중심선 기준',
      pick: '작업면을 선택하거나 가공 단면의 정점과 모서리를 선택하세요.',
      pull: '면을 드래그하거나 클릭 후 이동량을 입력하세요. 양수는 바깥쪽, 음수는 안쪽입니다.',
      offset: '기본 단면 안쪽을 비웁니다. 0을 입력하면 채웁니다.',
      move: '선택한 입체의 상대 이동량',
      rotate: '선택한 입체의 중심을 기준으로 회전',
      array: '원본 포함 수량과 간격',
    })[mode.value],
)
const canApply = computed(
  () =>
    editable.value &&
    !busy.value &&
    !!selected.value &&
    (mode.value !== 'opening' || openingAnchor.value?.id === selected.value?.id) &&
    (mode.value !== 'pick' || indices.value.length > 0),
)
</script>
<template>
  <section
    class="d-flex flex-column ga-2 mb-3"
    data-testid="building-input"
  >
    <p class="text-caption">{{ help }}</p>
    <div
      v-if="selected && (mode === 'pull' || mode === 'pick')"
      class="d-flex flex-wrap ga-1"
    >
      <v-btn
        v-for="[label, axis, sign] in views"
        :key="label"
        size="small"
        variant="text"
        class="px-1"
        :aria-label="label + '에서 보기'"
        :data-testid="'building-view-' + axis + '-' + sign"
        @click="model.viewSide(axis, sign)"
      >
        {{ label }}
      </v-btn>
    </div>
    <template v-if="mode === 'opening'">
      <FormField
        v-for="field in openingInputs"
        :key="field.key"
        :label="field.label"
        layout="vertical"
        v-slot="{ id }"
      >
        <v-number-input
          :id="id"
          v-model="opening[field.key]"
          :min="field.key === 'sill' ? 0 : 1"
          :data-testid="'opening-' + field.key"
          hide-details
        />
      </FormField>
    </template>
    <template v-if="drawing">
      <FormField
        v-if="operation === 'new'"
        label="층 / 레벨"
        layout="vertical"
        v-slot="{ id }"
      >
        <v-text-field
          :id="id"
          v-model="options.level"
          maxlength="64"
          hide-details
        />
      </FormField>
      <FormField
        label="결과"
        layout="vertical"
        v-slot="{ id }"
      >
        <v-select
          :id="id"
          v-model="operation"
          :items="[
            { title: '새 입체', value: 'new' },
            { title: '합치기', value: 'add' },
            { title: '패임', value: 'cut' },
            { title: '관통', value: 'through' },
          ]"
          data-testid="building-operation"
          hide-details
        />
      </FormField>
      <FormField
        v-if="operation === 'new'"
        label="작업면"
        layout="vertical"
        v-slot="{ id }"
      >
        <v-select
          :id="id"
          v-model="planeMode"
          :items="[
            { title: '클릭한 면 또는 기준면', value: 'auto' },
            { title: '기준면 고정', value: 'level' },
          ]"
          hide-details
        />
      </FormField>
      <FormField
        v-if="operation === 'new'"
        label="기준면 높이 (mm)"
        layout="vertical"
        v-slot="{ id }"
      >
        <v-number-input
          :id="id"
          v-model="options.elevation"
          hide-details
        />
      </FormField>
      <v-checkbox
        v-if="mode === 'arc'"
        v-model="arcWall"
        label="곡면 벽"
        data-testid="arc-wall"
        hide-details
      />
      <FormField
        v-if="mode === 'line' || (mode === 'arc' && arcWall)"
        :label="mode === 'line' ? '선 폭 (mm)' : '벽 두께 (mm)'"
        layout="vertical"
        v-slot="{ id }"
      >
        <v-number-input
          :id="id"
          v-model="options.width"
          data-testid="building-width"
          :min="1"
          hide-details
        />
      </FormField>
    </template>
    <v-checkbox
      v-if="mode === 'pull' && radial && region"
      v-model="continuous"
      label="연속 원호 전체 이동"
      data-testid="building-radial"
      hide-details
    />
    <FormField
      v-if="mode === 'pull' && region"
      label="선택 면 이동량 (mm)"
      layout="vertical"
      v-slot="{ id }"
    >
      <v-number-input
        :id="id"
        v-model="shift"
        data-testid="building-shift"
        hide-details
      />
    </FormField>
    <FormField
      v-else-if="(drawing && operation !== 'through') || mode === 'pull'"
      :label="mode === 'pull' ? '기본 돌출 높이 (mm)' : '돌출 / 깊이 (mm)'"
      layout="vertical"
      v-slot="{ id }"
    >
      <v-number-input
        :id="id"
        v-model="options.depth"
        :min="1"
        data-testid="building-depth"
        hide-details
      />
    </FormField>
    <FormField
      v-if="(drawing && !(mode === 'arc' && arcWall)) || mode === 'offset'"
      label="안쪽 옵셋 (mm)"
      layout="vertical"
      v-slot="{ id }"
    >
      <v-number-input
        :id="id"
        v-model="options.inset"
        :min="0"
        data-testid="building-inset"
        hide-details
      />
    </FormField>
    <template v-if="mode === 'pick'">
      <FormField
        label="선택 대상"
        layout="vertical"
        v-slot="{ id }"
      >
        <v-select
          :id="id"
          v-model="pickMode"
          data-testid="building-pick-mode"
          :items="[
            { title: '객체', value: 'object' },
            { title: '면', value: 'face' },
            { title: '모서리', value: 'edge' },
            { title: '꼭짓점', value: 'vertex' },
          ]"
          hide-details
        />
      </FormField>
      <v-btn
        v-if="surface"
        text="선택 면 정면 보기"
        @click="align"
      />
      <p
        v-if="indices.length"
        class="text-caption"
      >
        {{ (model.profile.value?.index ?? 0) + 1 }}번째 단면 기준 이동
      </p>
    </template>
    <FormField
      v-if="mode === 'rotate'"
      label="회전 (°)"
      layout="vertical"
      v-slot="{ id }"
    >
      <v-number-input
        :id="id"
        v-model="delta.angle"
        hide-details
      />
    </FormField>
    <FormField
      v-if="mode === 'array'"
      label="수량"
      layout="vertical"
      v-slot="{ id }"
    >
      <v-number-input
        :id="id"
        v-model="delta.copies"
        :min="2"
        :max="1000"
        hide-details
      />
    </FormField>
    <template v-if="mode === 'move' || mode === 'array' || indices.length">
      <FormField
        label="X (mm)"
        layout="vertical"
        v-slot="{ id }"
      >
        <v-number-input
          :id="id"
          v-model="delta.x"
          data-testid="building-dx"
          hide-details
        />
      </FormField>
      <FormField
        label="Y (mm)"
        layout="vertical"
        v-slot="{ id }"
      >
        <v-number-input
          :id="id"
          v-model="delta.y"
          hide-details
        />
      </FormField>
      <FormField
        v-if="mode !== 'pick'"
        label="Z (mm)"
        layout="vertical"
        v-slot="{ id }"
      >
        <v-number-input
          :id="id"
          v-model="delta.z"
          hide-details
        />
      </FormField>
    </template>
    <p
      v-if="status || typed"
      class="text-caption text-primary"
      role="status"
    >
      {{ typed || status }}
    </p>
    <template v-if="drawing">
      <p class="text-caption">Shift 축 고정 · Alt 자유 · Esc 종료</p>
      <v-btn
        v-if="mode === 'polygon'"
        :disabled="busy || count < 3"
        text="윤곽 닫기"
        @click="finish"
      />
      <v-btn
        v-if="count"
        text="처음부터"
        @click="clear"
      />
    </template>
    <template v-else-if="mode !== 'pick' || indices.length">
      <small v-if="!selected">가공할 건물 입체를 클릭하세요.</small>
      <v-btn
        :disabled="!canApply"
        color="primary"
        variant="flat"
        text="적용"
        data-testid="building-apply"
        @click="apply"
      />
    </template>
  </section>
</template>
