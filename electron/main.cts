/**
  ● 파일명: main.cts
  ● 설명: 데스크톱 창 초기화와 기능 등록 및 종료 처리
  ● 작성자: 이희원
  ● 작성일자: 2026-11-18
 */

import { app, BrowserWindow, dialog, ipcMain, Menu, shell } from 'electron'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { requestJson, defaultModel, aiAddress } from './ai/ollama.cjs'
import { cancelAi, cancelAll } from './ai/requests.cjs'
import { createGlbService } from './ai/glb/service.cjs'
import { createBridge } from './ipc/bridge.cjs'
import { registerAssistant } from './ipc/assistant.cjs'
import { registerGlb } from './ipc/glb.cjs'
import { registerMap } from './ipc/map.cjs'
import { registerScene } from './ipc/scene.cjs'

const fileURL = pathToFileURL(path.join(__dirname, '../dist/index.html')).href
const devURL = process.env.TS_MGS_DEV_URL
if (devURL && !/^http:\/\/127\.0\.0\.1:\d+\/$/.test(devURL))
  throw new Error('Invalid development URL')
const entryURL = !app.isPackaged && devURL ? devURL : fileURL

app.whenReady().then(async () => {
  const userData = app.getPath('userData')
  const glb = createGlbService({
    request: requestJson,
    defaultModel,
    userData,
    getOllamaAddress: () => aiAddress().address,
  })
  let dirty = false
  Menu.setApplicationMenu(null)
  const window = new BrowserWindow({
    title: 'TS_MGS · Map Studio',
    width: 1560,
    height: 980,
    minWidth: 1120,
    minHeight: 720,
    backgroundColor: '#101923',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  })

  const bridge = createBridge(ipcMain, window, entryURL)
  const lookup = registerMap(bridge, window, dialog, shell, userData)
  const disposeScene = registerScene(bridge, window, dialog, lookup)
  registerGlb(bridge, window, dialog, glb)
  bridge.on('map:dirty', (value) => {
    dirty = value === true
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
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  window.webContents.on('will-navigate', (event, url) => {
    if (url !== entryURL) event.preventDefault()
  })
  window.webContents.session.setPermissionRequestHandler((_contents, _permission, callback) =>
    callback(false),
  )
  window.on('close', (event) => {
    if (dirty) {
      const result = dialog.showMessageBoxSync(window, {
        type: 'warning',
        title: '저장하지 않은 변경',
        message: '저장하지 않은 변경을 버리고 종료하시겠습니까?',
        buttons: ['계속 편집', '버리고 종료'],
        defaultId: 0,
        cancelId: 0,
      })
      if (result !== 1) event.preventDefault()
    }
  })
  await registerAssistant(bridge, userData)
  await window.loadURL(entryURL)
})
app.on('window-all-closed', () => app.quit())
