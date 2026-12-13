/**
 * 파일명: projectFiles.d.mts
 * 설명: 장면 프로젝트 파일 계약
 * 작성자: hwlee
 * 작성일자: 2026-12-04
 */
import type { FacilityAsset, FacilityDocument } from './index'
import type { SceneResource } from './sceneResources'

type Bytes = Uint8Array<ArrayBuffer>
type Resource = Bytes | Promise<Bytes>

interface ProjectFileStorage {
  decodeModel: (data: string) => Bytes
  reference: (value: unknown, image: boolean, catalog?: boolean) => SceneResource
  hash: (bytes: Bytes) => string | Promise<string>
  read: (reference: SceneResource, image: boolean) => Resource
  has: (uri: string, hash: string) => boolean | Promise<boolean>
  put: (uri: string, hash: string, bytes: () => Resource) => Promise<void>
  builtInTexture?: () => Resource
}

/** 프로젝트 저장용 파일 구성 */
export function prepareProjectFiles(
  document: FacilityDocument,
  storage: ProjectFileStorage,
  deployment?: boolean,
): Promise<string>

/** 셔터 개폐 상태 계산 */
export function quickShutterState(asset: FacilityAsset | undefined): 'open' | 'closed' | undefined
