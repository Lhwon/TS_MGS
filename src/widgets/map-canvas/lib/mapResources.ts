/**
 * 파일명: mapResources.ts
 * 설명: 지도 토폴로지 전용 리소스 해제
 * 작성자: 이희원
 * 작성일자: 2026-12-12
 */
import * as THREE from 'three'

/**
 * 교체 대상 그룹이 독점하는 자원을 한 번씩 해제한 뒤 장면에서 분리
 * @param group 공용 미리보기와 격자를 제외한 현재 지도 도형 그룹
 */
export const releaseTopology = (group: THREE.Group) => {
  const geometries = new Set<THREE.BufferGeometry>()
  const materials = new Set<THREE.Material>()
  const textures = new Set<THREE.Texture>()
  group.traverse((object) => {
    if (!(
      object instanceof THREE.Mesh ||
      object instanceof THREE.Line ||
      object instanceof THREE.Points
    ))
      return
    geometries.add(object.geometry)
    for (const material of Array.isArray(object.material) ? object.material : [object.material]) {
      materials.add(material)
      if (material instanceof THREE.MeshBasicMaterial && material.map) textures.add(material.map)
    }
    if (object instanceof THREE.InstancedMesh) object.dispose()
  })
  group.clear()
  geometries.forEach((geometry) => geometry.dispose())
  materials.forEach((material) => material.dispose())
  textures.forEach((texture) => texture.dispose())
}
