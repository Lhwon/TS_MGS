/**
 * 파일명: bridge.d.ts
 * 설명: 데스크톱 공개 기능과 IPC 채널별 인수 및 반환 타입 계약
 * 작성자: 이희원
 * 작성일자: 2026-12-11
 */
import type { SceneFile, SceneResource } from '@bem/map3d/scene-types'
import type {
  AssistantHistory,
  AssistantStatus,
  AssistantThink,
  AssistantTurn,
  DrawingVision,
  CadDrawingSummary,
} from './assistant.d.ts'
import type {
  GlbTurn,
  GlbInterruption,
  GlbResult,
  GlbPreview,
  BlenderStatus,
  GlbStep,
} from './glb.d.ts'
export type ProjectIni = 'agv' | 'grid' | 'draw'
export type MapDataKind =
  'vla' | 'pof' | 'scmd' | 'schedule' | 'carrier' | 'contour' | 'ods' | 'fmd' | 'blk' | ProjectIni
export interface RouteMeasurement {
  largestConnectedPercent: number
  meanBandPixels: number
  color: string
  pixels: number
  components: number
  segments: number
  junctions: number
}
export interface MapProjectSelection {
  project: string
  agv: string
  site: string
  rcs: string
}

export interface MapSaveParts {
  fmd: boolean
  blk: boolean
  pof: boolean
  commands: boolean
  portGroups: boolean
}

export interface MapOperation {
  use_order_shift: boolean
  agv_without_map: boolean
  use_scmd_group: boolean
}

export interface MapFolderRequest {
  kind: keyof MapProjectSelection
  project: string
  agv: string
  name: string
  source?: string
}

export interface MapProjectList {
  root: string
  projects: { name: string; agvs: { name: string; sites: string[] }[]; rcs: string[] }[]
  recent?: MapProjectSelection
  external?: string
}

export interface DesktopMapProject {
  name?: string
  content?: string
  theme?: string
  token: string
  project: string
  areaFiles?: Record<string, string>
  portGroups?: string
}
export interface DesktopBridge {
  apiVersion?: number
  aiStatus?(includeFeatures?: boolean | string): Promise<AssistantStatus>
  prepareAssistantWindow?(): Promise<string | null>
  openAssistantLink?(url: string): Promise<void>
  onAssistantWindowClosed?(listener: (name: string) => void): () => void
  ollamaSettings?(): Promise<{ address: string; defaultAddress: string }>
  ollamaTest?(address: string): Promise<AssistantStatus>
  ollamaApply?(
    address: string,
    model?: string,
  ): Promise<{
    address: string
    status: AssistantStatus
  }>
  aiPropose?(payload: {
    turnId?: string
    id: string
    prompt: string
    model?: string
    think?: AssistantThink
    context: string
    history: AssistantHistory[]
  }): Promise<AssistantTurn>
  onAiDiagnostic?(callback: (event: { id: string; message: string }) => void): () => void
  onAiText?(callback: (event: { id: string; text: string }) => void): () => void
  aiAnalyzeDrawing?(payload: {
    turnId?: string
    model?: string
    think?: AssistantThink
    id: string
    image: string
    task?: 'overview' | 'objects' | 'review'
    measurements?: RouteMeasurement[]
    instruction?: string
  }): Promise<DrawingVision>
  aiReadCad?(file: File): Promise<CadDrawingSummary>
  cancelAi?(id: string): void
  glbTurn?(input: GlbTurn): Promise<GlbResult | GlbInterruption | null>
  glbRead?(id: string): Promise<GlbPreview>
  glbSave?(id: string): Promise<boolean>
  blenderStatus?(): Promise<BlenderStatus>
  blenderSelect?(): Promise<BlenderStatus | null>
  blenderTest?(): Promise<BlenderStatus>
  onGlbProgress?(callback: (event: { id: string; state: GlbStep }) => void): () => void
  openMap(): Promise<{
    name: string
    content: string
    theme?: string
    token?: string
    areaFiles?: Record<string, string>
    portGroups?: string
  } | null>
  createMapFolder?(request: MapFolderRequest): Promise<string>
  listMapProjects?(): Promise<MapProjectList>
  openMapFolder(selection?: MapProjectSelection): Promise<DesktopMapProject | null>
  restoreMapProject?(): Promise<DesktopMapProject | null>
  readMapSample?(token: string, offset: number): Promise<{ versions: number; content?: string }>
  readMapOperation?(token: string): Promise<MapOperation>
  selectSaveProject?(selection?: MapProjectSelection | 'recent'): Promise<string | null>
  showProjectFolder(token: string): Promise<void>
  readProjectBayFilter?(token: string): Promise<number[]>
  readMapData?(
    token: string,
    name: string,
    kind: MapDataKind,
  ): Promise<{ content: string; version: string | null }>
  writeMapData?(
    token: string,
    name: string,
    kind: MapDataKind,
    content: string,
    version: string | null,
  ): Promise<string>
  saveProjectBayFilter?(token: string, list: number[]): Promise<void>
  readProjectBlockData?(
    token: string,
    name: string,
    type: 'fmd' | 'blk',
  ): Promise<{
    name: string
    content: string
  } | null>
  saveMap(
    content: string,
    name: string,
    options?: {
      token?: string
      groups?: string
      auxiliary?: Record<string, string>
      saveAs?: boolean
      backup?: boolean
      mapOnly?: boolean
      operation?: MapOperation
      parts?: MapSaveParts
      sourceToken?: string
    },
  ): Promise<{ name: string; token?: string; warning?: string } | null>
  openScene(): Promise<SceneFile | null>
  readProjectScene?(token: string): Promise<SceneFile | null>
  /** 외부 바이너리 저장과 설계 파일 읽기 작업의 브리지 정의 */
  prepareSceneWrite?(
    token: string | undefined,
    deployment: boolean,
  ): Promise<{ id: string; exists: boolean } | null>
  saveScene(
    content: string,
    name: string,
    token?: string,
    approval?: string,
  ): Promise<SceneFile | string | null>
  exportScene(content: string, token?: string, approval?: string): Promise<string | null>
  readSceneResource?(reference: SceneResource): Promise<ArrayBuffer>
  stageSceneModel?(bytes: ArrayBuffer): Promise<SceneResource>
  stageSceneTexture?(bytes: ArrayBuffer): Promise<SceneResource>
  setDirty(dirty: boolean): void
  onCloseRequest?(listener: (id: string) => void): () => void
  replyClose?(id: string, result: 'pending' | 'cancel' | 'approve'): void
}

// 구버전 브리지의 선택 기능도 현재 배포본에서는 모두 구현
export type DesktopApi = Required<DesktopBridge>
export type GlbProgress = Parameters<Parameters<DesktopApi['onGlbProgress']>[0]>[0]

// 파일 선택 객체는 Preload에서 운영체제 경로로 변환 후 전달
export interface IpcRequests {
  'map:open': DesktopApi['openMap']
  'map:restore-project': DesktopApi['restoreMapProject']
  'map:operation': DesktopApi['readMapOperation']
  'map:select-save-project': DesktopApi['selectSaveProject']
  'map:create-folder': DesktopApi['createMapFolder']
  'map:list-projects': DesktopApi['listMapProjects']
  'map:read-sample': DesktopApi['readMapSample']
  'map:open-folder': DesktopApi['openMapFolder']
  'map:show-folder': DesktopApi['showProjectFolder']
  'map:save': DesktopApi['saveMap']
  'scene:open': DesktopApi['openScene']
  'scene:read-project': DesktopApi['readProjectScene']
  'scene:prepare-write': DesktopApi['prepareSceneWrite']
  'scene:save': DesktopApi['saveScene']
  'scene:export': DesktopApi['exportScene']
  'ai:status': DesktopApi['aiStatus']
  'ai:prepare-chat-window': DesktopApi['prepareAssistantWindow']
  'ai:open-chat-link': DesktopApi['openAssistantLink']
  'ai:propose': DesktopApi['aiPropose']
  'ai:drawing': DesktopApi['aiAnalyzeDrawing']
  'ai:cad-drawing': (path: string) => ReturnType<DesktopApi['aiReadCad']>
  'ai:ollama-settings': DesktopApi['ollamaSettings']
  'ai:ollama-test': DesktopApi['ollamaTest']
  'ai:ollama-apply': DesktopApi['ollamaApply']
  'ai:glb-turn': DesktopApi['glbTurn']
  'ai:glb-read': DesktopApi['glbRead']
  'ai:glb-save': DesktopApi['glbSave']
  'ai:blender-status': DesktopApi['blenderStatus']
  'ai:blender-select': DesktopApi['blenderSelect']
  'ai:blender-test': DesktopApi['blenderTest']
  'map:read-bay-filter': DesktopApi['readProjectBayFilter']
  'map:read-data': DesktopApi['readMapData']
  'map:write-data': DesktopApi['writeMapData']
  'map:save-bay-filter': DesktopApi['saveProjectBayFilter']
  'map:read-block-data': DesktopApi['readProjectBlockData']
  'scene:read-resource': DesktopApi['readSceneResource']
  'scene:stage-model': DesktopApi['stageSceneModel']
  'scene:stage-texture': DesktopApi['stageSceneTexture']
}
export interface IpcEvents {
  'map:dirty': DesktopApi['setDirty']
  'app:close-result': DesktopApi['replyClose']
  'ai:cancel': DesktopApi['cancelAi']
}
