/**
 * 파일명: buildingProjection.ts
 * 설명: 건물 스케치 안내선과 선택한 단면 요소의 좌표 변환
 * 작성자: 이희원
 * 작성일자: 2026-12-17
 */
import { MathUtils, Vector2, Vector3 } from 'three'
import type { FacilityInstance, BuildingFeature, Point3 } from '@bem/map3d'
import { insetProfile, type WorkPlane } from '@/entities/facility/lib/buildingSketch.ts'
import type { BuildingPick } from './buildingPick.ts'

const up = new Vector3(0, 0, 1)

/** 배치 회전이 적용된 로컬 벡터 반환 */
const rotate = (value: Point3, angle: number) =>
  new Vector3(value.x, value.y, value.z).applyAxisAngle(up, MathUtils.degToRad(angle))

/**
 * 입체의 편집 기준면을 지도 위로 복원
 * @param part 배치 인스턴스
 * @param feature 선택한 가공 이력
 * @returns 작업면 좌표 변환과 법선
 */
export const placementPlane = (part: FacilityInstance, feature: BuildingFeature) => {
  const origin = rotate(feature.origin, part.rotation).add(part.position)
  const u = rotate(feature.horizontal, part.rotation)
  const n = rotate(feature.normal, part.rotation)
  const v = n.clone().cross(u)
  const world = ({ x, y }: { x: number; y: number }) =>
    origin.clone().addScaledVector(u, x).addScaledVector(v, y)
  return { n, u, v, origin, world }
}

/**
 * 가공면 위쪽과 아래쪽의 닫힌 윤곽 및 연결선 반환
 * @param frame 선택 작업면
 * @param points 평면 단면
 * @param depth 법선 방향 깊이
 * @param inset 중공 폭
 * @returns 안내선 버퍼에 전달할 선분
 */
export const outline = (
  frame: Pick<WorkPlane, 'world' | 'n'>,
  points: Vector2[],
  depth: number,
  inset = 0,
) => {
  const edges: Vector3[] = []
  const loops = inset && points.length > 2 ? [points, insetProfile(points, inset)] : [points]
  for (const loop of loops) {
    const base = loop.map(frame.world)
    const end = base.map((p) => p.clone().addScaledVector(frame.n, depth))
    base.forEach((point, i) => {
      const next = (i + 1) % base.length
      edges.push(point, base[next], end[i], end[next], point, end[i])
    })
  }
  return edges
}

/**
 * 선택된 정점과 모서리를 실제로 만든 가장 최근 가공 이력 식별
 * @param part 위치와 회전을 반영할 배치
 * @param hit 가시 표면의 선택점
 * @returns 가공 이력 번호와 해당 단면에서 일치하는 점 인덱스
 */
export const profileSelection = (
  part: FacilityInstance,
  hit: NonNullable<BuildingPick['surface']>,
) => {
  if (!part.solid || part.id !== hit.id || !['edge', 'vertex'].includes(hit.kind)) return
  for (let index = part.solid.features.length - 1; index >= 0; index--) {
    const feature = part.solid.features[index]
    if (feature.opening) continue
    const frame = placementPlane(part, feature)
    const indices = (hit.edge ?? [hit.point]).map((p) => {
      const delta = p.clone().sub(frame.origin)
      const depth = delta.dot(frame.n) * (feature.cut ? -1 : 1)
      if (depth < -0.2 || depth > feature.depth + 0.2) return -1
      const xy = new Vector2(delta.dot(frame.u), delta.dot(frame.v))
      return feature.points.findIndex((q) => xy.distanceTo(q) < 0.2)
    })
    if (!indices.includes(-1)) return { index, indices: [...new Set(indices)] }
  }
}
