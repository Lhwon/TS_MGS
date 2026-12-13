<!--
  파일명: CanvasFocus.vue
  설명: 도면과 장면의 패널 상태를 보존하는 작업 영역 최대화 전환
  작성자: 이희원
  작성일자: 2026-12-12
-->
<script setup lang="ts">
import { inject, ref } from 'vue'
import { mdiFullscreen, mdiFullscreenExit } from '@mdi/js'
import { canvasFocus } from '@/shared/theme/workspace.ts'
import ToolButton from '@/shared/ui/ToolButton.vue'

const maximized = inject(canvasFocus, ref(false))
</script>
<template>
  <ToolButton
    data-testid="maximize-canvas"
    :active="maximized"
    :icon="maximized ? mdiFullscreenExit : mdiFullscreen"
    :label="maximized ? '작업 화면 복원' : '캔버스 최대화'"
    @click="maximized = !maximized"
  />
</template>
