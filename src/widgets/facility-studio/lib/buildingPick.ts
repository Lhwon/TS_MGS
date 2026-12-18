/**
 * 파일명: buildingPick.ts
 * 설명: 건물 편집용 가시 면과 모서리 및 꼭짓점 선택 좌표 계산
 * 작성자: 이희원
 * 작성일자: 2026-12-17
 */
import * as THREE from 'three'
import { faceRegion } from '../../../entities/facility/lib/buildingFace.ts'
import { snapMeasureHit } from './measureSnap.ts'
import { surfaceHit } from './surfacePlacement.ts'

export interface BuildingInput {
  mode: () => PickMode
  point: (pick: BuildingPick, event: PointerEvent, phase: 'down' | 'move' | 'up') => void
  key: (event: KeyboardEvent) => void
  cancelDrag: () => void
}

export type PickMode = 'object' | 'face' | 'edge' | 'vertex' | 'auto'
export type BuildingPick = ReturnType<typeof buildingPick>

/**
 * 배치 인스턴스의 회전과 배율을 반영한 작업면 및 밀리미터 단위 광선 반환
 * @param hit 기존 편집기의 가시성 검사를 통과한 교차점
 * @param ray 현재 카메라 광선
 * @param camera 작업 카메라
 * @param viewport 캔버스 영역
 * @param event 스냅 위치와 자유 배치 키
 * @param mode 사용자가 지정한 선택 범위
 * @returns 대상 식별자와 선택 요소의 월드 좌표
 */
export const buildingPick = (
  hit: THREE.Intersection | undefined,
  ray: THREE.Ray,
  camera: THREE.PerspectiveCamera,
  viewport: DOMRect,
  event: Pick<PointerEvent, 'clientX' | 'clientY' | 'altKey'>,
  mode: PickMode,
) => {
  const face = surfaceHit(hit, ray.direction)
  const cursor = new THREE.Vector2(
    (2 * (event.clientX - viewport.left)) / viewport.width - 1,
    1 - (2 * (event.clientY - viewport.top)) / viewport.height,
  )
  const auto = mode === 'auto' && !event.altKey
  const vertex =
    hit && (auto || mode === 'vertex')
      ? snapMeasureHit(hit, camera, viewport, cursor, true)
      : undefined
  const edge =
    hit && !vertex && (auto || mode === 'edge')
      ? snapMeasureHit(hit, camera, viewport, cursor, false)
      : undefined
  const snap = vertex ?? edge
  const point = snap?.point ?? hit?.point
  const kind = vertex ? 'vertex' : edge ? 'edge' : mode === 'object' ? 'object' : 'face'
  const sight = ray.clone()
  sight.origin.multiplyScalar(1000)
  const depth = point ? -point.clone().applyMatrix4(camera.matrixWorldInverse).z : 0
  const mmPerPixel =
    (2000 * depth * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2))) / viewport.height
  return {
    mmPerPixel,
    ray: sight,
    surface:
      face && point && (kind === mode || mode === 'auto')
        ? {
            id: face.id,
            // 드래그 시작 시 한 번만 실제 메시에서 경계 추출
            region: () => {
              if (
                !hit ||
                !(hit.object instanceof THREE.InstancedMesh) ||
                hit.instanceId === undefined
              )
                throw new Error('편집할 입체의 면을 선택하세요.')
              const matrix = new THREE.Matrix4()
              hit.object.getMatrixAt(hit.instanceId, matrix)
              matrix
                .premultiply(hit.object.matrixWorld)
                .premultiply(new THREE.Matrix4().makeScale(1000, 1000, 1000))
              return faceRegion(
                hit.object.geometry,
                matrix,
                hit.point.clone().multiplyScalar(1000),
                face.normal,
              )
            },
            normal: face.normal,
            point: point.clone().multiplyScalar(1000),
            kind,
            edge: edge?.edge?.map((p) => p.clone().multiplyScalar(1000)),
          }
        : undefined,
  }
}
