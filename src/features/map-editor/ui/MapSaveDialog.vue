<!--
  파일명: MapSaveDialog.vue
  설명: 지도와 영역 및 Around와 AES를 같은 버전으로 저장할 항목을 구성하는 저장창
  작성자: 이희원
  작성일자: 2026-11-18
-->
<script setup lang="ts">
import { userMessage } from '@/shared/lib/feedback.ts'
import FormField from '@/shared/ui/FormField.vue'
import AppDialog from '@/shared/ui/AppDialog.vue'
import ManualIntegrity from './ManualIntegrity.vue'
import { reactive, ref, watch } from 'vue'
import {
  DEFAULT_AES_VEHICLE,
  readAesVehicle,
  validateAesVehicle,
} from '@/features/map-editor/model/aes.ts'
import type { NativeSaveOptions } from '@/features/map-editor/model/useMapFiles.ts'
const props = defineProps<{
  busy: boolean
  message: string
  token?: string
  grid?: boolean
  version?: number
}>()
const open = defineModel<boolean>({ required: true })
const emit = defineEmits<{ save: [options: NativeSaveOptions] }>()
// 기존 저장 마법사에서 기본 선택하는 수동 저장 항목
const parts = reactive({ fmd: true, blk: true, pof: true, commands: true, portGroups: true })
const options = reactive<NativeSaveOptions>({
  includeAreas: true,
  includeAround: true,
  aroundRadius: 30000,
  includeAes: false,
  vehicle: { ...DEFAULT_AES_VEHICLE },
})
const loading = ref(false)
const error = ref('')
const vehicleName = ref('원본 MGS 기본 치수')
/** 원본 첫 번째 AGV의 형상과 외곽 검사 설정을 저장 구성에 적용하는 파일 열기 */
const loadVehicle = async (event: Event) => {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  if (!file) return
  try {
    if (file.size > 1024 * 1024) throw new Error('차량 설정 파일은 일 MB 이하여야 합니다.')
    options.vehicle = readAesVehicle(await file.text())
    vehicleName.value = file.name
    error.value = ''
  } catch (cause) {
    error.value = userMessage(cause, '저장 설정을 확인해 주세요.')
  } finally {
    input.value = ''
  }
}
/** 선택 항목의 수치를 검증하고 독립된 저장 스냅샷 구성을 전달하는 저장 요청 */
const save = () => {
  if (loading.value || props.busy) return
  try {
    const radius = Number(options.aroundRadius)
    const vehicle = { ...options.vehicle }
    for (const key of Object.keys(vehicle) as (keyof typeof vehicle)[])
      vehicle[key] = Number(vehicle[key])
    if (options.includeAround && (!Number.isSafeInteger(radius) || radius < 1 || radius > 1e8))
      throw new Error('주변 반경은 양의 정수 mm로 입력하세요.')
    if (options.includeAes) validateAesVehicle(vehicle)
    error.value = ''
    emit('save', {
      ...options,
      parts: { ...parts },
      operation: options.operation ? { ...options.operation } : undefined,
      aroundRadius: radius,
      vehicle,
    })
  } catch (cause) {
    error.value = userMessage(cause, '저장 설정을 확인해 주세요.')
  }
}

// 저장할 프로젝트의 운영 설정만 읽고 이전 프로젝트의 응답 무시
watch(
  () => [open.value, props.token] as const,
  async ([visible, token], _, onCleanup) => {
    let cancelled = false
    onCleanup(() => {
      cancelled = true
    })
    options.operation = undefined
    if (visible) {
      Object.assign(parts, {
        fmd: !props.grid,
        blk: !props.grid,
        pof: !props.grid,
        commands: true,
        portGroups: props.version !== 23,
      })
      options.includeAreas = true
      options.includeAround = !props.grid
      options.includeAes = false
    }
    loading.value = false
    error.value = ''
    if (!visible || !token || !window.desktop?.readMapOperation) return
    loading.value = true
    try {
      const operation = await window.desktop.readMapOperation(token)
      if (!cancelled) options.operation = operation
    } catch (cause) {
      if (!cancelled) error.value = userMessage(cause, '저장 설정을 확인해 주세요.')
    } finally {
      if (!cancelled) loading.value = false
    }
  },
)
</script>
<template>
  <AppDialog
    v-model="open"
    title="지도 저장"
    max-width="760"
    card-test-id="map-save-dialog"
    :close-disabled="busy"
    :apply-loading="busy || loading"
    apply-label="저장"
    @apply="save"
  >
    <p class="mb-3">JMAPX와 선택한 부가 데이터를 같은 새 버전으로 저장</p>
    <ManualIntegrity
      v-if="open && !busy"
      :token="token"
      @close="open = false"
    />
    <v-sheet
      v-if="options.operation"
      class="d-flex flex-wrap ga-4 mb-2"
    >
      <v-checkbox
        v-model="options.operation.use_order_shift"
        label="Order Shift"
        hide-details
        :disabled="busy"
      />
      <v-checkbox
        v-model="options.operation.agv_without_map"
        label="AGV Without Map"
        hide-details
        :disabled="busy"
      />
      <v-checkbox
        v-model="options.operation.use_scmd_group"
        label="SCMD Group 검사"
        hide-details
        :disabled="busy"
      />
    </v-sheet>
    <v-sheet
      v-if="options.operation"
      class="d-flex flex-wrap ga-3 mb-2"
    >
      <v-checkbox
        v-if="!grid"
        v-model="parts.fmd"
        label="Feature Map"
        hide-details
        :disabled="busy"
      />
      <v-checkbox
        v-if="!grid"
        v-model="parts.blk"
        label="Blocking"
        hide-details
        :disabled="busy"
      />
      <v-checkbox
        v-if="!grid"
        v-model="parts.pof"
        label="Preoccupation"
        hide-details
        :disabled="busy"
      />
      <v-checkbox
        v-model="parts.commands"
        label="SCMD Group"
        hide-details
        :disabled="busy"
      />
      <v-checkbox
        v-if="version !== 23"
        v-model="parts.portGroups"
        label="Port Group"
        hide-details
        :disabled="busy"
      />
    </v-sheet>
    <FormField
      label="Bay · Bay Group · Zone · Offset · Port Limit"
      v-slot="{ id: fieldId }"
    >
      <v-checkbox
        :id="fieldId"
        v-model="options.includeAreas"
        hide-details
        :disabled="busy"
      />
    </FormField>
    <FormField
      v-if="!grid"
      label="Around Data 생성"
      v-slot="{ id: fieldId }"
    >
      <v-checkbox
        :id="fieldId"
        v-model="options.includeAround"
        hide-details
        :disabled="busy"
      />
    </FormField>
    <FormField
      v-if="options.includeAround"
      label="주변 조회 반경 mm"
      class="mt-3"
      v-slot="{ id: fieldId }"
    >
      <v-text-field
        :id="fieldId"
        v-model="options.aroundRadius"
        type="number"
        :disabled="busy"
      />
    </FormField>
    <FormField
      v-if="!grid"
      label="AES Data 생성"
      v-slot="{ id: fieldId }"
    >
      <v-checkbox
        :id="fieldId"
        v-model="options.includeAes"
        hide-details
        :disabled="busy"
      />
    </FormField>
    <div
      v-if="options.includeAes"
      class="mt-4"
    >
      <label class="app-form-field mb-3">
        <span class="app-form-field-label">AGV_TYPE.INI · AGV_TYPE_01</span>
        <input
          class="d-block mt-2"
          type="file"
          accept=".ini"
          :disabled="busy"
          @change="loadVehicle"
        />
      </label>
      <p class="text-caption mb-3">{{ vehicleName }}</p>
      <div class="vehicle-fields">
        <FormField
          v-for="field in [
            { key: 'width', label: '차량 폭 mm' },
            { key: 'height', label: '차량 높이 mm' },
            { key: 'leftWidth', label: '왼쪽 중심 Offset mm' },
            { key: 'topHeight', label: '위쪽 중심 Offset mm' },
            { key: 'sampleLength', label: '외곽 표본 간격 mm' },
            { key: 'detectionDistance', label: '검출 여유 mm' },
            { key: 'searchRatio', label: '탐색 반경 배율' },
          ]"
          :key="field.key"
          :label="field.label"
          v-slot="{ id: fieldId }"
        >
          <v-text-field
            :id="fieldId"
            v-model="options.vehicle[field.key as keyof typeof options.vehicle]"
            type="number"
            :disabled="busy"
          />
        </FormField>
      </div>
    </div>
    <p
      v-if="error"
      class="text-error mt-3"
      role="alert"
    >
      {{ error }}
    </p>
    <p
      v-if="props.message"
      class="text-body-2 mt-3"
      role="status"
    >
      {{ props.message }}
    </p>
  </AppDialog>
</template>
<style scoped lang="scss">
.vehicle-fields {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(200px, 1fr));
  gap: 16px;
}
</style>
