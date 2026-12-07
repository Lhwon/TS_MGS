/**
  ● 파일명: selectionResize.ts
  ● 설명: 선택한 설비와 부착물에 공통 배율 및 배치 기준점 적용
  ● 작성자: 이희원
  ● 작성일자: 2026-12-03
 */
import {
  facilityScaleLimits,
  type FacilityAsset,
  type FacilityInstance,
  type Point3,
} from '@bem/map3d'

// 배치 크기와 배율의 검증에 사용하는 모델 축 목록
const axes = ['x', 'y', 'z'] as const

// 별도 배율이 저장되지 않은 설비에 사용하는 원본 크기 비율
const unitScale = { x: 1, y: 1, z: 1 }

/**
 * 선택 객체와 해당 구조물의 부착물 전체가 허용하는 공통 조절 범위 계산
 *
 * @param instances 현재 문서의 설비 배치 목록
 * @param assets 모델의 배율 제한을 조회할 라이브러리 목록
 * @param selection 사용자가 선택한 설비 식별자 목록
 * @returns 유효한 선택의 일괄 조절 대상과 최소 및 최대 배율
 */
export const selectionResizeTargets = (
  instances: readonly FacilityInstance[],
  assets: readonly FacilityAsset[],
  selection: readonly string[],
) => {
  if (selection.length < 2) return
  const ids = new Set(selection)
  const selected = instances.filter(({ id }) => ids.has(id))

  // 기준 구조물을 함께 선택하지 않은 부착물의 독립 크기 조절 차단
  if (
    selected.length !== ids.size ||
    selected.some(({ attachedTo }) => attachedTo && !ids.has(attachedTo))
  )
    return

  const models = new Map(assets.map((asset) => [asset.id, asset]))
  const targets = instances.filter(
    ({ id, attachedTo }) => ids.has(id) || (attachedTo && ids.has(attachedTo)),
  )

  // 대상 전체에 공통으로 적용할 수 있는 배율의 교집합 계산
  let minimum = 0
  let maximum = Infinity
  for (const instance of targets) {
    const scale = instance.scale ?? unitScale
    const limits = facilityScaleLimits(models.get(instance.assetId)?.glb?.size)
    for (const axis of axes) {
      minimum = Math.max(minimum, limits.minimum[axis] / scale[axis])
      maximum = Math.min(maximum, limits.maximum[axis] / scale[axis])
    }
    for (const opening of instance.wallDoors ?? [])
      minimum = Math.max(minimum, 100 / opening.width, 200 / opening.height)
  }
  return { targets, minimum, maximum }
}

/**
 * 공통 기준점에서 위치와 크기를 같은 비율로 변환하고 구조물의 부착 관계 유지
 *
 * @param instances 실제 맵 좌표를 적용한 일괄 조절 대상
 * @param anchor 조절 전후에 유지하는 지도 기준점
 * @param factor 대상 전체에 적용할 크기 변경 비율
 * @returns 변형된 배치와 개구부 목록
 */
export const resizeFacilitySelection = (
  instances: readonly FacilityInstance[],
  anchor: Point3,
  factor: number,
) => {
  /**
   * 공통 기준점에서 배율을 적용한 배치 원점의 정수 좌표 계산
   *
   * @param point 조절 전 배치 원점
   * @returns 밀리미터 단위의 변형 좌표
   */
  const positionOf = (point: Point3) => ({
    x: Math.round(anchor.x + (point.x - anchor.x) * factor) + 0,
    y: Math.round(anchor.y + (point.y - anchor.y) * factor) + 0,
    z: Math.round(anchor.z + (point.z - anchor.z) * factor) + 0,
  })
  // 부착물의 위치를 기준 구조물에 맞추기 위한 식별자별 원본 배치 조회
  const byId = new Map(instances.map((instance) => [instance.id, instance]))

  return instances.map((instance) => {
    const parent = instance.attachedTo && byId.get(instance.attachedTo)
    let position = positionOf(instance.position)
    if (parent) {
      // 기준 구조물의 반올림 오차를 부착물에도 함께 적용해 연결면 유지
      const base = positionOf(parent.position)
      const offset = parent.position
      position = {
        x: base.x + (instance.position.x - offset.x) * factor,
        y: base.y + (instance.position.y - offset.y) * factor,
        z: base.z + (instance.position.z - offset.z) * factor,
      }
    }

    const scale = instance.scale ?? unitScale
    return {
      ...instance,
      position,
      scale: { x: scale.x * factor, y: scale.y * factor, z: scale.z * factor },
      ...(instance.wallDoors
        ? {
            wallDoors: instance.wallDoors.map((opening) => ({
              ...opening,
              offset: opening.offset * factor,
              width: Math.max(100, opening.width * factor),
              height: Math.max(200, opening.height * factor),
              ...(opening.sill === undefined ? {} : { sill: opening.sill * factor }),
            })),
          }
        : {}),
    }
  })
}
