<!--
  파일명: FacilityModelDialogs.vue
  설명: 모델 등록과 편집 팝업 구성
  작성자: hwlee
  작성일자: 2026-12-02
-->
<script setup lang="ts">
import FormField from '@/shared/ui/FormField.vue'
import AppDialog from '@/shared/ui/AppDialog.vue'
import { ref } from 'vue'
import { mdiCubeOutline, mdiFolderOpenOutline, mdiRestore } from '@mdi/js'
import GlbLightFields from '@/widgets/facility-studio/ui/GlbLightFields.vue'
import type { useFacilityModelImport } from '@/widgets/facility-studio/model/useFacilityModelImport.ts'

const props = defineProps<{
  model: ReturnType<typeof useFacilityModelImport>
  busy: boolean
  catalogLoading: boolean
}>()
const glbInput = ref<HTMLInputElement>()
const {
  glbFile,
  glbFloorTarget,
  glbCategory,
  glbImportError,
  glbImportOpen,
  glbDraft,
  glbName,
  glbNameError,
  glbUnits,
  glbPreviewError,
  glbPreviewHost,
  glbPreviewLoading,
  glbDimensionLabel,
  resetPreview,
  editingLight,
  lightEditId,
  lightAngles,
  lightError,
  lightKind,
  lightTemperature,
  handleGlbFile,
  registerGlb,
  saveLightSettings,
} = props.model
</script>

<template>
  <AppDialog
    v-model="glbImportOpen"
    title="GLB 모델 등록"
    max-width="820"
    card-test-id="glb-import-dialog"
    :close-disabled="busy"
    :apply-loading="busy"
    apply-label="등록"
    apply-form="glb-import-form"
    apply-test-id="glb-register"
    :apply-disabled="
      !glbDraft || !!glbNameError || catalogLoading || (glbCategory === 'lighting' && !!lightError)
    "
  >
    <form
      id="glb-import-form"
      class="glb-import-layout"
      @submit.prevent="registerGlb"
    >
      <div class="glb-preview-panel app-panel">
        <div class="d-flex align-center justify-space-between px-3 py-1">
          <strong>3D 미리보기</strong>
          <v-btn
            :icon="[mdiRestore]"
            type="button"
            variant="text"
            size="small"
            aria-label="미리보기 시점 초기화"
            title="미리보기 시점 초기화"
            :disabled="!glbDraft || !!glbPreviewError"
            @click="resetPreview()"
          />
        </div>
        <div class="glb-preview-stage">
          <div
            v-if="glbDraft"
            ref="glbPreviewHost"
            class="glb-preview-canvas"
          />
          <div
            v-if="!glbDraft || glbPreviewError"
            class="glb-preview-empty d-flex flex-column align-center justify-center ga-2"
          >
            <v-progress-circular
              v-if="glbPreviewLoading"
              indeterminate
              size="26"
            />
            <v-icon
              v-else
              :icon="[mdiCubeOutline]"
              size="32"
            />
            <span role="status">
              {{
                glbPreviewError ||
                (glbPreviewLoading ? '모델 불러오는 중' : 'GLB 파일을 선택하세요')
              }}
            </span>
          </div>
        </div>
        <div
          v-if="glbDimensionLabel || (glbDraft && !glbPreviewError)"
          class="glb-preview-meta d-flex flex-wrap justify-space-between ga-2 px-3 py-2 text-caption"
        >
          <span
            v-if="glbDimensionLabel"
            data-testid="glb-preview-size"
          >
            {{ glbDimensionLabel }} mm
          </span>
          <span v-if="glbDraft && !glbPreviewError">드래그 회전 · 휠 확대</span>
        </div>
      </div>
      <v-sheet
        class="glb-import-fields d-flex flex-column ga-3"
        color="transparent"
      >
        <v-alert
          v-if="glbFloorTarget"
          type="info"
          variant="tonal"
          density="compact"
          class="text-caption"
        >
          선택한 바닥 영역의 외곽 크기에 맞춰 배치합니다. 다각형 경계로 모델을 잘라내지는 않습니다.
        </v-alert>

        <!-- GLB 파일 선택 -->
        <input
          ref="glbInput"
          type="file"
          accept=".glb"
          hidden
          data-testid="glb-file"
          :disabled="busy"
          @change="handleGlbFile"
        />

        <v-btn
          :text="glbFile ? 'GLB 파일 변경' : 'GLB 파일 선택'"
          :prepend-icon="[mdiFolderOpenOutline]"
          type="button"
          variant="outlined"
          block
          :disabled="busy"
          @click="glbInput?.click()"
        />

        <!-- 선택한 GLB 파일 정보 -->
        <v-list-item
          v-if="glbFile"
          :prepend-icon="[mdiCubeOutline]"
          :title="glbFile.name"
          :aria-label="glbFile.name"
          :subtitle="`${(glbFile.size / 1024 ** 2).toFixed(2)} MB`"
          density="compact"
          rounded="lg"
          border
        />

        <!-- 모델 등록 정보 -->
        <v-card variant="outlined">
          <v-card-title class="text-caption font-weight-bold pa-3">모델 정보</v-card-title>

          <v-divider />

          <v-card-text class="pa-3">
            <v-container
              fluid
              class="pa-0"
            >
              <v-row density="compact">
                <v-col cols="12">
                  <FormField
                    layout="auto"
                    label="모델 이름"
                    :label-width="100"
                    v-slot="{ id: fieldId }"
                  >
                    <v-text-field
                      :id="fieldId"
                      v-model="glbName"
                      maxlength="300"
                      density="compact"
                      hide-details="auto"
                      data-testid="glb-name"
                      :disabled="busy"
                      :error-messages="glbName.trim() ? glbNameError : ''"
                    />
                  </FormField>
                </v-col>

                <v-col cols="12">
                  <FormField
                    layout="auto"
                    label="카테고리"
                    :label-width="100"
                    v-slot="{ id: fieldId }"
                  >
                    <v-select
                      :id="fieldId"
                      v-model="glbCategory"
                      :items="[
                        { title: '설비', value: 'equipment' },
                        { title: '인테리어', value: 'interior' },
                        { title: '조명', value: 'lighting' },
                      ]"
                      data-testid="glb-category"
                      density="compact"
                      hide-details
                      :disabled="busy || !!glbFloorTarget"
                    />
                  </FormField>
                </v-col>

                <v-col cols="12">
                  <FormField
                    layout="auto"
                    label="GLB 원본 단위"
                    :label-width="100"
                    v-slot="{ id: fieldId }"
                  >
                    <v-select
                      :id="fieldId"
                      v-model="glbUnits"
                      :items="[
                        { title: 'm', value: 'm' },
                        { title: 'mm', value: 'mm' },
                      ]"
                      data-testid="glb-units"
                      density="compact"
                      hide-details
                      :disabled="busy"
                    />
                  </FormField>
                </v-col>
              </v-row>
            </v-container>
          </v-card-text>
        </v-card>

        <!-- 조명 상세 설정 -->
        <v-card
          v-if="glbCategory === 'lighting'"
          variant="outlined"
        >
          <v-card-title class="text-caption font-weight-bold pa-3">조명 설정</v-card-title>

          <v-divider />

          <v-card-text class="pa-3">
            <GlbLightFields
              v-model:angles="lightAngles"
              v-model:kind="lightKind"
              v-model:temperature="lightTemperature"
              :error="lightError"
            />
          </v-card-text>
        </v-card>

        <!-- 모델 등록 오류 -->
        <v-alert
          v-if="glbImportError"
          :text="glbImportError"
          type="error"
          variant="tonal"
          density="compact"
          class="text-caption"
        />
      </v-sheet>
    </form>
  </AppDialog>
  <AppDialog
    :model-value="!!editingLight"
    :title="editingLight?.name ?? '조명 설정'"
    max-width="390"
    :apply-disabled="!!lightError"
    apply-form="catalog-light-form"
    apply-test-id="catalog-light-save"
    @update:model-value="lightEditId = ''"
  >
    <form
      v-if="editingLight"
      id="catalog-light-form"
      class="d-flex flex-column ga-3"
      @submit.prevent="saveLightSettings"
    >
      <GlbLightFields
        v-model:kind="lightKind"
        v-model:temperature="lightTemperature"
        v-model:angles="lightAngles"
        :error="lightError"
      />
      <p class="text-caption">이 모델의 모든 배치에 적용됩니다.</p>
    </form>
  </AppDialog>
</template>

<style scoped lang="scss">
.glb-import-layout {
  display: grid;
  grid-template-columns: minmax(0, 1.25fr) minmax(245px, 1fr);
  align-items: start;
  gap: var(--space-4);
}
.glb-import-fields {
  min-width: 0;
}

.glb-preview-panel {
  border: 1px solid var(--border);
  border-radius: var(--control-radius);
  overflow: hidden;
}
.glb-preview-stage {
  position: relative;
  min-height: 190px;
  height: min(34vh, 315px);
  background: var(--surface-muted);
}
.glb-preview-canvas,
.glb-preview-empty {
  position: absolute;
  inset: 0;
}
.glb-preview-canvas :deep(canvas) {
  display: block;
  width: 100%;
  height: 100%;
  cursor: grab;
  &:active {
    cursor: grabbing;
  }
}
.glb-preview-meta {
  min-height: var(--field-height);
  color: var(--text-secondary);
}
@media (max-width: 660px) {
  .glb-import-layout {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
