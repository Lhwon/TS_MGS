/**
 * 파일명: preload.cts
 * 설명: 허용한 파일 명령만 렌더러에 전달하는 격리된 데스크톱 브리지
 * 작성자: 이희원
 * 작성일자: 2026-11-16
 */
import { contextBridge, ipcRenderer, webUtils, type IpcRendererEvent } from 'electron'

import type {
  DesktopApi,
  IpcRequests,
  IpcEvents,
  GlbProgress,
} from '../src/shared/desktop/bridge.d.ts' with { 'resolution-mode': 'import' }

/** 공개된 요청 채널의 매개변수와 응답 형식 연결 */
const invoke = <K extends keyof IpcRequests>(
  channel: K,
  ...args: Parameters<IpcRequests[K]>
): Promise<Awaited<ReturnType<IpcRequests[K]>>> => ipcRenderer.invoke(channel, ...args)
/** 지도 변경 상태와 작업 취소 알림 전달 */
const send = <K extends keyof IpcEvents>(channel: K, ...args: Parameters<IpcEvents[K]>) =>
  ipcRenderer.send(channel, ...args)

// 격리된 화면에 승인된 기능만 공개
const desktop: DesktopApi = {
  apiVersion: 2,
  aiStatus: (includeFeatures) => invoke('ai:status', includeFeatures),
  prepareAssistantWindow: () => invoke('ai:prepare-chat-window'),
  openAssistantLink: (url) => invoke('ai:open-chat-link', url),
  onAssistantWindowClosed: (listener) => {
    /** 열린 창의 이름과 종료 알림을 렌더러에 전달 */
    const onClosed = (_event: IpcRendererEvent, name: unknown) => {
      if (typeof name === 'string') listener(name)
    }
    ipcRenderer.on('ai:chat-window-closed', onClosed)
    return () => ipcRenderer.removeListener('ai:chat-window-closed', onClosed)
  },
  ollamaSettings: () => invoke('ai:ollama-settings'),
  ollamaTest: (address) => invoke('ai:ollama-test', address),
  ollamaApply: (address, model) => invoke('ai:ollama-apply', address, model),
  aiPropose: (payload) => invoke('ai:propose', payload),
  aiAnalyzeDrawing: (payload) => invoke('ai:drawing', payload),
  aiReadCad: (file) => invoke('ai:cad-drawing', webUtils.getPathForFile(file)),
  cancelAi: (id) => send('ai:cancel', id),
  glbTurn: (payload) => invoke('ai:glb-turn', payload),
  glbRead: (id) => invoke('ai:glb-read', id),
  glbSave: (id) => invoke('ai:glb-save', id),
  blenderStatus: () => invoke('ai:blender-status'),
  blenderSelect: () => invoke('ai:blender-select'),
  blenderTest: () => invoke('ai:blender-test'),
  onAiDiagnostic: (callback) => {
    /** 허용한 진단 문자열만 전달하고 IPC 이벤트와 송신 객체 노출 차단 */
    const listener = (_event: IpcRendererEvent, value: { id: string; message: string }) => {
      if (
        typeof value?.id === 'string' &&
        typeof value.message === 'string' &&
        value.message.length <= 2048
      )
        callback({ id: value.id, message: value.message })
    }
    ipcRenderer.on('ai:diagnostic', listener)
    return () => ipcRenderer.removeListener('ai:diagnostic', listener)
  },
  onAiText: (callback) => {
    /** 구독자에게 브리지 이벤트 전달 */
    const listener = (_event: IpcRendererEvent, value: { id: string; text: string }) => {
      if (typeof value?.id === 'string' && typeof value.text === 'string') callback(value)
    }
    ipcRenderer.on('ai:text', listener)
    return () => ipcRenderer.removeListener('ai:text', listener)
  },
  onGlbProgress: (callback) => {
    /** 구독자에게 브리지 이벤트 전달 */
    const listener = (_event: IpcRendererEvent, value: GlbProgress) => callback(value)
    ipcRenderer.on('ai:glb-progress', listener)
    return () => ipcRenderer.removeListener('ai:glb-progress', listener)
  },
  openMap: () => invoke('map:open'),
  restoreMapProject: () => invoke('map:restore-project'),
  readMapSample: (token, offset) => invoke('map:read-sample', token, offset),
  readMapOperation: (token) => invoke('map:operation', token),
  selectSaveProject: (selection) => invoke('map:select-save-project', selection),
  createMapFolder: (request) => invoke('map:create-folder', request),
  listMapProjects: () => invoke('map:list-projects'),
  openMapFolder: (selection) => invoke('map:open-folder', selection),
  showProjectFolder: (token) => invoke('map:show-folder', token),
  readProjectBayFilter: (token) => invoke('map:read-bay-filter', token),
  readMapData: (token, name, kind) => invoke('map:read-data', token, name, kind),
  writeMapData: (token, name, kind, content, version) =>
    invoke('map:write-data', token, name, kind, content, version),
  saveProjectBayFilter: (token, list) => invoke('map:save-bay-filter', token, list),
  readProjectBlockData: (token, name, type) => invoke('map:read-block-data', token, name, type),
  saveMap: (content, name, options) => invoke('map:save', content, name, options),
  openScene: () => invoke('scene:open'),
  readProjectScene: (token) => invoke('scene:read-project', token),
  prepareSceneWrite: (token, deployment) => invoke('scene:prepare-write', token, deployment),
  saveScene: (content, name, token, approval) =>
    invoke('scene:save', content, name, token, approval),
  exportScene: (content, token, approval) => invoke('scene:export', content, token, approval),
  /** 설계에서 확인한 리소스 읽기와 신규 모델 등록 연결 */
  readSceneResource: (reference) => invoke('scene:read-resource', reference),
  stageSceneModel: (bytes) => invoke('scene:stage-model', bytes),
  /** 바닥 이미지의 외부 리소스 등록 연결 */
  stageSceneTexture: (bytes) => invoke('scene:stage-texture', bytes),
  onCloseRequest: (listener) => {
    const onRequest = (_event: Electron.IpcRendererEvent, id: unknown) => {
      if (typeof id === 'string') listener(id)
    }
    ipcRenderer.on('app:close-request', onRequest)
    return () => ipcRenderer.removeListener('app:close-request', onRequest)
  },
  replyClose: (id, result) => send('app:close-result', id, result),
  setDirty: (dirty) => send('map:dirty', dirty),
}
contextBridge.exposeInMainWorld('desktop', desktop)
