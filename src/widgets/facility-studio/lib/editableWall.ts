/**
 * 파일명: editableWall.ts
 * 설명: 직육면체로 검증된 외부 모델에서 선택한 직선 벽과 나머지 부품 분리
 * 작성자: 이희원
 * 작성일자: 2026-12-17
 */
import * as THREE from 'three'
import {
  wallWorldPoint,
  type FacilityAsset,
  type FacilityDocument,
  type FacilityPart,
  type FacilityInstance,
} from '@bem/map3d'

type Binding = { mesh: THREE.InstancedMesh; local: THREE.Matrix4; index: number }

/**
 * 여섯 면의 두 삼각형이 대각선을 공유하는 단색 직육면체인지 검증
 * @param binding 모델 원점 기준으로 변환할 렌더링 부품
 * @returns 형상과 색상을 보존할 수 있는 편집용 부품
 */
const readBox = ({ mesh, local }: Binding): FacilityPart | undefined => {
  const { geometry, material } = mesh
  if (
    !(material instanceof THREE.MeshStandardMaterial) ||
    material.map ||
    material.vertexColors ||
    material.normalMap ||
    material.alphaMap ||
    material.emissiveMap ||
    material.roughnessMap ||
    material.metalnessMap
  )
    return
  const vertices = geometry.getAttribute('position')
  if (!vertices || vertices.count > 36 || (geometry.index?.count ?? vertices.count) !== 36) return
  const points = Array.from({ length: vertices.count }, (_, i) =>
    new THREE.Vector3().fromBufferAttribute(vertices, i).applyMatrix4(local).multiplyScalar(1000),
  )
  const bounds = new THREE.Box3().setFromPoints(points)
  const size = bounds.getSize(new THREE.Vector3())
  if (Math.min(...size.toArray()) < 1) return
  const corners = points.map((point) => {
    let key = 0
    for (const axis of ['x', 'y', 'z'] as const) {
      key *= 2
      if (Math.abs(point[axis] - bounds.max[axis]) < 0.01) key++
      else if (Math.abs(point[axis] - bounds.min[axis]) >= 0.01) return -1
    }
    return key
  })
  if (corners.includes(-1) || new Set(corners).size !== 8) return
  const faces = new Map<number, number[]>()
  for (let i = 0; i < 36; i += 3) {
    const triangle = [i, i + 1, i + 2].map((n) => corners[geometry.index?.getX(n) ?? n])
    if (new Set(triangle).size !== 3) return
    const [a, b, c] = triangle
    const fixed = 7 ^ ((a ^ b) | (a ^ c))
    if (![1, 2, 4].includes(fixed)) return
    const face = fixed * 8 + (a & fixed)
    const previous = faces.get(face)
    if (previous) {
      const diagonal = previous.filter((key) => triangle.includes(key))
      if (
        previous.length !== 3 ||
        diagonal.length !== 2 ||
        (diagonal[0] ^ diagonal[1]) !== (7 ^ fixed)
      )
        return
      faces.set(face, [])
    } else faces.set(face, triangle)
  }
  if (faces.size !== 6) return
  const { x, y, z } = bounds.getCenter(new THREE.Vector3())
  return {
    id: crypto.randomUUID(),
    name: '구조 부품',
    shape: 'box',
    position: { x, y, z },
    size: { x: size.x, y: size.y, z: size.z },
    rotation: 0,
    color: '#' + material.color.getHexString(),
    opacity: material.opacity,
  }
}

/**
 * 같은 모델의 다른 배치를 보존하고 클릭한 인스턴스만 편집할 변환안 구성
 * @param source 원본 배치와 연결 관계
 * @param bindings 원본 배치에 속한 전체 부품의 로컬 행렬
 * @param hit 선택한 벽의 실제 메시 교차점
 * @returns 유효한 직선 벽과 원래 좌표를 유지한 나머지 부품
 */
export const prepareWallSplit = (
  source: FacilityInstance,
  bindings: Binding[],
  hit: Pick<THREE.Intersection, 'object' | 'instanceId'>,
) => {
  if (
    source.portId ||
    source.attachedTo ||
    source.wallDoors?.length ||
    source.light ||
    !bindings.length
  )
    return
  const rest: FacilityPart[] = []
  let selected: FacilityPart | undefined
  for (const binding of bindings) {
    const part = readBox(binding)
    if (!part) return
    if (binding.mesh === hit.object && binding.index === hit.instanceId) selected = part
    else rest.push(part)
  }
  if (!selected) return
  const scale = source.scale ?? { x: 1, y: 1, z: 1 }
  const { size, position } = selected
  const x = size.x * scale.x
  const y = size.y * scale.y
  const height = size.z * scale.z
  const width = Math.max(x, y)
  const depth = Math.min(x, y)
  // 두께와 폭이 유사한 기둥이나 낮은 바닥판을 벽으로 변환하는 동작 방지
  if (Math.min(width, height) < 2 * depth || height < 200 || width < 100) return
  const name = source.name.slice(0, 285) + ' · 편집 벽'
  const asset: FacilityAsset = {
    id: crypto.randomUUID(),
    kind: 'equipment',
    catalogCategory: 'interior',
    name,
    parts: [
      {
        ...selected,
        name: '벽체',
        wall: true,
        size: { x: width, y: depth, z: height },
        position: { x: 0, y: 0, z: height / 2 },
      },
    ],
  }
  const wall: FacilityInstance = {
    id: rest.length ? crypto.randomUUID() : source.id,
    assetId: asset.id,
    name,
    rotation: source.rotation + (y > x ? 90 : 0),
    position: wallWorldPoint(source, {
      x: position.x * scale.x,
      y: position.y * scale.y,
      z: position.z * scale.z - height / 2,
    }),
  }
  if (source.solid && !rest.length)
    wall.wallSource = { ...source.solid, turn: wall.rotation - source.rotation }
  // GLB 단정밀도 좌표 변환에서 생기는 밀리미터 미만의 표기 잡음 제거
  for (const vector of [wall.position, asset.parts[0].size]) {
    for (const axis of ['x', 'y', 'z'] as const) vector[axis] = Math.round(vector[axis] * 100) / 100
  }
  asset.parts[0].position.z = asset.parts[0].size.z / 2
  return { wall, asset, rest }
}

export type WallSplit = NonNullable<ReturnType<typeof prepareWallSplit>>

/**
 * 원본 카탈로그를 보존하고 한 편집 이력으로 분리 결과 반영
 * @param doc 검증 전 편집 문서
 * @param id 분리할 배치 식별자
 * @param split 확인된 변환안
 */
export const applyWallSplit = (
  doc: FacilityDocument,
  id: string,
  { wall, asset, rest }: WallSplit,
) => {
  const source = doc.instances.find((item) => item.id === id)
  if (!source || doc.instances.some((item) => item.attachedTo === id))
    throw new Error('연결된 객체를 먼저 분리하세요.')
  doc.assets.push(asset)
  if (rest.length) {
    const remainder: FacilityAsset = {
      id: crypto.randomUUID(),
      name: source.name.slice(0, 285) + ' · 잔여 구조',
      kind: 'equipment',
      parts: rest,
      catalogCategory: 'interior',
    }
    doc.assets.push(remainder)
    source.assetId = remainder.id
    doc.instances.push(wall)
  } else doc.instances = doc.instances.map((item) => (item.id === id ? wall : item))
}
