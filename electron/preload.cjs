/**
  ● 파일명: preload.cjs
  ● 설명: 허용한 파일 명령만 렌더러에 전달하는 격리된 데스크톱 브리지
  ● 작성자: 이희원
  ● 작성일자: 2026-11-16
 */
const { contextBridge, ipcRenderer, webUtils } = require('electron')
/**
 * 운영체제 파일 선택기로 지도 파일을 여는 요청
 * @returns 파일 내용과 선택적인 테마를 포함하는 비동기 열기 결과
 */
const openMap = () => ipcRenderer.invoke('map:open')
const restoreMapProject = () => ipcRenderer.invoke('map:restore-project')
const selectSaveProject = () => ipcRenderer.invoke('map:select-save-project')
/**
 * 지도 폴더에서 최신 원본 지도를 찾는 요청
 * @returns 선택한 최신 지도 파일의 비동기 읽기 결과
 */
const openMapFolder = () => ipcRenderer.invoke('map:open-folder')
/**
 * 메인 프로세스가 발급한 위치 식별자의 프로젝트 폴더를 탐색기로 여는 요청
 * @param token 프로젝트 위치 식별자
 * @returns 운영체제 탐색기 실행 완료 결과
 */
const showProjectFolder = (token) => ipcRenderer.invoke('map:show-folder', token)
/**
 * 검증한 지도 문서를 운영체제 파일로 저장하는 요청
 * @param content 직렬화한 지도 문서 문자열
 * @param name 저장 대화상자에 표시할 기본 파일명
 * @param options 원본 저장 위치 식별자와 그룹 및 다른 위치 저장 여부
 * @returns 저장을 완료한 파일명과 위치 식별자 또는 취소 결과
 */
const saveMap = (content, name, options) => ipcRenderer.invoke('map:save', content, name, options)
/**
 * 편집용 설계 프로젝트 파일을 여는 요청
 * @returns 선택한 설계 파일명과 내용 또는 취소 결과
 */
const openScene = () => ipcRenderer.invoke('scene:open')
/** 현재 지도 프로젝트의 삼차원 설계를 파일 선택 없이 조회하는 요청 */
const readProjectScene = (token) => ipcRenderer.invoke('scene:read-project', token)
/**
 * 모델과 배치를 포함하는 설계 프로젝트를 저장하는 요청
 * @param content 공유 계약을 검증한 설계 문자열
 * @param name 저장할 설계 프로젝트의 기본 파일명
 * @returns 저장한 파일명 또는 취소 결과
 */
const saveScene = (content, name, token) => ipcRenderer.invoke('scene:save', content, name, token)
/** 외부 리소스를 참조하는 운영용 설계 추출 요청 */
const exportScene = (content, token) => ipcRenderer.invoke('scene:export', content, token)
/**
 * 저장하지 않은 문서의 존재 여부를 메인 창에 전달하는 상태 알림
 * @param dirty 종료 시 변경 폐기 확인이 필요한 문서 상태
 */
const setDirty = (dirty) => ipcRenderer.send('map:dirty', dirty)

/** AI 서비스의 사용 가능 상태 조회 */
const aiStatus = () => ipcRenderer.invoke('ai:status')
/** 입력한 요청과 지도 정보를 전달하는 작업 제안 조회 */
const aiPropose = (payload) => ipcRenderer.invoke('ai:propose', payload)
/** 도면 이미지의 색상과 의미 분석 요청 */
const aiAnalyzeDrawing = (payload) => ipcRenderer.invoke('ai:drawing', payload)
/** 선택한 파일의 로컬 경로를 통해 도면 요약 요청 */
const aiReadCad = (file) => ipcRenderer.invoke('ai:cad-drawing', webUtils.getPathForFile(file))
/** 진행 중인 추론 요청 중단 */
const cancelAi = (id) => ipcRenderer.send('ai:cancel', id)

// 격리된 렌더러에 파일 명령과 변경 상태 알림만 제공하는 공개 브리지
contextBridge.exposeInMainWorld('desktop', {
  apiVersion: 2,
  aiStatus,
  ollamaSettings: () => ipcRenderer.invoke('ai:ollama-settings'),
  ollamaTest: (address) => ipcRenderer.invoke('ai:ollama-test', address),
  ollamaApply: (address) => ipcRenderer.invoke('ai:ollama-apply', address),
  aiPropose,
  aiAnalyzeDrawing,
  aiReadCad,
  cancelAi,
  glbTurn: (payload) => ipcRenderer.invoke('ai:glb-turn', payload),
  glbRead: (id) => ipcRenderer.invoke('ai:glb-read', id),
  glbSave: (id) => ipcRenderer.invoke('ai:glb-save', id),
  blenderStatus: () => ipcRenderer.invoke('ai:blender-status'),
  blenderSelect: () => ipcRenderer.invoke('ai:blender-select'),
  blenderTest: () => ipcRenderer.invoke('ai:blender-test'),
  onGlbProgress: (callback) => {
    const listener = (_event, value) => callback(value)
    ipcRenderer.on('ai:glb-progress', listener)
    return () => ipcRenderer.removeListener('ai:glb-progress', listener)
  },
  openMap,
  restoreMapProject,
  selectSaveProject,
  openMapFolder,
  showProjectFolder,
  readProjectBayFilter: (token) => ipcRenderer.invoke('map:read-bay-filter', token),
  saveProjectBayFilter: (token, list) => ipcRenderer.invoke('map:save-bay-filter', token, list),
  readProjectBlockData: (token, name, type) => ipcRenderer.invoke('map:read-block-data', token, name, type),
  saveMap,
  openScene,
  readProjectScene,
  saveScene,
  exportScene,
  /** 설계에서 확인한 리소스 읽기와 신규 모델 등록 연결 */
  readSceneResource: (reference) => ipcRenderer.invoke('scene:read-resource', reference),
  stageSceneModel: (bytes) => ipcRenderer.invoke('scene:stage-model', bytes),
  /** 바닥 이미지의 외부 리소스 등록 연결 */
  stageSceneTexture: (bytes) => ipcRenderer.invoke('scene:stage-texture', bytes),
  setDirty,
})
