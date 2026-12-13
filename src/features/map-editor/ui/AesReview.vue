<!--
  파일명: AesReview.vue
  설명: 차량 설정 및 AES 충돌 참조 검토 화면
  작성자: 이희원
  작성일자: 2026-12-12
-->
<script setup lang="ts">
import { useEditor } from '../model/editor.ts'
import FormField from '@/shared/ui/FormField.vue'
import type { useAesReview } from '../model/useAesReview.ts'

const props = defineProps<{ state: ReturnType<typeof useAesReview> }>()
const editor = useEditor()
const {
  vehicleFile,
  reference,
  manual,
  nearby,
  canRemove,
  footprints,
  editReference,
  aesVehicle,
  aesReview,
  aesIndex,
  aesPhase,
  aesRow,
  reviewAes,
  selectAesNodes,
  importVehicle,
} = props.state
</script>
<template>
  <v-row density="compact">
    <v-col cols="12">
      <FormField
        layout="auto"
        label="AGV_TYPE.INI 열기"
        v-slot="{ id: fieldId }"
      >
        <v-file-input
          :id="fieldId"
          :model-value="vehicleFile"
          accept=".ini"
          @update:model-value="importVehicle"
        />
      </FormField>
    </v-col>

    <v-col
      v-for="field in [
        { key: 'width', label: '차량 폭 mm' },
        { key: 'height', label: '차량 높이 mm' },
        { key: 'leftWidth', label: '왼쪽 중심 Offset mm' },
        { key: 'topHeight', label: '위쪽 중심 Offset mm' },
        { key: 'sampleLength', label: '외곽 표본 간격 mm' },
        { key: 'detectionDistance', label: '검출 여유 mm' },
        { key: 'searchRatio', label: '탐색 반경의 차량 폭 배율' },
      ]"
      :key="field.key"
      cols="12"
      sm="6"
    >
      <FormField
        layout="auto"
        :label="field.label"
        v-slot="{ id: fieldId }"
      >
        <v-text-field
          :id="fieldId"
          v-model="aesVehicle[field.key as keyof typeof aesVehicle]"
          type="number"
        />
      </FormField>
    </v-col>

    <v-col cols="12">
      <v-alert
        type="info"
        density="compact"
        variant="tonal"
      >
        <p class="text-caption">
          원본의 첫 번째 AGV 치수로 현재 위치, 다음 위치 및 합집합을 계산합니다. 현재 지도와 동일한
          버전의 AES 파일로 사용합니다.
        </p>
      </v-alert>
    </v-col>
  </v-row>

  <v-divider class="my-4" />

  <v-row
    density="compact"
    align="center"
  >
    <v-col>
      <p class="text-subtitle-2 font-weight-bold">충돌 참조 검토</p>
    </v-col>

    <v-col cols="auto">
      <v-btn
        size="small"
        color="primary"
        variant="tonal"
        @click="reviewAes"
      >
        충돌 참조 계산
      </v-btn>
    </v-col>
  </v-row>

  <template v-if="aesReview?.paths">
    <v-row
      density="compact"
      class="mt-2"
    >
      <v-col
        cols="12"
        sm="6"
      >
        <FormField
          layout="auto"
          label="AES 경로 인덱스"
          v-slot="{ id: fieldId }"
        >
          <v-text-field
            :id="fieldId"
            v-model="aesIndex"
            type="number"
            min="1"
            :max="aesReview.paths"
          />
        </FormField>
      </v-col>

      <v-col
        cols="12"
        sm="6"
      >
        <FormField
          layout="auto"
          label="비교 위치"
          v-slot="{ id: fieldId }"
        >
          <v-select
            :id="fieldId"
            v-model="aesPhase"
            :items="[
              { value: 0, title: '현재 · Pre' },
              { value: 1, title: '다음 · Next' },
              { value: 2, title: '합집합 · Both' },
              { value: 3, title: 'All' },
            ]"
          />
        </FormField>
      </v-col>
    </v-row>

    <v-card
      v-if="aesRow"
      variant="outlined"
      class="mt-3"
    >
      <v-card-title class="text-subtitle-2">
        계획 경로 N{{ aesRow.head }} / N{{ aesRow.target }}
      </v-card-title>

      <v-divider />

      <v-card-text class="text-body-2">
        <svg
          v-if="footprints"
          height="140"
          width="100%"
          :viewBox="footprints.view"
          aria-label="차량 및 선택 경로 검사 외곽선"
        >
          <polygon
            v-for="(points, i) in footprints.polygons"
            :key="i"
            :points="points"
            :stroke="
              i < (aesPhase < 2 ? 1 : 2)
                ? 'rgb(var(--v-theme-primary))'
                : 'rgb(var(--v-theme-warning))'
            "
            fill="none"
            stroke-width="2"
            vector-effect="non-scaling-stroke"
          />
        </svg>
        <p class="text-caption text-medium-emphasis">충돌 경로</p>
        <p class="text-break mb-3">
          {{ aesRow.paths[aesPhase].join(', ') || '없음' }}
        </p>

        <p class="text-caption text-medium-emphasis">충돌 노드</p>
        <p class="text-break">
          {{ aesRow.nodes[aesPhase].join(', ') || '없음' }}
        </p>
        <div class="d-flex ga-2 align-center flex-wrap mt-2">
          <v-autocomplete
            :model-value="canRemove ? reference : null"
            @update:model-value="reference = $event"
            aria-label="충돌 경로 선택"
            placeholder="충돌 경로 선택"
            :items="aesRow.paths[aesPhase]"
            hide-details
            data-testid="aes-current"
          />
          <v-autocomplete
            :model-value="canRemove ? null : reference"
            @update:model-value="reference = $event"
            aria-label="인접 경로 선택"
            placeholder="인접 경로 선택"
            :items="nearby"
            item-title="index"
            item-value="index"
            hide-details
            data-testid="aes-near"
          />
          <v-btn
            :disabled="!reference || !!editor.editBlockReason"
            data-testid="aes-change"
            @click="editReference(!canRemove)"
          >
            {{ canRemove ? '참조 제거' : '참조 추가' }}
          </v-btn>
        </div>
        <p
          v-if="manual"
          class="text-caption mt-2"
        >
          수동 검토본 · 적용하면 AESX 파일로 저장됩니다. 다시 계산하거나 차량 치수와 지도를 바꾸면
          수정 내용이 초기화됩니다.
        </p>
      </v-card-text>

      <v-divider />

      <v-card-actions class="justify-end">
        <v-btn
          color="primary"
          size="small"
          variant="text"
          @click="selectAesNodes"
        >
          지도에서 선택
        </v-btn>
      </v-card-actions>
    </v-card>
  </template>
</template>
