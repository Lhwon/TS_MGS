<!--
  파일명: BuildingElements.vue
  설명: 작업면 전환과 치수 기반 건축 요소 명령 연결
  작성자: 이희원
  작성일자: 2026-12-17
-->
<script setup lang="ts">
import { computed } from 'vue'
import type { RibbonAction } from '@/shared/ui/ribbonAction.ts'
import type { FacilityWorkspace } from '../../model/useFacilityWorkspace.ts'

const props = defineProps<{ model: FacilityWorkspace['context'] }>()

// 배치와 부착 및 편집 시점은 같은 명령의 활성 조건과 실행 함수 공유
const items = [
  ['scene.interior-wall', '벽체', 'interior-wall'],
  ['scene.floor-rectangle', '바닥', 'floor-rectangle'],
  ['scene.place-ceiling', '천장', 'place-ceiling'],
  ['scene.floor-marking', '도형', 'floor-marking-tool'],
  ['scene.interior-opening', '개구부', 'interior-opening'],
  ['scene.interior-door', '문', 'interior-door'],
  ['scene.interior-window', '창문', 'interior-window'],
  ['scene.wall-mount-tool', '모델 부착', 'wall-mount-tool'],
  ['scene.building-view.structure', '3D', 'building-structure-view'],
  ['scene.building-view.wall', '입면', 'building-wall-view'],
  ['scene.building-view.ceiling', '천장도', 'building-ceiling-view'],
  ['scene.ceiling-display', '천장 표시', 'building-show-ceiling'],
] as const
const commands = computed(() =>
  items.flatMap(([id, label, testId]) => {
    const action: RibbonAction = props.model.ribbonActions.value[id]
    return action.visible === false ? [] : [{ ...action, id, label: action.label ?? label, testId }]
  }),
)
</script>

<template>
  <section
    class="mb-3"
    aria-label="건축 요소"
  >
    <h3 class="text-caption mb-1">건축 요소 · 편집 시점</h3>
    <div class="d-flex flex-wrap ga-1">
      <v-btn
        v-for="item in commands"
        :key="item.id"
        size="small"
        class="px-2"
        :data-testid="item.testId"
        :data-command="item.id"
        :aria-label="item.label"
        :aria-pressed="item.active"
        :variant="item.active ? 'tonal' : 'text'"
        :color="item.active ? 'primary' : undefined"
        :disabled="item.disabled"
        @click="item.run($event)"
      >
        {{ item.label }}
      </v-btn>
    </div>
  </section>
</template>
