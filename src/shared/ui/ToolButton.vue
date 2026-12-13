<!--
  파일명: ToolButton.vue
  설명: 작업 도구의 이름과 키보드 도움말 및 선택 상태 표시
  작성자: 이희원
  작성일자: 2026-12-12
-->
<script setup lang="ts">
defineOptions({ inheritAttrs: false })
defineProps<{ label: string; icon: string; active?: boolean }>()
</script>
<template>
  <v-tooltip
    :text="label"
    width="max-content"
  >
    <template #activator="{ props }">
      <v-btn
        v-bind="{ ...props, ...$attrs }"
        class="studio-icon"
        :aria-label="label"
        :title="label"
        :aria-pressed="active"
        :icon="icon"
        :variant="active ? 'tonal' : 'text'"
        :color="active ? 'primary' : undefined"
      />
    </template>
  </v-tooltip>
</template>
