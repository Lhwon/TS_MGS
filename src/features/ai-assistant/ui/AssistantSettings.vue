<!--
  파일명: AssistantSettings.vue
  설명: Ollama 서버와 AI 모델 및 Blender 설정을 조합하는 공통 팝업
  작성자: 이희원
  작성일자: 2026-12-07
-->
<script setup lang="ts">
import { userMessage } from '@/shared/lib/feedback.ts'
import { computed, onMounted, onScopeDispose, ref, watch } from 'vue'
import { mdiBlenderSoftware, mdiLanConnect, mdiRefresh, mdiServerNetworkOutline } from '@mdi/js'
import AppDialog from '@/shared/ui/AppDialog.vue'
import AssistantModelPicker from '@/features/ai-assistant/ui/AssistantModelPicker.vue'
import BlenderSettings from '@/features/ai-assistant/ui/BlenderSettings.vue'
import OllamaAddressField from '@/features/ai-assistant/ui/OllamaAddressField.vue'
import type { AssistantModel, AssistantStatus } from '@/features/ai-assistant/model/transport.ts'

// 설정 팝업 표시 상태
const open = defineModel<boolean>({ required: true })

// 설치 모델 목록 및 조회 상태
const props = defineProps<{
  models: AssistantModel[]
  selected: string
  loading: boolean
  modelError: string
}>()

// 모델 선택 및 서버 설정 적용 결과 전달
const emit = defineEmits<{
  select: [name: string]
  serverApplied: [status: AssistantStatus]
  refresh: []
}>()

// 데스크톱 연동 기능
const desktop = window.desktop

// 좌측 설정 메뉴 구성
const sections = [
  { id: 'ollama', label: 'Ollama', icon: mdiServerNetworkOutline },
  { id: 'blender', label: 'Blender', icon: mdiBlenderSoftware },
] as const

// 현재 선택된 설정 메뉴
const activeSection = ref<(typeof sections)[number]['id']>('ollama')

// 적용 전 모델 선택 초안
const draftModel = ref(props.selected)

// 현재 저장된 서버 주소
const serverAddress = ref('')

// 환경 기본 서버 주소
const defaultAddress = ref('')

// 사용자가 편집 중인 서버 주소
const draftAddress = ref('')
const addressFormKey = ref(0)

// 저장된 주소 조회와 적용 진행 상태
const serverBusy = ref(false)

// 모델 목록 조회 결과 및 이전 주소 요청의 응답 반영을 막는 조회 번호
const previewStatus = ref<AssistantStatus>()
const previewBusy = ref(false)
let previewRevision = 0
let previewTimer: ReturnType<typeof setTimeout> | undefined

// 연결 확인 및 적용 오류 정보
const serverError = ref('')

// 주소 편집 중에는 현재 서버의 모델을 선택 대상에서 제외
const addressChanged = computed(
  () => !!desktop?.ollamaApply && draftAddress.value !== serverAddress.value,
)
const pickerModels = computed(() =>
  addressChanged.value ? (previewStatus.value?.models ?? []) : props.models,
)
const pickerLoading = computed(
  () => serverBusy.value || previewBusy.value || (!addressChanged.value && props.loading),
)
const pickerError = computed(
  () => serverError.value || (addressChanged.value ? '' : props.modelError),
)
const showModelPicker = computed(
  () => !desktop?.ollamaSettings || !!draftAddress.value || serverBusy.value || !!serverError.value,
)

// 표시된 최신 서버에서 선택한 모델이 존재할 때 적용 가능
const canApply = computed(
  () =>
    !pickerLoading.value &&
    !serverError.value &&
    pickerModels.value.some(({ name }) => name === draftModel.value),
)

/**
 * 주소로부터 설치 모델을 조회하고 같은 입력에 대한 응답만 반영
 * @param address 유효성 검사를 통과한 Ollama 주소
 */
const previewModels = async (address: string) => {
  if (!desktop?.ollamaTest) return
  clearTimeout(previewTimer)
  const revision = ++previewRevision
  previewBusy.value = true
  serverError.value = ''

  try {
    const status = await desktop.ollamaTest(address)
    if (previewRevision === revision) previewStatus.value = status
  } catch (cause) {
    if (previewRevision === revision) {
      previewStatus.value = undefined
      serverError.value = userMessage(cause, '서버에 연결할 수 없습니다. 주소를 확인해 주세요.')
    }
  } finally {
    if (previewRevision === revision) previewBusy.value = false
  }
}

/** 입력 주소의 연결 확인 또는 저장된 주소의 기존 연결 갱신 */
const checkConnection = () => {
  if (addressChanged.value) {
    void previewModels(draftAddress.value)
  } else {
    serverError.value = ''
    emit('refresh')
  }
}

/** 저장된 서버 주소와 환경 기본값 조회 */
const loadSettings = async () => {
  serverBusy.value = true
  try {
    const settings = await desktop?.ollamaSettings?.()
    if (!settings) return
    serverAddress.value = URL.parse(settings.address)?.origin ?? settings.address
    defaultAddress.value = settings.defaultAddress
    resetAddress(serverAddress.value)
  } catch (cause) {
    serverError.value = userMessage(cause, '저장된 Ollama 주소를 불러올 수 없습니다.')
  } finally {
    serverBusy.value = false
  }
}

/** 연결 주소와 선택 모델을 적용하고 설정 팝업 닫기 */
const apply = async () => {
  if (!canApply.value) return
  const model = draftModel.value

  if (addressChanged.value && desktop?.ollamaApply) {
    serverBusy.value = true
    try {
      const saved = await desktop.ollamaApply(draftAddress.value, model)
      emit('serverApplied', saved.status)
    } catch (cause) {
      previewStatus.value = undefined
      serverError.value = userMessage(cause, '서버 주소와 모델을 적용할 수 없습니다.')
      return
    } finally {
      serverBusy.value = false
    }
  }

  emit('select', model)
  open.value = false
}

/**
 * 분리된 주소 입력칸을 저장 주소 또는 환경 기본값으로 초기화
 * @param address 입력칸에 불러올 전체 서버 주소
 */
const resetAddress = (address: string) => {
  draftAddress.value = URL.parse(address)?.origin ?? ''
  addressFormKey.value++
}

// 연속 입력이 끝나면 검증된 주소의 모델만 조회
watch(
  draftAddress,
  (address) => {
    clearTimeout(previewTimer)
    previewRevision++
    previewStatus.value = undefined
    previewBusy.value = false
    serverError.value = ''
    draftModel.value = addressChanged.value ? '' : props.selected
    if (addressChanged.value && address && desktop?.ollamaTest) {
      previewBusy.value = true
      previewTimer = setTimeout(() => void previewModels(address), 350)
    }
  },
  { flush: 'sync' },
)

// 외부 모델 선택 변경에 따른 편집 초안 동기화
watch(
  () => props.selected,
  (selected) => {
    if (!addressChanged.value) draftModel.value = selected
  },
)

// 컴포넌트 초기화 시 데스크톱 서버 설정 조회
onMounted(() => {
  if (desktop?.ollamaSettings) void loadSettings()
})

onScopeDispose(() => {
  clearTimeout(previewTimer)
  previewRevision++
})
</script>

<template>
  <AppDialog
    v-model="open"
    title="AI 에이전트 설정"
    max-width="810"
    card-test-id="ai-settings-dialog"
    :close-disabled="serverBusy"
    :show-apply="activeSection === 'ollama'"
    :apply-disabled="!canApply"
    apply-test-id="ai-settings-apply"
    @apply="apply"
  >
    <v-row no-gutters>
      <v-col
        cols="12"
        sm="3"
        class="pe-sm-3 mb-3 mb-sm-0"
      >
        <v-list
          tag="nav"
          aria-label="AI 설정 항목"
          density="compact"
          bg-color="transparent"
          class="pa-0"
          nav
        >
          <v-list-item
            v-for="section in sections"
            :key="section.id"
            slim
            :active="activeSection === section.id"
            :disabled="serverBusy"
            :aria-pressed="activeSection === section.id"
            :color="activeSection === section.id ? 'primary' : undefined"
            :variant="activeSection === section.id ? 'tonal' : 'text'"
            rounded="lg"
            role="button"
            @click="activeSection = section.id"
          >
            <template #prepend>
              <v-icon
                :icon="[section.icon]"
                size="18"
              />
            </template>
            <v-list-item-title>{{ section.label }}</v-list-item-title>
          </v-list-item>
        </v-list>
      </v-col>

      <v-col
        cols="12"
        sm="9"
        class="ps-sm-3"
      >
        <div v-show="activeSection === 'ollama'">
          <v-card
            v-if="desktop?.ollamaSettings"
            variant="outlined"
            class="mb-4"
          >
            <v-card-title class="text-body-2 font-weight-bold">Ollama 서버</v-card-title>
            <v-card-text>
              <OllamaAddressField
                :key="addressFormKey"
                :initial-address="draftAddress"
                :disabled="serverBusy"
                @address="draftAddress = $event"
              />
              <div class="mt-3 text-caption text-break">
                현재 적용 주소 {{ serverAddress || '—' }}
              </div>
            </v-card-text>
            <v-card-actions class="justify-end flex-wrap">
              <v-btn
                :prepend-icon="[mdiRefresh]"
                text="환경 기본 주소"
                size="small"
                variant="text"
                :disabled="serverBusy || !defaultAddress"
                @click="resetAddress(defaultAddress)"
              />
              <v-btn
                :prepend-icon="[mdiLanConnect]"
                text="연결 확인"
                size="small"
                variant="tonal"
                color="primary"
                :disabled="serverBusy || !draftAddress || !desktop?.ollamaTest"
                @click="checkConnection"
              />
            </v-card-actions>
          </v-card>

          <div class="d-flex align-center ga-2 mb-2">
            <h3 class="text-body-2 font-weight-bold">AI 모델</h3>
            <span
              v-if="showModelPicker && !pickerLoading && (!pickerError || pickerModels.length)"
              class="text-caption text-medium-emphasis"
            >
              {{ pickerModels.length }}개 설치됨
            </span>
          </div>
          <AssistantModelPicker
            v-if="showModelPicker"
            :key="draftAddress"
            v-model="draftModel"
            :models="pickerModels"
            :loading="pickerLoading"
            :error="pickerError"
            :pending-server="addressChanged"
          />
        </div>

        <template v-if="activeSection === 'blender'">
          <BlenderSettings v-if="desktop?.blenderStatus" />
          <v-alert
            v-else
            type="info"
            variant="tonal"
            density="compact"
            text="Blender 연동은 TS_MGS 데스크톱에서 사용할 수 있습니다."
            class="text-caption"
          />
        </template>
      </v-col>
    </v-row>
  </AppDialog>
</template>
