/**
 * 파일명: studioLocale.ts
 * 설명: 작업 화면과 Vuetify의 공통 표시 언어 및 사용자 환경설정 관리
 * 작성자: 이희원
 * 작성일자: 2026-12-16
 */
import { useLocale } from 'vuetify'

// 지도 및 현장 파일과 분리하여 브라우저와 데스크톱에 각각 보존할 설정 키
const languageKey = 'mgs-language'
export type StudioLanguage = 'ko' | 'en'

/** 지원하지 않는 저장값과 저장소 접근 제한 시 한국어 반환 */
export const readLanguage = (): StudioLanguage => {
  try {
    return window.localStorage.getItem(languageKey) === 'en' ? 'en' : 'ko'
  } catch {
    return 'ko'
  }
}

/**
 * 문서의 접근성 언어 갱신과 다음 실행을 위한 설정 저장
 * @param language 사용자가 적용한 표시 언어
 */
export const applyLanguage = (language: string) => {
  document.documentElement.lang = language
  try {
    window.localStorage.setItem(languageKey, language)
  } catch {
    // 저장소 사용이 제한된 환경에서도 현재 창의 표시 언어 유지
  }
}

// 업무 명령과 프로젝트 데이터에 영향을 주지 않는 공통 표시 문구
const messages = {
  settings: ['시스템 설정', 'System settings'],
  theme: ['테마', 'Theme'],
  light: ['라이트', 'Light'],
  dark: ['다크', 'Dark'],
  language: ['언어', 'Language'],
  cancel: ['취소', 'Cancel'],
  apply: ['적용', 'Apply'],
  close: ['팝업 닫기', 'Close dialog'],
  menu: ['애플리케이션 메뉴', 'Application menu'],
  openMap: ['지도 열기 (Ctrl+O)', 'Open map (Ctrl+O)'],
  saveMap: ['지도 저장 (Ctrl+S)', 'Save map (Ctrl+S)'],
  openScene: ['설계 프로젝트 열기', 'Open design project'],
  saveScene: ['설계 프로젝트 저장 (Ctrl+S)', 'Save design project (Ctrl+S)'],
  undo: ['실행 취소 (Ctrl+Z)', 'Undo (Ctrl+Z)'],
  redo: ['다시 실행 (Ctrl+Y)', 'Redo (Ctrl+Y)'],
  sceneUndo: ['설계 실행 취소', 'Undo design change'],
  sceneRedo: ['설계 다시 실행', 'Redo design change'],
  project: ['프로젝트 및 RCS 선택', 'Select project and RCS'],
  help: ['단축키 도움말 (?)', 'Keyboard shortcuts (?)'],
  properties: ['속성', 'Properties'],
  focus: ['선택 보기', 'Focus selection'],
  collapse: ['리본 접기', 'Collapse ribbon'],
  expand: ['리본 펼치기', 'Expand ribbon'],
  readOnly: ['읽기 전용', 'Read-only'],
  saved: ['저장됨', 'Saved'],
  unsaved: ['미저장', 'Unsaved'],
  mode: ['맵 표시 모드', 'Workspace mode'],
  assistant: ['AI 에이전트', 'AI assistant'],
  lightTheme: ['라이트 테마', 'Light theme'],
  darkTheme: ['다크 테마', 'Dark theme'],
  grid: ['격자 표시', 'Show grid'],
  layers: ['레이어 및 표시 설정', 'Layers and display'],
  fit: ['화면 맞춤', 'Fit map'],
  zoomIn: ['확대', 'Zoom in'],
  zoomOut: ['축소', 'Zoom out'],
  more: ['추가 도구', 'More tools'],
  overflow: ['리본 더보기', 'More ribbon tools'],
  moreCaption: ['더보기', 'More'],
  selected: ['선택', 'Selected'],
  explorer: ['탐색기', 'Explorer'],
  search: ['객체 검색', 'Find object'],
  layerPanel: ['레이어', 'Layers'],
  projectInfo: ['프로젝트 정보', 'Project information'],
  equipment: ['설비 배치', 'Place equipment'],
  building: ['건물 편집', 'Edit building'],
  fitScene: ['전체 보기', 'Fit scene'],
  topView: ['위에서 보기', 'Top view'],
  inspector: ['속성 패널', 'Inspector'],
  drawing: ['그리기 설정', 'Drawing settings'],
  navigation: ['탐색', 'Navigation'],
  draw: ['그리기', 'Drawing'],
  select: ['선택', 'Select'],
  pick: ['객체 선택 (V)', 'Select object (V)'],
  pan: ['이동', 'Pan'],
  move: ['화면 이동 (Space)', 'Pan (Space)'],
  node: ['노드', 'Node'],
  addNode: ['노드 생성', 'Add node'],
  path: ['경로', 'Path'],
  connect: ['경로 연결 (C)', 'Connect path (C)'],
  port: ['포트', 'Port'],
  editPort: ['포트 편집 (E) · MAP 우클릭', 'Edit port (E) · Right-click the map'],
  shape: ['도형', 'Shape'],
  addShape: ['도형 생성', 'Add shape'],
  analysis: ['분석', 'Analysis'],
  measure: ['거리 측정', 'Measure'],
  distance: ['거리 측정 · 두 지점 클릭', 'Measure distance · Click two points'],
  area: ['영역 편집', 'Edit areas'],
  snap: ['스냅', 'Snap'],
  curve: ['커브', 'Curve'],
  connections: ['연결 설정', 'Connections'],
  noHighlight: ['강조 없음', 'No highlight'],
} as const

/** Vuetify의 현재 언어를 따르는 공통 문구 조회 함수 반환 */
export const useStudioText = () => {
  const { current } = useLocale()
  return (key: keyof typeof messages) => messages[key][current.value === 'en' ? 1 : 0]
}
