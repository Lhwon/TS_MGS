/**
 * 파일명: buildingSolid.ts
 * 설명: 평면 윤곽의 돌출과 가공 이력 재생 및 표시용 GLB 구성
 * 작성자: 이희원
 * 작성일자: 2026-12-17
 */
import * as THREE from 'three'
import { Brush, Evaluator, ADDITION, SUBTRACTION, computeMeshVolume } from 'three-bvh-csg'
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js'
import type { BuildingFeature, BuildingSolid, Point3 } from '@bem/map3d'
import { openingFeature } from './buildingOpening.ts'
import type { faceRegion } from './buildingFace.ts'
import { insetProfile, moveProfileFace, type WorkPlane } from './buildingSketch.ts'

/** 직렬화 가능한 밀리미터 좌표 반환 */
export const coordinates = ({ x, y, z }: Point3) => ({ x, y, z })

/** 편집 명세의 좌표를 계산용 벡터로 변환 */
export const vector = ({ x, y, z }: Point3) => new THREE.Vector3(x, y, z)

/**
 * 화면 작업면을 배치 회전 및 원점 기준으로 역변환
 * @param frame 지도 기준 작업면
 * @param points 작업면의 단면
 * @param depth 가공 거리
 * @param inset 안쪽 윤곽 간격
 * @param cut 안쪽 절삭 여부
 * @param placement 대상 모델의 배치
 * @returns 복사와 회전 후에도 재사용할 로컬 형상 명세
 */
export const makeFeature = (
  frame: WorkPlane,
  points: THREE.Vector2[],
  depth: number,
  inset: number,
  cut: boolean,
  placement?: { position: Point3; rotation: number },
): BuildingFeature => {
  const local = (p: THREE.Vector3) =>
    coordinates(
      p
        .clone()
        .applyAxisAngle(
          new THREE.Vector3(0, 0, 1),
          -THREE.MathUtils.degToRad(placement?.rotation ?? 0),
        ),
    )
  return {
    origin: local(frame.origin.clone().sub(placement ? vector(placement.position) : frame.origin)),
    normal: local(frame.n),
    horizontal: local(frame.u),
    points: points.map(({ x, y }) => ({ x, y })),
    depth,
    inset,
    cut,
  }
}

/**
 * 선택한 연결 영역의 경계와 구멍을 반영한 밀기·당기기 명세 계산
 * @param features 원본 입체의 이력
 * @param face 가시 메시에서 선택한 단일 연결면
 * @param distance 바깥 법선을 기준으로 한 이동량
 * @param placement 배치 위치와 회전각
 * @returns 원본을 유지한 새 가공 이력
 */
export const moveSolidFace = (
  features: BuildingFeature[],
  face: ReturnType<typeof faceRegion>,
  distance: number,
  placement: { position: Point3; rotation: number },
) => {
  const [base, ...rest] = features
  const cut = distance < 0
  const feature = makeFeature(face.frame, face.path, Math.abs(distance), 0, cut, placement)
  if (rest.every((item) => item.opening && item.opening.height < base.depth)) {
    const updated = moveProfileFace(base, feature, distance)
    if (updated) return [updated, ...rest]
  }

  // 표시용 GLB의 단정밀도 오차로 인해 절삭 후 기존 면이 얇게 남는 현상 방지
  const margin = 0.02
  const contour = (path: THREE.Vector2[], offset: number) =>
    (cut ? insetProfile(path, offset) : path).map(({ x, y }) => ({ x, y }))
  if (cut) feature.points = contour(face.path, -margin)
  else {
    // 합집합은 맞닿는 면에서만 겹치도록 시작점을 이동하고 끝면 위치 유지
    feature.origin = coordinates(
      vector(feature.origin).addScaledVector(vector(feature.normal), -margin),
    )
    feature.depth += margin
  }
  if (face.holes.length) feature.holes = face.holes.map((path) => contour(path, margin))
  return [...features, feature]
}

/** 세 점의 방향을 통한 선분 교차 및 접촉 검사 */
const crosses = (a: THREE.Vector2, b: THREE.Vector2, c: THREE.Vector2, d: THREE.Vector2) => {
  const side = (p: THREE.Vector2, q: THREE.Vector2, r: THREE.Vector2) =>
    q.clone().sub(p).cross(r.clone().sub(p))
  return (
    new THREE.Box2().setFromPoints([a, b]).intersectsBox(new THREE.Box2().setFromPoints([c, d])) &&
    side(a, b, c) * side(a, b, d) <= 0 &&
    side(c, d, a) * side(c, d, b) <= 0
  )
}

/** 영면적과 겹침 및 자기 교차 윤곽 거부 */
const checkLoop = (loop: THREE.Vector2[]) => {
  if (loop.length < 3 || loop.length > 256 || Math.abs(THREE.ShapeUtils.area(loop)) < 1)
    throw new Error('면적이 있는 윤곽을 지정하세요.')
  for (const [i, a] of loop.entries()) {
    const b = loop[(i + 1) % loop.length]
    if (!Number.isFinite(a.x + a.y) || a.distanceTo(b) < 0.01)
      throw new Error('겹친 점을 제거하세요.')
    for (let j = i + 2; j < loop.length; j++) {
      if (i === 0 && j === loop.length - 1) continue
      if (crosses(a, b, loop[j], loop[(j + 1) % loop.length]))
        throw new Error('윤곽선이 서로 교차합니다.')
    }
  }
}

/**
 * 법선과 수평축 기준의 중공 또는 단일 돌출 메시 생성
 * @param feature 로컬 작업면과 단면
 * @returns 배치 좌표계의 가공 브러시
 */
const extrude = (feature: BuildingFeature) => {
  const { depth, inset, cut } = feature
  if (
    !Number.isFinite(depth) ||
    !Number.isFinite(inset) ||
    depth < 1 ||
    depth > 200000 ||
    inset < 0
  )
    throw new Error('가공 깊이와 옵셋을 확인하세요.')
  const loop = feature.points.map((p) => new THREE.Vector2(p.x, p.y))
  checkLoop(loop)
  const shape = new THREE.Shape(loop)
  const holes = inset
    ? [insetProfile(loop, inset)]
    : (feature.holes ?? []).map((path) => path.map((p) => new THREE.Vector2(p.x, p.y)))
  for (const hole of holes) {
    checkLoop(hole)
    if (
      hole.some((p, i) =>
        loop.some((q, j) =>
          crosses(p, hole[(i + 1) % hole.length], q, loop[(j + 1) % loop.length]),
        ),
      )
    )
      throw new Error('내부 경계가 외곽과 겹칩니다.')
    shape.holes.push(new THREE.Path(hole))
  }
  const u = vector(feature.horizontal)
  const n = vector(feature.normal)
  const basis = new THREE.Matrix4()
    .makeBasis(u, n.clone().cross(u), n)
    .setPosition(vector(feature.origin))
  const geometry = new THREE.ExtrudeGeometry(shape, {
    // 벽 개구부의 절삭 여유는 단면에서 확보하므로 상단 실측 높이 유지
    depth: depth + (cut && !feature.opening ? 0.05 : 0),
    bevelEnabled: false,
  })
  if (cut) geometry.translate(0, 0, -depth)
  geometry.applyMatrix4(basis)
  geometry.clearGroups()
  return new Brush(geometry)
}

/**
 * 편집 이력에 따라 합집합과 차집합을 순차 적용하고 변화가 없는 연산 차단
 * @param features 첫 돌출을 포함한 가공 이력
 * @returns 호출자가 해제할 메시
 */
export const buildSolid = (features: BuildingFeature[]) => {
  if (!features.length || features.length > 32 || features[0].cut)
    throw new Error('기본 입체와 가공 횟수를 확인하세요.')
  const evaluator = new Evaluator()
  evaluator.useGroups = false
  let body = extrude(features[0])
  try {
    let volume = computeMeshVolume(body)
    for (const feature of features.slice(1)) {
      const tool = extrude(feature)
      try {
        if (
          !feature.cut &&
          !new THREE.Box3().setFromObject(body).intersectsBox(new THREE.Box3().setFromObject(tool))
        )
          throw new Error('합칠 단면이 입체와 떨어져 있습니다.')
        const result = evaluator.evaluate(body, tool, feature.cut ? SUBTRACTION : ADDITION)
        body.geometry.dispose()
        body = result
        const next = computeMeshVolume(body)
        if (
          !Number.isFinite(next) ||
          next < 1 ||
          (feature.cut ? volume - next : next - volume) < 0.01
        )
          throw new Error('가공 영역이 대상과 겹치지 않거나 입체 전체가 사라집니다.')
        if (body.geometry.getAttribute('position').count > 200000)
          throw new Error('가공이 너무 복잡합니다. 단면을 나눠 주세요.')
        volume = next
      } finally {
        tool.geometry.dispose()
      }
    }
    return body.geometry
  } catch (error) {
    body.geometry.dispose()
    throw error
  }
}

/**
 * 배치 기준점을 바닥 중심으로 정규화하고 표준 Y축 높이 GLB로 변환
 * @param model 재현 가능한 가공 이력과 표면 속성
 * @returns 외부 뷰어용 바이너리 및 위치 보정값과 실제 크기
 */
export const exportSolid = async (model: BuildingSolid) => {
  // 단면 또는 높이 변경 시 기존 개구부의 폭과 하단 기준을 유지하며 절삭 경계 재산출
  const history = model.features.map((feature) =>
    feature.opening ? openingFeature(model.features[0], feature.opening) : feature,
  )
  const geometry = buildSolid(history)
  const glass = model.finish === 'glass'
  const metal = model.finish === 'metal'
  const material = new THREE.MeshStandardMaterial({
    color: model.color,
    metalness: metal ? 0.65 : 0,
    roughness: metal ? 0.32 : 0.72,
    transparent: glass,
    opacity: glass ? 0.4 : 1,
  })
  try {
    geometry.computeBoundingBox()
    const box = geometry.boundingBox
    if (!box || box.isEmpty()) throw new Error('입체 경계를 계산하지 못했습니다.')
    const size = coordinates(box.getSize(new THREE.Vector3()))
    const shift = box.getCenter(new THREE.Vector3())
    shift.z = box.min.z
    geometry
      .translate(-shift.x, -shift.y, -shift.z)
      .scale(0.001, 0.001, 0.001)
      .rotateX(-Math.PI / 2)
    const bytes = await new GLTFExporter().parseAsync(new THREE.Mesh(geometry, material), {
      binary: true,
    })
    if (!(bytes instanceof ArrayBuffer)) throw new Error('입체 변환에 실패했습니다.')
    const features = history.map((f) => ({
      ...f,
      origin: coordinates(vector(f.origin).sub(shift)),
    }))
    return { bytes, size, shift, solid: { ...model, features } }
  } finally {
    geometry.dispose()
    material.dispose()
  }
}
