<!--
  파일명: Header.vue
  설명: 공통 작업 헤더 구성
  작성자: hwlee
  작성일자: 2026-12-02
-->
<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { mdiMenu, mdiCogOutline, mdiChevronUp, mdiChevronDown } from '@mdi/js'
import ToolButton from '@/shared/ui/ToolButton.vue'
import { useEditor } from '@/features/map-editor/model/editor.ts'
import {
  quickSceneCommands,
  type FacilityMenu,
} from '@/features/facility-editor/model/facilityMenu.ts'
import type { MapRibbonState } from '@/features/map-editor/config/ribbonControls.ts'
import { MGS_RIBBON } from '@/features/map-editor/config/ribbon.ts'
import MapToolGroups from './MapToolGroups.vue'
import MapRibbon from '@/widgets/header/ui/MapRibbon.vue'
import MapFileActions from '@/widgets/header/ui/MapFileActions.vue'
import WorkspaceActions from '@/widgets/header/ui/WorkspaceActions.vue'
import RibbonTabs from '@/widgets/header/ui/RibbonTabs.vue'
import RibbonToolbar from '@/widgets/header/ui/RibbonToolbar.vue'
import TitleBar from '@/widgets/header/ui/TitleBar.vue'
import type { RibbonCommandId } from '@/widgets/header/config/ribbon.config.ts'
import type { RibbonActions } from '@/widgets/header/model/ribbon.types.ts'

type WorkspaceMode = 'map' | 'facility'

const props = defineProps<{
  mode: WorkspaceMode
  assistantOpen: boolean
  mapRibbon?: MapRibbonState
  facilityRibbon?: {
    menu: FacilityMenu
    setMenu: (menu: FacilityMenu) => void
    actions: RibbonActions<RibbonCommandId>
    title: InstanceType<typeof TitleBar>['$props']
    cancelInteraction: () => void
  }
  fileActions?: InstanceType<typeof MapFileActions>['$props']
}>()

const emit = defineEmits<{ changeMode: [mode: WorkspaceMode]; toggleAssistant: [] }>()

const desktop = !!window.desktop
const editor = useEditor()

// 웹과 데스크톱 시작 화면에서 함께 사용하는 앱 로고 경로
const logo = import.meta.env.BASE_URL + 'ts-mgs.png'
const opened = ref(false)
const tab = ref('File')
// 전체 명령 창과 독립적인 작업 탭 및 도구 표시 상태
const active = ref('Drawing')
const collapsed = ref(false)
const context = computed(() =>
  editor.selectedEdge
    ? 'Path'
    : editor.selectedPortId
      ? 'Port'
      : editor.selectedNodeIds.length
        ? 'Node'
        : editor.shapeTool !== null
          ? 'Shape'
          : '',
)
/** 탭 선택 시 작업 중인 객체와 편집 도구 유지 */
const activate = (name: string) => {
  if (name === 'Port Type') {
    settings('View')
    return
  }
  active.value = name
  collapsed.value = false
}

/** 설비 탭 전환과 접힌 리본 복원 */
const activateFacility = (menu: FacilityMenu) => {
  props.facilityRibbon?.setMenu(menu)
  collapsed.value = false
}

/** 현재 작업 화면의 표시 설정 명령 열기 */
const settings = (name = 'View') => {
  tab.value = name
  props.facilityRibbon?.setMenu('View')
  opened.value = true
}
defineExpose({ settings })
watch(
  () => props.mode,
  () => {
    opened.value = false
    tab.value = 'File'
  },
)
</script>
<template>
  <header
    class="studio-header d-flex align-center"
    @keydown.esc="facilityRibbon?.cancelInteraction()"
  >
    <v-menu
      v-model="opened"
      :close-on-content-click="false"
      location="bottom start"
      :offset="6"
    >
      <template #activator="{ props: trigger }">
        <v-btn
          v-bind="trigger"
          class="px-2"
          data-testid="app-menu"
          aria-label="애플리케이션 메뉴"
          title="애플리케이션 메뉴"
          @click="tab = 'File'"
        >
          <img
            :src="logo"
            alt=""
            width="28"
            height="28"
          />
          <strong class="brand mx-2 d-none d-sm-inline">MGS</strong>
          <v-icon
            :icon="mdiMenu"
            size="18"
          />
        </v-btn>
      </template>
      <div
        class="studio-menu d-flex"
        style="max-height: min(620px, 78dvh)"
      >
        <MapRibbon
          v-if="mode === 'map' && mapRibbon"
          v-model="tab"
          :state="mapRibbon"
          @close="opened = false"
        />
        <template v-else-if="facilityRibbon">
          <RibbonTabs
            :model-value="facilityRibbon.menu"
            @update:model-value="facilityRibbon.setMenu"
          />
          <RibbonToolbar
            :menu="facilityRibbon.menu"
            :actions="facilityRibbon.actions"
            @close="opened = false"
          >
            <template #file-actions>
              <MapFileActions
                v-if="fileActions"
                v-bind="fileActions"
                @click="opened = false"
              />
            </template>
          </RibbonToolbar>
        </template>
      </div>
    </v-menu>
    <v-divider
      vertical
      inset
      class="mx-1"
    />
    <ToolButton
      v-if="mode === 'map' && mapRibbon"
      icon="mgs:folder"
      label="지도 열기 (Ctrl+O)"
      :disabled="!!mapRibbon.unavailableReason('BT_open_file')"
      @click="mapRibbon.run('BT_open_file')"
    />
    <ToolButton
      v-else-if="facilityRibbon"
      icon="mgs:folder"
      label="설계 프로젝트 열기"
      :disabled="facilityRibbon.actions['scene.project-open'].disabled"
      @click="facilityRibbon.actions['scene.project-open'].run"
    />
    <ToolButton
      v-if="mode === 'map' && mapRibbon"
      icon="mgs:save"
      label="지도 저장 (Ctrl+S)"
      :disabled="!!mapRibbon.unavailableReason('BT_save_file')"
      @click="mapRibbon.run('BT_save_file')"
    />
    <ToolButton
      v-else-if="facilityRibbon"
      icon="mgs:save"
      label="설계 프로젝트 저장 (Ctrl+S)"
      :disabled="facilityRibbon.actions['scene.project-save'].disabled"
      @click="facilityRibbon.actions['scene.project-save'].run"
    />
    <template v-if="mapRibbon && mode === 'map'">
      <ToolButton
        icon="mgs:undo"
        label="실행 취소 (Ctrl+Z)"
        data-testid="undo"
        :disabled="!editor.canUndo"
        @click="editor.undo()"
      />
      <ToolButton
        icon="mgs:redo"
        label="다시 실행 (Ctrl+Y)"
        data-testid="redo"
        :disabled="!editor.canRedo"
        @click="editor.redo()"
      />
    </template>
    <template v-else-if="facilityRibbon">
      <ToolButton
        icon="mgs:undo"
        label="설계 실행 취소"
        data-testid="scene-undo"
        :disabled="facilityRibbon.actions['scene.scene-undo'].disabled"
        @click="facilityRibbon.actions['scene.scene-undo'].run"
      />
      <ToolButton
        icon="mgs:redo"
        label="설계 다시 실행"
        data-testid="scene-redo"
        :disabled="facilityRibbon.actions['scene.scene-redo'].disabled"
        @click="facilityRibbon.actions['scene.scene-redo'].run"
      />
    </template>
    <ToolButton
      v-if="desktop"
      icon="mgs:layers"
      label="프로젝트 및 RCS 선택"
      data-testid="project-picker"
      :disabled="fileActions?.busy"
      @click="fileActions?.onFolder?.()"
    />
    <TitleBar
      v-if="facilityRibbon"
      v-bind="facilityRibbon.title"
    />
    <TitleBar
      v-else
      :project-name="editor.activeProject?.project ?? editor.document.name"
      :map-file="editor.sourceName"
      :map-dirty="editor.dirty"
      :map-read-only="editor.readOnly"
    />
    <WorkspaceActions
      :mode="mode"
      :assistant-open="assistantOpen"
      @change-mode="emit('changeMode', $event)"
      @toggle-assistant="emit('toggleAssistant')"
    />
    <ToolButton
      :icon="mdiCogOutline"
      label="작업 화면 설정"
      @click="settings()"
    />
    <ToolButton
      icon="mgs:help"
      label="단축키 도움말 (?)"
      @click="fileActions?.onHelp?.()"
    />
  </header>
  <section
    class="studio-ribbon"
    @keydown.esc="facilityRibbon?.cancelInteraction()"
  >
    <div class="ribbon-tabs d-flex align-center px-2">
      <div
        v-if="mode === 'map'"
        class="ribbon-nav d-flex"
        role="tablist"
        aria-label="지도 리본"
      >
        <v-btn
          v-for="item in MGS_RIBBON"
          :key="item.name"
          :data-ribbon-tab="item.name"
          role="tab"
          :aria-selected="active === item.name"
          @click="activate(item.name)"
        >
          {{ item.name }}
        </v-btn>
      </div>
      <RibbonTabs
        v-else-if="facilityRibbon"
        compact
        :model-value="facilityRibbon.menu"
        @update:model-value="activateFacility"
      />
      <v-spacer />
      <v-btn
        v-if="mode === 'map' && context"
        class="mx-1"
        prepend-icon="mgs:panel"
        data-testid="context-command"
        @click="mapRibbon?.editSelection?.()"
      >
        {{ context }} 속성
      </v-btn>
      <v-btn
        v-if="
          mode === 'facility' &&
          facilityRibbon &&
          !facilityRibbon.actions['scene.focus-selection'].disabled
        "
        class="mx-1"
        prepend-icon="mgs:target"
        data-testid="context-command"
        @click="facilityRibbon.actions['scene.focus-selection'].run"
      >
        선택 보기
      </v-btn>
      <ToolButton
        :icon="collapsed ? mdiChevronDown : mdiChevronUp"
        :label="collapsed ? '리본 펼치기' : '리본 접기'"
        data-testid="ribbon-collapse"
        :aria-expanded="!collapsed"
        @click="collapsed = !collapsed"
      />
    </div>
    <div
      v-show="!collapsed"
      :data-testid="mode === 'map' ? 'mgs-quick' : undefined"
      class="ribbon-body align-center px-2"
    >
      <MapToolGroups
        v-if="mode === 'map' && mapRibbon"
        :state="mapRibbon"
        :tab="active"
        @tab="activate"
      />
      <RibbonToolbar
        v-else-if="facilityRibbon"
        compact
        :menu="facilityRibbon.menu"
        :actions="facilityRibbon.actions"
      />
      <template v-if="mode === 'facility' && facilityRibbon">
        <ToolButton
          v-for="action in quickSceneCommands.filter(
            (item) => item.id === 'scene.tool-select' || item.id === 'scene.measure-tool',
          )"
          :key="action.id"
          :data-testid="action.testId"
          :label="action.label"
          :icon="'mgs:' + action.icon"
          :disabled="facilityRibbon.actions[action.id].disabled"
          :active="facilityRibbon.actions[action.id].active"
          @click="facilityRibbon.actions[action.id].run"
        />
      </template>
      <div
        id="map-more"
        class="flex-shrink-0"
      />
    </div>
  </section>
</template>
<style scoped>
.brand {
  font-size: var(--studio-title);
}
.studio-ribbon {
  background: var(--surface);
  border-bottom: 1px solid var(--border);
}
.ribbon-tabs {
  height: var(--studio-strip);
  background: var(--surface-muted);
}
.ribbon-body {
  display: flex;
  height: var(--studio-ribbon);
}
.studio-ribbon :deep(.ribbon-nav) {
  overflow: auto hidden;
  scrollbar-width: none;
  min-width: 0;
}
.studio-ribbon :deep(.ribbon-nav .v-btn) {
  flex: none;
  padding-inline: var(--space-4);
  font-size: var(--text-size);
  border-radius: 0;
}
.studio-ribbon :deep(.ribbon-nav [aria-selected='true']) {
  box-shadow: inset 0 -2px var(--accent-fill);
  background: var(--surface);
  color: var(--text);
  font-weight: 700;
}
.studio-header {
  padding-inline: var(--space-2);
  gap: var(--space-1);
  min-width: 0;
  background: var(--header);
  border-bottom: 1px solid var(--border);
  font-size: var(--studio-body);
}
@media (max-width: 540px) {
  .studio-header {
    gap: 0;
    padding: 0;
    --studio-button: 28px;
  }
}
</style>
