<!--
  파일명: FacilityTutorialDialogs.vue
  설명: 연습 시나리오 선택 및 튜토리얼 진행 화면
  작성자: 이희원
  작성일자: 2026-12-07
-->
<script setup lang="ts">
import AppDialog from '@/shared/ui/AppDialog.vue'
import SceneTutorial from '@/widgets/facility-studio/ui/SceneTutorial.vue'
import { sceneTutorials } from '@/widgets/facility-studio/lib/sceneTutorial.ts'
import type { FacilityWorkspace } from '@/widgets/facility-studio/model/useFacilityWorkspace.ts'

const props = defineProps<{ model: FacilityWorkspace['tutorialSettings'] }>()

// 화면에 표시할 작업 상태와 편집 동작 연결
const {
  tutorialChooser,
  tutorialStarting,
  startTutorial,
  tutorial,
  tutorialState,
  finishTutorial,
} = props.model
</script>

<template>
  <AppDialog
    v-model="tutorialChooser"
    title="3D 사용법 튜토리얼"
    max-width="620"
    card-test-id="tutorial-chooser"
    cancel-label="닫기"
    :show-apply="false"
  >
    <div class="tutorial-chooser-content">
      <p class="tutorial-chooser-intro">
        연습할 시나리오를 선택하세요. 강조된 위치를 클릭하고 직접 배치하며 사용법을 익힐 수
        있습니다.
      </p>
      <v-alert
        class="tutorial-chooser-notice"
        type="info"
        variant="tonal"
        density="compact"
      >
        별도의 연습 장면에서 진행합니다. 종료하면 미저장 변경과 실행 취소 이력, 선택 상태 및
        카메라를 복원하며 실제 프로젝트 파일은 변경하지 않습니다.
      </v-alert>
      <v-btn
        v-for="scenario in sceneTutorials"
        :key="scenario.id"
        :data-testid="`tutorial-start-${scenario.id}`"
        class="tutorial-scenario"
        :disabled="tutorialStarting"
        @click="startTutorial(scenario)"
      >
        <span class="tutorial-scenario-copy">
          <strong>{{ scenario.title }}</strong>
          <span>{{ scenario.description }}</span>
        </span>
        <span class="tutorial-scenario-meta">
          <span>{{ scenario.steps.length }}단계</span>
          <v-icon
            icon="mgs:arrow"
            :size="18"
          />
        </span>
      </v-btn>
    </div>
  </AppDialog>
  <SceneTutorial
    v-if="tutorial && !tutorialStarting"
    :scenario="tutorial"
    :state="tutorialState"
    @close="finishTutorial()"
    @complete="finishTutorial()"
  />
</template>

<style scoped lang="scss">
// 튜토리얼 선택 창의 공통 시작선과 시나리오 설명 간격 구성
.tutorial-chooser-content {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
}
.tutorial-chooser-intro {
  margin: 0;
  color: var(--text-secondary);
  font-size: var(--text-size);
  line-height: 1.65;
}
.tutorial-chooser-notice {
  font-size: var(--studio-body);
  line-height: 1.65;
}
.tutorial-chooser-notice :deep(.v-alert__prepend) {
  align-self: start;
}
.tutorial-scenario {
  width: 100%;
  height: auto;
  min-height: 88px;
  padding: var(--space-3) var(--space-4);
  text-align: start;
}
.tutorial-scenario :deep(.v-btn__content) {
  display: grid;
  width: 100%;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: center;
  justify-content: stretch;
  gap: var(--space-4);
}
.tutorial-scenario-copy {
  display: grid;
  min-width: 0;
  gap: var(--space-1);
  white-space: normal;
}
.tutorial-scenario-copy strong {
  font-size: var(--studio-title);
  line-height: 1.5;
}
.tutorial-scenario-copy > span {
  color: var(--text-secondary);
  font-size: var(--studio-body);
  line-height: 1.6;
  word-break: keep-all;
  overflow-wrap: anywhere;
}
.tutorial-scenario-meta {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  color: var(--accent);
  font-size: var(--studio-body);
  white-space: nowrap;
}
@media (max-width: 600px) {
  .tutorial-scenario {
    padding: var(--space-3);
  }
  .tutorial-scenario :deep(.v-btn__content) {
    grid-template-columns: minmax(0, 1fr);
    gap: var(--space-2);
  }
}
</style>
