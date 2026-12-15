/**
 * 파일명: useAssistantWindow.ts
 * 설명: AI 대화 패널을 기존 작업 상태와 함께 분리 창에 배치하는 수명 관리
 * 작성자: 이희원
 * 작성일자: 2026-12-15
 */
import { computed, nextTick, onBeforeUnmount, ref, shallowRef, watch, type Ref } from 'vue'
import { userMessage } from '@/shared/lib/feedback.ts'

/**
 * 분리 창에 편집기 스타일과 테마를 동기화하고 채팅 패널이 들어갈 요소를 준비
 * @param target 분리 창의 문서
 * @returns 패널 요소와 스타일 감시 해제 함수
 */
const createChatHost = (target: Document) => {
  target.title = 'TS_MGS · AI 에이전트'
  target.documentElement.lang = document.documentElement.lang || 'ko'

  const base = target.createElement('base')
  base.href = document.baseURI
  target.head.prepend(base)

  const host = target.createElement('div')
  Object.assign(host.style, { display: 'flex', height: '100dvh', minWidth: '0' })
  Object.assign(target.body.style, { margin: '0', overflow: 'hidden' })
  target.body.append(host)

  const styles = new Map<Element, Element>()

  /** 현재 편집기 스타일의 순서와 변경된 테마 스타일 내용 반영 */
  const syncStyles = () => {
    const sources = new Set(document.head.querySelectorAll('style, link[rel="stylesheet"]'))
    for (const [source, clone] of styles) {
      if (sources.has(source)) continue
      clone.remove()
      styles.delete(source)
    }

    let previous: Element = base
    for (const source of sources) {
      let clone = styles.get(source)
      if (!clone) {
        clone = target.importNode(source, true)
        styles.set(source, clone)
      }
      if (source.localName === 'style' && clone.textContent !== source.textContent)
        clone.textContent = source.textContent
      if (source.localName === 'link') {
        const href = source.getAttribute('href')
        if (href && clone.getAttribute('href') !== href) clone.setAttribute('href', href)
      }
      if (previous.nextElementSibling !== clone)
        target.head.insertBefore(clone, previous.nextElementSibling)
      previous = clone
    }
  }

  /** 현재 편집기 밝기 모드와 시스템 팔레트 변수 반영 */
  const syncTheme = () => {
    const source = document.documentElement
    target.documentElement.dataset.theme = source.dataset.theme ?? 'light'
    for (const name of source.style) {
      if (name.startsWith('--app-') || name === '--on-accent')
        target.documentElement.style.setProperty(name, source.style.getPropertyValue(name))
    }
  }

  syncStyles()
  syncTheme()

  const stylesObserver = new MutationObserver(syncStyles)
  stylesObserver.observe(document.head, {
    childList: true,
    attributes: true,
    characterData: true,
    subtree: true,
  })
  const themeObserver = new MutationObserver(syncTheme)
  themeObserver.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ['data-theme', 'style'],
  })

  return {
    host,
    /** 닫힌 창으로 스타일이 전달되지 않도록 감시 해제 */
    dispose: () => {
      stylesObserver.disconnect()
      themeObserver.disconnect()
    },
  }
}

/**
 * 동일한 Vue 세션을 유지하면서 채팅의 패널 위치와 분리 창 수명 연결
 * @param open 메인 작업 화면에서 채팅을 표시하는 상태
 * @param error 채팅 입력 영역에 표시할 창 오류
 */
export const useAssistantWindow = (open: Ref<boolean>, error: Ref<string>) => {
  const desktop = window.desktop
  const available = !!desktop?.prepareAssistantWindow
  const host = shallowRef<HTMLElement>()
  const opening = ref(false)
  const visible = computed(() => open.value || Boolean(host.value))

  let popup: Window | undefined
  let popupName: string | undefined
  let disposeStyles: (() => void) | undefined
  let stopped = false

  /**
   * 채팅 패널을 메인 문서로 돌려놓고 열린 분리 창 정리
   * @param showPanel 메인 작업 화면에 채팅을 펼칠지 여부
   */
  const dock = async (showPanel: boolean) => {
    const child = popup
    popup = undefined
    popupName = undefined
    disposeStyles?.()
    disposeStyles = undefined
    host.value = undefined
    open.value = showPanel

    // 분리 창이 닫히기 전에 Vue가 채팅 노드를 메인 문서로 이동
    await nextTick()
    if (child && !child.closed) child.close()
    if (child && showPanel) window.focus()
  }

  /** 승인된 빈 창을 열고 기존 채팅 패널 배치 */
  const toggle = async () => {
    if (popup) {
      await dock(true)
      return
    }
    if (opening.value || !desktop?.prepareAssistantWindow) return

    opening.value = true
    try {
      const name = await desktop.prepareAssistantWindow()
      if (!name || !open.value || stopped) return

      const child = window.open('about:blank', name)
      if (!child) throw new Error('AI 채팅 창을 열 수 없습니다.')

      popup = child
      popupName = name
      const prepared = createChatHost(child.document)
      disposeStyles = prepared.dispose
      host.value = prepared.host
      open.value = false
      child.focus()
    } catch (cause) {
      await dock(true)
      error.value = userMessage(cause, 'AI 채팅 창을 분리할 수 없습니다.')
    } finally {
      opening.value = false
    }
  }

  /** 메인 화면과 분리 화면의 채팅 창 닫기 동작 */
  const close = () => void dock(false)

  // 헤더에서 AI를 다시 열면 이미 분리된 창으로 포커스 이동
  watch(open, (value) => {
    if (!value || !popup || popup.closed) return
    popup.focus()
    open.value = false
  })

  // 운영체제 창 닫기와 채팅 패널의 다시 붙이기를 같은 수명 경계로 연결
  const unsubscribe = desktop?.onAssistantWindowClosed?.((name) => {
    if (name === popupName && !stopped) void dock(true)
  })

  onBeforeUnmount(() => {
    stopped = true
    unsubscribe?.()
    void dock(false)
  })

  return { available, host, opening, visible, toggle, close }
}
