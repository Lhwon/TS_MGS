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

/** 빠른 실행의 접근성 식별자는 빠른 실행 영역에서만 적용 */
const quickButtons = (menu: 'View' | 'Tools') =>
  quickSceneCommands
    .filter((command) => command.menu === menu)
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
        ...quickButtons('View'),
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
        { id: 'scene.tool-place', label: '바닥 배치', icon: 'add', testId: 'tool-place' },
        { id: 'scene.tool-port', label: '포트 클릭 배치', icon: 'port', testId: 'tool-port' },
        { id: 'scene.place-center', label: '중앙 배치', icon: 'target', testId: 'place-center' },
      ],
    },
    {
      buttons: [{ id: 'scene.workspace.equipment', label: '설비 배치', icon: 'cube' }],
    },
  ],
  Building: [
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
          id: 'scene.wall-mount-tool',
          label: '벽에 부착',
          icon: 'connect',
          testId: 'wall-mount-tool',
        },
        {
          id: 'scene.ceiling-display',
          label: '천장 표시',
          icon: 'layers',
          testId: 'building-show-ceiling',
        },
        {
          id: 'scene.building-view.structure',
          label: '구조 배치',
          icon: 'layers',
          testId: 'building-structure-view',
        },
        {
          id: 'scene.building-view.wall',
          label: '벽 정면',
          icon: 'port',
          testId: 'building-wall-view',
        },
        {
          id: 'scene.building-view.ceiling',
          label: '천장 배치도',
          icon: 'grid',
          testId: 'building-ceiling-view',
        },
        { id: 'scene.interior-wall', label: '벽 그리기', icon: 'connect', testId: 'interior-wall' },
        {
          id: 'scene.floor-rectangle',
          label: '바닥 생성',
          icon: 'port',
          testId: 'floor-rectangle',
        },
        {
          id: 'scene.floor-marking',
          label: '바닥 페인트',
          icon: 'target',
          testId: 'floor-marking-tool',
        },
        { id: 'scene.place-ceiling', label: '천장 그리기', icon: 'grid', testId: 'place-ceiling' },
        {
          id: 'scene.interior-layout',
          label: '도면 불러오기',
          icon: 'layers',
          testId: 'interior-layout',
        },
        {
          id: 'scene.interior-opening',
          label: '개구부 그리기',
          icon: 'grid',
          testId: 'interior-opening',
        },
        { id: 'scene.interior-door', label: '문 붙이기', icon: 'port', testId: 'interior-door' },
        {
          id: 'scene.interior-window',
          label: '창문 붙이기',
          icon: 'grid',
          testId: 'interior-window',
        },
      ],
    },
    {
      buttons: [{ id: 'scene.workspace.building', label: '건물 편집', icon: 'layers' }],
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
        { id: 'scene.light-place', label: '조명 배치', icon: 'add' },
        { id: 'scene.light-edit', label: '조명 편집', icon: 'cube' },
        { id: 'scene.preview', label: '조명 미리보기', icon: 'target' },
      ],
    },
  ],
  Tools: [
    {
      buttons: [
        ...quickButtons('Tools'),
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
