<script setup lang="ts">
import { useEditor } from '@/features/map-editor/model/editor.ts'
import TextAction from '@/shared/ui/TextAction.vue'

type WorkspaceMode = 'map' | 'facility'
defineProps<{ mode: WorkspaceMode; assistantOpen: boolean }>()
const emit = defineEmits<{ changeMode: [mode: WorkspaceMode]; toggleAssistant: [] }>()
const editor = useEditor()
</script>

<template>
  <div class="d-flex align-center">
    <TextAction
      data-testid="open-ai"
      :active="mode === 'facility' && assistantOpen"
      @activate="emit('toggleAssistant')"
    >
      AI Agent
    </TextAction>
    <div
      class="mode-segments d-flex ga-1"
      role="group"
      aria-label="맵 표시 모드"
    >
      <TextAction
        data-testid="mode-map"
        :active="mode === 'map'"
        @activate="emit('changeMode', 'map')"
      >
        2D
      </TextAction>
      <TextAction
        data-testid="mode-facility"
        :active="mode === 'facility'"
        @activate="emit('changeMode', 'facility')"
      >
        3D
      </TextAction>
    </div>
    <TextAction
      data-testid="theme-toggle"
      @activate="editor.toggleColorMode"
    >
      {{ editor.colorMode === 'dark' ? 'Light' : 'Dark' }}
    </TextAction>
  </div>
</template>
