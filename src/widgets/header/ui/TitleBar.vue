<script setup lang="ts">
defineProps<{
  projectName: string
  sceneFile: string
  sceneDirty: boolean
  mapFile: string
  mapDirty: boolean
  mapReadOnly: boolean
}>()
</script>

<template>
  <div class="facility-project-info">
    <strong :title="projectName">{{ projectName }}</strong>
    <small :title="sceneFile">{{ sceneFile }} · {{ sceneDirty ? '미저장' : '저장됨' }}</small>
    <small :title="mapFile">
      지도 {{ mapFile }} · {{ mapReadOnly ? '읽기 전용' : mapDirty ? '미저장' : '저장됨' }}
    </small>
  </div>
</template>

<style scoped lang="scss">
strong {
  font-weight: 600;
}
.facility-project-info {
  display: grid;
  flex: 0 1 228px;
  min-width: 134px;
  padding: 0 12px;
  border-inline-start: 1px solid var(--border);
  color: var(--text-secondary);
}
.facility-project-info > * {
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}
</style>
