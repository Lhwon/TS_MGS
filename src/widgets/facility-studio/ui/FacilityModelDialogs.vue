<script setup lang="ts">
import { ref } from 'vue'
import { mdiCubeOutline, mdiFolderOpenOutline, mdiRestore } from '@mdi/js'
import { VIcon, VProgressCircular } from 'vuetify/components'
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
  <v-dialog
    v-model="glbImportOpen"
    :persistent="busy"
    max-width="820"
  >
    <v-card
      title="GLB 모델 등록"
      data-testid="glb-import-dialog"
      class="glb-import-card"
    >
      <form @submit.prevent="registerGlb">
        <v-card-text class="glb-import-layout">
          <div class="glb-preview-panel">
            <div class="d-flex align-center justify-space-between px-3 py-1">
              <h2 class="text-subtitle-2">3D 미리보기</h2>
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
          <div class="glb-import-fields d-flex flex-column ga-3">
            <p
              v-if="glbFloorTarget"
              role="status"
            >
              선택한 바닥 영역의 외곽 크기에 맞춰 배치합니다. 다각형 경계로 모델을 잘라내지는
              않습니다.
            </p>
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
              :disabled="busy"
              @click="glbInput?.click()"
            />
            <span
              v-if="glbFile"
              class="text-caption text-truncate"
              :title="glbFile.name"
            >
              {{ glbFile.name }}
            </span>
            <v-text-field
              v-model="glbName"
              label="모델 이름"
              maxlength="300"
              density="compact"
              hide-details="auto"
              data-testid="glb-name"
              :disabled="busy"
              :error-messages="glbName.trim() ? glbNameError : ''"
            />
            <div class="glb-import-options">
              <v-select
                v-model="glbCategory"
                :items="[
                  { title: '설비', value: 'equipment' },
                  { title: '인테리어', value: 'interior' },
                  { title: '조명', value: 'lighting' },
                ]"
                label="카테고리"
                data-testid="glb-category"
                density="compact"
                hide-details
                :disabled="busy || !!glbFloorTarget"
              />
              <v-select
                v-model="glbUnits"
                :items="[
                  { title: 'm', value: 'm' },
                  { title: 'mm', value: 'mm' },
                ]"
                label="GLB 원본 단위"
                data-testid="glb-units"
                density="compact"
                hide-details
                :disabled="busy"
              />
            </div>
            <GlbLightFields
              v-if="glbCategory === 'lighting'"
              v-model:angles="lightAngles"
              v-model:kind="lightKind"
              v-model:temperature="lightTemperature"
              :error="lightError"
            />
            <v-alert
              v-if="glbImportError"
              :text="glbImportError"
              type="error"
              density="compact"
            />
          </div>
        </v-card-text>
        <v-card-actions class="glb-import-actions px-5 py-3">
          <v-spacer />
          <v-btn
            type="button"
            text="취소"
            :disabled="busy"
            @click="glbImportOpen = false"
          />
          <v-btn
            type="submit"
            text="등록"
            color="primary"
            variant="flat"
            data-testid="glb-register"
            :disabled="
              !glbDraft ||
              !!glbNameError ||
              catalogLoading ||
              (glbCategory === 'lighting' && !!lightError)
            "
            :loading="busy"
          />
        </v-card-actions>
      </form>
    </v-card>
  </v-dialog>
  <v-dialog
    :model-value="!!editingLight"
    max-width="390"
    @update:model-value="!$event && (lightEditId = '')"
  >
    <v-card
      v-if="editingLight"
      :title="editingLight.name"
    >
      <form @submit.prevent="saveLightSettings">
        <v-card-text class="d-flex flex-column ga-3">
          <GlbLightFields
            v-model:kind="lightKind"
            v-model:temperature="lightTemperature"
            v-model:angles="lightAngles"
            :error="lightError"
          />
          <p class="text-caption">이 모델의 모든 배치에 적용됩니다.</p>
        </v-card-text>
        <v-card-actions>
          <v-spacer />
          <v-btn
            type="button"
            text="취소"
            @click="lightEditId = ''"
          />
          <v-btn
            type="submit"
            text="적용"
            color="primary"
            :disabled="!!lightError"
            data-testid="catalog-light-save"
          />
        </v-card-actions>
      </form>
    </v-card>
  </v-dialog>
</template>

<style scoped lang="scss">
.glb-import-card {
  overflow-y: auto;
}
.glb-import-layout {
  display: grid;
  grid-template-columns: minmax(0, 1.25fr) minmax(245px, 1fr);
  align-items: start;
  gap: 20px;
}
.glb-import-fields {
  min-width: 0;
}
.glb-import-options {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
}
.glb-preview-panel {
  border: 1px solid var(--border);
  border-radius: 9px;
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
  min-height: 35px;
  color: var(--text-secondary);
}
.glb-import-actions {
  border-top: 1px solid var(--border);
}
@media (max-width: 660px) {
  .glb-import-layout {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
