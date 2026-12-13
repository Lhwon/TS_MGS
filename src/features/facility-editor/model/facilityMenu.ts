/**
 * 파일명: facilityMenu.ts
 * 설명: 설비 작업 메뉴 정의
 * 작성자: hwlee
 * 작성일자: 2026-12-02
 */
export const facilityMenus = [
  'File',
  'View',
  'Facility',
  'Building',
  'Lighting',
  'Tools',
  'Help',
] as const
export type FacilityMenu = (typeof facilityMenus)[number]

/** 리본과 빠른 실행 및 에이전트에 공유하는 명령 표시 정보 */
export const quickSceneCommands = [
  { id: 'scene.tool-select', testId: 'tool-select', label: '선택', icon: 'select', menu: 'Tools' },
  { id: 'scene.scene-undo', testId: 'scene-undo', label: '실행 취소', icon: 'undo', menu: 'Tools' },
  { id: 'scene.scene-redo', testId: 'scene-redo', label: '다시 실행', icon: 'redo', menu: 'Tools' },
  {
    id: 'scene.measure-tool',
    testId: 'measure-tool',
    label: '치수 확인',
    icon: 'target',
    menu: 'Tools',
  },
  { id: 'scene.scene-fit', testId: 'scene-fit', label: '전체 보기', icon: 'fit', menu: 'View' },
  {
    id: 'scene.scene-top',
    testId: 'scene-top',
    label: '위에서 보기',
    icon: 'layers',
    menu: 'View',
  },
  {
    id: 'scene.facility-grid-toggle',
    testId: 'facility-grid-toggle',
    label: '격자 표시',
    icon: 'grid',
    menu: 'View',
  },
] as const
