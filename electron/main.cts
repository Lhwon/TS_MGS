/**
 * 파일명: main.cts
 * 설명: 데스크톱 창 초기화와 기능 등록 및 종료 처리
 * 작성자: 이희원
 * 작성일자: 2026-11-18
 */

import { app, BrowserWindow, dialog, ipcMain, Menu, shell } from 'electron'
import { randomUUID } from 'node:crypto'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { requestJson, defaultModel, aiAddress } from './ai/ollama.cjs'
import { cancelAi, cancelAll } from './ai/requests.cjs'
import { createGlbService } from './ai/glb/service.cjs'
import { createBridge } from './ipc/bridge.cjs'
import { registerAssistant } from './ipc/assistant.cjs'
import { registerAssistantWindow } from './ipc/assistantWindow.cjs'
import { registerGlb } from './ipc/glb.cjs'
import { registerMap } from './ipc/map.cjs'
import { registerScene } from './ipc/scene.cjs'

const fileURL = pathToFileURL(path.join(__dirname, '../dist/index.html')).href
const devURL = process.env.TS_MGS_DEV_URL
if (devURL && !/^http:\/\/127\.0\.0\.1:\d+\/$/.test(devURL))
  throw new Error('Invalid development URL')
const entryURL = !app.isPackaged && devURL ? devURL : fileURL

// 개발 서버와 설치 앱에 포함된 공통 아이콘 파일 경로
const appIcon = path.join(__dirname, app.isPackaged ? '../dist' : '../public', 'ts-mgs.png')

app.whenReady().then(async () => {
  const userData = app.getPath('userData')
  const glb = createGlbService({
    request: requestJson,
    defaultModel,
    userData,
    getOllamaAddress: () => aiAddress().address,
  })
  let dirty = false
  let ready = false
  Menu.setApplicationMenu(null)
  const window = new BrowserWindow({
    title: 'TS_MGS · Map Studio',
    icon: appIcon,
    width: 1560,
    height: 980,
    minWidth: 1120,
    minHeight: 720,
    show: false,
    backgroundColor: '#101923',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  })

  // 최초 렌더링 전 비어 있는 데스크톱 창 노출 방지
  window.once('ready-to-show', () => window.show())

  // 개발 실행에서만 편집 화면의 단축키 처리 전에 개발자 도구 전환
  if (!app.isPackaged) {
    window.webContents.on('before-input-event', (event, input) => {
      if (input.type !== 'keyDown' || input.isComposing || input.alt || input.meta) return

      const functionKey = input.key === 'F12' && !input.control && !input.shift
      const inspectorKey = input.code === 'KeyI' && input.control && input.shift
      if (!functionKey && !inspectorKey) return

      event.preventDefault()
      if (!input.isAutoRepeat) window.webContents.toggleDevTools()
    })
  }

  const bridge = createBridge(ipcMain, window, entryURL)
  const lookup = registerMap(bridge, window, dialog, shell, userData)
  const disposeScene = registerScene(bridge, window, dialog, lookup)
  registerGlb(bridge, window, dialog, glb)
  bridge.on('map:dirty', (value) => {
    if (typeof value !== 'boolean') return
    ready = true
    dirty = value
  })
  bridge.on('ai:cancel', (id) => {
    if (typeof id !== 'string') return
    cancelAi(id)
    glb.cancel(id)
  })

  let cleaned = false
  app.on('will-quit', (event) => {
    if (cleaned) return
    event.preventDefault()
    cancelAll()
    void Promise.allSettled([glb.dispose(), disposeScene()]).finally(() => {
      cleaned = true
      app.quit()
    })
  })
  registerAssistantWindow(bridge, window, (url) => shell.openExternal(url))
  window.webContents.on('will-navigate', (event, url) => {
    if (url !== entryURL) event.preventDefault()
  })
  window.webContents.session.setPermissionRequestHandler((_contents, _permission, callback) =>
    callback(false),
  )
  // 창별 종료 요청을 한 번만 허용하고 페이지 교체 시 이전 응답 무효화
  let pending: string | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  let approved = false
  let warningOpen = false

  /** 응답 대기 해제 및 이전 요청 폐기 */
  const resetClose = () => {
    clearTimeout(timer)
    pending = undefined
  }

  /** 편집 화면에서 응답을 받을 수 없는 경우에만 시스템 안내 사용 */
  const unavailable = () => {
    if (window.isDestroyed() || warningOpen || !pending) return
    resetClose()
    warningOpen = true
    void dialog
      .showMessageBox(window, {
        type: 'warning',
        title: '종료 보류',
        message: '편집 화면의 저장 상태를 확인할 수 없어 종료하지 않았습니다.',
        detail: '화면이 응답하면 다시 종료해 주세요.',
        buttons: ['확인'],
      })
      .finally(() => {
        warningOpen = false
      })
  }

  bridge.on('app:close-result', (id, result) => {
    if (!pending || pending !== id) return
    if (result === 'pending') {
      clearTimeout(timer)
      return
    }
    resetClose()
    if (result !== 'approve') return
    approved = true
    window.close()
  })
  window.webContents.on('did-start-navigation', (_event, _url, inPlace, mainFrame) => {
    if (mainFrame && !inPlace) {
      ready = false
      approved = false
      resetClose()
    }
  })
  window.webContents.on('render-process-gone', () => {
    ready = false
    resetClose()
  })
  window.on('unresponsive', unavailable)
  window.on('closed', resetClose)
  window.on('close', (event) => {
    if (approved) {
      approved = false
      return
    }
    if (!ready && !dirty && window.webContents.isCrashed()) return
    event.preventDefault()
    if (pending || warningOpen) return
    pending = randomUUID()
    if (!ready || window.webContents.isCrashed()) {
      unavailable()
      return
    }
    timer = setTimeout(unavailable, 8000)
    window.webContents.send('app:close-request', pending)
  })
  await registerAssistant(bridge, userData)
  await window.loadURL(entryURL)
})
app.on('window-all-closed', () => app.quit())
