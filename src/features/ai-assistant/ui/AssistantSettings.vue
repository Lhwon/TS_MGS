<!--
  파일명: AssistantSettings.vue
  설명: Ollama 서버와 AI 모델 설정을 조합하는 공통 팝업
  작성자: Codex
  작성일자: 2026-12-07
-->
<script setup lang="ts">
import { computed, onMounted, ref, useId, watch } from 'vue'
import { mdiCubeOutline, mdiServerNetworkOutline } from '@mdi/js'
import AppDialog from '@/shared/ui/AppDialog.vue'
import FormField from '@/shared/ui/FormField.vue'
import AssistantModelPicker from '@/features/ai-assistant/ui/AssistantModelPicker.vue'
import type { AssistantModel, AssistantStatus } from '@/features/ai-assistant/model/transport.ts'

// 설정 팝업의 표시 상태와 적용된 모델 정보
const open = defineModel<boolean>({ required: true })
const props = defineProps<{
  models: AssistantModel[]
  selected: string
  loading: boolean
  modelError: string
}>()
const emit = defineEmits<{
  select: [name: string]
  serverApplied: [status: AssistantStatus]
}>()

// 데스크톱 연결 기능에 따라 표시할 설정 항목
const desktop = window.desktop
const sections = [
  { id: 'ollama', label: 'Ollama 서버', icon: mdiServerNetworkOutline },
  { id: 'models', label: 'AI 모델', icon: mdiCubeOutline },
] as const
const activeSection = ref<(typeof sections)[number]['id']>(
  desktop?.ollamaSettings ? 'ollama' : 'models',
)
const draftModel = ref(props.selected)

// 저장한 주소, 환경 기본 주소 및 편집 중인 주소
const addressInputId = useId()
const serverAddress = ref('')
const defaultAddress = ref('')
const draftAddress = ref('')
const serverBusy = ref(false)
const serverNotice = ref<{ text: string; error: boolean }>()
const canApply = computed(() => {
  if (props.loading || serverBusy.value) return false
  if (activeSection.value === 'models')
    return !props.modelError && props.models.some(({ name }) => name === draftModel.value)
  return (
    !!desktop?.ollamaApply &&
    !!draftAddress.value.trim() &&
    draftAddress.value.trim() !== serverAddress.value
  )
})

/**
 * 현재 주소 조회 및 사용자가 입력한 주소의 연결 확인 또는 적용
 * @param action 주소 조회, 연결 확인 또는 적용 구분
 */
const updateServer = async (action: 'load' | 'test' | 'apply') => {
  if (serverBusy.value) return
  serverBusy.value = true
  serverNotice.value = undefined

  try {
    if (action === 'load') {
      const settings = await desktop?.ollamaSettings?.()
      if (settings) {
        serverAddress.value = settings.address
        draftAddress.value = settings.address
        defaultAddress.value = settings.defaultAddress
      }
    } else if (action === 'test') {
      const status = await desktop?.ollamaTest?.(draftAddress.value.trim())
      if (status)
        serverNotice.value = {
          text: `연결 확인 완료 · 설치 모델 ${status.models.length}개`,
          error: false,
        }
    } else {
      const saved = await desktop?.ollamaApply?.(draftAddress.value.trim())
      if (!saved) return
      serverAddress.value = saved.address
      draftAddress.value = saved.address
      serverNotice.value = {
        text: `서버 주소 적용 완료 · 설치 모델 ${saved.status.models.length}개`,
        error: false,
      }
      emit('serverApplied', saved.status)
    }
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : String(cause)
    serverNotice.value = {
      text: message.replace(/^Error invoking remote method '[^']+':\s*(?:Error:\s*)?/, ''),
      error: true,
    }
  } finally {
    serverBusy.value = false
  }
}

/** 현재 항목의 주소 또는 모델 선택을 적용 */
const apply = () => {
  if (!canApply.value) return
  if (activeSection.value === 'ollama') {
    void updateServer('apply')
    return
  }

  emit('select', draftModel.value)
  open.value = false
}

/** 환경 기본 주소를 편집 필드에 입력하고 이전 확인 결과 해제 */
const useDefaultAddress = () => {
  draftAddress.value = defaultAddress.value
  serverNotice.value = undefined
}

// 모델 목록 조회 또는 서버 변경 시 적용 모델과 선택 초안 동기화
watch(
  () => props.selected,
  (selected) => {
    draftModel.value = selected
  },
)
onMounted(() => {
  if (desktop?.ollamaSettings) void updateServer('load')
})
</script>

<template>
  <AppDialog
    v-model="open"
    title="AI 에이전트 설정"
    max-width="810"
    card-test-id="ai-settings-dialog"
    :close-disabled="serverBusy"
    :show-apply="
      activeSection === 'models' || (activeSection === 'ollama' && !!desktop?.ollamaApply)
    "
    :apply-disabled="!canApply"
    apply-test-id="ai-settings-apply"
    @apply="apply"
  >
    <div class="settings-layout d-flex">
      <nav
        class="settings-sections d-flex flex-column ga-1 flex-shrink-0 border-e pe-2"
        aria-label="AI 설정 항목"
      >
        <v-btn
          v-for="section in sections"
          :key="section.id"
          class="justify-start"
          :text="section.label"
          :prepend-icon="[section.icon]"
          :active="activeSection === section.id"
          :aria-pressed="activeSection === section.id"
          :variant="activeSection === section.id ? 'tonal' : 'text'"
          :color="activeSection === section.id ? 'primary' : undefined"
          :disabled="serverBusy"
          @click="activeSection = section.id"
        />
      </nav>
      <section class="settings-content flex-grow-1 ps-3 pe-1 py-1">
        <template v-if="activeSection === 'ollama'">
          <div
            v-if="desktop?.ollamaSettings"
            class="d-flex flex-column ga-3"
          >
            <FormField
              :input-id="addressInputId"
              label="서버 주소"
            >
              <v-text-field
                :id="addressInputId"
                v-model="draftAddress"
                placeholder="http://192.168.1.50:11434"
                inputmode="url"
                autocomplete="off"
                spellcheck="false"
                :disabled="serverBusy"
                data-testid="ai-ollama-address"
                @update:model-value="serverNotice = undefined"
              />
            </FormField>
            <div class="d-flex flex-wrap justify-end ga-2">
              <v-btn
                text="환경 기본 주소"
                :disabled="serverBusy || !defaultAddress || draftAddress === defaultAddress"
                @click="useDefaultAddress"
              />
              <v-btn
                text="연결 확인"
                variant="tonal"
                :disabled="serverBusy || !draftAddress.trim()"
                @click="updateServer('test')"
              />
            </div>
            <v-progress-linear
              v-if="serverBusy"
              indeterminate
              color="primary"
            />
            <div
              v-if="serverNotice"
              class="text-body-2"
              :class="serverNotice.error ? 'text-error' : 'text-success'"
              role="status"
            >
              {{ serverNotice.text }}
            </div>
          </div>
          <div
            v-else
            class="text-body-2"
          >
            서버 주소 설정은 TS_MGS 데스크톱에서 사용할 수 있습니다.
          </div>
        </template>
        <AssistantModelPicker
          v-else-if="activeSection === 'models'"
          v-model="draftModel"
          :models="models"
          :loading="loading"
          :error="modelError"
        />
      </section>
    </div>
  </AppDialog>
</template>

<style scoped>
.settings-layout {
  min-height: 270px;
}

.settings-sections {
  width: clamp(125px, 25%, 172px);
}

.settings-content {
  min-width: 0;
}
</style>
