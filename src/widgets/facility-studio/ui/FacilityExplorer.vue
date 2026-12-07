<!--
  파일명: FacilityExplorer.vue
  설명: 장면 트리 렌더링과 선택된 항목의 상위 분기 펼치기
  작성자: 이희원
  작성일자: 2026-12-07
-->
<script setup lang="ts">
import { ref, watch } from 'vue'
import SceneExplorerBranch from '@/widgets/facility-studio/ui/SceneExplorerBranch.vue'
import type { FacilityWorkspace } from '@/widgets/facility-studio/model/useFacilityWorkspace.ts'

const props = defineProps<{ model: FacilityWorkspace['explorer'] }>()

// 화면에 표시할 작업 상태와 편집 동작 연결
const { catalogOpen, studio, sceneGroups, selectExplorerItem } = props.model

// 현재 탐색 트리에서 선택 항목을 조회할 DOM 범위
const explorer = ref<HTMLElement>()

/** 뷰포트에서 선택한 객체의 접힌 상위 분기 동기화 */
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
    v-show="!catalogOpen"
    ref="explorer"
    class="facility-explorer overflow-auto"
    aria-label="Scene Explorer"
  >
    <h2>
      Scene Explorer
      <small data-testid="instance-count">{{ studio.document.instances.length }}</small>
    </h2>
    <SceneExplorerBranch
      v-for="item in sceneGroups"
      :key="item.id"
      :item="item"
      @select="selectExplorerItem"
    />
  </section>
</template>

<style scoped lang="scss">
.facility-explorer {
  min-width: 0;
  min-height: 0;
  padding: 12px;
  scrollbar-width: thin;
  background: var(--surface);
}
</style>
