/**
 * 파일명: workspace.ts
 * 설명: 작업 패널 폭과 화면 전환 상태 관리
 * 작성자: 이희원
 * 작성일자: 2026-12-12
 */
import { ref, watch, type InjectionKey, type Ref } from 'vue'

// 문서 및 실행 이력과 독립적인 셸의 작업 화면 최대화 상태
export const canvasFocus: InjectionKey<Ref<boolean>> = Symbol('canvasFocus')

export const workspaceWidths = { left: 248, right: 312 } as const

/**
 * 실제 작업 폭을 기준으로 측면 패널의 오버레이 모드 전환
 * @param host 보조 패널을 제외한 작업 영역 참조
 * @returns 좁은 작업 영역 여부
 */
export const useCompactWorkspace = (host: Readonly<Ref<HTMLElement | undefined>>) => {
  const compact = ref(false)
  watch(
    host,
    (element, _, cleanup) => {
      if (!element) return
      let frame = 0
      // 같은 관찰 주기 안에 자식 캔버스 크기를 다시 바꾸지 않도록 다음 프레임에 배치
      const observer = new ResizeObserver(([entry]) => {
        cancelAnimationFrame(frame)
        const next = entry.contentRect.width < 960
        if (next !== compact.value) {
          frame = requestAnimationFrame(() => {
            compact.value = next
          })
        }
      })
      observer.observe(element)
      cleanup(() => {
        observer.disconnect()
        cancelAnimationFrame(frame)
      })
    },
    { immediate: true },
  )
  return compact
}
