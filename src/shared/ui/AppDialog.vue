<!--
  파일명: AppDialog.vue
  설명: 팝업 제목, 콘텐츠 및 취소·적용 버튼을 제공하는 공통 대화상자
  작성자: 이희원
  작성일자: 2026-12-04
-->
<script setup lang="ts">
import { computed, useId, type Component } from 'vue'
import { VDefaultsProvider } from 'vuetify/components'
import { useStudioText } from '@/shared/lib/studioLocale.ts'

interface AppDialogProps {
  // 팝업 제목 및 버튼 표시 문구
  title: string
  blocking?: boolean
  titleIcon?: string
  danger?: boolean
  errorIcon?: boolean
  hideCancel?: boolean
  attach?: boolean | string | HTMLElement
  closeLabel?: string
  cancelLabel?: string
  applyLabel?: string
  applyIcon?: string

  // 버튼 표시 여부 및 실행 상태
  closeDisabled?: boolean
  applyDisabled?: boolean
  applyLoading?: boolean
  showApply?: boolean
  showFooter?: boolean

  // 적용 버튼과 연결할 외부 폼 식별자
  applyForm?: string

  // 자동화 테스트용 요소 식별자
  applyTestId?: string
  cancelTestId?: string
  cardTestId?: string

  // 동적 콘텐츠 컴포넌트 설정
  bodyComponent?: Component
  bodyProps?: Record<string, unknown>
}

// 외부 속성을 내부 v-dialog에 명시적으로 전달
defineOptions({
  inheritAttrs: false,
})

// 부모 컴포넌트와 공유하는 팝업 표시 상태
const open = defineModel<boolean>({ required: true })

const props = withDefaults(defineProps<AppDialogProps>(), {
  showApply: true,
  showFooter: true,
})

const emit = defineEmits<{
  apply: []
}>()

// 팝업 제목과 대화상자의 접근성 연결
const titleId = useId()
const t = useStudioText()

// 별도 문서에 열린 팝업의 선택 목록과 툴팁도 같은 창으로 전달
const popupDefaults = computed(() => {
  const attach = props.attach
  if (!attach || typeof attach !== 'object') return
  const menu = { attach, transition: false }
  return {
    VMenu: menu,
    VTooltip: menu,
    VSelect: { menuProps: menu },
    VAutocomplete: { menuProps: menu },
  }
})

/**
 * 닫기 및 취소 버튼과 Escape 입력에 대한 공통 종료 처리
 * 닫기가 제한된 상태에서는 팝업 유지
 */
const close = () => {
  if (props.closeDisabled) return

  open.value = false
}

/**
 * 외부 폼이 연결되지 않은 경우 부모 컴포넌트에 적용 이벤트 전달
 * 외부 폼이 연결된 경우 기본 submit 동작 유지
 */
const apply = () => {
  if (props.applyForm) return

  emit('apply')
}
</script>

<template>
  <v-dialog
    v-bind="$attrs"
    :model-value="open"
    :attach="attach"
    :aria-labelledby="titleId"
    :scrim="!!blocking"
    persistent
    no-click-animation
    scrollable
    @keydown.esc.stop.prevent="close"
  >
    <VDefaultsProvider :defaults="popupDefaults">
      <v-card
        class="app-dialog pa-0"
        :data-testid="cardTestId"
      >
        <!-- 팝업 제목 및 닫기 버튼 -->
        <v-card-item class="popup-drag-handle px-4 py-2">
          <template
            v-if="titleIcon"
            #prepend
          >
            <v-icon
              :icon="titleIcon"
              :color="danger || errorIcon ? 'error' : 'primary'"
              size="20"
            />
          </template>
          <v-card-title
            :id="titleId"
            :title="title"
            class="app-dialog-title font-weight-bold"
          >
            {{ title }}
          </v-card-title>

          <template #append>
            <slot name="title-actions" />
            <v-btn
              v-if="!blocking || !closeDisabled"
              type="button"
              icon="mgs:close"
              variant="text"
              class="studio-icon"
              :ripple="false"
              :title="closeLabel ?? t('close')"
              :aria-label="closeLabel ?? t('close')"
              :disabled="closeDisabled"
              @click="close"
            />
          </template>
        </v-card-item>

        <v-divider />

        <!-- 동적 컴포넌트 또는 기본 슬롯 콘텐츠 -->
        <v-card-text class="pa-4">
          <component
            :is="bodyComponent"
            v-if="bodyComponent"
            v-bind="bodyProps"
          />

          <slot v-else />
        </v-card-text>

        <v-divider v-if="showFooter" />

        <!-- 공통 하단 버튼 및 추가 사용자 정의 액션 -->
        <v-card-actions
          v-if="showFooter"
          class="flex-shrink-0 flex-wrap justify-end ga-2 px-4 py-3"
        >
          <v-spacer />

          <slot name="actions" />

          <v-btn
            type="button"
            variant="text"
            v-if="!hideCancel"
            :text="cancelLabel ?? t('cancel')"
            min-width="72"
            :disabled="closeDisabled"
            :data-testid="cancelTestId"
            @click="close"
          />

          <slot name="secondary" />
          <v-btn
            v-if="showApply"
            :type="applyForm ? 'submit' : 'button'"
            :form="applyForm"
            :text="applyLabel ?? t('apply')"
            :prepend-icon="applyIcon"
            min-width="72"
            :disabled="applyDisabled || applyLoading"
            :loading="applyLoading"
            :data-testid="applyTestId"
            :color="danger ? 'error' : 'primary'"
            variant="flat"
            @click="apply"
          />
        </v-card-actions>
      </v-card>
    </VDefaultsProvider>
  </v-dialog>
</template>

<style scoped lang="scss">
.app-dialog.v-card {
  border: 1px solid var(--border);
  border-radius: var(--dialog-radius);
  box-shadow: var(--shadow);
}

.app-dialog-title {
  font-size: var(--dialog-title);
  letter-spacing: normal;
  white-space: normal;
  overflow-wrap: anywhere;
  line-height: 1.4;
}
</style>
