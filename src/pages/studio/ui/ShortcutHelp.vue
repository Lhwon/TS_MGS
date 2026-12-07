<!--
  ● 파일명: ShortcutHelp.vue
  ● 설명: 현재 작업 모드의 편집 단축키와 사용 안내 표시
  ● 작성자: 이희원
  ● 작성일자: 2026-12-04
-->
<script setup lang="ts">
// 작업 모드에서 제공하는 단축키와 설명 목록
defineProps<{ shortcuts: readonly (readonly string[])[] }>()
</script>

<template>
  <div class="shortcut-list">
    <div
      v-for="[key, description] in shortcuts"
      :key="key"
      class="d-flex align-center justify-space-between ga-3 py-3 border-b"
    >
      <span>{{ description }}</span>
      <kbd>{{ key }}</kbd>
    </div>
  </div>
  <p class="text-caption text-medium-emphasis text-center mt-5 mb-0">
    속성을 입력한 뒤 ‘변경 사항 적용’을 누르면 지도에 반영됩니다.
  </p>
</template>

<style scoped lang="scss">
.shortcut-list {
  color: var(--text-secondary);
  font-size: 11px;
}
</style>
