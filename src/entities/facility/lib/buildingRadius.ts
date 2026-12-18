/**
 * 파일명: buildingRadius.ts
 * 설명: 같은 중심을 공유하는 원호 구간의 법선 이동과 두께 보존
 * 작성자: 이희원
 * 작성일자: 2026-12-17
 */
import { Vector2 } from 'three'
import type { BuildingFeature } from '@bem/map3d'
import { insetProfile } from './buildingSketch.ts'

/**
 * 단면에서 동일한 중심과 각도 간격을 가진 원호를 검출하고 선택한 경계만 이동
 * @param base 원본 돌출 단면
 * @param point 선택한 점의 단면 좌표
 * @param normal 선택한 면의 단면 법선
 * @returns 이동량에 따른 새 단면 계산 함수 또는 일반 평면일 때 미선택
 */
export const radialSurface = (base: BuildingFeature, point: Vector2, normal: Vector2) => {
  const path = base.points.map((p) => new Vector2().copy(p))
  if (path.length < 5 || base.holes?.length || normal.length() < 0.9999) return
  const a = path[0]
  const b = path[1].clone().sub(a)
  const c = path[2].clone().sub(a)
  const det = 2 * b.cross(c)
  if (Math.abs(det) < 1e-6) return
  const center = new Vector2(
    c.y * b.lengthSq() - b.y * c.lengthSq(),
    b.x * c.lengthSq() - c.x * b.lengthSq(),
  )
    .divideScalar(det)
    .add(a)
  const radius = center.distanceTo(a)
  const chord = b.length()
  const outer = path.filter((p) => Math.abs(p.distanceTo(center) - radius) < 0.01)
  const band = outer.length !== path.length
  if (
    outer.length < 5 ||
    chord > radius * 0.75 ||
    outer.some((p, i) => p !== path[i] || (i && Math.abs(p.distanceTo(path[i - 1]) - chord) > 0.01))
  )
    return
  const factor = Math.sqrt(1 - (chord / (2 * radius)) ** 2)
  const inner = band ? path.slice(outer.length).reverse() : []
  const inside = band ? inner[0].distanceTo(center) : radius - base.inset / factor
  if (
    band &&
    (base.inset ||
      inner.length !== outer.length ||
      inner.some((p, i) => p.distanceTo(outer[i].clone().lerp(center, 1 - inside / radius)) > 0.01))
  )
    return

  const projected = point.clone().sub(center).dot(normal)
  const outside = Math.abs(projected - radius * factor) < 0.1
  if (!outside && (!(band || base.inset) || Math.abs(projected + inside * factor) > 0.1)) return
  const closed = Math.abs(outer[0].distanceTo(outer[outer.length - 1]) - chord) < 0.01
  if (!closed && !band && base.inset) return

  /** 모서리 사이의 실제 면 이동량을 중심 반지름 변화로 환산 */
  return (distance: number): BuildingFeature => {
    const next = radius + (outside ? distance / factor : 0)
    const bore = inside - (outside ? 0 : distance / factor)
    if (next < 1 || ((base.inset || band) && (bore < 1 || next - bore < 1)))
      throw new Error('이동 후 곡면 반지름과 벽 두께를 확인하세요.')
    const points = path.map((p, i) => {
      const scale = i < outer.length ? next / radius : bore / inside
      const { x, y } = p.clone().sub(center).multiplyScalar(scale).add(center)
      return { x, y }
    })
    const inset = base.inset ? (next - bore) * factor : 0
    if (inset)
      insetProfile(
        points.map((p) => new Vector2().copy(p)),
        inset,
      )
    return { ...base, points, inset }
  }
}
