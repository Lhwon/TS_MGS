<!--
  파일명: FacilityViewport.vue
  설명: 삼차원 캔버스 호스트와 벽 정면 및 천장 배치도 구성
  작성자: 이희원
  작성일자: 2026-12-07
-->
<script setup lang="ts">
import { ref, watch } from 'vue'
import WallElevation from '@/widgets/facility-studio/ui/WallElevation.vue'
import CeilingPlan from '@/widgets/facility-studio/ui/CeilingPlan.vue'
import type { FacilityWorkspace } from '@/widgets/facility-studio/model/useFacilityWorkspace.ts'

const props = defineProps<{ model: FacilityWorkspace['viewport'] }>()

// 화면에 표시할 작업 상태와 편집 동작 연결
const {
  workspace,
  placeCenter,
  showScene,
  bindHost,
  catalogDropTarget,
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

// 시점 회전과 짧은 우클릭을 구분하기 위한 시작 좌표
let rightDown: PointerEvent | undefined
const placementMenu = ref(false)
const menuPoint = ref<[number, number]>([0, 0])

/**
 * 회전 후 시작 위치로 돌아와도 배치 메뉴가 열리지 않도록 클릭 후보 해제
 * @param event 캔버스의 현재 포인터 위치
 */
const trackRotation = (event: PointerEvent) => {
  if (
    rightDown?.pointerId === event.pointerId &&
    Math.hypot(event.clientX - rightDown.clientX, event.clientY - rightDown.clientY) > 4
  )
    rightDown = undefined
}

/**
 * 설비 편집 화면에서 회전 없이 우클릭한 경우에만 선택 모델 명령 표시
 * @param event 캔버스에서 끝난 포인터 입력
 */
const openPlacementMenu = (event: PointerEvent) => {
  trackRotation(event)
  const start = rightDown
  rightDown = undefined
  if (
    event.button !== 2 ||
    start?.pointerId !== event.pointerId ||
    workspace.value !== 'equipment' ||
    sitePreview.value ||
    !studio.asset ||
    studio.busy
  )
    return

  menuPoint.value = [event.clientX, event.clientY]
  placementMenu.value = true
}

watch([workspace, sitePreview, () => studio.asset, () => studio.busy], () => {
  placementMenu.value = false
})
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
      @pointerdown.capture="rightDown = $event.button === 2 ? $event : undefined"
      @pointermove.capture="trackRotation"
      @pointerup.capture="openPlacementMenu"
      @pointercancel="rightDown = undefined"
      @contextmenu.prevent
      @dragover="allowCatalogDrop"
      @dragleave="leaveCatalogDrop"
      @drop="dropCatalogModel"
    ></div>
    <v-menu
      v-model="placementMenu"
      :target="menuPoint"
    >
      <v-list
        density="compact"
        aria-label="모델 배치"
      >
        <v-list-item
          title="맵 중앙에 배치"
          :subtitle="studio.asset?.name"
          :disabled="!studio.asset || studio.busy || sitePreview"
          data-testid="place-center"
          @click="placeCenter($event)"
        />
      </v-list>
    </v-menu>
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
      {{
        workspace === 'building'
          ? '스케치 도구를 선택하고 작업면에 윤곽을 그리세요.'
          : '모델 만들기 → 포트 클릭 또는 Port ID 선택 → 1개 배치'
      }}
      <br />
      <small>기존 MGS 노드·포트는 2D 맵에서 편집합니다.</small>
    </div>
    <div
      v-if="showScene && !sitePreview"
      class="facility-hint position-absolute text-center"
    >
      {{
        tool === 'model'
          ? (model.modeling.typed.value ||
              model.modeling.status.value ||
              '건물 편집 설정에서 치수와 대상을 확인하세요.') + ' · Esc 종료'
          : tool === 'lighting'
            ? '조명 설정에서 배치 조건 확인 · Esc 취소'
            : tool === 'wall'
              ? '방향 지정 후 치수 입력 · Alt 자유 각도 · Esc 종료'
              : tool === 'floor' || tool === 'ceiling'
                ? '드래그 또는 두 점 클릭 · 가로,세로 입력 후 Enter · Esc 취소'
                : tool === 'opening'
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
  bottom: var(--space-4);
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
