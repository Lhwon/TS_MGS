/**
 * 파일명: main.ts
 * 설명: 상태 저장소와 화면 테마를 연결하는 애플리케이션 시작 구성
 * 작성자: 이희원
 * 작성일자: 2026-11-16
 */
import { applySystemPalette, readColorMode } from '@/shared/theme/palette.ts'

/** 편집기 의존성 로드 전에 테마를 적용하고 첫 화면 준비 후 시작 화면 해제 */
const startApplication = async () => {
  const startup = document.getElementById('startup')
  applySystemPalette(readColorMode())

  try {
    const { mountStudio } = await import('@/app/mountStudio.ts')
    await mountStudio()
    requestAnimationFrame(() => startup?.remove())
  } catch (error) {
    console.error('TS_MGS 초기화 실패', error)
    const status = startup?.querySelector('[role="status"]')
    const retry = startup?.querySelector('button')
    if (!startup || !status || !retry) throw error

    startup.querySelector('.startup-track')?.remove()
    status.textContent = '작업 화면을 열 수 없습니다. 다시 시도해 주세요.'
    retry.hidden = false
    retry.addEventListener('click', () => location.reload(), { once: true })
  }
}

void startApplication()
