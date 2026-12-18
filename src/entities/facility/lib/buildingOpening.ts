/**
 * 파일명: buildingOpening.ts
 * 설명: 벽체의 실제 단면에서 선택한 벽 두께만 통과하는 개구부 계산
 * 작성자: 이희원
 * 작성일자: 2026-12-17
 */
import { Line3, Vector2, Vector3 } from 'three'
import type { BuildingFeature } from '@bem/map3d'
import { containsPoint } from './buildingFace.ts'
import { insetProfile, workPlane, type WorkPlane } from './buildingSketch.ts'

type Opening = NonNullable<BuildingFeature['opening']>
type Section = { left: number; right: number; at: (x: number) => number }

// 벽면과 절삭 메시의 동일 평면 겹침 방지를 위한 밀리미터 여유
const clearance = 0.5

/**
 * 선택 위치의 접선과 법선을 기준으로 폭 방향 구간별 벽 경계 계산
 * @param base 최초 돌출 단면
 * @param opening 부재 로컬 좌표의 중심점과 법선 및 실측 치수
 * @returns 선택한 벽만 통과하는 폐합 윤곽
 * @throws 반대쪽 구조와 구분할 수 없거나 폭이 벽을 벗어난 경우 오류
 */
const openingLoop = (base: BuildingFeature, opening: Opening) => {
  const { width, center, outward } = opening
  const n = new Vector2().copy(outward).normalize()
  const u = new Vector2(-n.y, n.x)
  const outer = base.points.map((p) => new Vector2().copy(p))
  const loops = [outer, ...(base.holes ?? []).map((loop) => loop.map((p) => new Vector2().copy(p)))]
  if (base.inset) loops.push(insetProfile(outer, base.inset))

  // 접선의 각 구간에서 교차선의 순서가 바뀌지 않도록 꼭짓점으로 분할
  const half = width / 2
  const breaks = new Set([-half, 0, half])
  const segments: Section[] = []
  for (const loop of loops) {
    const local = loop.map((p) => {
      const d = p.clone().sub(center)
      return new Vector2(d.dot(u), d.dot(n))
    })
    for (const [i, a] of local.entries()) {
      const b = local[(i + 1) % local.length]
      if (Math.abs(a.x) < half) breaks.add(a.x)
      if (Math.abs(b.x - a.x) < 1e-7) continue
      segments.push({
        left: Math.min(a.x, b.x),
        right: Math.max(a.x, b.x),
        at: (x) => a.y + ((x - a.x) * (b.y - a.y)) / (b.x - a.x),
      })
    }
  }
  const xs = [...breaks].sort((a, b) => a - b)
  const front: Vector2[] = []
  const back: Vector2[] = []
  /** 중심에서 양 끝으로 동일한 벽의 안팎 경계 추적 */
  const trace = (side: number[]) => {
    let previous = 0
    for (let i = 1; i < side.length; i++) {
      const x = side[i]
      const start = side[i - 1]
      if (Math.abs(x - start) < 1e-6) continue
      const mid = (start + x) / 2
      const spans = segments
        .filter((s) => s.left < mid && mid < s.right)
        .sort((a, b) => b.at(mid) - a.at(mid))
      if (start === 0 && spans.length) {
        const fronts = spans.filter((_, index) => index % 2 === 0)
        previous = fronts.reduce((a, b) => (Math.abs(a.at(0)) < Math.abs(b.at(0)) ? a : b)).at(0)
      }
      const j = spans.findIndex(
        (s, index) => index % 2 === 0 && Math.abs(s.at(start) - previous) < clearance,
      )
      const near = spans[j]
      const far = spans[j + 1]
      if (j < 0 || !far || spans.length % 2)
        throw new Error('개구부 폭을 줄이거나 벽의 중앙을 선택하세요.')
      for (const t of [start, x]) {
        const high = near.at(t) + clearance
        const low = far.at(t) - clearance
        if (
          (spans[j - 1] && spans[j - 1].at(t) <= high) ||
          (spans[j + 2] && spans[j + 2].at(t) >= low)
        )
          throw new Error('개구부가 다른 벽에 닿습니다. 폭을 줄이세요.')
        if (front.length && t === start) continue
        front.push(new Vector2(t, high))
        back.push(new Vector2(t, low))
      }
      previous = near.at(x)
    }
  }
  trace(xs.filter((x) => x <= 0).reverse())
  front.reverse()
  back.reverse()
  trace(xs.filter((x) => x >= 0))
  const contour = front.concat(back.reverse())
  // 한쪽 경계에서만 생긴 분할점과 거의 일치하는 점 정리
  return contour
    .filter((p, i) => {
      const a = contour[(i + contour.length - 1) % contour.length]
      const b = contour[(i + 1) % contour.length]
      return p.distanceTo(a) > 0.01 && Math.abs(b.clone().sub(a).cross(p.clone().sub(a))) > 0.00001
    })
    .map((p) => {
      const { x, y } = u.clone().multiplyScalar(p.x).addScaledVector(n, p.y).add(center)
      return { x, y }
    })
}

/**
 * 단면 기준 하단 높이에서 지정한 높이만큼 절삭하는 이력 구성
 * @param base 원본 부재
 * @param opening 해당 단면에 고정된 개구부 명세
 * @returns 도형 편집과 재생에 공통 사용하는 절삭 명세
 */
export const openingFeature = (base: BuildingFeature, opening: Opening): BuildingFeature => {
  const { width, height, sill } = opening
  if (
    ![width, height, sill].every(Number.isFinite) ||
    Math.min(width, height) < 1 ||
    sill < 0 ||
    sill + height > base.depth
  )
    throw new Error('개구부 폭과 높이 및 벽체 높이 범위를 확인하세요.')
  const { x, y, z } = new Vector3().copy(base.origin).addScaledVector(base.normal, sill + height)
  return {
    opening,
    origin: { x, y, z },
    normal: base.normal,
    horizontal: base.horizontal,
    points: openingLoop(base, opening),
    inset: 0,
    cut: true,
    depth: height + (sill === 0 ? clearance : 0),
  }
}

/**
 * 개구부의 안쪽 네 면을 절삭 명세에 연결해 폭과 하단 높이의 재편집 유지
 * @param features 원본 벽과 개구부의 이력
 * @param plane 배치 회전이 적용된 벽체 단면
 * @param point 가시 면 교차점
 * @param normal 선택 면의 월드 법선
 * @returns 선택 면의 미리보기와 한쪽 경계만 이동하는 명세 계산 함수
 */
export const openingFace = (
  features: BuildingFeature[],
  plane: Pick<WorkPlane, 'origin' | 'u' | 'v' | 'n' | 'world'>,
  point: Vector3,
  normal: Vector3,
) => {
  const frame = workPlane(point, normal)
  const delta = point.clone().sub(plane.origin)
  const local = new Vector2(delta.dot(plane.u), delta.dot(plane.v))
  const z = delta.dot(plane.n)
  const vertical = normal.dot(plane.n)
  const tolerance = 0.02
  for (const [index, feature] of features.entries()) {
    const spec = feature.opening
    if (!spec) continue
    const { center, outward, sill, width, height } = spec
    const axis = new Vector2(-outward.y, outward.x)
    const side = axis.x * normal.dot(plane.u) + axis.y * normal.dot(plane.v)
    const bottom = vertical > 0.99999 && Math.abs(z - sill) < tolerance
    const top = vertical < -0.99999 && Math.abs(z - sill - height) < tolerance
    const offset = (p: { x: number; y: number }) =>
      (p.x - center.x) * axis.x + (p.y - center.y) * axis.y
    const jamb =
      Math.abs(side) > 0.99999 &&
      z > sill &&
      z < sill + height &&
      Math.abs(offset(local) + (Math.sign(side) * width) / 2) < tolerance
    if (!bottom && !top && !jamb) continue

    const path: Vector2[] = []
    if (jamb) {
      const ends = feature.points.filter((p) => Math.abs(offset(p) - offset(local)) < tolerance)
      if (ends.length !== 2) continue
      const [a, b] = ends.map((p) => plane.world(p).addScaledVector(plane.n, sill))
      const line = new Line3(a, b)
      const basePoint = point.clone().addScaledVector(plane.n, sill - z)
      if (
        line.closestPointToPoint(basePoint, true, new Vector3()).distanceTo(basePoint) > tolerance
      )
        continue
      path.push(
        ...[
          a,
          b,
          b.clone().addScaledVector(plane.n, height),
          a.clone().addScaledVector(plane.n, height),
        ].map(frame.local),
      )
    } else {
      if (!containsPoint(feature.points, local)) continue
      path.push(
        ...feature.points.map((p) => frame.local(plane.world(p).addScaledVector(plane.n, z))),
      )
    }
    /** 선택한 면의 반대편을 고정하고 변경된 가공 이력 반환 */
    const move = (distance: number) => {
      const next = { ...spec }
      if (jamb) {
        next.width -= distance
        const { x, y } = new Vector2()
          .copy(center)
          .addScaledVector(axis, (Math.sign(side) * distance) / 2)
        next.center = { x, y }
      } else {
        next.height -= distance
        if (bottom) next.sill += distance
      }
      const result = [...features]
      result[index] = openingFeature(features[0], next)
      return result
    }
    return { frame, path, holes: [], move }
  }
}
