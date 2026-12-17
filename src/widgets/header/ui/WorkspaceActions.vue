<!--
  파일명: WorkspaceActions.vue
  설명: 작업 영역 전환과 공통 명령 표시
  작성자: hwlee
  작성일자: 2026-12-02
-->
<script setup lang="ts">
import { useEditor } from '@/features/map-editor/model/editor.ts'
import ToolButton from '@/shared/ui/ToolButton.vue'
import { useStudioText } from '@/shared/lib/studioLocale.ts'
import { mdiWeatherNight, mdiWeatherSunny, mdiCreationOutline } from '@mdi/js'

type WorkspaceMode = 'map' | 'facility'
defineProps<{ mode: WorkspaceMode; assistantOpen: boolean }>()
const emit = defineEmits<{ changeMode: [mode: WorkspaceMode]; toggleAssistant: [] }>()
const editor = useEditor()
const t = useStudioText()
</script>

<template>
  <div class="d-flex align-center ga-1">
    <div
      class="d-flex rounded-lg pa-1"
      style="background: var(--surface-muted)"
      role="group"
      :aria-label="t('mode')"
    >
      <v-btn
        v-for="value in ['map', 'facility'] as const"
        :key="value"
        :data-testid="'mode-' + value"
        :aria-pressed="mode === value"
        :text="value === 'map' ? '2D' : '3D'"
        @click="emit('changeMode', value)"
      />
    </div>
    <ToolButton
      data-testid="open-ai"
      :icon="mdiCreationOutline"
      :label="t('assistant')"
      :active="assistantOpen"
      @click="emit('toggleAssistant')"
    />
    <ToolButton
      data-testid="theme-toggle"
      :icon="editor.colorMode === 'dark' ? mdiWeatherSunny : mdiWeatherNight"
      :label="editor.colorMode === 'dark' ? t('lightTheme') : t('darkTheme')"
      @click="editor.toggleColorMode"
    />
  </div>
</template>
