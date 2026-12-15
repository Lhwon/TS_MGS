/**
 * 파일명: mountStudio.ts
 * 설명: 지도 편집기 모듈과 로컬 글꼴 로드 및 첫 화면 구성
 * 작성자: 이희원
 * 작성일자: 2026-12-14
 */
import 'vuetify/styles'
import { createApp, nextTick } from 'vue'
import { createPinia } from 'pinia'
import App from './App.vue'
import { vuetify } from './plugins/vuetify.ts'

/** 로컬 글꼴 준비 후 편집기와 데스크톱 프로젝트 선택 창의 초기 렌더링 동기화 */
export const mountStudio = async () => {
  await document.fonts.load('13px Pretendard').catch(() => undefined)
  createApp(App).use(createPinia()).use(vuetify).mount('#app')
  await nextTick()
}
