<!--
  파일명: FacilityToolbar.vue
  설명: 작업 모드와 패널 및 빠른 실행 표시
  작성자: 이희원
  작성일자: 2026-12-07
-->
<script setup lang="ts">
import CanvasFocus from '@/shared/ui/CanvasFocus.vue'
import { useStudioText } from '@/shared/lib/studioLocale.ts'
import ToolButton from '@/shared/ui/ToolButton.vue'
import { mdiDockLeft, mdiDockRight, mdiOfficeBuildingOutline, mdiCubeOutline } from '@mdi/js'
import type { FacilityWorkspace } from '@/widgets/facility-studio/model/useFacilityWorkspace.ts'

const props = defineProps<{
  rail?: boolean
  model: FacilityWorkspace['toolbar']
  left: boolean
  right: boolean
}>()

const emit = defineEmits<{ left: []; right: [] }>()
const t = useStudioText()

// 도구 실행 식별자는 유지하고 표시 이름만 현재 언어로 변환
const viewLabels: Record<string, () => string> = {
  'scene.scene-fit': () => t('fitScene'),
  'scene.scene-top': () => t('topView'),
  'scene.facility-grid-toggle': () => t('grid'),
}

// 화면에 표시할 작업 상태와 편집 동작 연결
const {
  contextTitle,

  workspace,
  switchWorkspace,
  menu,
  quickActions,
  sitePreview,
  toggleSitePreview,
} = props.model

/** 상단 모드 전환 버튼에 해당 작업 메뉴 연결 */
const changeMode = (mode: typeof workspace.value) => {
  switchWorkspace(mode)
  menu.value = mode === 'equipment' ? 'Facility' : 'Building'
}
</script>
<template>
  <nav
    v-if="rail"
    class="studio-rail"
    aria-label="장면 탐색"
  >
    <ToolButton
      :icon="mdiDockLeft"
      :active="left"
      :label="contextTitle + ' 및 장면 탐색'"
      data-testid="context-toggle"
      @click="emit('left')"
    />
    <ToolButton
      :icon="mdiCubeOutline"
      :label="t('equipment')"
      data-testid="facility-equipment-mode"
      :active="workspace === 'equipment'"
      @click="changeMode('equipment')"
    />
    <ToolButton
      :icon="mdiOfficeBuildingOutline"
      :label="t('building')"
      data-testid="facility-building-mode"
      :active="workspace === 'building'"
      @click="changeMode('building')"
    />
  </nav>
  <div
    v-else
    class="studio-controls"
    @pointerdown.stop
    @wheel.stop
  >
    <strong class="text-truncate">{{ sitePreview ? '현장 미리보기' : contextTitle }}</strong>
    <v-spacer />
    <template
      v-for="command in quickActions"
      :key="command.id"
    >
      <ToolButton
        v-if="command.menu === 'View'"
        :data-testid="command.testId"
        :label="viewLabels[command.id]?.() ?? command.label"
        :active="command.active"
        :disabled="command.disabled"
        @click="command.run()"
        :icon="'mgs:' + command.icon"
      />
    </template>
    <ToolButton
      v-if="!sitePreview"
      :icon="mdiDockRight"
      :label="t('inspector')"
      :active="right"
      data-testid="inspector-toggle"
      @click="emit('right')"
    />
    <CanvasFocus />
    <v-btn
      v-if="sitePreview"
      text="편집으로 돌아가기"
      @click="toggleSitePreview"
    />
  </div>
</template>
