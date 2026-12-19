<!--
  파일명: Header.vue
  설명: 공통 작업 헤더 구성
  작성자: hwlee
  작성일자: 2026-12-02
-->
<script setup lang="ts">
import { computed, ref } from 'vue'
import { mdiCogOutline, mdiChevronUp, mdiChevronDown } from '@mdi/js'
import ToolButton from '@/shared/ui/ToolButton.vue'
import { useStudioText } from '@/shared/lib/studioLocale.ts'
import SystemSettings from './SystemSettings.vue'
import { togglePortMode } from '@/features/map-editor/model/editorTools.ts'
import { useEditor } from '@/features/map-editor/model/editor.ts'
import {
  quickSceneCommands,
  type FacilityMenu,
} from '@/features/facility-editor/model/facilityMenu.ts'
import type { MapRibbonState } from '@/features/map-editor/config/ribbonControls.ts'
import { MGS_RIBBON } from '@/features/map-editor/config/ribbon.ts'
import MapToolGroups from './MapToolGroups.vue'
import WorkspaceActions from '@/widgets/header/ui/WorkspaceActions.vue'
import RibbonTabs from '@/widgets/header/ui/RibbonTabs.vue'
import RibbonToolbar from '@/widgets/header/ui/RibbonToolbar.vue'
import TitleBar from '@/widgets/header/ui/TitleBar.vue'
import type { RibbonCommandId } from '@/widgets/header/config/ribbon.config.ts'
import type { MapFileActions, RibbonActions } from '@/widgets/header/model/ribbon.types.ts'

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
  fileActions?: MapFileActions
}>()

const emit = defineEmits<{ changeMode: [mode: WorkspaceMode]; toggleAssistant: [] }>()

const desktop = !!window.desktop
const editor = useEditor()
const t = useStudioText()

// 리본 메뉴와 독립적인 시스템 설정 표시 상태
const systemOpen = ref(false)

// 작업 탭과 리본 접힘 상태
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
  active.value = name
  collapsed.value = false
}

/** 설비 탭 전환과 접힌 리본 복원 */
const activateFacility = (menu: FacilityMenu) => {
  props.facilityRibbon?.setMenu(menu)
  collapsed.value = false
}

/** 지도 도구에서 요청한 설정 탭을 상단 리본에 표시 */
const settings = (name = 'View') => {
  if (props.mode === 'map') activate(name)
  else activateFacility('View')
}

defineExpose({ settings })
</script>
<template>
  <header
    class="studio-header d-flex align-center"
    @keydown.esc="facilityRibbon?.cancelInteraction()"
  >
    <ToolButton
      v-if="mode === 'map' && mapRibbon"
      icon="mgs:folder"
      :label="t('openMap')"
      :disabled="!!mapRibbon.unavailableReason('BT_open_file')"
      @click="mapRibbon.run('BT_open_file')"
    />
    <ToolButton
      v-else-if="facilityRibbon"
      icon="mgs:folder"
      :label="t('openScene')"
      :disabled="facilityRibbon.actions['scene.project-open'].disabled"
      @click="facilityRibbon.actions['scene.project-open'].run"
    />
    <ToolButton
      v-if="mode === 'map' && mapRibbon"
      icon="mgs:save"
      :label="t('saveMap')"
      :disabled="!!mapRibbon.unavailableReason('BT_save_file')"
      @click="mapRibbon.run('BT_save_file')"
    />
    <ToolButton
      v-else-if="facilityRibbon"
      icon="mgs:save"
      :label="t('saveScene')"
      :disabled="facilityRibbon.actions['scene.project-save'].disabled"
      @click="facilityRibbon.actions['scene.project-save'].run"
    />
    <template v-if="mapRibbon && mode === 'map'">
      <v-btn
        data-testid="quick-edit-port"
        :aria-pressed="editor.portMode"
        :variant="editor.portMode ? 'tonal' : 'text'"
        :color="editor.portMode ? 'primary' : undefined"
        size="small"
        prepend-icon="mgs:port"
        @click="togglePortMode(editor)"
      >
        [E] Edit Port
      </v-btn>
      <ToolButton
        icon="mgs:undo"
        :label="t('undo')"
        data-testid="undo"
        :disabled="!editor.canUndo"
        @click="editor.undo()"
      />
      <ToolButton
        icon="mgs:redo"
        :label="t('redo')"
        data-testid="redo"
        :disabled="!editor.canRedo"
        @click="editor.redo()"
      />
    </template>
    <template v-else-if="facilityRibbon">
      <ToolButton
        icon="mgs:undo"
        :label="t('sceneUndo')"
        data-testid="scene-undo"
        :disabled="facilityRibbon.actions['scene.scene-undo'].disabled"
        @click="facilityRibbon.actions['scene.scene-undo'].run"
      />
      <ToolButton
        icon="mgs:redo"
        :label="t('sceneRedo')"
        data-testid="scene-redo"
        :disabled="facilityRibbon.actions['scene.scene-redo'].disabled"
        @click="facilityRibbon.actions['scene.scene-redo'].run"
      />
    </template>
    <ToolButton
      v-if="desktop"
      icon="mgs:layers"
      :label="t('project')"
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
      :label="t('settings')"
      data-testid="open-system-settings"
      @click="systemOpen = true"
    />
    <ToolButton
      icon="mgs:help"
      :label="t('help')"
      @click="fileActions?.onHelp?.()"
    />
    <SystemSettings v-model="systemOpen" />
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
        data-testid="mgs-ribbon"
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
        {{ context }} {{ t('properties') }}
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
        {{ t('focus') }}
      </v-btn>
      <ToolButton
        :icon="collapsed ? mdiChevronDown : mdiChevronUp"
        :label="collapsed ? t('expand') : t('collapse')"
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
        :menu="facilityRibbon.menu"
        :actions="facilityRibbon.actions"
        :file-actions="fileActions"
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
