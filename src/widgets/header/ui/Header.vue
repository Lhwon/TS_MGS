<script setup lang="ts">
import type { FacilityMenu } from '@/features/facility-editor/model/facilityMenu.ts'
import type { MapRibbonState } from '@/features/map-editor/config/ribbonControls.ts'
import MapRibbon from '@/widgets/header/ui/MapRibbon.vue'
import MapFileActions from '@/widgets/header/ui/MapFileActions.vue'
import WorkspaceActions from '@/widgets/header/ui/WorkspaceActions.vue'
import RibbonTabs from '@/widgets/header/ui/RibbonTabs.vue'
import RibbonToolbar from '@/widgets/header/ui/RibbonToolbar.vue'
import TitleBar from '@/widgets/header/ui/TitleBar.vue'
import type { RibbonCommandId } from '@/widgets/header/config/ribbon.config.ts'
import type { RibbonActions } from '@/widgets/header/model/ribbon.types.ts'

type WorkspaceMode = 'map' | 'facility'

defineProps<{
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
</script>

<template>
  <div
    class="studio-header"
    @keydown.esc="mode === 'facility' && facilityRibbon?.cancelInteraction()"
  >
    <MapRibbon
      v-if="mode === 'map' && mapRibbon"
      :state="mapRibbon"
    >
      <WorkspaceActions
        class="ga-1"
        :mode="mode"
        :assistant-open="assistantOpen"
        @change-mode="emit('changeMode', $event)"
        @toggle-assistant="emit('toggleAssistant')"
      />
    </MapRibbon>
    <template v-else-if="mode === 'facility' && facilityRibbon">
      <header class="facility-menu">
        <RibbonTabs
          :model-value="facilityRibbon.menu"
          @update:model-value="facilityRibbon.setMenu"
        />
        <WorkspaceActions
          class="workspace-mode"
          :mode="mode"
          :assistant-open="assistantOpen"
          @change-mode="emit('changeMode', $event)"
          @toggle-assistant="emit('toggleAssistant')"
        />
      </header>
      <div class="facility-ribbon">
        <RibbonToolbar
          :menu="facilityRibbon.menu"
          :actions="facilityRibbon.actions"
        >
          <template #file-actions>
            <MapFileActions
              v-if="fileActions"
              v-bind="fileActions"
            />
          </template>
        </RibbonToolbar>
        <TitleBar v-bind="facilityRibbon.title" />
      </div>
    </template>
  </div>
</template>

<style scoped lang="scss">
.studio-header {
  container-type: inline-size;
  min-width: 0;
}
.workspace-mode {
  gap: 13px;
}
.facility-menu,
.facility-ribbon {
  display: flex;
  min-width: 0;
  flex: 0 0 auto;
  align-items: center;
  border-bottom: 1px solid var(--border);
  background: var(--surface);
}
.facility-menu {
  min-height: 41px;
  padding: 4px 10px;
  gap: 8px;
}
.facility-menu :deep(.v-tab:focus-visible) {
  outline-offset: -2px;
}
.facility-ribbon {
  height: 103px;
}
.facility-menu :deep(.workspace-mode) {
  flex-shrink: 0;
}
.facility-ribbon :deep(button.v-btn:not(.v-tab)) {
  --button-inner-edge: 0px;
  border: 1px solid var(--button-edge, var(--border));
  font-size: 12px;
}
</style>
