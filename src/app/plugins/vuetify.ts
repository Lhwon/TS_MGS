/**
  ● 파일명: vuetify.ts
  ● 설명: 공통 컴포넌트 기본값과 프로젝트 색상을 정의하는 화면 테마 구성
  ● 작성자: 이희원
  ● 작성일자: 2026-11-18
 */
import { mgsIcons } from '@/shared/ui/mgsIcons.ts'
import { vuetifyColors } from '@/shared/theme/palette.ts'
import { createVuetify } from 'vuetify'
import {
  VApp,
  VBtn,
  VIcon,
  VSheet,
  VTextField,
  VDialog,
  VCard,
  VCardItem,
  VCardTitle,
  VCardText,
  VCardActions,
  VDivider,
  VSelect,
  VBtnToggle,
  VSpacer,
  VAlert,
  VAutocomplete,
  VCheckbox,
  VChip,
  VCol,
  VContainer,
  VDefaultsProvider,
  VFileInput,
  VImg,
  VList,
  VListItem,
  VListItemSubtitle,
  VListItemTitle,
  VPagination,
  VProgressCircular,
  VProgressLinear,
  VRow,
  VSlider,
  VTab,
  VTable,
  VTabs,
  VTextarea,
} from 'vuetify/components'
import { aliases } from 'vuetify/iconsets/mdi-svg'

/** 공통 스타일과 팔레트를 사용하는 Vuetify 기본 구성 정의 */
export const vuetify = createVuetify({
  icons: { aliases, sets: { mgs: mgsIcons } },
  components: {
    VApp,
    VBtn,
    VIcon,
    VSheet,
    VTextField,
    VDialog,
    VCard,
    VCardItem,
    VCardTitle,
    VCardText,
    VCardActions,
    VDivider,
    VSelect,
    VBtnToggle,
    VSpacer,
    VAlert,
    VAutocomplete,
    VCheckbox,
    VChip,
    VCol,
    VContainer,
    VDefaultsProvider,
    VFileInput,
    VImg,
    VList,
    VListItem,
    VListItemSubtitle,
    VListItemTitle,
    VPagination,
    VProgressCircular,
    VProgressLinear,
    VRow,
    VSlider,
    VTab,
    VTable,
    VTabs,
    VTextarea,
  },
  defaults: {
    VBtn: { variant: 'text', size: 'small', minWidth: 0 },
    VCheckbox: { color: 'primary' },
    VSelect: { variant: 'outlined', density: 'compact', hideDetails: true, color: 'primary' },
    VCard: { elevation: 0 },
    VTextField: { variant: 'outlined', density: 'compact', hideDetails: true, color: 'primary' },
  },
  theme: {
    defaultTheme: 'mgs',
    themes: {
      mgsDark: {
        dark: true,
        colors: vuetifyColors('dark'),
      },
      mgs: {
        dark: false,
        colors: vuetifyColors('light'),
      },
    },
  },
})
