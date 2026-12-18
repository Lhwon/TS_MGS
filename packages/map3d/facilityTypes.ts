/**
 * 파일명: facilityTypes.ts
 * 설명: 설비 문서와 부품, 원본 모델 및 구조물의 공유 데이터 계약
 * 작성자: 이희원
 * 작성일자: 2026-12-12
 */

import type { FloorArea } from './floorAreas'
import type { FloorMarking } from './floorMarkings'
import type { FacilityLightAngles, FacilityLight } from './facilityLights'
import type { SceneResource } from './sceneResources'
import type { SurfaceMaterial } from './surfaceMaterials'

export interface WallDoor {
  id: string
  offset: number
  width: number
  height: number
  kind?: 'door' | 'window' | 'opening'
  sill?: number
  /** 내장 여닫이문의 문짝을 90도 열린 위치에 표시할지 여부 */
  open?: boolean
  /** 벽을 비우고 기존 채움 형상 대신 표시할 배치 식별자 */
  modelId?: string
}

// 편집기와 사용자 화면이 공유하는 평면 좌표 및 높이와 밀리미터 단위 계약
export interface Point3 {
  x: number
  y: number
  z: number
}
export interface FacilityPart {
  id: string
  name: string
  shape: 'box' | 'cylinder'
  position: Point3
  size: Point3
  rotation: number
  tiltX?: number
  tiltY?: number
  color: string
  surface?: SurfaceMaterial
  opacity?: number
  wall?: true
}
/** 내장 바이너리와 외부 리소스 참조를 공통 치수로 표현 */
export type FacilityGlb = { size: Point3; sourceName: string } & (
  { data: string; uri?: never; hash?: never } | (SceneResource & { data?: never })
)

export interface FacilityAsset {
  id: string
  name: string
  kind: 'rack' | 'shelf' | 'equipment' | 'conveyor'
  parts: FacilityPart[]
  catalogCategory?: 'equipment' | 'interior' | 'lighting'
  light?: FacilityLight
  glb?: FacilityGlb
  design?: {
    width: number
    depth: number
    height: number
    bays: number
    levels: number
    frame: number
    color: string
  }
}
export type FacilityCutawayRole = 'wall' | 'ceiling' | 'independent'
// 배치 원점 기준으로 보존하는 건물 단면 및 가공 이력
export interface BuildingFeature {
  origin: Point3
  normal: Point3
  horizontal: Point3
  points: { x: number; y: number }[]
  depth: number
  inset: number
  cut: boolean
  through?: boolean
  opening?: {
    center: { x: number; y: number }
    outward: { x: number; y: number }
    width: number
    height: number
    sill: number
  }
  holes?: { x: number; y: number }[][]
}

export interface BuildingSolid {
  features: BuildingFeature[]
  color: string
  finish: 'matte' | 'metal' | 'glass'
  level: string
  role: 'structure' | 'slab' | 'partition' | 'roof'
}

export interface FacilityInstance {
  solid?: BuildingSolid
  // 직선 벽체 편집 이전의 단면과 배치 축 차이 보관
  wallSource?: BuildingSolid & { turn: number }
  id: string
  assetId: string
  name: string
  position: Point3
  rotation: number
  /** 모델 기본값을 유지하면서 적용하는 배치별 조명 각도 정의 */
  // 개별 배치의 상대 광량과 색온도 재정의
  light?: FacilityLightAngles & { brightness?: number; enabled?: boolean; temperature?: number }
  scale?: Point3
  cutawayRole?: FacilityCutawayRole
  attachedTo?: string
  wallOpacity?: number
  wallDoors?: WallDoor[]
  doorOpen?: boolean
  carrierRotation?: number
  portId?: string
  // 실제 포트 연결을 위한 상대 위치이며 구버전 포트 식별자만 있는 경우에는 메타데이터로 유지하는 정보
  portOffset?: Point3
  nodeId?: number
}
export interface FacilityDocument {
  format: 'bem-map3d'
  version: 1 | 2
  units: 'mm'
  coordinates: 'mgs-xy-z-up'
  mapRef: {
    name: string
    geometryKey: string
  }
  assets: FacilityAsset[]
  instances: FacilityInstance[]
  floors?: FloorArea[]
  floorMarkings?: FloorMarking[]
}
