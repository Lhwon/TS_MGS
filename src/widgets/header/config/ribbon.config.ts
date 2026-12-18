/**
 * 파일명: ribbon.config.ts
 * 설명: 작업 리본 구성 정보
 * 작성자: hwlee
 * 작성일자: 2026-12-02
 */
import {
  quickSceneCommands,
  type FacilityMenu,
} from '@/features/facility-editor/model/facilityMenu.ts'
import type { RibbonGroup } from '@/widgets/header/model/ribbon.types.ts'

// 보기 명령은 작업 영역 우측 상단에 유지하고 편집 도구만 리본에 공유
const toolButtons = quickSceneCommands
  .filter((command) => command.menu === 'Tools')
  .map(({ id, label, icon }) => ({ id, label, icon }))

export const facilityRibbon = {
  File: [
    {
      class: 'facility-file-scene',
      label: '설계 프로젝트 파일 작업',
      buttons: [
        {
          id: 'scene.project-open',
          label: '설계 프로젝트 열기',
          icon: 'folder',
          testId: 'scene-open',
        },
        {
          id: 'scene.project-open-folder',
          label: '3D 폴더 열기',
          icon: 'folder',
          testId: 'scene-open-folder',
        },
        {
          id: 'scene.project-save',
          label: '설계 프로젝트 저장',
          icon: 'save',
          testId: 'scene-save',
        },
        { id: 'scene.export', label: '3D 데이터 추출', icon: 'arrow', testId: 'scene-export' },
      ],
    },
  ],
  View: [
    {
      buttons: [
        { id: 'scene.preview', label: '현장 미리보기', icon: 'target', testId: 'site-preview' },
      ],
    },
  ],
  Facility: [
    {
      buttons: [
        {
          id: 'scene.catalog',
          label: 'GLB 모델 카탈로그',
          icon: 'cube',
          testId: 'default-catalog',
          class: 'facility-primary',
        },
        { id: 'scene.designer', label: '새 모델 디자인', icon: 'new', testId: 'new-model' },
        { id: 'scene.model-edit', label: '선택 모델 편집', icon: 'cube', testId: 'model-edit' },
      ],
    },
    {
      buttons: [{ id: 'scene.workspace.equipment', label: '설비 배치', icon: 'cube' }],
    },
  ],
  Building: [
    {
      label: '스케치',
      buttons: [
        { id: 'scene.model-pick', label: '요소 선택', icon: 'cube', testId: 'building-pick' },
        { id: 'scene.model-line', label: '선', icon: 'cube', testId: 'building-line' },
        {
          id: 'scene.model-rectangle',
          label: '사각형',
          icon: 'cube',
          testId: 'building-rectangle',
        },
        { id: 'scene.model-circle', label: '원', icon: 'cube', testId: 'building-circle' },
        { id: 'scene.model-polygon', label: '다각형', icon: 'cube', testId: 'building-polygon' },
        { id: 'scene.model-arc', label: '호', icon: 'cube', testId: 'building-arc' },
      ],
    },
    {
      label: '가공',
      buttons: [
        { id: 'scene.model-pull', label: '밀기/당기기', icon: 'cube', testId: 'building-pull' },
        { id: 'scene.model-offset', label: '옵셋', icon: 'cube', testId: 'building-offset' },
      ],
    },
    {
      label: '변환',
      buttons: [
        { id: 'scene.model-move', label: '이동', icon: 'cube', testId: 'building-move' },
        { id: 'scene.model-rotate', label: '회전', icon: 'cube', testId: 'building-rotate' },
        { id: 'scene.model-array', label: '배열', icon: 'cube', testId: 'building-array' },
      ],
    },
    {
      buttons: [
        {
          id: 'scene.catalog',
          label: 'GLB 모델 카탈로그',
          icon: 'cube',
          testId: 'default-catalog',
          class: 'facility-primary',
        },
        {
          id: 'scene.interior-layout',
          label: '도면 불러오기',
          icon: 'layers',
          testId: 'interior-layout',
        },
      ],
    },
  ],
  Lighting: [
    {
      buttons: [
        {
          id: 'scene.catalog',
          label: 'GLB 모델 카탈로그',
          icon: 'cube',
          testId: 'default-catalog',
          class: 'facility-primary',
        },
        { id: 'scene.light-place', label: '단일', icon: 'add', testId: 'light-single' },
        { id: 'scene.light-line', label: '직선', icon: 'connect', testId: 'light-line' },
        { id: 'scene.light-grid', label: '영역', icon: 'grid', testId: 'light-grid' },
        { id: 'scene.light-path', label: '경로', icon: 'connect', testId: 'light-path' },
        { id: 'scene.light-aim', label: '방향 지정', icon: 'target', testId: 'light-aim' },
        { id: 'scene.light-edit', label: '조명 편집', icon: 'cube' },
        { id: 'scene.preview', label: '조명 미리보기', icon: 'target' },
      ],
    },
  ],
  Tools: [
    {
      buttons: [
        ...toolButtons,
        { id: 'scene.focus-selection', label: '선택 보기', icon: 'target' },
        { id: 'scene.duplicate', label: '복제', icon: 'plus' },
        { id: 'scene.remove', label: '배치 삭제', icon: 'trash' },
      ],
    },
  ],
  Help: [
    {
      label: '튜토리얼',
      hint: '클릭과 배치를 따라 하며 배우는 3D 사용법',
      buttons: [
        { id: 'scene.tutorial', label: '튜토리얼', icon: 'help', testId: 'scene-tutorial' },
      ],
    },
  ],
} as const satisfies Record<FacilityMenu, readonly RibbonGroup[]>

export type RibbonCommandId = (typeof facilityRibbon)[FacilityMenu][number]['buttons'][number]['id']
