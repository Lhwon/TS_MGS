<!--
  파일명: FacilityLightingSettings.vue
  설명: 조명 배치 안내
  작성자: 이희원
  작성일자: 2026-12-07
-->
<script setup lang="ts">
import FormField from '@/shared/ui/FormField.vue'
import { computed } from 'vue'
import type { FacilityWorkspace } from '@/widgets/facility-studio/model/useFacilityWorkspace.ts'

const props = defineProps<{
  model: Pick<
    FacilityWorkspace['context'],
    'menu' | 'tool' | 'mountAsset' | 'mounting' | 'studio' | 'lights'
  >
}>()

const { menu, tool, mountAsset, mounting, studio, lights } = props.model
const { mode, active, options, points, lamps, shadows, editable, ceilings, ceilingId, frame } =
  lights
const layout = computed(() => (tool.value === 'lighting' ? mode.value : undefined))
const hint = computed(
  () =>
    ({
      single: '설치할 위치를 클릭하세요.',
      grid: '영역을 드래그하거나 첫 점을 찍고 가로,세로(mm)를 입력한 뒤 Enter를 누르세요.',
      line: '시작점과 끝점을 지정하세요. 시작점부터 지정한 간격으로 놓습니다.',
      path: '꺾이는 지점을 차례로 클릭한 뒤 마지막 점에서 더블클릭하세요.',
      aim: '빛을 비출 바닥 위치를 클릭하세요.',
    })[layout.value ?? 'single'],
)

/** 모델 변경 시 미완성 경로를 해제하고 설치 높이 기준의 단일 배치 시작 */
const choose = (id: string) => {
  studio.selectedAssetId = id
  lights.begin('single')
}
</script>

<template>
  <section
    v-if="menu === 'Lighting'"
    class="d-flex flex-column ga-2 text-caption"
  >
    <p v-if="mountAsset && mounting">{{ mountAsset.name }} · 배치도에서 부착 위치를 선택하세요.</p>
    <FormField
      v-if="lamps.length && !mounting"
      label="조명 모델"
      layout="vertical"
      v-slot="{ id }"
    >
      <v-select
        :model-value="active?.id"
        :items="lamps"
        item-title="name"
        item-value="id"
        :id="id"
        data-testid="lighting-model"
        density="compact"
        hide-details
        @update:model-value="choose"
      />
    </FormField>
    <p v-else-if="!mounting">리본의 조명 모델 선택에서 사용할 조명을 고르세요.</p>
    <p v-if="!editable">실측 단위가 mm인 편집 가능한 지도가 필요합니다.</p>
    <p
      v-if="layout"
      role="status"
    >
      {{ hint }} Esc 취소
    </p>
    <template v-if="active && !mounting && layout !== 'aim'">
      <FormField
        label="설치 높이 (상단)"
        layout="vertical"
        v-slot="{ id }"
      >
        <v-text-field
          v-model.number="options.height"
          data-testid="light-height"
          type="number"
          min="1"
          :id="id"
          suffix="mm"
          density="compact"
          hide-details
        />
      </FormField>
      <FormField
        v-if="layout === 'path' || layout === 'line'"
        label="배치 간격"
        layout="vertical"
        v-slot="{ id }"
      >
        <v-text-field
          v-model.number="options.spacing"
          data-testid="light-spacing"
          type="number"
          min="1"
          :id="id"
          suffix="mm"
          density="compact"
          hide-details
        />
      </FormField>
      <v-btn
        v-if="layout === 'path'"
        data-testid="light-finish"
        :disabled="points.length < 2"
        color="primary"
        @click="lights.finish"
      >
        경로 확정 · {{ points.length }}점
      </v-btn>
      <template v-if="layout === 'grid' || (!layout && ceilings.length)">
        <FormField
          v-if="ceilings.length"
          label="천장 선택"
          layout="vertical"
          v-slot="{ id }"
        >
          <v-select
            v-model="ceilingId"
            :items="ceilings"
            :id="id"
            data-testid="lamp-ceiling"
            density="compact"
            hide-details
            clearable
          />
        </FormField>
        <div class="d-flex ga-2">
          <FormField
            label="행"
            layout="vertical"
            v-slot="{ id }"
          >
            <v-text-field
              v-model.number="options.rows"
              type="number"
              min="1"
              :id="id"
              data-testid="lamp-rows"
              density="compact"
              hide-details
            />
          </FormField>
          <FormField
            label="열"
            layout="vertical"
            v-slot="{ id }"
          >
            <v-text-field
              v-model.number="options.columns"
              type="number"
              min="1"
              :id="id"
              data-testid="lamp-columns"
              density="compact"
              hide-details
            />
          </FormField>
        </div>
        <FormField
          label="가장자리 여백"
          layout="vertical"
          v-slot="{ id }"
        >
          <v-text-field
            v-model.number="options.inset"
            type="number"
            min="0"
            :id="id"
            data-testid="lamp-inset"
            suffix="mm"
            density="compact"
            hide-details
          />
        </FormField>
        <span>배치 수량 {{ options.rows * options.columns }}개</span>
        <v-btn
          v-if="frame"
          color="primary"
          data-testid="light-fill-ceiling"
          :disabled="!editable"
          @click="lights.fillCeiling"
        >
          천장에 배치 · {{ Math.round(frame.underside) }} mm
        </v-btn>
      </template>
    </template>
    <v-checkbox
      v-model="shadows"
      label="장면 그림자"
      data-testid="scene-shadows"
      density="compact"
      hide-details
    />
  </section>
</template>
