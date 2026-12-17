<!--
  파일명: TitleBar.vue
  설명: 제목 표시줄 및 문서 정보
  작성자: hwlee
  작성일자: 2026-12-02
-->
<script setup lang="ts">
import { useStudioText } from '@/shared/lib/studioLocale.ts'

defineProps<{
  projectName: string
  sceneFile?: string
  sceneDirty?: boolean
  mapFile: string
  mapDirty: boolean
  mapReadOnly: boolean
}>()

const t = useStudioText()
</script>

<template>
  <div class="title-path d-flex align-center ga-2 mx-2 flex-grow-1 overflow-hidden">
    <span
      v-if="projectName !== mapFile"
      class="text-truncate text-medium-emphasis d-none d-md-inline"
      :title="projectName"
    >
      {{ projectName }}
    </span>
    <v-icon
      v-if="projectName !== mapFile"
      icon="mgs:chevron"
      size="13"
      class="d-none d-md-inline"
    />
    <strong
      class="text-truncate"
      :title="sceneFile ? sceneFile + ' · ' + mapFile : mapFile"
    >
      {{ sceneFile || mapFile }}
    </strong>
    <span class="d-none d-sm-inline text-no-wrap text-medium-emphasis">
      {{
        !sceneFile && mapReadOnly
          ? t('readOnly')
          : (sceneFile ? sceneDirty : mapDirty)
            ? t('unsaved')
            : t('saved')
      }}
    </span>
  </div>
</template>
