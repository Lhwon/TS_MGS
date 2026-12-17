<!--
  파일명: MapTools.vue
  설명: 캔버스 편집 도구와 표시 설정 및 명령 바로가기 구성
  작성자: 이희원
  작성일자: 2026-12-12
-->
<script setup lang="ts">
import { mdiTools, mdiDockRight, mdiRotateRight } from '@mdi/js'
import CanvasFocus from '@/shared/ui/CanvasFocus.vue'
import ToolButton from '@/shared/ui/ToolButton.vue'
import { useEditor } from '@/features/map-editor/model/editor.ts'
import { useStudioText } from '@/shared/lib/studioLocale.ts'
import type { MapRibbonState } from '@/features/map-editor/config/ribbonControls.ts'

defineProps<{ right: boolean; zoom: number; ribbon: MapRibbonState }>()
const emit = defineEmits<{
  right: []
  fit: []
  zoomBy: [factor: number]
  settings: [tab: string]
}>()
const editor = useEditor()
const t = useStudioText()
</script>
<template>
  <div
    class="studio-controls"
    @pointerdown.stop
    @wheel.stop
  >
    <strong class="text-truncate">{{ editor.sourceName }}</strong>
    <v-spacer />
    <ToolButton
      icon="mgs:layers"
      :label="t('layers')"
      @click="emit('settings', 'View')"
    />
    <ToolButton
      icon="mgs:grid"
      data-testid="map-grid-toggle"
      :label="t('grid')"
      :active="ribbon.layers.grid"
      :disabled="!!ribbon.unavailableReason('TBT_show_grid')"
      @click="ribbon.run('TBT_show_grid')"
    />
    <ToolButton
      :icon="mdiRotateRight"
      label="Rotate Map"
      @click="editor.viewTurns = (editor.viewTurns + 1) % 4"
    />
    <v-divider
      vertical
      inset
    />
    <ToolButton
      icon="mgs:minus"
      :label="t('zoomOut')"
      @click="emit('zoomBy', 1 / 1.2)"
    />
    <ToolButton
      icon="mgs:fit"
      :label="t('fit') + ' · ' + zoom.toFixed(3)"
      data-testid="fit-map"
      @click="emit('fit')"
    />
    <ToolButton
      icon="mgs:plus"
      :label="t('zoomIn')"
      @click="emit('zoomBy', 1.2)"
    />
    <ToolButton
      :icon="mdiDockRight"
      :label="t('properties')"
      :active="right"
      data-testid="toggle-right"
      @click="emit('right')"
    />
    <CanvasFocus />
  </div>
  <Teleport
    defer
    to="#map-more"
  >
    <v-menu
      location="bottom end"
      :offset="10"
    >
      <template #activator="{ props }">
        <ToolButton
          v-bind="props"
          :icon="mdiTools"
          :label="t('more')"
          data-testid="more-tools"
        />
      </template>
      <div
        class="studio-menu d-flex flex-column pa-1 overflow-y-auto"
        style="max-height: 65dvh"
      >
        <v-btn
          :text="t('drawing')"
          @click="emit('settings', 'Drawing')"
        />
        <slot />
      </div>
    </v-menu>
  </Teleport>
</template>
