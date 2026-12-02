<script setup lang="ts">
import { onMounted, onUnmounted, ref, watch } from 'vue'
import { applySystemPalette } from '@/shared/theme/palette.ts'
import { enablePopupDragging } from '@/shared/ui/draggablePopups.ts'
import { useTheme } from 'vuetify'
import { useEditor } from '@/features/map-editor/model/editor.ts'
import Header from '@/widgets/header/ui/Header.vue'
import Contents from '@/pages/studio/ui/Contents.vue'

const editor = useEditor()
const theme = useTheme()
const mode = ref<'map' | 'facility'>('map')
const assistantOpen = ref(false)
const contents = ref<InstanceType<typeof Contents>>()

const changeMode = (next: typeof mode.value) => {
  if (next === 'facility') contents.value?.openFacility()
  else mode.value = next
}

let stopPopupDragging: (() => void) | undefined

onMounted(() => {
  stopPopupDragging = enablePopupDragging()
})

onUnmounted(() => stopPopupDragging?.())

watch(
  () => editor.colorMode,
  (mode) => {
    applySystemPalette(mode)
    theme.change(mode === 'dark' ? 'mgsDark' : 'mgs')
  },
  { immediate: true },
)
</script>

<template>
  <v-app :class="{ 'app-dark': editor.colorMode === 'dark' }">
    <div class="studio-shell">
      <Header
        :mode="mode"
        :assistant-open="assistantOpen"
        :map-ribbon="contents?.mapRibbon"
        :facility-ribbon="contents?.facilityRibbon"
        :file-actions="contents?.fileActions"
        @change-mode="changeMode"
        @toggle-assistant="assistantOpen = !assistantOpen"
      />
      <Contents
        ref="contents"
        v-model:mode="mode"
        v-model:assistant-open="assistantOpen"
      />
    </div>
  </v-app>
</template>

<style lang="scss" src="@/shared/theme/styles.scss"></style>

<style scoped>
.studio-shell {
  display: grid;
  grid-template:
    'header assistant' auto
    'contents assistant' minmax(0, 1fr) / minmax(0, 1fr) auto;
  height: 100dvh;
  min-width: 0;
  overflow: hidden;
}

.studio-shell > :deep(.studio-header) {
  grid-area: header;
}

.studio-shell > :deep(.workspace-main) {
  grid-area: contents;
}

.studio-shell > :deep(.assistant-panel) {
  grid-area: assistant;
}
</style>
