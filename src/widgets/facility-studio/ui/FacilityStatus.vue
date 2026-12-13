<!--
  파일명: FacilityStatus.vue
  설명: 설비 작업 상태 표시
  작성자: hwlee
  작성일자: 2026-12-02
-->
<script setup lang="ts">
import type { MapDocument } from '@/entities/map/model/map.ts'

defineProps<{
  map: MapDocument
  modeLabel: string
  dirty: boolean
  selected: number
  error: string
  message: string
}>()
const platformLabel = window.desktop ? 'DESKTOP' : 'WEB'
</script>

<template>
  <footer
    class="facility-status studio-status"
    :class="{ error: !!error }"
  >
    <strong>{{ modeLabel }}</strong>
    <span
      class="facility-status-project"
      :title="map.name"
    >
      {{ map.name }}
    </span>
    <span>Map {{ map.legacy?.version ?? map.version }} · {{ dirty ? '미저장' : '저장됨' }}</span>
    <span>
      Node {{ map.nodes.length }} · Path {{ map.edges.length }} · Port {{ map.ports.length }}
    </span>
    <span>선택 {{ selected }}</span>
    <span
      class="facility-status-message"
      role="status"
      :title="error || message"
    >
      {{ error || message }}
    </span>
    <span>{{ platformLabel }}</span>
  </footer>
</template>

<style scoped lang="scss">
.facility-status {
  min-width: 0;
  overflow-x: auto;
  scrollbar-width: thin;
}
.facility-status strong {
  color: var(--accent);
}
.facility-status-project {
  max-width: 190px;
  overflow: hidden;
  text-overflow: ellipsis;
}
.facility-status-message {
  min-width: 0;
  flex: 1 1 auto;
  overflow: hidden;
  text-overflow: ellipsis;
}
.facility-status.error {
  background: color-mix(in srgb, var(--app-danger) 12%, var(--surface));
  color: var(--app-danger);
}
</style>
