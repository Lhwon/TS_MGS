<!--
  파일명: App.vue
  설명: 최상위 작업 환경과 모드 전환
  작성자: hwlee
  작성일자: 2026-11-18
-->
<script setup lang="ts">
import { canvasFocus } from '@/shared/theme/workspace.ts'
import { provide, onMounted, onUnmounted, ref, watch } from 'vue'
import { applySystemPalette } from '@/shared/theme/palette.ts'
import { enablePopupDragging } from '@/shared/ui/draggablePopups.ts'
import { useLocale, useTheme } from 'vuetify'
import { applyLanguage } from '@/shared/lib/studioLocale.ts'
import { useEditor } from '@/features/map-editor/model/editor.ts'
import Header from '@/widgets/header/ui/Header.vue'
import Contents from '@/pages/studio/ui/Contents.vue'

const editor = useEditor()
const theme = useTheme()
const { current: language } = useLocale()
const mode = ref<'map' | 'facility'>('map')
const assistantOpen = ref(false)
const maximized = ref(false)
provide(canvasFocus, maximized)
const header = ref<InstanceType<typeof Header>>()
const contents = ref<InstanceType<typeof Contents>>()

/** 작업 화면 전환 처리 */
const changeMode = (next: typeof mode.value) => {
  if (next === 'facility') contents.value?.openFacility()
  else mode.value = next
}

let stopPopupDragging: (() => void) | undefined

// 작업 화면 및 팝업과 동일한 언어로 문서 정보 동기화
watch(language, applyLanguage, { immediate: true })

// 화면 전환 시 숨겨진 패널 복귀
watch([mode, assistantOpen], () => {
  maximized.value = false
})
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
    <div
      class="studio-shell"
      :class="{ maximized }"
    >
      <Header
        ref="header"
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
        @settings="header?.settings($event)"
        v-model:mode="mode"
        v-model:assistant-open="assistantOpen"
      />
    </div>
  </v-app>
</template>

<style lang="scss" src="@/shared/theme/styles.scss"></style>

<style scoped>
.studio-shell.maximized > :deep(.studio-ribbon),
.studio-shell.maximized > :deep(.assistant-panel),
.studio-shell.maximized :deep(.workspace-tray) {
  display: none;
}
.studio-shell {
  display: grid;
  grid-template:
    'header header' var(--studio-header)
    'ribbon ribbon' auto
    'contents assistant' minmax(0, 1fr) / minmax(0, 1fr) auto;
  height: 100dvh;
  min-width: 0;
  overflow: hidden;
}

.studio-shell > :deep(.studio-header) {
  grid-area: header;
}

.studio-shell > :deep(.studio-ribbon) {
  grid-area: ribbon;
  min-width: 0;
}

.studio-shell > :deep(.workspace-main) {
  grid-area: contents;
}

.studio-shell > :deep(.assistant-panel) {
  grid-area: assistant;
  min-height: 0;
  max-width: min(45vw, 600px);
}
@media (max-width: 850px) {
  .studio-shell > :deep(.assistant-panel) {
    position: absolute;
    grid-area: contents;
    right: 0;
    top: 0;
    bottom: 0;
    height: auto;
    max-width: 100vw;
    z-index: 12;
    box-shadow: var(--shadow);
  }
}
</style>
