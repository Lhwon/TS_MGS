<!--
  파일명: FacilityBuildingSettings.vue
  설명: 구조물 편집 대상 선택
  작성자: 이희원
  작성일자: 2026-12-07
-->
<script setup lang="ts">
import type { FacilityWorkspace } from '@/widgets/facility-studio/model/useFacilityWorkspace.ts'

const props = defineProps<{
  model: Pick<
    FacilityWorkspace['context'],
    | 'menu'
    | 'mounting'
    | 'workspace'
    | 'buildingView'
    | 'independentInstances'
    | 'studio'
    | 'pickExistingObject'
    | 'wallHostId'
    | 'wallTargets'
    | 'openWall'
    | 'ceilingHostId'
    | 'ceilingTargets'
    | 'openCeiling'
    | 'mountAsset'
  >
}>()

// 화면에 표시할 작업 상태와 편집 동작 연결
const {
  menu,
  mounting,
  workspace,
  buildingView,
  independentInstances,
  studio,
  pickExistingObject,
  wallHostId,
  wallTargets,
  openWall,
  ceilingHostId,
  ceilingTargets,
  openCeiling,
  mountAsset,
} = props.model
</script>

<template>
  <template v-if="menu === 'Building' || (menu === 'Lighting' && mounting)">
    <!-- 현재 작업 모드의 구조 편집 대상을 선택하는 설정 구성 -->
    <p
      v-if="workspace !== 'building'"
      class="text-caption facility-muted"
    >
      스케치 도구를 선택하거나 왼쪽 건축 요소에서 작업을 시작하세요.
    </p>

    <label
      v-if="workspace === 'building' && buildingView === 'structure' && independentInstances.length"
      class="app-form-field text-caption mb-3"
    >
      <span class="app-form-field-label">기존 객체 선택</span>
      <select
        data-testid="building-existing-object"
        :value="studio.selectedId ?? ''"
        @change="pickExistingObject(($event.target as HTMLSelectElement).value)"
      >
        <option value="">객체 선택</option>
        <option
          v-for="instance in independentInstances"
          :key="instance.id"
          :value="instance.id"
        >
          {{ instance.name }}
        </option>
      </select>
    </label>

    <label
      v-if="mounting && buildingView === 'wall'"
      class="app-form-field text-caption mb-3"
    >
      <span class="app-form-field-label">편집할 벽</span>
      <select
        data-testid="building-wall-select"
        :value="wallHostId"
        @change="openWall(($event.target as HTMLSelectElement).value)"
      >
        <option value="">벽 선택</option>
        <option
          v-for="{ instance } in wallTargets"
          :key="instance.id"
          :value="instance.id"
        >
          {{ instance.name }}
        </option>
      </select>
    </label>

    <label
      v-if="mounting && buildingView === 'ceiling'"
      class="app-form-field text-caption mb-3"
    >
      <span class="app-form-field-label">부착할 천장</span>
      <select
        data-testid="building-ceiling-select"
        :value="ceilingHostId"
        @change="openCeiling(($event.target as HTMLSelectElement).value)"
      >
        <option value="">천장 선택</option>
        <option
          v-for="{ instance } in ceilingTargets"
          :key="instance.id"
          :value="instance.id"
        >
          {{ instance.name }}
        </option>
      </select>
    </label>

    <v-btn
      v-if="mountAsset && mounting && buildingView === 'ceiling'"
      text="부착 취소"
      @click="mountAsset = undefined"
    />
  </template>
</template>
