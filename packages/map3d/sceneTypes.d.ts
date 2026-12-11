/**
 * 파일명: sceneTypes.d.ts
 * 설명: 장면 파일과 리소스 참조의 공유 계약
 * 작성자: 이희원
 * 작성일자: 2026-12-11
 */
export type SceneResource = { uri: string; hash: string }
export type SceneResourceReader = (reference: SceneResource) => Promise<ArrayBuffer>
export type SceneFile = {
  name: string
  content: string
  library?: string | null
  catalog?: string
  grant?: string
}
