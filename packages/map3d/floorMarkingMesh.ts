/**
 * 파일명: floorMarkingMesh.ts
 * 설명: 바닥 표식의 렌더링 메시 생성
 * 작성자: hwlee
 * 작성일자: 2026-12-02
 */
import * as THREE from 'three'
import type { FloorMarkingDraft } from './floorMarkings'

/** 도형의 중앙선과 폭으로 높이 없는 페인트 버퍼 생성 */
export const createFloorMarkingMesh = (marking: FloorMarkingDraft, unit: number) => {
  const origin = marking.points[0]
  const points = marking.points.map((p) => new THREE.Vector2(p.x - origin.x, p.y - origin.y))
  const [a, b] = points
  const closed = marking.shape !== 'line'
  if (marking.shape === 'rectangle') {
    points.splice(1, 0, new THREE.Vector2(b.x, a.y))
    points.push(new THREE.Vector2(a.x, b.y))
  } else if (marking.shape === 'circle') {
    const radius = b.length()
    points.length = 0
    for (let i = 0; i < 64; i++) {
      const angle = (i * Math.PI) / 32
      points.push(new THREE.Vector2(radius * Math.cos(angle), radius * Math.sin(angle)))
    }
  }

  const geometry =
    closed && marking.filled
      ? new THREE.ShapeGeometry(new THREE.Shape(points))
      : createStrokeGeometry(points, marking.widthMm / 2, closed, marking.shape === 'circle')
  const material = new THREE.MeshStandardMaterial({
    color: marking.color,
    roughness: 0.85,
    depthWrite: false,
    depthTest: false,
  })
  const mesh = new THREE.Mesh(geometry, material)
  mesh.receiveShadow = true
  mesh.position.set(origin.x * unit, origin.y * unit, 0)
  mesh.scale.setScalar(unit)
  // 바닥 마감과 편집 도면 위에서 설비 모델보다 먼저 합성
  mesh.renderOrder = -154
  return mesh
}

/** 선분별 사각 띠와 이음새를 한 평면 메시에 구성 */
const createStrokeGeometry = (
  points: THREE.Vector2[],
  radius: number,
  closed: boolean,
  circular: boolean,
) => {
  const vertices: number[] = []
  /** 바닥 표식의 정점 좌표 구성 */
  const vertex = (x: number, y: number) => vertices.push(x, y, 0)
  if (circular) {
    const centerRadius = points[0].length()
    const inner = Math.max(0, centerRadius - radius)
    const outer = centerRadius + radius
    const geometry = new THREE.RingGeometry(inner, outer, points.length)
    return geometry
  }

  for (let i = closed ? 0 : 1; i < points.length; i++) {
    const a = points[(i + points.length - 1) % points.length]
    const b = points[i]
    const length = a.distanceTo(b)
    if (length === 0) continue
    const x = ((a.y - b.y) * radius) / length
    const y = ((b.x - a.x) * radius) / length
    vertex(a.x + x, a.y + y)
    vertex(a.x - x, a.y - y)
    vertex(b.x - x, b.y - y)
    vertex(a.x + x, a.y + y)
    vertex(b.x - x, b.y - y)
    vertex(b.x + x, b.y + y)
  }
  for (const { x, y } of points) {
    for (let i = 0; i < 12; i++) {
      const start = (i * Math.PI) / 6
      const end = ((i + 1) * Math.PI) / 6
      vertex(x, y)
      vertex(x + radius * Math.cos(start), y + radius * Math.sin(start))
      vertex(x + radius * Math.cos(end), y + radius * Math.sin(end))
    }
  }
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3))
  geometry.computeVertexNormals()
  return geometry
}
