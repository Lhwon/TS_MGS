/**
 * 파일명: facilityPicking.ts
 * 설명: 포인터 투영과 배치 객체 및 사각 범위의 가시성 판정
 * 작성자: 이희원
 * 작성일자: 2026-12-12
 */

import * as THREE from 'three'
import type { createFacilityBatches } from './facilityBatches.ts'
/**
 * 광선과 사각 선택에 같은 가림 및 투명도 기준 적용
 * @param renderer 실제 캔버스 크기 기준
 * @param camera 투영에 사용하는 장면 카메라
 * @param registry 모델별 표시 상태
 * @param outlined 외곽선 전용 객체 확인
 * @returns 광선과 선택 판정 함수
 */
export const createFacilityPicking = (
  renderer: THREE.WebGLRenderer,
  camera: THREE.PerspectiveCamera,
  registry: ReturnType<typeof createFacilityBatches>,
  outlined: (id: string) => boolean,
) => {
  const { models, instanceBounds, instanceBindings } = registry
  const ray = new THREE.Raycaster()
  const plane = new THREE.Plane(new THREE.Vector3(0, 0, 1), 0)
  /** 캔버스의 포인터를 현재 카메라의 광선으로 변환 */
  const setPointerRay = (event: Pick<MouseEvent, 'clientX' | 'clientY'>) => {
    const rect = renderer.domElement.getBoundingClientRect()
    ray.setFromCamera(
      new THREE.Vector2(
        ((event.clientX - rect.left) / rect.width) * 2 - 1,
        1 - ((event.clientY - rect.top) / rect.height) * 2,
      ),
      camera,
    )
  }
  /** 렌더링 중인 모델의 가시 표면 중 포인터에 닿은 첫 교차점 확인 */
  const firstModelHit = () =>
    models.visible
      ? ray.intersectObjects(models.children, false).find((item) => {
          const id =
            item.instanceId === undefined ? undefined : item.object.userData.ids[item.instanceId]
          const material = (item.object as THREE.InstancedMesh).material
          return (!id || !outlined(id)) && (Array.isArray(material) || material.opacity > 0)
        })
      : undefined
  /** 드래그 범위를 렌더러 안으로 제한한 화면 픽셀 영역 계산 */
  const dragBounds = (e: PointerEvent, down: { x: number; y: number }) => {
    const rect = renderer.domElement.getBoundingClientRect()
    const x0 = THREE.MathUtils.clamp(down.x - rect.left, 0, rect.width)
    const y0 = THREE.MathUtils.clamp(down.y - rect.top, 0, rect.height)
    const x1 = THREE.MathUtils.clamp(e.clientX - rect.left, 0, rect.width)
    const y1 = THREE.MathUtils.clamp(e.clientY - rect.top, 0, rect.height)
    return {
      left: Math.min(x0, x1),
      top: Math.min(y0, y1),
      width: Math.max(1, Math.abs(x1 - x0)),
      height: Math.max(1, Math.abs(y1 - y0)),
      viewport: rect,
    }
  }

  /** 사각형에 해당하는 카메라 시야를 계산해 겹치는 설비 외곽 조회 */
  const selectInArea = (bounds: ReturnType<typeof dragBounds>) => {
    const { left, top, width, height, viewport } = bounds
    if (!models.visible || !viewport.width || !viewport.height) return []
    const sx = viewport.width / width
    const sy = viewport.height / height
    const crop = new THREE.Matrix4().set(
      sx,
      0,
      0,
      (viewport.width - 2 * left - width) / width,
      0,
      sy,
      0,
      (2 * top + height - viewport.height) / height,
      0,
      0,
      1,
      0,
      0,
      0,
      0,
      1,
    )
    camera.updateMatrixWorld()
    const frustum = new THREE.Frustum().setFromProjectionMatrix(
      crop.multiply(camera.projectionMatrix).multiply(camera.matrixWorldInverse),
    )
    return [...instanceBounds]
      .filter(
        ([id, bounds]) =>
          !outlined(id) &&
          frustum.intersectsBox(bounds) &&
          instanceBindings
            .get(id)
            ?.some(({ mesh }) => Array.isArray(mesh.material) || mesh.material.opacity > 0),
      )
      .map(([id]) => id)
  }

  return { ray, plane, setPointerRay, firstModelHit, dragBounds, selectInArea }
}
