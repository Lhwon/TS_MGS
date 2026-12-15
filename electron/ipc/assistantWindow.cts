/**
 * 파일명: assistantWindow.cts
 * 설명: AI 채팅 창의 수명 관리와 외부 웹 링크의 실행 경계
 * 작성자: 이희원
 * 작성일자: 2026-12-15
 */

import { randomUUID } from 'node:crypto'
import type { BrowserWindow } from 'electron'
import type { Bridge } from './bridge.cjs'

/**
 * 기존 편집기에서 접근할 수 있는 빈 채팅 창 한 개의 생성 허용
 * @param bridge 편집기 창에 한정된 IPC 브리지
 * @param owner 채팅을 분리할 편집기 창
 * @param openExternal 검증한 웹 주소를 기본 브라우저로 전달할 함수
 */
export const registerAssistantWindow = (
  bridge: Bridge,
  owner: BrowserWindow,
  openExternal: (url: string) => Promise<void>,
) => {
  let popup: BrowserWindow | undefined
  let permit: { name: string; until: number } | undefined

  bridge.handle('ai:open-chat-link', (_event, href) => {
    const url = typeof href === 'string' && /^https?:\/\//i.test(href) ? URL.parse(href) : null
    if (!url || url.username || url.password) throw new Error('웹 링크의 주소를 확인해 주세요.')
    return openExternal(url.href)
  })

  bridge.handle('ai:prepare-chat-window', () => {
    if (popup && !popup.isDestroyed()) {
      popup.focus()
      return null
    }

    const name = 'ts-mgs-assistant-' + randomUUID()
    permit = { name, until: Date.now() + 5000 }
    return name
  })

  owner.webContents.setWindowOpenHandler(({ url, frameName }) => {
    if (
      url !== 'about:blank' ||
      !permit ||
      frameName !== permit.name ||
      Date.now() > permit.until ||
      (popup && !popup.isDestroyed())
    )
      return { action: 'deny' }

    permit = undefined
    return {
      action: 'allow',
      overrideBrowserWindowOptions: {
        title: 'TS_MGS · AI 에이전트',
        width: 620,
        height: 820,
        minWidth: 360,
        minHeight: 440,
        autoHideMenuBar: true,
        backgroundColor: '#101923',
      },
    }
  })

  owner.webContents.on('did-create-window', (child, { frameName }) => {
    popup = child
    child.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    child.webContents.on('will-navigate', (event) => event.preventDefault())
    child.on('closed', () => {
      if (popup === child) popup = undefined
      if (!owner.isDestroyed() && !owner.webContents.isDestroyed())
        owner.webContents.send('ai:chat-window-closed', frameName)
    })
  })

  owner.on('closed', () => {
    if (popup && !popup.isDestroyed()) popup.destroy()
  })
}
