<!--
  파일명: FacilityInspector.vue
  설명: 선택 객체와 구조물 및 영역의 상세 편집 구성
  작성자: 이희원
  작성일자: 2026-12-07
-->
<script setup lang="ts">
import FormField from '@/shared/ui/FormField.vue'
import FloorAreaEditor from '@/widgets/facility-studio/ui/FloorAreaEditor.vue'
import FacilityPlacementForm from '@/widgets/facility-studio/ui/FacilityPlacementForm.vue'
import WallDoorEditor from '@/widgets/facility-studio/ui/WallDoorEditor.vue'
import type { FacilityWorkspace } from '@/widgets/facility-studio/model/useFacilityWorkspace.ts'

const props = defineProps<{ model: FacilityWorkspace['inspector'] }>()

// 화면에 표시할 작업 상태와 편집 동작 연결
const {
  catalogOpen,
  showScene,
  sitePreview,
  selectedOpening,
  studio,
  buildingLocked,
  toggleSelectedDoor,
  showOpeningEditor,
  openingWallTargets,
  openingWall,
  chosenOpeningWall,
  createMountedOpening,
  canSwingLinkedDoor,
  toggleLinkedDoor,
  linkedWallOpening,
  attachedWall,
  workspace,
  buildingView,
  wallHostId,
  showWallObjectEditor,
  selectedFloor,
  floorAreas,
  floorDraft,
  selectFloor,
  updateFloor,
  moveFloor,
  removeFloor,
  startFloor,
  floorId,
  importFloorModel,
  canAttachSelection,
  markAsWall,
  attachmentTargets,
  attachSelected,
  multiSelected,
  applyBatchOffset,
  canResizeSelection,
  batchOffset,
  focusSelection,
  poseEditor,
  selectedModel,
  selectedStructureRole,
  selectedWall,
  map,
  openLightSettings,
  focusedOpening,
  applyWallDoors,
} = props.model
</script>

<template>
  <v-sheet
    v-show="!catalogOpen"
    tag="section"
    class="facility-inspector overflow-auto"
    aria-label="Inspector"
  >
    <h2>Inspector</h2>
    <div
      v-if="showScene && !sitePreview && selectedOpening && studio.selectedId"
      class="d-flex flex-wrap ga-2 mb-3"
    >
      <v-btn
        v-if="selectedOpening.kind !== 'window' && !selectedOpening.modelId"
        :text="selectedOpening.open ? '문 닫기' : '문 열기'"
        :disabled="buildingLocked"
        data-testid="toggle-door-open"
        @click="toggleSelectedDoor"
      />
      <v-btn
        text="벽 정면에서 편집"
        :disabled="buildingLocked"
        data-testid="edit-wall-opening"
        @click="showOpeningEditor(studio.selectedId, selectedOpening.id)"
      />
    </div>
    <div
      v-if="openingWallTargets"
      class="d-flex flex-column ga-2 mb-3"
    >
      <FormField
        v-if="openingWallTargets.length"
        label="개구부를 만들 벽"
        v-slot="{ id: fieldId }"
      >
        <v-select
          :id="fieldId"
          :model-value="openingWall"
          @update:model-value="chosenOpeningWall = $event"
          :items="openingWallTargets"
          :disabled="studio.busy"
          placeholder="직선 벽 선택"
          data-testid="opening-wall-target"
          hide-details
        />
      </FormField>
      <p
        v-else
        class="text-caption ma-0"
      >
        Building → 벽 그리기에서 개구부를 만들 직선 벽을 먼저 추가하세요.
      </p>
      <v-btn
        type="button"
        text="이 위치에 문 개구부 만들기"
        data-testid="create-mounted-opening"
        :disabled="studio.busy || !openingWall"
        @click="createMountedOpening"
      />
    </div>
    <v-btn
      v-if="canSwingLinkedDoor && !sitePreview"
      :text="studio.selected?.doorOpen ? '문 닫기' : '문 열기'"
      class="mb-3 mr-2"
      data-testid="toggle-linked-door"
      :disabled="studio.busy"
      @click="toggleLinkedDoor"
    />
    <v-btn
      v-if="linkedWallOpening"
      type="button"
      text="벽 정면에서 편집"
      class="mb-3"
      data-testid="edit-linked-opening"
      :disabled="studio.busy"
      @click="showOpeningEditor(linkedWallOpening.wallId, linkedWallOpening.openingId)"
    />
    <v-btn
      v-if="
        attachedWall &&
        !linkedWallOpening &&
        (workspace !== 'building' || buildingView !== 'wall' || wallHostId !== attachedWall.id)
      "
      type="button"
      text="벽 정면에서 이동"
      class="mb-3"
      data-testid="edit-wall-mounted-object"
      :disabled="studio.busy || sitePreview"
      @click="showWallObjectEditor"
    />
    <FloorAreaEditor
      v-if="selectedFloor || (workspace === 'building' && buildingView === 'structure')"
      :areas="floorAreas"
      :selected="selectedFloor"
      :busy="studio.busy || !!floorDraft"
      @select="selectFloor"
      @apply="updateFloor"
      @order="moveFloor"
      @remove="removeFloor"
      @redraw="startFloor('polygon', floorId)"
      @model-file="importFloorModel"
    />
    <div
      v-if="workspace === 'building' && canAttachSelection"
      class="d-flex flex-column ga-2 mb-3"
    >
      <v-btn
        v-if="studio.selected"
        text="벽으로 지정"
        data-testid="building-mark-wall"
        :disabled="buildingLocked"
        @click="markAsWall"
      />
      <FormField
        label="선택 객체 부착"
        v-slot="{ id: fieldId }"
      >
        <v-select
          :id="fieldId"
          placeholder="구조물 선택"
          data-testid="building-attach-selection"
          :items="attachmentTargets"
          :model-value="studio.selected?.attachedTo"
          :disabled="buildingLocked || attachmentTargets.length <= 1"
          hide-details
          @update:model-value="attachSelected"
        />
      </FormField>
    </div>
    <form
      v-if="multiSelected"
      class="facility-form"
      data-testid="facility-batch-move"
      @submit.prevent="applyBatchOffset"
    >
      <h2>{{ studio.selectedIds.length }}개 객체 선택</h2>
      <p class="text-caption ma-0">Ctrl+C 복사 · Ctrl+V 붙여넣기</p>
      <p class="text-caption ma-0">
        {{
          canResizeSelection
            ? '선택한 객체를 끌어 이동하고 모서리 핸들로 크기를 조절하세요.'
            : '부착물의 크기를 함께 조절하려면 부착 대상도 선택하세요.'
        }}
      </p>
      <div class="d-flex ga-2">
        <label
          v-for="axis in ['x', 'y'] as const"
          :key="axis"
          class="app-form-field flex-1-1"
        >
          <span class="app-form-field-label">{{ axis.toUpperCase() }} 이동량 (mm)</span>
          <v-text-field
            v-model.number="batchOffset[axis]"
            type="number"
            step="any"
            required
            :data-testid="`facility-batch-${axis}`"
          />
        </label>
      </div>
      <v-btn
        type="submit"
        class="facility-primary"
        text="일괄 이동 적용"
        data-testid="facility-batch-apply"
      />
      <v-btn
        type="button"
        text="선택 객체 보기"
        @click="focusSelection"
      />
    </form>
    <FacilityPlacementForm
      :editor="poseEditor"
      :instance="studio.selected"
      :selected-model="selectedModel"
      :selected-structure-role="selectedStructureRole"
      :selected-wall="selectedWall"
      :linked-wall-opening="linkedWallOpening"
      :attachment-targets="attachmentTargets"
      :ports="map.document.ports"
      :busy="studio.busy"
      @edit-light="openLightSettings"
      @detach="attachSelected('')"
      @focus="focusSelection"
      @duplicate="studio.duplicate()"
      @remove="studio.remove"
    />
    <p
      v-if="!studio.selected && !multiSelected && !selectedFloor"
      class="facility-muted ma-0"
    >
      뷰포트 또는 Scene Explorer에서 객체를 선택하세요.
    </p>
    <div
      v-if="
        workspace === 'building' &&
        buildingView === 'wall' &&
        studio.selected?.id === wallHostId &&
        selectedWall
      "
    >
      <WallDoorEditor
        :key="studio.selected.id"
        :doors="studio.selected.wallDoors ?? []"
        :width="selectedWall.size.x * (studio.selected.scale?.x ?? 1)"
        :height="selectedWall.size.z * (studio.selected.scale?.z ?? 1)"
        :focus="focusedOpening"
        @apply="applyWallDoors"
      />
    </div>
  </v-sheet>
</template>

<style scoped lang="scss">
.facility-inspector {
  container-type: inline-size;
  min-width: 0;
  min-height: 0;
  padding: 12px;
  scrollbar-width: thin;
  background: var(--surface);
}

/* 좁은 속성 패널에서 입력창의 숫자 표시 너비 확보 */
@container (max-width: 340px) {
  .facility-inspector :deep(.app-form-field) {
    grid-template-columns: minmax(0, 1fr);
    row-gap: 4px;
  }
  .facility-inspector :deep(.app-form-field > :not(.app-form-field-label)) {
    grid-column: 1;
  }
}

@container (max-width: 280px) {
  .facility-inspector :deep(.facility-fields) {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
.facility-inspector {
  border-block-start: 1px solid var(--border);
}
.facility-form {
  display: grid;
  gap: 10px;
  margin-bottom: 22px;
}
.facility-form label {
  display: grid;
  gap: 5px;
  font-size: 11px;
}
.facility-form input:not([type='range']):not(:where(.v-field *)) {
  width: 100%;
  min-width: 0;
  border: 1px solid var(--border);
  border-radius: var(--control-radius);
  padding: 7px;
  background: var(--surface);
  color: var(--text);
}
.facility-form select {
  width: 100%;
  min-width: 0;
  padding: 7px;
}
.facility-form input[type='color'] {
  height: 34px;
  padding: 3px;
}
.facility-form small {
  font-size: 11px;
  line-height: 1.65;
  color: var(--text-secondary);
  margin: 0;
}
.facility-form p {
  font-size: 11px;
  line-height: 1.65;
  color: var(--text-secondary);
  margin: 0;
}
</style>
