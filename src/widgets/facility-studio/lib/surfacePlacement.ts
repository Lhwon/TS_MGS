/**
 * 파일명: surfacePlacement.ts
 * 설명: 인스턴스 교차면 방향과 모델 외곽을 사용한 표면 밀착 배치
 * 작성자: 이희원
 * 작성일자: 2026-12-17
 */
import * as THREE from 'three'
import type { Point3 } from '@bem/map3d'

/**
 * 비균일 배율과 회전을 포함한 월드 법선 및 지도 좌표 계산
 * @param hit 가장 가까운 가시 메시 교차점
 * @param direction 카메라 광선 방향
 * @returns 사용자 쪽을 향하는 면과 부착 기준점
 */
export const surfaceHit = (hit: THREE.Intersection | undefined, direction: THREE.Vector3) => {
  if (!hit?.face || hit.instanceId === undefined || !(hit.object instanceof THREE.InstancedMesh))
    return
  const id: unknown = hit.object.userData.ids?.[hit.instanceId]
  if (typeof id !== 'string') return
  const matrix = new THREE.Matrix4()
  hit.object.getMatrixAt(hit.instanceId, matrix)
  matrix.premultiply(hit.object.matrixWorld)
  const normal = hit.face.normal
    .clone()
    .applyNormalMatrix(new THREE.Matrix3().getNormalMatrix(matrix))
  if (normal.dot(direction) > 0) normal.negate()
  const { x, y, z } = hit.point
  return { id, normal, point: { x: x * 1000, y: y * 1000, z: z * 1000 } }
}

/**
 * 표면의 법선에 모델의 뒷면 또는 상하단을 밀착하고 평면 안에서만 좌표 정렬
 * @param surface 지도 좌표계의 교차면
 * @param bounds 모델 원점 기준 외곽
 * @param snap 배치 간격에 따른 좌표 정렬 함수
 * @returns 실제 배치와 윤곽 미리보기가 공유하는 변환
 */
export const surfacePose = (
  { normal, point }: { normal: THREE.Vector3; point: Point3 },
  bounds: THREE.Box3,
  snap: (value: number) => number,
) => {
  const { min, max } = bounds
  if (bounds.isEmpty()) return
  if (Math.abs(normal.z) > 0.9999) {
    const z = point.z - (normal.z > 0 ? min.z : max.z)
    return { position: { x: snap(point.x), y: snap(point.y), z }, rotation: 0 }
  }
  // 수직축 회전만 저장 가능한 문서에서 경사면 배치 방지
  if (Math.abs(normal.z) > 0.0001) return
  const rotation = THREE.MathUtils.radToDeg(Math.atan2(normal.x, -normal.y))
  const along = snap(-point.x * normal.y + point.y * normal.x) - (min.x + max.x) / 2
  const distance = point.x * normal.x + point.y * normal.y + max.y
  const position = {
    x: -normal.y * along + normal.x * distance,
    y: normal.x * along + normal.y * distance,
    z: snap(point.z - (max.z - min.z) / 2) - min.z,
  }
  return { position, rotation }
}
