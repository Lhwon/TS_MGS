/**
 * 파일명: shortcuts.ts
 * 설명: 작업 모드별 키보드 단축키 및 조작 안내 정의
 */

// 키보드 단축키와 일반 조작 안내를 구분하는 공통 타입
export type ShortcutHelpItem =
  | {
      kind: 'keyboard'
      keys: string
      description: string
    }
  | {
      kind: 'gesture'
      label: string
      description: string
      modifier?: string
    }

// 2D 지도 편집 모드의 단축키 및 조작 안내
export const MAP_SHORTCUTS = [
  { kind: 'keyboard', keys: 'm', description: '전체 지도 보기' },
  { kind: 'keyboard', keys: 'n', description: '여백 없는 전체 보기' },
  { kind: 'keyboard', keys: 'delete', description: '선택 노드 삭제' },
  { kind: 'keyboard', keys: 'escape', description: '선택 해제' },
  { kind: 'keyboard', keys: 'ctrl+o', description: '지도 열기' },
  { kind: 'keyboard', keys: 'ctrl+s', description: '지도 저장' },
  { kind: 'keyboard', keys: 'ctrl+z', description: '실행 취소' },
  {
    kind: 'keyboard',
    keys: 'ctrl+shift+z/ctrl+y',
    description: '다시 실행',
  },
  {
    kind: 'gesture',
    label: '마우스 휠',
    description: '커서 중심 확대·축소',
  },
  {
    kind: 'gesture',
    modifier: 'space',
    label: '왼쪽 드래그',
    description: '화면 이동',
  },
  {
    kind: 'gesture',
    label: '휠 버튼 드래그',
    description: '화면 이동',
  },
  {
    kind: 'gesture',
    label: '오른쪽 클릭',
    description: '노드 편집 메뉴',
  },
  {
    kind: 'gesture',
    label: '왼쪽 더블클릭',
    description: '클릭 위치로 이동·배율 60%',
  },
  {
    kind: 'gesture',
    label: '왼쪽 드래그 →',
    description: '영역 선택 추가',
  },
  {
    kind: 'gesture',
    label: '왼쪽 드래그 ←',
    description: '영역 선택 해제',
  },
] as const satisfies readonly ShortcutHelpItem[]

// 3D 설비 편집 모드의 단축키 및 조작 안내
export const FACILITY_SHORTCUTS = [
  {
    kind: 'gesture',
    label: '오른쪽 드래그',
    description: '3D 시점 회전',
  },
  {
    kind: 'gesture',
    modifier: 'space',
    label: '왼쪽 드래그',
    description: '화면 이동',
  },
  {
    kind: 'gesture',
    label: '휠 버튼 드래그',
    description: '화면 이동',
  },
  {
    kind: 'gesture',
    label: '마우스 휠',
    description: '확대·축소',
  },
  {
    kind: 'gesture',
    label: '이동 / 회전 도구',
    description: '선택 시설 핸들 표시 (10mm / 15° 스냅)',
  },
  { kind: 'keyboard', keys: 'ctrl+o', description: '지도 열기' },
  { kind: 'keyboard', keys: 'ctrl+s', description: '3D 설계 저장' },
  { kind: 'keyboard', keys: 'ctrl+z', description: '실행 취소' },
  { kind: 'keyboard', keys: 'ctrl+shift+z', description: '다시 실행' },
  { kind: 'keyboard', keys: 'ctrl+c', description: '시설·바닥 복사' },
  { kind: 'keyboard', keys: 'ctrl+v', description: '시설·바닥 붙여넣기' },
  { kind: 'keyboard', keys: 'delete', description: '선택 시설 삭제' },
  { kind: 'keyboard', keys: 'escape', description: '선택 해제' },
] as const satisfies readonly ShortcutHelpItem[]
