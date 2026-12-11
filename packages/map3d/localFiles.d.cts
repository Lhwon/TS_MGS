/**
 * 파일명: localFiles.d.cts
 * 설명: 장면 파일과 편집 권한을 관리하는 로컬 파일 어댑터 계약
 * 작성자: 이희원
 * 작성일자: 2026-12-11
 */
import type { SceneFile, SceneResource } from './sceneTypes.d.ts' with {
  'resolution-mode': 'import',
}
interface Scene {
  root: string
  refs: Map<string, SceneResource>
  payload: SceneFile
}
type Reader = (reference: SceneResource, image?: boolean) => Promise<Buffer<ArrayBuffer>>
export const openSceneFile: (file: string, editor?: boolean) => Promise<Scene>
export const openMapScene: (folder: string, editor?: boolean) => Promise<Scene | null>
export const createSceneAccess: () => {
  register: (scene: Scene | null) => SceneFile | null
  stage: (bytes: ArrayBuffer, image?: boolean) => Promise<SceneResource>
  read: (reference: SceneResource, grant: string, image?: boolean) => Promise<Buffer<ArrayBuffer>>
  readEditor: Reader
  dispose: () => Promise<void>
}
export const saveMapScene: (
  directory: string,
  name: string,
  content: string,
  read: Reader,
  options: { builtInTexture: string; deployment?: boolean },
) => Promise<{ scene: Scene }>
export const openNamedMapScene: (
  root: string,
  project: string,
  processName: string,
) => Promise<Scene | null>
