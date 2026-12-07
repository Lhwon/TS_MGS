<!--
  파일명: FacilityToolbar.vue
  설명: 작업 모드와 패널 및 빠른 실행 표시
  작성자: 이희원
  작성일자: 2026-12-07
-->
<script setup lang="ts">
import type { FacilityWorkspace } from '@/widgets/facility-studio/model/useFacilityWorkspace.ts'

const props = defineProps<{ model: FacilityWorkspace['toolbar'] }>()

// 화면에 표시할 작업 상태와 편집 동작 연결
const {
  hasContext,
  contextTitle,
  panelPreferences,
  workspace,
  switchWorkspace,
  menu,
  quickActions,
  sitePreview,
  toggleSitePreview,
  inspectorOpen,
  catalogOpen,
} = props.model

/** 상단 모드 전환 버튼에 해당 작업 메뉴 연결 */
const changeMode = (mode: typeof workspace.value) => {
  switchWorkspace(mode)
  menu.value = mode === 'equipment' ? 'Facility' : 'Building'
}

/** 카탈로그가 열려 있으면 닫고 탐색 패널 표시 상태 전환 */
const toggleInspector = () => {
  if (catalogOpen.value) {
    catalogOpen.value = false
    panelPreferences.inspectorOpen = false
    return
  }
  panelPreferences.inspectorOpen = !panelPreferences.inspectorOpen
}
</script>

<template>
  <div class="facility-quick">
    <v-btn
      v-if="hasContext"
      title="작업 설정 패널"
      :aria-pressed="panelPreferences.contextOpen"
      data-testid="context-toggle"
      @click="panelPreferences.contextOpen = !panelPreferences.contextOpen"
      prepend-icon="mgs:panel"
      :text="contextTitle"
      class="facility-quick-compact"
      :aria-label="contextTitle"
    />
    <v-btn
      text="설비 배치"
      data-testid="facility-equipment-mode"
      :aria-pressed="workspace === 'equipment'"
      @click="changeMode('equipment')"
    />
    <v-btn
      text="건물 편집"
      data-testid="facility-building-mode"
      :aria-pressed="workspace === 'building'"
      @click="changeMode('building')"
    />

    <div
      class="facility-quick-commands"
      role="toolbar"
      aria-label="빠른 실행"
    >
      <v-btn
        v-for="command in quickActions"
        :key="command.id"
        :data-testid="command.testId"
        :title="command.label"
        :aria-label="command.label"
        :aria-pressed="command.active"
        :disabled="command.disabled"
        @click="command.run()"
        :prepend-icon="'mgs:' + command.icon"
        :text="command.label"
        class="facility-quick-compact"
      />

      <v-btn
        v-if="sitePreview"
        text="편집으로 돌아가기"
        @click="toggleSitePreview"
      />
    </div>
    <v-btn
      v-if="!sitePreview"
      title="장면 탐색 및 속성 패널"
      :aria-pressed="inspectorOpen"
      data-testid="inspector-toggle"
      @click="toggleInspector"
      prepend-icon="mgs:panel"
      text="Explorer"
    />
  </div>
</template>

<style scoped lang="scss">
/** 메뉴와 리본 및 빠른 실행 영역의 높이와 스크롤 정의 */
.facility-quick {
  display: flex;
  min-width: 0;
  flex: 0 0 auto;
  align-items: center;
  border-bottom: 1px solid var(--border);
  background: var(--surface);
}
.facility-quick {
  min-height: 34px;
  justify-content: space-between;
  gap: 4px;
  padding: 0 6px;
  overflow-x: auto;
  scrollbar-width: thin;
  background: var(--surface-muted);
}
.facility-quick-commands {
  display: flex;
  flex: 1 0 auto;
  justify-content: center;
  gap: 4px;
}
.facility-quick :deep(.v-btn) {
  min-width: 24px;
  height: 26px;
  padding: 0 6px;
  flex-shrink: 0;
}
.facility-quick :deep(.v-btn__prepend) {
  --mgs-icon-size: 15px;
  margin-inline-end: 4px;
}
.facility-quick-commands :deep(.v-btn__prepend) {
  --mgs-icon-size: 16px;
}
.facility-quick :deep(.v-btn__content) {
  white-space: nowrap;
}
@container (max-width: 900px) {
  .facility-quick-commands {
    justify-content: start;
  }
  .facility-quick-compact :deep(.v-btn__content) {
    display: none;
  }
  .facility-quick-compact :deep(.v-btn__prepend) {
    margin: 0;
  }
}
</style>
