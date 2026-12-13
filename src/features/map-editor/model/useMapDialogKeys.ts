/**
 * 파일명: useMapDialogKeys.ts
 * 설명: 지도 대화상자 단축키의 활성 범위와 입력 보호
 * 작성자: 이희원
 * 작성일자: 2026-12-13
 */
import { onBeforeUnmount, onMounted } from 'vue'

/**
 * 지도에 포커스가 남아 있어도 최상단 작업창의 단축키만 처리
 * @param id 대상 작업창의 카드 식별자
 * @param handle 기본 브라우저 동작 대체 여부를 반환하는 처리 함수
 */
export const useMapDialogKeys = (
  id: string,
  handle: (key: string, modifier: boolean) => boolean,
) => {
  /** 텍스트 입력과 다른 메뉴 조작 시 기본 키 동작 보존 */
  const keydown = (event: KeyboardEvent) => {
    if (
      event.defaultPrevented ||
      event.repeat ||
      event.isComposing ||
      event.altKey ||
      event.shiftKey
    )
      return
    if (
      event.target instanceof HTMLElement &&
      (event.target.isContentEditable || event.target.closest('input,textarea,select'))
    )
      return
    const overlays = document.querySelectorAll('.v-overlay--active')
    const dialog = overlays.item(overlays.length - 1)
    if (!dialog?.querySelector('[data-testid="' + id + '"]')) return
    if (handle(event.key.toLowerCase(), event.ctrlKey || event.metaKey)) event.preventDefault()
  }

  onMounted(() => window.addEventListener('keydown', keydown))
  onBeforeUnmount(() => window.removeEventListener('keydown', keydown))
}
