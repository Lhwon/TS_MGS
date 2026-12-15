<!--
  파일명: ShortcutHelp.vue
  설명: 현재 작업 모드의 편집 단축키 및 조작 안내 표시
  작성자: 이희원
  작성일자: 2026-12-04
-->
<script setup lang="ts">
import { VHotkey } from 'vuetify/components'
import type { ShortcutHelpItem } from '@/pages/studio/model/shortcuts.ts'

// 현재 작업 모드에서 제공하는 단축키 및 조작 안내 목록
defineProps<{
  shortcuts: readonly ShortcutHelpItem[]
}>()
</script>

<template>
  <v-list
    density="compact"
    bg-color="transparent"
    class="pa-0"
  >
    <v-list-item
      v-for="(shortcut, index) in shortcuts"
      :key="shortcut.kind === 'keyboard' ? shortcut.keys : shortcut.label"
      :class="{ 'border-b': index < shortcuts.length - 1 }"
      class="px-1 py-2"
    >
      <v-list-item-title class="text-caption text-wrap">
        {{ shortcut.description }}
      </v-list-item-title>

      <template #append>
        <v-hotkey
          v-if="shortcut.kind === 'keyboard'"
          :keys="shortcut.keys"
          display-mode="text"
          variant="outlined"
        />

        <div
          v-else
          class="d-flex align-center justify-end ga-1 text-caption text-medium-emphasis text-end"
        >
          <template v-if="shortcut.modifier">
            <v-hotkey
              :keys="shortcut.modifier"
              display-mode="text"
              variant="outlined"
            />
            <span>+</span>
          </template>
          <span>{{ shortcut.label }}</span>
        </div>
      </template>
    </v-list-item>
  </v-list>
</template>
