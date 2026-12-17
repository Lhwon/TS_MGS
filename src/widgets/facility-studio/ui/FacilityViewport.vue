<!--
  파일명: FacilityViewport.vue
  설명: 삼차원 캔버스 호스트와 벽 정면 및 천장 배치도 구성
  작성자: 이희원
  작성일자: 2026-12-07
-->
<script setup lang="ts">
import WallElevation from '@/widgets/facility-studio/ui/WallElevation.vue'
import CeilingPlan from '@/widgets/facility-studio/ui/CeilingPlan.vue'
import type { FacilityWorkspace } from '@/widgets/facility-studio/model/useFacilityWorkspace.ts'

const props = defineProps<{ model: FacilityWorkspace['viewport'] }>()

// 화면에 표시할 작업 상태와 편집 동작 연결
const {
  showScene,
  bindHost,
  catalogDropTarget,
  finishDrawingOnEnter,
  allowCatalogDrop,
  leaveCatalogDrop,
  dropCatalogModel,
  buildingView,
  wallFrame,
  focusedOpening,
  snapStep,
  buildingLocked,
  wallMounts,
  studio,
  mountAsset,
  wallMountDimensions,
  mountKind,
  focusWallOpening,
  applyWallDoors,
  selectWallObject,
  moveWallObject,
  placePendingMount,
  cancelWallMount,
  dropMountedAsset,
  ceilingFrame,
  ceilingFixtures,
  moveCeilingFixture,
  switchBuildingView,
  tool,
  sitePreview,
  map,
  floorAreas,
  markings,
  selectedStructureRole,
  selectedWall,
} = props.model
</script>

<template>
  <div class="facility-canvas-wrap position-relative d-flex flex-column">
    <slot />
    <div
      v-show="showScene"
      :ref="bindHost"
      class="facility-canvas position-relative overflow-hidden"
      :class="{ 'facility-drop-target': catalogDropTarget }"
      data-testid="facility-canvas"
      @keydown.enter="finishDrawingOnEnter"
      @dragover="allowCatalogDrop"
      @dragleave="leaveCatalogDrop"
      @drop="dropCatalogModel"
    ></div>
    <template v-if="!showScene">
      <WallElevation
        v-if="buildingView === 'wall' && wallFrame"
        :key="wallFrame.instance.id"
        :name="wallFrame.instance.name"
        :doors="wallFrame.instance.wallDoors ?? []"
        :width="wallFrame.width"
        :height="wallFrame.height"
        :focus="focusedOpening"
        :snap="snapStep"
        :disabled="buildingLocked"
        :mounted-objects="wallMounts"
        :selected-object="studio.selectedId"
        :pending="mountAsset?.name ?? ''"
        :mount-dimensions="wallMountDimensions"
        :mount-kind="mountKind"
        @focus="focusWallOpening"
        @apply="applyWallDoors"
        @select="selectWallObject"
        @move-object="moveWallObject"
        @place="placePendingMount"
        @cancel-mount="cancelWallMount"
        @drag-over="allowCatalogDrop"
        @drop-fixture="dropMountedAsset"
      />
      <CeilingPlan
        v-else-if="buildingView === 'ceiling' && ceilingFrame"
        :key="ceilingFrame.instance.id"
        :name="ceilingFrame.instance.name"
        :width="ceilingFrame.width"
        :depth="ceilingFrame.depth"
        :fixtures="ceilingFixtures"
        :selected="studio.selectedId"
        :pending="mountAsset?.name ?? ''"
        :snap="snapStep"
        :disabled="buildingLocked"
        @select="studio.selectedId = $event"
        @place="placePendingMount"
        @move="moveCeilingFixture"
        @drag-over="allowCatalogDrop"
        @drop-fixture="dropMountedAsset"
      />
      <div
        v-else
        class="d-flex flex-column align-center justify-center ga-3 flex-grow-1 text-center"
      >
        <span>
          {{
            buildingView === 'wall'
              ? '직선 벽을 만들거나 선택하세요.'
              : '천장을 그린 뒤 패널을 선택하세요.'
          }}
        </span>
        <v-btn
          text="구조 배치로 이동"
          @click="switchBuildingView('structure')"
        />
      </div>
    </template>
    <div
      v-if="
        showScene &&
        tool === 'select' &&
        !sitePreview &&
        !studio.document.instances.length &&
        !map.document.nodes.length &&
        !floorAreas.length &&
        !markings.length &&
        !map.document.layout
      "
      class="facility-empty position-absolute text-center"
    >
      모델 만들기 → 포트 클릭 또는 Port ID 선택 → 1개 배치
      <br />
      <small>기존 MGS 노드·포트는 2D 맵에서 편집합니다.</small>
    </div>
    <div
      v-if="showScene && !sitePreview"
      class="facility-hint position-absolute text-center"
    >
      {{
        tool === 'opening'
          ? '벽면 드래그로 개구부 그리기 · Alt 자유 치수 · Esc 취소'
          : tool === 'door' || tool === 'window'
            ? '클릭 기본 크기 · 드래그 직접 지정 · Alt 자유 치수 · Esc 취소'
            : tool === 'place'
              ? '벽·바닥·천장에 배치 · Alt 바닥 자유 배치 · Esc 취소'
              : studio.selected
                ? selectedStructureRole === 'wall' && selectedWall
                  ? '벽 더블클릭 정면 편집 · 드래그 이동 · X 핸들 길이 조절 · Alt 자유 조절'
                  : '드래그 이동 · Ctrl 드래그 복사 · 이동 중 Shift 축 고정 · 모서리 크기 조절'
                : '빈 곳 드래그: 영역 선택 · Shift + 클릭: 추가 또는 해제 · Space + 왼쪽 드래그 또는 휠 버튼 드래그: 화면 이동'
      }}
    </div>
  </div>
</template>

<style scoped lang="scss">
.facility-canvas-wrap {
  min-width: 0;
  min-height: 0;
  background: var(--surface);
}
.facility-canvas {
  flex: 1;
  min-height: 0;
}
.facility-canvas :deep(canvas) {
  display: block;
  width: 100%;
  height: 100%;
}
.facility-drop-target::after {
  position: absolute;
  inset: 0;
  z-index: 5;
  border: 2px solid var(--accent);
  content: '';
  pointer-events: none;
}

.facility-canvas :deep(.facility-direct-frame) {
  position: absolute;
  inset: 0;
  z-index: 4;
  pointer-events: none;
}
.facility-canvas :deep(.facility-direct-handle) {
  position: absolute;
  width: 14px;
  height: 14px;
  display: grid;
  place-items: center;
  padding: 0;
  border: 1px solid #48bdac;
  border-radius: 3px;
  transform: translate(-50%, -50%);
  background: var(--surface);
  color: var(--text);
  font-size: 9px;
  line-height: 1;
  pointer-events: auto;
  touch-action: none;
  user-select: none;
}
.facility-canvas :deep(.facility-direct-handle:hover),
.facility-canvas :deep(.facility-direct-handle:focus-visible) {
  outline: 2px solid #48bdac;
}
.facility-canvas :deep(.facility-direct-handle[hidden]) {
  display: none;
}
.facility-canvas :deep(.facility-direct-nw),
.facility-canvas :deep(.facility-direct-se) {
  cursor: nwse-resize;
}
.facility-canvas :deep(.facility-direct-ne),
.facility-canvas :deep(.facility-direct-sw) {
  cursor: nesw-resize;
}
.facility-canvas :deep(.facility-direct-x),
.facility-canvas :deep(.facility-direct-x-min) {
  cursor: ew-resize;
}
.facility-canvas :deep(.facility-direct-y),
.facility-canvas :deep(.facility-direct-y-min),
.facility-canvas :deep(.facility-direct-z),
.facility-canvas :deep(.facility-direct-z-min) {
  cursor: ns-resize;
}
.facility-canvas :deep(.facility-direct-rotate) {
  width: 20px;
  height: 20px;
  border-radius: 50%;
  font-size: 14px;
  cursor: grab;
}

.facility-canvas :deep(.facility-marquee) {
  position: absolute;
  z-index: 2;
  pointer-events: none;
  border: 1px solid var(--accent);
  background: color-mix(in srgb, var(--accent) 17%, transparent);
}
.facility-canvas :deep(.facility-floor-handle) {
  position: absolute;
  z-index: 4;
  width: 15px;
  height: 15px;
  transform: translate(-50%, -50%);
  border: 2px solid var(--surface);
  border-radius: 3px;
  background: var(--accent-fill);
  touch-action: none;
}
.facility-canvas :deep(.facility-measure-label) {
  position: absolute;
  z-index: 3;
  transform: translate(-50%, calc(-100% - 6px));
  pointer-events: none;
  white-space: nowrap;
  padding: 2px 7px;
  border: 1px solid var(--border);
  border-radius: 5px;
  background: var(--surface);
  color: var(--text);
  font-size: 12px;
  font-weight: 600;
}
.facility-empty {
  top: 45%;
  left: 0;
  right: 0;
  pointer-events: none;
  color: var(--text-secondary);
  line-height: 2;
}
.facility-empty small {
  color: var(--text-secondary);
}
.facility-hint {
  bottom: 76px;
  left: 12px;
  right: 12px;
  pointer-events: none;
  font-size: var(--studio-caption);
  color: var(--text-secondary);
  background: var(--surface);
  padding: 6px;
  width: fit-content;
  max-width: calc(100% - 24px);
  margin: auto;
  border-radius: var(--control-radius);
}
</style>
