<!--
  파일명: FacilityInspector.vue
  설명: 선택 객체와 구조물 및 영역의 상세 편집 구성
  작성자: 이희원
  작성일자: 2026-12-07
-->
<script setup lang="ts">
import { computed } from 'vue'
import FormField from '@/shared/ui/FormField.vue'
import BuildingProperties from './BuildingProperties.vue'
import FacilityLightProperties from './FacilityLightProperties.vue'
import FloorAreaEditor from '@/widgets/facility-studio/ui/FloorAreaEditor.vue'
import FacilityPlacementForm from '@/widgets/facility-studio/ui/FacilityPlacementForm.vue'
import WallDoorEditor from '@/widgets/facility-studio/ui/WallDoorEditor.vue'
import type { FacilityWorkspace } from '@/widgets/facility-studio/model/useFacilityWorkspace.ts'

const props = defineProps<{ model: FacilityWorkspace['inspector'] }>()

// 화면에 표시할 작업 상태와 편집 동작 연결
const {
  lights,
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

// 선택 해제 시 장면 전체의 실제 배치와 연결 현황 표시
const sceneSummary = computed(() => {
  const instances = studio.document.instances
  return [
    ['배치 객체', instances.length],
    ['사용 모델', new Set(instances.map((item) => item.assetId)).size],
    ['포트 연결', instances.filter((item) => item.portId).length],
    ['구조물 부착', instances.filter((item) => item.attachedTo).length],
  ] as const
})
</script>

<template>
  <v-sheet
    v-show="!catalogOpen"
    tag="section"
    class="facility-inspector app-form-stack app-panel overflow-auto pa-3"
    aria-label="Inspector"
  >
    <h2>Inspector</h2>
    <BuildingProperties
      v-if="
        workspace === 'building' &&
        buildingView === 'structure' &&
        !sitePreview &&
        model.modeling.selected.value
      "
      :model="model.modeling"
      @convert-wall="model.convertSolidWall"
    />
    <div
      v-if="
        workspace === 'building' &&
        studio.selected?.wallSource &&
        !sitePreview &&
        buildingView === 'structure'
      "
      class="mb-3"
    >
      <div class="text-caption">{{ studio.selected.wallSource.level }} · 원본 단면 보관 중</div>
      <v-btn
        text="원본 스케치 복원"
        :disabled="!model.modeling.editable.value || model.modeling.busy.value"
        data-testid="restore-solid"
        @click="model.modeling.restoreSketch"
      />
    </div>
    <FacilityLightProperties
      v-if="!sitePreview"
      :lights="lights"
    />
    <div
      v-if="showScene && !sitePreview && selectedOpening && studio.selectedId"
      class="d-flex flex-wrap ga-2 mb-3"
    >
      <v-btn
        v-if="
          selectedOpening.kind !== 'opening' &&
          selectedOpening.kind !== 'window' &&
          !selectedOpening.modelId
        "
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
      v-if="openingWallTargets && (openingWallTargets.length || workspace === 'building')"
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
        왼쪽 건축 요소에서 개구부를 만들 직선 벽체를 먼저 추가하세요.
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
      @model-file="importFloorModel"
    />
    <div
      v-if="workspace === 'building' && canAttachSelection && !studio.selected?.solid"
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
      class="facility-form d-flex flex-column ga-2 mb-5"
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
        color="primary"
        variant="flat"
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
      @remove="studio.requestRemoval"
    />
    <section
      v-if="
        !studio.selected && !multiSelected && !selectedFloor && studio.document.instances.length
      "
    >
      <h3 class="mb-2">장면 정보</h3>
      <p
        class="text-truncate mb-2"
        :title="map.document.name"
      >
        {{ map.document.name }}
      </p>
      <dl
        v-for="[label, value] in sceneSummary"
        :key="label"
        class="d-flex justify-space-between py-1"
      >
        <dt>{{ label }}</dt>
        <dd>{{ value }}</dd>
      </dl>
    </section>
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
  min-width: 0;
  min-height: 0;
  scrollbar-width: thin;
  border-block-start: 1px solid var(--border);
}
</style>
