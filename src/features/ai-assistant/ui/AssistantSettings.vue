<!--
  파일명: AssistantSettings.vue
  설명: Ollama 서버와 AI 모델 및 Blender 설정을 조합하는 공통 팝업
  작성자: 이희원
  작성일자: 2026-12-07
-->
<script setup lang="ts">
import { computed, onMounted, ref, useId, watch } from 'vue'
import {
  mdiBlenderSoftware,
  mdiCubeOutline,
  mdiLanConnect,
  mdiRefresh,
  mdiServerNetworkOutline,
} from '@mdi/js'
import AppDialog from '@/shared/ui/AppDialog.vue'
import FormField from '@/shared/ui/FormField.vue'
import AssistantModelPicker from '@/features/ai-assistant/ui/AssistantModelPicker.vue'
import BlenderSettings from '@/features/ai-assistant/ui/BlenderSettings.vue'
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
}>()

// 데스크톱 연동 기능
const desktop = window.desktop

// 좌측 설정 메뉴 구성
const sections = [
  { id: 'ollama', label: 'Ollama 서버', icon: mdiServerNetworkOutline },
  { id: 'models', label: 'AI 모델', icon: mdiCubeOutline },
  { id: 'blender', label: 'Blender', icon: mdiBlenderSoftware },
] as const

// 현재 선택된 설정 메뉴
const activeSection = ref<(typeof sections)[number]['id']>(
  desktop?.ollamaSettings ? 'ollama' : 'models',
)

// 적용 전 모델 선택 초안
const draftModel = ref(props.selected)

// 현재 저장된 서버 주소
const serverAddress = ref('')

// 환경 기본 서버 주소
const defaultAddress = ref('')

// 사용자가 편집 중인 서버 주소
const draftAddress = ref('')
const addressInputId = useId()

// 서버 설정 조회 및 연결 확인과 적용 진행 여부
const serverBusy = ref(false)

// 서버 설정 처리 결과 및 오류 정보
const serverNotice = ref<{ text: string; error: boolean }>()

// 현재 메뉴의 공통 적용 버튼 표시 여부
const showApply = computed(
  () =>
    activeSection.value === 'models' ||
    (activeSection.value === 'ollama' && !!desktop?.ollamaApply),
)

// 현재 메뉴의 입력값 및 처리 상태에 따른 적용 가능 여부
const canApply = computed(() => {
  if (props.loading || serverBusy.value) return false

  if (activeSection.value === 'models') {
    return !props.modelError && props.models.some(({ name }) => name === draftModel.value)
  }

  if (activeSection.value === 'ollama') {
    return (
      !!desktop?.ollamaApply &&
      !!draftAddress.value.trim() &&
      draftAddress.value.trim() !== serverAddress.value
    )
  }

  return false
})

/**
 * Ollama 서버 주소 조회 및 연결 확인 또는 설정 적용
 *
 * @param action 서버 설정 처리 유형
 */
const updateServer = async (action: 'load' | 'test' | 'apply') => {
  // 중복 서버 요청 방지 및 이전 처리 결과 초기화
  if (serverBusy.value) return

  serverBusy.value = true
  serverNotice.value = undefined

  try {
    if (action === 'load') {
      // 저장된 서버 주소와 환경 기본 주소 조회
      const settings = await desktop?.ollamaSettings?.()

      if (settings) {
        serverAddress.value = settings.address
        draftAddress.value = settings.address
        defaultAddress.value = settings.defaultAddress
      }
    } else if (action === 'test') {
      // 편집 중인 서버 주소의 연결 가능 여부 확인
      const status = await desktop?.ollamaTest?.(draftAddress.value.trim())

      if (status) {
        serverNotice.value = {
          text: `연결 확인 완료 · 설치 모델 ${status.models.length}개`,
          error: false,
        }
      }
    } else {
      // 변경된 서버 주소 저장 및 연결 상태 갱신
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
    // Electron IPC 오류의 내부 접두사 제거 및 사용자 안내
    const message = cause instanceof Error ? cause.message : String(cause)

    serverNotice.value = {
      text: message.replace(/^Error invoking remote method '[^']+':\s*(?:Error:\s*)?/, ''),
      error: true,
    }
  } finally {
    // 서버 요청 종료에 따른 진행 상태 해제
    serverBusy.value = false
  }
}

/**
 * 현재 설정 메뉴의 입력값 적용
 */
const apply = () => {
  if (!canApply.value) return

  if (activeSection.value === 'ollama') {
    void updateServer('apply')
    return
  }

  if (activeSection.value === 'models') {
    emit('select', draftModel.value)
    open.value = false
  }
}

/**
 * 환경 기본 주소 복원 및 이전 연결 확인 결과 초기화
 */
const useDefaultAddress = () => {
  draftAddress.value = defaultAddress.value
  serverNotice.value = undefined
}

// 외부 모델 선택 변경에 따른 편집 초안 동기화
watch(
  () => props.selected,
  (selected) => {
    draftModel.value = selected
  },
)

// 컴포넌트 초기화 시 데스크톱 서버 설정 조회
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
    :show-apply="showApply"
    :apply-disabled="!canApply"
    apply-test-id="ai-settings-apply"
    @apply="apply"
  >
    <v-container
      fluid
      class="pa-0"
    >
      <v-row
        no-gutters
        align="stretch"
      >
        <!-- 좌측 설정 메뉴 -->
        <v-col
          cols="3"
          class="border-e pe-2"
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
              :active="activeSection === section.id"
              :disabled="serverBusy"
              :aria-pressed="activeSection === section.id"
              :color="activeSection === section.id ? 'primary' : undefined"
              :variant="activeSection === section.id ? 'tonal' : 'text'"
              rounded="lg"
              class="mb-1"
              role="button"
              @click="activeSection = section.id"
            >
              <template #prepend>
                <v-icon
                  :icon="[section.icon]"
                  size="18"
                />
              </template>

              <v-list-item-title class="text-caption font-weight-medium">
                {{ section.label }}
              </v-list-item-title>
            </v-list-item>
          </v-list>
        </v-col>

        <!-- 우측 설정 콘텐츠 -->
        <v-col
          cols="9"
          class="ps-3"
        >
          <v-sheet
            min-height="270"
            color="transparent"
          >
            <!-- Ollama 서버 연결 설정 -->
            <template v-if="activeSection === 'ollama'">
              <v-card
                v-if="desktop?.ollamaSettings"
                variant="outlined"
                rounded="lg"
              >
                <v-card-title class="text-caption font-weight-bold pa-3">
                  서버 연결 설정
                </v-card-title>

                <v-divider />

                <v-card-text class="pa-3">
                  <v-row
                    density="compact"
                    align="center"
                  >
                    <v-col cols="12">
                      <FormField
                        label="서버 주소"
                        :label-width="88"
                        :input-id="addressInputId"
                      >
                        <v-text-field
                          :id="addressInputId"
                          v-model="draftAddress"
                          variant="outlined"
                          density="compact"
                          hide-details
                          placeholder="http://192.168.1.50:11434"
                          inputmode="url"
                          autocomplete="off"
                          spellcheck="false"
                          :disabled="serverBusy"
                          data-testid="ai-ollama-address"
                          @update:model-value="serverNotice = undefined"
                        />
                      </FormField>
                    </v-col>

                    <v-col cols="12">
                      <v-sheet
                        color="transparent"
                        class="d-flex align-center ga-2"
                      >
                        <v-sheet
                          width="88"
                          color="transparent"
                          class="flex-shrink-0 text-caption text-medium-emphasis"
                        >
                          현재 적용 주소
                        </v-sheet>

                        <v-sheet
                          color="transparent"
                          class="text-caption text-break"
                        >
                          {{ serverAddress || '—' }}
                        </v-sheet>
                      </v-sheet>
                    </v-col>

                    <v-col cols="12">
                      <v-sheet
                        color="transparent"
                        class="d-flex align-center ga-2"
                      >
                        <v-sheet
                          width="88"
                          color="transparent"
                          class="flex-shrink-0 text-caption text-medium-emphasis"
                        >
                          환경 기본 주소
                        </v-sheet>

                        <v-sheet
                          color="transparent"
                          class="text-caption text-break"
                        >
                          {{ defaultAddress || '—' }}
                        </v-sheet>
                      </v-sheet>
                    </v-col>
                  </v-row>

                  <v-progress-linear
                    v-if="serverBusy"
                    indeterminate
                    color="primary"
                    class="mt-3"
                  />

                  <v-alert
                    v-if="serverNotice"
                    :type="serverNotice.error ? 'error' : 'success'"
                    :text="serverNotice.text"
                    variant="tonal"
                    density="compact"
                    class="mt-3 text-caption"
                    :role="serverNotice.error ? 'alert' : 'status'"
                  />
                </v-card-text>

                <v-divider />

                <v-card-actions class="justify-end flex-wrap ga-1 px-3 py-2">
                  <v-btn
                    :prepend-icon="[mdiRefresh]"
                    text="환경 기본 주소"
                    size="small"
                    variant="text"
                    class="text-none"
                    :disabled="serverBusy || !defaultAddress || draftAddress === defaultAddress"
                    @click="useDefaultAddress"
                  />

                  <v-btn
                    :prepend-icon="[mdiLanConnect]"
                    text="연결 확인"
                    size="small"
                    color="primary"
                    variant="tonal"
                    class="text-none"
                    :disabled="serverBusy || !draftAddress.trim() || !desktop?.ollamaTest"
                    @click="updateServer('test')"
                  />
                </v-card-actions>
              </v-card>

              <v-alert
                v-else
                type="info"
                variant="tonal"
                density="compact"
                text="서버 주소 설정은 TS_MGS 데스크톱에서 사용할 수 있습니다."
                class="text-caption"
              />
            </template>

            <!-- 설치 모델 목록 및 선택 -->
            <AssistantModelPicker
              v-else-if="activeSection === 'models'"
              v-model="draftModel"
              :models="models"
              :loading="loading"
              :error="modelError"
            />

            <!-- Blender 연동 설정 -->
            <BlenderSettings v-else-if="desktop?.blenderStatus" />

            <v-alert
              v-else
              type="info"
              variant="tonal"
              density="compact"
              text="Blender 연동은 TS_MGS 데스크톱에서 사용할 수 있습니다."
              class="text-caption"
            />
          </v-sheet>
        </v-col>
      </v-row>
    </v-container>
  </AppDialog>
</template>
