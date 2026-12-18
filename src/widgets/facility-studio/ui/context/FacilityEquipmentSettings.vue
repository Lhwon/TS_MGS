<!--
  파일명: FacilityEquipmentSettings.vue
  설명: 설비 포트 배치 설정
  작성자: 이희원
  작성일자: 2026-12-07
-->
<script setup lang="ts">
import FormField from '@/shared/ui/FormField.vue'
import type { FacilityWorkspace } from '@/widgets/facility-studio/model/useFacilityWorkspace.ts'

const props = defineProps<{
  model: Pick<
    FacilityWorkspace['context'],
    'menu' | 'studio' | 'tool' | 'workspace' | 'placementPort' | 'map' | 'placeAtPort'
  >
}>()

// 화면에 표시할 작업 상태와 편집 동작 연결
const { menu, studio, tool, workspace, placementPort, map, placeAtPort } = props.model
</script>

<template>
  <template v-if="menu === 'Facility'">
    <p class="text-caption facility-muted mb-2">
      {{ studio.asset?.name ?? '카탈로그에서 배치할 모델을 선택하세요.' }}
    </p>
    <p class="text-caption mb-2">
      {{
        tool === 'place'
          ? '위치를 클릭하세요. 포트 위에서는 자동 연결됩니다. Alt로 자유 배치할 수 있습니다.'
          : '모델을 끌어 놓거나 선택 후 지도를 클릭하세요.'
      }}
    </p>
    <div
      v-if="workspace === 'equipment'"
      class="d-flex flex-column ga-2 mb-3"
    >
      <FormField
        label="배치할 포트"
        v-slot="{ id: fieldId }"
      >
        <select
          :id="fieldId"
          v-model="placementPort"
          aria-label="배치할 포트"
          data-testid="placement-port"
        >
          <option value="">Port ID 선택</option>
          <option
            v-for="port in map.document.ports"
            :key="port.id"
            :value="port.id"
          >
            {{ port.id }}
          </option>
        </select>
      </FormField>
      <v-btn
        data-testid="place-port"
        :disabled="!studio.asset || !placementPort"
        @click="placeAtPort(placementPort)"
      >
        선택 포트에 1개 배치
      </v-btn>
    </div>
  </template>
</template>
