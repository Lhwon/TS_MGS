<!--
  파일명: FacilityContext.vue
  설명: 작업 메뉴와 활성 도구에 따라 좌측 설정 조합
  작성자: 이희원
  작성일자: 2026-12-07
-->
<script setup lang="ts">
import FormField from '@/shared/ui/FormField.vue'
import FloorMarkingEditor from '@/widgets/facility-studio/ui/FloorMarkingEditor.vue'
import { floorMaterials } from '@bem/map3d'
import FacilitySnapSettings from '@/widgets/facility-studio/ui/context/FacilitySnapSettings.vue'
import FacilityEquipmentSettings from '@/widgets/facility-studio/ui/context/FacilityEquipmentSettings.vue'
import FacilityLightingSettings from '@/widgets/facility-studio/ui/context/FacilityLightingSettings.vue'
import FacilityBuildingSettings from '@/widgets/facility-studio/ui/context/FacilityBuildingSettings.vue'
import BuildingModelTools from './context/BuildingModelTools.vue'
import BuildingElements from './context/BuildingElements.vue'
import FacilityMountSettings from '@/widgets/facility-studio/ui/context/FacilityMountSettings.vue'
import FacilityViewSettings from '@/widgets/facility-studio/ui/context/FacilityViewSettings.vue'
import FacilityWallSettings from '@/widgets/facility-studio/ui/context/FacilityWallSettings.vue'
import FacilityCeilingSettings from '@/widgets/facility-studio/ui/context/FacilityCeilingSettings.vue'
import FacilityMeasureSettings from '@/widgets/facility-studio/ui/context/FacilityMeasureSettings.vue'
import type { FacilityWorkspace } from '@/widgets/facility-studio/model/useFacilityWorkspace.ts'

const props = defineProps<{ model: FacilityWorkspace['context'] }>()

// 화면에 표시할 작업 상태와 편집 동작 연결
const {
  contextTitle,
  sitePreview,
  menu,
  tool,
  paintStyle,
  paintSelection,
  paintPoints,
  markings,
  studio,
  paint,
  attempt,
  buildingView,
  openDoorOnPlacement,
  floorDraft,
  floorMaterial,
  floorSeams,
} = props.model
</script>

<template>
  <v-sheet
    class="facility-tools-panel app-form-stack app-panel overflow-auto h-100 pa-3"
    aria-label="3D 작업 설정"
    data-testid="facility-tools-panel"
  >
    <h2>{{ contextTitle }}</h2>
    <p
      v-if="sitePreview"
      class="text-caption facility-muted"
    >
      눈높이 1.6 m · 오른쪽 드래그로 회전 · Space + 왼쪽 드래그 또는 휠 버튼 드래그로 이동
    </p>

    <template v-else>
      <BuildingModelTools
        v-if="model.modeling.active.value"
        :model="model.modeling"
      />
      <BuildingElements
        v-if="menu === 'Building'"
        :model="model"
      />
      <FacilitySnapSettings :model="model" />
      <FloorMarkingEditor
        v-if="
          tool === 'paint' ||
          (menu === 'Building' && buildingView === 'structure' && markings.length)
        "
        v-model:settings="paintStyle"
        v-model:selected-id="paintSelection"
        :drawing="tool === 'paint'"
        :point-count="paintPoints.length"
        :markings="markings"
        :busy="studio.busy"
        @remove-last="paint.removeLastPoint"
        @cancel="tool = 'select'"
        @apply-appearance="(style) => attempt(() => paint.applyAppearance(style))"
        @remove="attempt(paint.remove)"
      />
      <FacilityEquipmentSettings :model="model" />

      <FacilityLightingSettings :model="model" />

      <FacilityBuildingSettings :model="model" />

      <FacilityMountSettings :model="model" />

      <FacilityViewSettings :model="model" />

      <p
        v-if="menu === 'Facility' || menu === 'Building' || menu === 'Lighting'"
        class="text-caption facility-muted mt-2"
      >
        Alt 자유 조작
      </p>

      <FacilityWallSettings :model="model" />

      <FacilityCeilingSettings :model="model" />

      <p
        v-if="tool === 'opening'"
        class="text-caption mb-3"
        role="status"
      >
        벽면을 클릭하거나 두 모서리를 드래그하세요. 곡면 벽은 치수를 확인한 뒤 적용하세요. Esc 취소
      </p>
      <p
        v-if="tool === 'door' || tool === 'window'"
        class="text-caption mb-3"
        role="status"
      >
        벽에서 {{ tool === 'door' ? '문' : '창문' }}이 들어갈 위치를 클릭하거나 드래그해 크기를
        정하세요. Esc 취소
      </p>
      <FormField
        v-if="tool === 'door'"
        label="문을 열린 상태로 배치"
        v-slot="{ id: fieldId }"
      >
        <v-checkbox
          :id="fieldId"
          v-model="openDoorOnPlacement"
          data-testid="place-door-open"
          hide-details
        />
      </FormField>

      <FacilityMeasureSettings :model="model" />

      <div
        v-if="floorDraft"
        class="floor-drawing-tools d-flex flex-column ga-2 mt-3"
      >
        <span
          class="text-caption"
          role="status"
        >
          드래그하거나 첫 모서리를 클릭하고 가로,세로(mm)를 입력한 뒤 Enter를 누르세요.
        </span>
        <FormField
          label="새 바닥 재질"
          v-slot="{ id: fieldId }"
        >
          <select
            :id="fieldId"
            v-model="floorMaterial"
            aria-label="새 바닥 재질"
            data-testid="floor-draft-material"
          >
            <option
              v-for="(preset, type) in floorMaterials"
              :key="type"
              :value="type"
            >
              {{ preset.label }}
            </option>
          </select>
        </FormField>
        <FormField
          label="이음새 표시"
          v-slot="{ id }"
        >
          <v-checkbox
            :id="id"
            v-model="floorSeams"
            data-testid="floor-draft-show-seams"
            hide-details
          />
        </FormField>
        <v-btn
          text="그리기 취소"
          @click="tool = 'select'"
        />
      </div>
    </template>
  </v-sheet>
</template>

<style scoped lang="scss">
:deep(input[type='checkbox']) {
  accent-color: var(--accent);
  width: 14px;
  height: 14px;
  cursor: pointer;
}
</style>
