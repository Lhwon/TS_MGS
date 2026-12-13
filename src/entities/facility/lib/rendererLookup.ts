/**
 * 파일명: rendererLookup.ts
 * 설명: 설비 렌더러 종료 시 물리 재질의 공용 조회 텍스처 참조 정리
 * 작성자: 이희원
 * 작성일자: 2026-12-12
 */
import { Mesh, Texture, type Object3D, type WebGLRenderer } from 'three'

// Three r186의 공용 LUT가 폐기된 렌더러의 dispose 구독을 계속 유지하는 문제 방지
let lookup: Texture | undefined

/** 렌더링된 재질에서 공유 조회표 식별, Three 내부 계약이 달라진 경우 접근 생략 */
export const rememberLookup = (renderer: WebGLRenderer, root: Object3D) => {
  if (lookup) return
  root.traverse((object) => {
    if (lookup || !(object instanceof Mesh)) return
    const materials = Array.isArray(object.material) ? object.material : [object.material]
    for (const material of materials) {
      if (!renderer.properties.has(material)) continue
      const state = renderer.properties.get(material)
      if (!state || typeof state !== 'object' || !('uniforms' in state)) continue
      const uniforms = state.uniforms
      if (!uniforms || typeof uniforms !== 'object' || !('dfgLUT' in uniforms)) continue
      const slot = uniforms.dfgLUT
      if (!slot || typeof slot !== 'object' || !('value' in slot)) continue
      if (slot.value instanceof Texture && slot.value.name === 'DFG_LUT') lookup = slot.value
    }
  })
}

/** 렌더러의 속성 저장소가 사라지기 전에 조회표 연결 해제 및 다른 활성 화면의 재업로드 예약 */
export const releaseLookup = (renderer: WebGLRenderer, root: Object3D) => {
  rememberLookup(renderer, root)
  if (!lookup || !renderer.properties.has(lookup)) return
  lookup.dispose()
  lookup.needsUpdate = true
}
