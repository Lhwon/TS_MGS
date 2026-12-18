/**
 * 파일명: bridge.cts
 * 설명: 허용된 데스크톱 창과 최상위 프레임의 요청만 전달하는 통신 경계
 * 작성자: 이희원
 * 작성일자: 2026-12-11
 */

import { withDiagnostics } from '../ai/diagnostics.cjs'
import type { BrowserWindow, IpcMain, IpcMainEvent, IpcMainInvokeEvent } from 'electron'
import type { IpcRequests, IpcEvents } from '../../src/shared/desktop/bridge.d.ts' with {
  'resolution-mode': 'import',
}

/**
 * 신뢰 검증을 통과한 채널의 인수와 반환 형식 연결
 * @param ipc 메인 프로세스 통신 객체
 * @param window 편집기 창
 * @param entryURL 허용된 편집기 주소
 * @returns 검증된 요청과 알림 등록 함수
 */
export const createBridge = (ipc: IpcMain, window: BrowserWindow, entryURL: string) => {
  /**
   * 허용한 창과 최상위 프레임 및 주소에서 전달한 요청만 통과시키는 데스크톱 통신 경계 검증
   *
   * @param event 브라우저 또는 데스크톱에서 전달한 입력 이벤트
   */
  const trusted = (event: IpcMainEvent | IpcMainInvokeEvent) => {
    if (
      window.isDestroyed() ||
      event.sender !== window.webContents ||
      event.senderFrame !== window.webContents.mainFrame ||
      event.senderFrame.url !== entryURL
    )
      throw new Error('허용되지 않은 요청입니다.')
  }

  /** 채널 계약에 따른 요청 처리 및 응답 반환 */
  const handle = <K extends keyof IpcRequests>(
    channel: K,
    handler: (
      event: IpcMainInvokeEvent,
      ...args: Parameters<IpcRequests[K]>
    ) => ReturnType<IpcRequests[K]> | Awaited<ReturnType<IpcRequests[K]>>,
  ) => {
    ipc.handle(channel, (event, ...args: Parameters<IpcRequests[K]>) => {
      trusted(event)
      // 임시 콘솔 수신자는 검증된 요청의 원래 프레임과 식별자로 제한
      if (channel === 'ai:propose' || channel === 'ai:drawing' || channel === 'ai:glb-turn') {
        const payload: unknown = args[0]
        if (
          payload &&
          typeof payload === 'object' &&
          'id' in payload &&
          typeof payload.id === 'string'
        ) {
          const id = payload.id
          const frame = event.senderFrame
          return withDiagnostics(
            (message) => {
              if (
                !event.sender.isDestroyed() &&
                frame === event.sender.mainFrame &&
                frame?.url === entryURL
              )
                event.sender.send('ai:diagnostic', { id, message })
            },
            () => handler(event, ...args),
          )
        }
      }
      return handler(event, ...args)
    })
  }
  /** 반환값이 없는 단방향 알림 처리 */
  const on = <K extends keyof IpcEvents>(
    channel: K,
    handler: (...args: Parameters<IpcEvents[K]>) => void,
  ) => {
    ipc.on(channel, (event, ...args: Parameters<IpcEvents[K]>) => {
      trusted(event)
      handler(...args)
    })
  }
  return { handle, on }
}
export type Bridge = ReturnType<typeof createBridge>
