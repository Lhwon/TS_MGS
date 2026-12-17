<!--
  파일명: SystemSettings.vue
  설명: 작업 문서와 독립적인 시스템 테마 및 언어 설정
  작성자: 이희원
  작성일자: 2026-12-16
-->
<script setup lang="ts">
import { ref, watch } from 'vue'
import { useLocale } from 'vuetify'
import { mdiWeatherNight, mdiWeatherSunny } from '@mdi/js'
import { useEditor } from '@/features/map-editor/model/editor.ts'
import { useStudioText, type StudioLanguage } from '@/shared/lib/studioLocale.ts'
import AppDialog from '@/shared/ui/AppDialog.vue'

// 적용 전까지 현재 작업 화면을 유지하기 위한 편집값 분리
const open = defineModel<boolean>({ required: true })
const editor = useEditor()
const { current } = useLocale()
const t = useStudioText()
const theme = ref(editor.colorMode)
const language = ref<StudioLanguage>('ko')

/** 변경한 환경설정만 공통 작업 화면에 적용 */
const apply = () => {
  if (theme.value !== editor.colorMode) editor.toggleColorMode()
  current.value = language.value
  open.value = false
}

// 빠른 테마 전환 및 취소 이후에도 실제 적용값으로 초기화
watch(open, (visible) => {
  if (!visible) return
  theme.value = editor.colorMode
  language.value = current.value === 'en' ? 'en' : 'ko'
})
</script>

<template>
  <AppDialog
    v-model="open"
    :title="t('settings')"
    :max-width="400"
    card-test-id="system-settings"
    apply-test-id="system-settings-apply"
    cancel-test-id="system-settings-cancel"
    :apply-disabled="theme === editor.colorMode && language === current"
    @apply="apply"
  >
    <div class="d-flex flex-column ga-4">
      <div class="d-flex align-center justify-space-between">
        <span class="font-weight-medium">{{ t('theme') }}</span>
        <v-btn-toggle
          v-model="theme"
          mandatory
          color="primary"
          variant="tonal"
          density="compact"
          :aria-label="t('theme')"
        >
          <v-btn
            value="light"
            width="86"
            :aria-pressed="theme === 'light'"
            :prepend-icon="mdiWeatherSunny"
            data-testid="theme-light"
          >
            {{ t('light') }}
          </v-btn>
          <v-btn
            value="dark"
            width="86"
            :aria-pressed="theme === 'dark'"
            :prepend-icon="mdiWeatherNight"
            data-testid="theme-dark"
          >
            {{ t('dark') }}
          </v-btn>
        </v-btn-toggle>
      </div>
      <div class="d-flex align-center justify-space-between">
        <span class="font-weight-medium">{{ t('language') }}</span>
        <v-btn-toggle
          v-model="language"
          mandatory
          color="primary"
          variant="tonal"
          density="compact"
          :aria-label="t('language')"
        >
          <v-btn
            value="ko"
            width="86"
            :aria-pressed="language === 'ko'"
            lang="ko"
            data-testid="language-ko"
          >
            한국어
          </v-btn>
          <v-btn
            value="en"
            width="86"
            :aria-pressed="language === 'en'"
            lang="en"
            data-testid="language-en"
          >
            English
          </v-btn>
        </v-btn-toggle>
      </div>
    </div>
  </AppDialog>
</template>
