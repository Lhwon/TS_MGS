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
    class="facility-status"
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
/** 현재 작업과 문서 상태를 표시하는 고정 높이 상태 표시줄 구성 */
.facility-status {
  display: flex;
  align-items: center;
  gap: 12px;
  height: 24px;
  flex: 0 0 24px;
  min-width: 0;
  padding: 0 10px;
  border-block-start: 1px solid var(--border);
  overflow-x: auto;
  scrollbar-width: thin;
  white-space: nowrap;
  font-size: 11px;
  background: var(--surface-muted);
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
