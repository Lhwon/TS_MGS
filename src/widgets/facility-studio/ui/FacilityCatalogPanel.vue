<!--
  파일명: FacilityCatalogPanel.vue
  설명: 카탈로그에서 모델 조회 및 배치와 등록 요청 연결
  작성자: 이희원
  작성일자: 2026-12-07
-->
<script setup lang="ts">
import ModelCatalog from '@/widgets/facility-studio/ui/ModelCatalog.vue'
import type { FacilityWorkspace } from '@/widgets/facility-studio/model/useFacilityWorkspace.ts'

const props = defineProps<{ model: FacilityWorkspace['catalog'] }>()

// 화면에 표시할 작업 상태와 편집 동작 연결
const {
  catalogOpen,
  sitePreview,
  catalogCategory,
  tutorial,
  studio,
  catalogAssets,
  registeredCatalogIds,
  placedCatalogIds,
  catalogLoading,
  error,
  chooseCatalogModel,
  openLightSettings,
  startCatalogDrag,
  endCatalogDrag,
  removeCatalogModels,
  openGlbImport,
  reference,
  registerDefaultModels,
} = props.model
</script>

<template>
  <ModelCatalog
    v-show="catalogOpen && !sitePreview"
    v-model:category="catalogCategory"
    :visible="catalogOpen && !sitePreview"
    :assets="tutorial ? studio.document.assets : catalogAssets"
    :practice="!!tutorial"
    :registered-ids="registeredCatalogIds"
    :placed-ids="placedCatalogIds"
    :busy="studio.busy"
    :loading="catalogLoading"
    :selected="studio.selectedAssetId"
    :error="error"
    @close="catalogOpen = false"
    @choose="chooseCatalogModel"
    @edit-light="openLightSettings"
    @drag-start="startCatalogDrag"
    @drag-end="endCatalogDrag"
    @remove="removeCatalogModels"
    @import="openGlbImport"
    @import-library="studio.importModels(reference)"
    @register-defaults="registerDefaultModels"
  />
</template>
