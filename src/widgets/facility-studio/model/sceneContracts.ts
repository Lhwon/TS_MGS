/**
 * 파일명: sceneContracts.ts
 * 설명: 화면 활성화 이전에도 검색 가능한 설비 명령과 실제 실행 인수의 공통 계약
 * 작성자: 이희원
 * 작성일자: 2026-12-18
 */

import { MAX_FLOOR_POINTS, maxLightTemperature, minLightTemperature } from '@bem/map3d'
import {
  facilityMenus as menus,
  quickSceneCommands,
} from '@/features/facility-editor/model/facilityMenu.ts'
import { transformSnapSteps } from '../lib/transformSnap.ts'
import type { CommandDefinition } from '@/shared/lib/input/commands.ts'

// 화면 편집기에서 검증하는 거리와 점 목록의 동일 범위 적용
const number = { type: 'number', minimum: -1e9, maximum: 1e9 } as const
const positive = { type: 'number', minimum: 1, maximum: 1e9 } as const
const heightMm = { ...positive, unit: 'mm', description: '높이' } as const
const pointNames = ['x1', 'y1', 'x2', 'y2'] as const
const points = { x1: number, y1: number, x2: number, y2: number }

// 실행 함수와 화면 상태는 열린 작업 공간에서만 결합
export const sceneContracts = {
  projectOpen: {
    id: 'scene.project-open',
    label: '설계 프로젝트 열기',
    category: 'File',
    description: '기존 파일 선택과 미저장 변경 확인을 유지하며 실제 파일 로딩 결과 반환',
    effect: 'dialog',
  },
  projectSave: {
    id: 'scene.project-save',
    label: '설계 프로젝트 저장',
    category: 'File',
    description:
      '기존 현재 고객사 경로에 삼차원 설계 저장. 데스크톱 저장 응답으로만 완료 판정하며 다운로드 요청은 저장 완료가 아님',
    effect: 'dialog',
  },
  export: {
    id: 'scene.export',
    label: '삼차원 운영 데이터 추출',
    category: 'File',
    description: '기존 운영 데이터 추출과 파일 선택 및 리소스 저장 방식 유지',
    effect: 'dialog',
  },
  menu: {
    id: 'scene.menu',
    label: '3D 작업 메뉴 선택',
    category: '3D/Workspace',
    description: '기존 리본 메뉴 전환이며 문서 편집 완료가 아님',
    effect: 'view',
    parameters: {
      menu: {
        type: 'string',
        enum: menus,
      },
    },
    required: ['menu'],
  },
  workspace: {
    id: 'scene.workspace',
    label: '설비 배치 및 건물 편집 전환',
    category: '3D/Workspace',
    description: '기존 작업 모드 전환 실행',
    effect: 'view',
    parameters: {
      mode: {
        type: 'string',
        enum: ['equipment', 'building'],
      },
    },
    required: ['mode'],
  },
  snap: {
    id: 'scene.snap',
    label: '스냅 간격 설정',
    category: '3D/Workspace',
    description: '기존 스냅 간격 선택과 동일한 밀리미터 값 적용',
    effect: 'view',
    parameters: {
      step: {
        type: 'number',
        enum: transformSnapSteps,
      },
    },
    required: ['step'],
  },
  select: {
    id: 'scene.select',
    label: '3D 배치 객체 선택',
    category: '3D/Selection',
    description: '조회한 실제 배치 식별자로 선택 상태 동기화',
    effect: 'view',
    parameters: {
      ids: {
        type: 'array',
        items: {
          type: 'string',
        },
        maxItems: 200,
      },
    },
    required: ['ids'],
  },
  focusSelection: {
    id: 'scene.focus-selection',
    label: '선택 객체 보기',
    category: '3D/ViewTools',
    description: '기존 선택 객체 카메라 맞춤 실행',
    effect: 'view',
  },
  catalogModels: {
    id: 'scene.catalog-models',
    label: '모델 카탈로그 검색',
    category: '3D/Facility',
    description: '기존 카탈로그를 조회하며 GLB 바이너리 없이 식별자 이름 크기 및 조명 설정 반환',
    effect: 'view',
    parameters: {
      query: {
        type: 'string',
      },
      offset: {
        type: 'number',
        minimum: 0,
      },
      limit: {
        type: 'number',
        minimum: 1,
        maximum: 50,
      },
    },
  },
  modelSelect: {
    id: 'scene.model-select',
    resolves: ['scene.catalog'],
    label: '배치할 카탈로그 모델 선택',
    category: '3D/Facility',
    description:
      '조회한 모델 식별자로 기존 카탈로그 선택 실행. 이후 배치 좌표나 포트를 지정하여 실제 배치 필요',
    effect: 'view',
    parameters: {
      assetId: {
        type: 'string',
      },
    },
    required: ['assetId'],
  },
  placePort: {
    id: 'scene.place-port',
    resolves: ['scene.catalog', 'scene.model-select'],
    label: '선택 모델을 포트에 배치',
    category: '3D/Facility',
    description: '기존 포트 배치 함수로 실제 객체 추가',
    effect: 'edit',
    parameters: {
      portId: {
        type: 'string',
      },
    },
    required: ['portId'],
  },
  glbImport: {
    id: 'scene.glb-import',
    label: 'GLB 파일 등록 화면',
    category: '3D/Facility',
    description: '기존 GLB 등록 화면 표시이며 사용자 파일 선택과 등록 확정 필요',
    effect: 'dialog',
  },
  ceilingDisplay: {
    id: 'scene.ceiling-display',
    label: '구조 배치의 천장 표시',
    category: '3D/Building',
    description:
      '구조 배치에서 천장과 부착 모델을 전체 표시하거나 윤곽으로 표시. 설계 데이터와 조명 발광 설정 유지',
    effect: 'view',
    parameters: {
      visible: {
        type: 'boolean',
      },
    },
    required: ['visible'],
  },
  buildingView: {
    id: 'scene.building-view',
    label: '건물 구조 및 벽 정면과 천장 배치도',
    category: '3D/Building',
    description: '기존 건물 편집 화면 전환 및 선택한 벽 또는 천장 지정',
    effect: 'view',
    parameters: {
      view: {
        type: 'string',
        enum: ['structure', 'wall', 'ceiling'],
      },
      hostId: {
        type: 'string',
      },
    },
    required: ['view'],
  },
  mount: {
    id: 'scene.mount',
    resolves: ['scene.catalog', 'scene.model-select'],
    label: '모델을 벽이나 천장에 밀착 배치',
    category: '3D/Building',
    description:
      '기존 부착 계산과 검증 및 배치 함수 사용. 벽 x는 중심 기준 가로 오프셋 y는 바닥 기준 모델 중심 높이. 천장 x y는 중심 기준 평면 좌표. 밀리미터 단위이며 kind door window는 벽 GLB 개구부 전용',
    effect: 'edit',
    parameters: {
      assetId: {
        type: 'string',
      },
      hostId: {
        type: 'string',
      },
      x: number,
      y: number,
      kind: {
        type: 'string',
        enum: ['surface', 'door', 'window'],
      },
      rear: {
        type: 'boolean',
      },
      free: {
        type: 'boolean',
      },
    },
    required: ['assetId', 'hostId', 'x', 'y'],
  },
  pose: {
    id: 'scene.pose',
    label: '선택 객체 위치 회전 크기 및 연결 속성 적용',
    category: '3D/Inspector',
    description:
      '기존 속성 적용 함수 재사용이며 위치와 치수는 밀리미터 회전은 도 단위. 크기는 width depth height 중 필요한 축만 지정',
    effect: 'edit',
    parameters: {
      name: {
        type: 'string',
      },
      x: number,
      y: number,
      z: number,
      rotation: number,
      width: positive,
      depth: positive,
      height: positive,
      portId: {
        type: 'string',
      },
      nodeId: {
        type: 'string',
      },
      cutawayRole: {
        type: 'string',
        enum: ['auto', 'wall', 'ceiling', 'independent'],
      },
      attachedTo: {
        type: 'string',
      },
    },
  },
  catalog: {
    id: 'scene.catalog',
    label: 'GLB 모델 카탈로그 열기',
    category: '3D/Facility',
    description: '기존 카탈로그 표시이며 모델 배치는 아직 수행하지 않음',
    effect: 'dialog',
    parameters: {
      category: {
        type: 'string',
        enum: ['equipment', 'interior', 'lighting'],
      },
    },
  },
  designer: {
    id: 'scene.designer',
    label: '새 모델 디자인',
    category: '3D/Facility',
    description:
      '기존 모델 디자인 창 열기. 모델 생성 완료가 아니며 치수나 부품 지정은 edit_equipment 도구 활용',
    effect: 'dialog',
  },
  duplicate: {
    id: 'scene.duplicate',
    label: '선택 배치 복제',
    category: '3D/Facility',
    description: '기존 복제 함수와 실행 취소 이력 사용',
    effect: 'edit',
  },
  remove: {
    id: 'scene.remove',
    label: '선택 배치 삭제',
    category: '3D/Facility',
    description: '기존 삭제 함수와 실행 취소 이력 사용',
    effect: 'edit',
  },
  placeCenter: {
    id: 'scene.place-center',
    resolves: ['scene.catalog', 'scene.model-select'],
    label: '선택 모델 중앙 배치',
    category: '3D/Facility',
    description: '기존 지도 중심 배치 함수 사용',
    effect: 'edit',
  },
  preview: {
    id: 'scene.preview',
    label: '현장 미리보기 전환',
    category: '3D/ViewTools',
    description: '기존 현장 미리보기 전환 실행',
    effect: 'view',
    parameters: {
      enabled: {
        type: 'boolean',
      },
    },
    required: ['enabled'],
  },
  lightAngles: {
    id: 'scene.light-angles',
    label: '배치 조명 각도 설정',
    category: '3D/Lighting',
    description:
      '같은 모델의 다른 조명은 유지하면서 배치 식별자에 빛의 방향과 기울기 및 전체 배광각과 경계 부드러움 적용',
    effect: 'edit',
    parameters: {
      instanceId: {
        type: 'string',
      },
      direction: {
        type: 'number',
        minimum: 0,
        maximum: 360,
      },
      tilt: {
        type: 'number',
        minimum: 0,
        maximum: 90,
      },
      beamAngle: {
        type: 'number',
        minimum: 1,
        maximum: 160,
      },
      penumbra: {
        type: 'number',
        minimum: 0,
        maximum: 1,
      },
    },
    required: ['instanceId'],
  },
  lightSettings: {
    id: 'scene.light-settings',
    label: '조명 색온도 및 유형 설정',
    category: '3D/Lighting',
    description: '조회한 조명 모델 식별자의 기존 조명 설정 적용 함수를 사용하며 Kelvin 단위 입력',
    effect: 'edit',
    parameters: {
      assetId: {
        type: 'string',
        description: '조명 모델의 assetId 사용. 배치 객체의 instanceId와 구별',
      },
      temperature: {
        type: 'number',
        minimum: minLightTemperature,
        maximum: maxLightTemperature,
      },
      kind: {
        type: 'string',
        enum: ['spot', 'line'],
      },
    },
    required: ['assetId', 'temperature'],
  },
  solidProfile: {
    id: 'scene.solid-profile',
    label: '건물 단면 돌출 및 절삭',
    category: '3D/Building',
    description:
      'XY 수평면에 지도 좌표 [x,y,x,y,…]의 단순 폐합 윤곽을 지정. new는 새 입체, add는 합치기, cut은 지정 고도부터 아래로 절삭. 기존 입체 가공은 targetId 필요',
    effect: 'edit',
    parameters: {
      coordinates: { type: 'array', items: { ...number, unit: 'mm' }, maxItems: 512 },
      elevation: { ...number, unit: 'mm' },
      depth: { ...heightMm, maximum: 100000 },
      inset: { type: 'number', unit: 'mm', minimum: 0, maximum: 100000 },
      operation: { type: 'string', enum: ['new', 'add', 'cut'] },
      targetId: { type: 'string' },
      level: { type: 'string' },
      color: { type: 'string' },
    },
    required: ['coordinates', 'elevation', 'depth', 'operation'],
  },
  solidArray: {
    id: 'scene.solid-array',
    label: '건물 입체 배열',
    description: '선택 입체의 대상 ID와 간격 및 원본 포함 수량으로 반복 배치',
    category: '3D/Building',
    effect: 'edit',
    parameters: {
      id: { type: 'string' },
      x: { ...number, unit: 'mm' },
      y: { ...number, unit: 'mm' },
      z: { ...number, unit: 'mm' },
      count: { type: 'number', minimum: 2, maximum: 1000 },
    },
    required: ['id', 'x', 'y', 'z', 'count'],
  },
  wallCreate: {
    id: 'scene.wall-create',
    label: '두 점으로 벽체 생성',
    category: '3D/Building',
    description: '기존 벽 그리기 확정 함수를 재사용. 모든 좌표와 높이 및 두께는 밀리미터',
    effect: 'edit',
    parameters: {
      ...points,
      height: heightMm,
      thickness: { ...positive, unit: 'mm', description: '두께' },
    },
    required: [...pointNames, 'height', 'thickness'],
  },
  ceilingCreate: {
    id: 'scene.ceiling-create',
    label: '두 모서리로 천장 생성',
    category: '3D/Building',
    description: '기존 천장 그리기 확정 함수를 재사용하며 좌표와 높이는 밀리미터',
    effect: 'edit',
    parameters: {
      ...points,
      height: heightMm,
    },
    required: [...pointNames, 'height'],
  },
  floorCreate: {
    id: 'scene.floor-create',
    label: '꼭짓점으로 바닥 생성',
    category: '3D/Building',
    description:
      '기존 바닥 경계 적용 함수 재사용. points 배열은 밀리미터 좌표를 x y 순서로 반복하며 최소 세 꼭짓점 필요',
    effect: 'edit',
    parameters: {
      points: {
        type: 'array',
        items: number,
        maxItems: MAX_FLOOR_POINTS * 2,
      },
    },
    required: ['points'],
  },
} as const satisfies Record<string, CommandDefinition>

/**
 * 현재 리본과 탐색 목록에서 공유하는 빠른 명령 규격 반환
 * @param action 표시할 명령
 * @returns 실행 환경에 독립적인 정의
 */
export const quickContract = (action: { id: string; label: string }): CommandDefinition => ({
  id: action.id,
  label: action.label,
  category: '3D/ViewTools',
  repeatable: action.id === 'scene.scene-undo' || action.id === 'scene.scene-redo',
  description: '현재 리본과 빠른 실행의 동일 기능 실행',
  effect:
    action.id === 'scene.measure-tool'
      ? 'interactive'
      : action.id === 'scene.scene-undo' || action.id === 'scene.scene-redo'
        ? 'edit'
        : 'view',
})
export const sceneCatalog = [
  ...Object.values(sceneContracts),
  ...quickSceneCommands.map(quickContract),
]
