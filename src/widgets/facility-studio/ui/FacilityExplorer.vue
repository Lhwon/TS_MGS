<!--
  파일명: FacilityExplorer.vue
  설명: 장면 트리 렌더링과 선택된 항목의 상위 분기 펼치기
  작성자: 이희원
  작성일자: 2026-12-07
-->
<script setup lang="ts">
import { mdiLockOutline, mdiLockOpenVariantOutline, mdiEyeOutline, mdiEyeOffOutline } from '@mdi/js'
import { computed, ref, watch } from 'vue'
import ToolButton from '@/shared/ui/ToolButton.vue'
import type { SceneExplorerEntry } from '@/widgets/facility-studio/model/sceneExplorer.ts'
import SceneExplorerBranch from '@/widgets/facility-studio/ui/SceneExplorerBranch.vue'
import type { FacilityWorkspace } from '@/widgets/facility-studio/model/useFacilityWorkspace.ts'

const props = defineProps<{ model: FacilityWorkspace['explorer'] }>()

// 화면에 표시할 작업 상태와 편집 동작 연결
const { studio, sceneGroups, selectExplorerItem } = props.model

// 현재 탐색 트리에서 선택 항목을 조회할 DOM 범위
const explorer = ref<HTMLElement>()

const query = ref('')
// 검색 일치 항목까지의 상위 트리 보존
const filtered = computed(() => {
  const term = query.value.trim().toLowerCase()
  /** 탐색 조건 일치 여부 판정 */
  const match = (items: SceneExplorerEntry[]): SceneExplorerEntry[] =>
    items.flatMap((entry): SceneExplorerEntry[] => {
      if ([entry.name, entry.detail, entry.id].some((value) => value?.toLowerCase().includes(term)))
        return [entry]
      const children = entry.children ? match(entry.children) : []
      return children.length ? [{ ...entry, children }] : []
    })
  return term ? match(sceneGroups.value) : sceneGroups.value
})

// 뷰포트에서 선택한 객체의 접힌 상위 분기 동기화
watch(
  sceneGroups,
  () => {
    for (const row of explorer.value?.querySelectorAll('[aria-pressed="true"]') ?? []) {
      let branch = row.closest('details')
      while (branch) {
        branch.open = true
        branch = branch.parentElement?.closest('details') ?? null
      }
    }
  },
  { flush: 'post' },
)
</script>

<template>
  <section
    ref="explorer"
    class="facility-explorer app-panel overflow-auto pa-3"
    aria-label="Scene Explorer"
  >
    <h2>
      Scene Explorer
      <small data-testid="instance-count">{{ studio.document.instances.length }}</small>
    </h2>
    <v-text-field
      v-model="query"
      aria-label="장면 검색"
      placeholder="장면 검색"
      prepend-inner-icon="mgs:search"
      class="mb-2"
    />
    <template v-if="model.workspace.value === 'building'">
      <div
        v-for="level in studio.levels"
        :key="level"
        class="d-flex align-center text-caption"
      >
        <span class="text-truncate flex-grow-1">{{ level }}</span>
        <ToolButton
          size="small"
          :icon="studio.hiddenLevels.includes(level) ? mdiEyeOffOutline : mdiEyeOutline"
          :label="level + ' 표시 전환'"
          :active="!studio.hiddenLevels.includes(level)"
          @click="studio.toggleLevel(level, 'hidden')"
        />
        <ToolButton
          size="small"
          :icon="studio.lockedLevels.includes(level) ? mdiLockOutline : mdiLockOpenVariantOutline"
          :label="level + ' 편집 잠금'"
          :active="studio.lockedLevels.includes(level)"
          @click="studio.toggleLevel(level, 'locked')"
        />
      </div>
    </template>
    <SceneExplorerBranch
      v-for="item in filtered"
      :key="item.id"
      :item="item"
      @select="selectExplorerItem"
    />
  </section>
</template>

<style scoped lang="scss">
.facility-explorer {
  min-height: 0;
  scrollbar-width: thin;
}
</style>
