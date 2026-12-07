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
  canFinishPaint,
  markings,
  studio,
  finishPaint,
  paint,
  attempt,
  buildingView,
  openDoorOnPlacement,
  floorDraft,
  floorGuide,
  floorMaterial,
  finishFloor,
  undoFloorPoint,
} = props.model
</script>

<template>
  <v-sheet
    class="facility-tools-panel overflow-auto"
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
        :can-finish="canFinishPaint"
        :markings="markings"
        :busy="studio.busy"
        @finish="finishPaint"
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
        v-if="tool === 'door' || tool === 'window'"
        class="text-caption mb-3"
        role="status"
      >
        벽에서 {{ tool === 'door' ? '문' : '창문' }}이 들어갈 위치를 클릭하세요. Esc 취소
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
          {{ floorGuide }}
          <strong v-if="floorDraft.shape === 'polygon'">{{ floorDraft.points.length }}점</strong>
        </span>
        <FormField
          v-if="!floorDraft.replaceId"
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
        <v-btn
          v-if="floorDraft.shape === 'polygon'"
          :disabled="floorDraft.points.length < 3"
          class="floor-drawing-apply"
          text="바닥 적용"
          data-testid="floor-finish"
          @click="finishFloor"
        />
        <v-btn
          :disabled="!floorDraft.points.length"
          text="마지막 점 취소"
          @click="undoFloorPoint"
        />
        <v-btn
          text="그리기 취소"
          @click="tool = 'select'"
        />
      </div>
    </template>
  </v-sheet>
</template>

<style scoped lang="scss">
.facility-tools-panel {
  height: 100%;
  min-width: 0;
  padding: 12px;
}
/* 좁은 작업 패널에서 라벨과 입력창을 세로로 배치 */
.facility-tools-panel :deep(.app-form-field) {
  display: grid;
  min-width: 0;
  grid-template-columns: minmax(0, 1fr);
}
.facility-tools-panel :deep(.app-form-field > :not(.app-form-field-label)) {
  grid-column: 1;
}
.facility-tools-panel :deep(label select) {
  display: block;
  width: 100%;
  margin-top: 4px;
  padding: 5px 7px;
}
.facility-tools-panel :deep(input:not([type='checkbox']):not(:where(.v-field *))) {
  width: 100%;
  min-width: 0;
  padding: 10px 12px;
  font: inherit;
}
:deep(input[type='checkbox']) {
  accent-color: var(--accent);
  width: 14px;
  height: 14px;
  cursor: pointer;
}
.floor-drawing-tools select {
  appearance: auto;
  padding: 5px 7px;
  border: 1px solid var(--border);
  border-radius: 7px;
  background: var(--surface);
  color: var(--text);
}
.floor-drawing-tools .floor-drawing-apply:not(:disabled) {
  background: var(--accent-fill);
  border-color: var(--accent-fill);
  color: var(--on-accent);
}
</style>
