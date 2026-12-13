/**
 * 파일명: validation.cts
 * 설명: GLB 컨테이너와 Three.js 형상 및 원점·치수 검증
 * 작성자: 이희원
 * 작성일자: 2026-12-07
 */
import type { GlbDimensions } from '../../../src/shared/desktop/glb.d.ts' with {
  'resolution-mode': 'import',
}

import type {
  Design,
  Dimensions,
  Feature,
  MeshPart,
  Operation,
  Part,
  Shape,
  Issue,
} from './types.cjs'
import type { Mesh, Object3D } from 'three' with { 'resolution-mode': 'import' }
import fs from 'node:fs/promises'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { referenceKey } from './specification.cjs'

interface Container {
  asset?: { version: string }
  animations?: unknown[]
  images?: { bufferView: number; mimeType: string; uri?: string }[]
  textures?: { source: number }[]
  buffers?: { uri?: string }[]
  bufferViews?: { buffer: number; byteOffset?: number; byteLength: number }[]
  meshes?: { primitives: { attributes: { COLOR_0?: number } }[] }[]
}
type PartPlan = { parts: Pick<Part, 'id' | 'alias' | 'features'>[] }

/** 배포 환경의 GLTFLoader 애드온을 패키징된 외부 리소스에서 로드 */
const threeModules = (): Promise<
  [
    typeof import('three/addons/loaders/GLTFLoader.js', { with: { 'resolution-mode': 'import' } }),
    typeof import('three', { with: { 'resolution-mode': 'import' } }),
  ]
> => {
  const packaged = process.resourcesPath && /[\\/]app\.asar[\\/]/.test(__dirname)
  if (!packaged) return Promise.all([import('three/addons/loaders/GLTFLoader.js'), import('three')])
  /** 결과 이름에 대응하는 원본 조회 */
  const source = (name: string) =>
    pathToFileURL(path.join(process.resourcesPath, 'glb-three', name)).href
  return Promise.all([
    import(source('examples/jsm/loaders/GLTFLoader.js')),
    import(source('build/three.module.js')),
  ])
}

/** Blender가 내장한 PNG의 버퍼 범위 및 해상도 검증 */
const validateTextures = (gltf: Container, raw: Buffer) => {
  const images = gltf.images ?? []
  const textures = gltf.textures ?? []
  const binaryHeader = 20 + raw.readUInt32LE(12)
  const binaryStart = binaryHeader + 8
  const pngHeader = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])
  /** 잘못된 입력에 대한 오류 구성 */
  const invalid = () => Error('GLB 텍스처는 512픽셀 이하의 내장 PNG여야 합니다.')
  if (!Array.isArray(images) || !Array.isArray(textures) || images.length > 128) throw invalid()
  if (
    textures.some(
      ({ source }) => !Number.isInteger(source) || source < 0 || source >= images.length,
    )
  )
    throw invalid()
  if (!images.length) return
  if (binaryStart > raw.length || raw.readUInt32LE(binaryHeader + 4) !== 0x004e4942) throw invalid()

  const binaryLength = raw.readUInt32LE(binaryHeader)
  for (const { bufferView, mimeType, uri } of images) {
    const view = gltf.bufferViews?.[bufferView]
    const offset = view?.byteOffset ?? 0
    const length = view?.byteLength ?? 0
    if (
      !Number.isInteger(bufferView) ||
      uri !== undefined ||
      mimeType !== 'image/png' ||
      view?.buffer !== 0 ||
      !Number.isInteger(offset) ||
      offset < 0 ||
      !Number.isInteger(length) ||
      length < 33 ||
      offset + length > binaryLength ||
      binaryStart + offset + length > raw.length
    )
      throw invalid()

    const png = raw.subarray(binaryStart + offset, binaryStart + offset + length)
    const width = png.readUInt32BE(16)
    const height = png.readUInt32BE(20)
    if (
      !png.subarray(0, 8).equals(pngHeader) ||
      png.readUInt32BE(8) !== 13 ||
      png.toString('ascii', 12, 16) !== 'IHDR' ||
      !width ||
      width > 512 ||
      !height ||
      height > 512
    )
      throw invalid()
  }
}

/** 내장 GLB의 실제 메시와 원점 및 사용자 지정 치수 비교 */
const verifyGlb = async (file: string, specification: { expectedDimensions: Dimensions }) => {
  const { size } = await fs.stat(file)
  const { MAX_GLB_BYTES, validateGlbBytes, embeddedGlbPartCount } = require(
    path.join(__dirname, '../../../packages/map3d/glbData.ts'),
  )
  if (size < 20 || size > MAX_GLB_BYTES) throw Error('GLB 파일 크기 제한은 12MB입니다.')
  const bytes = Uint8Array.from(await fs.readFile(file)).buffer
  validateGlbBytes(bytes)
  const raw = Buffer.from(bytes)
  const gltf: Container = JSON.parse(raw.toString('utf8', 20, 20 + raw.readUInt32LE(12)))
  if (
    gltf.asset?.version !== '2.0' ||
    gltf.animations?.length ||
    !gltf.meshes?.length ||
    embeddedGlbPartCount(bytes) > 2048 ||
    gltf.buffers?.some(({ uri }) => uri !== undefined)
  )
    throw Error('외부 리소스 없는 정적 glTF 2.0 메시가 필요합니다.')
  validateTextures(gltf, raw)

  // 메인 프로세스의 치수 검사는 메시만 디코딩하며 이미지 검사는 앞 단계에서 수행
  const [{ GLTFLoader }, { Box3, Vector3, Texture }] = await threeModules()
  const loader = new GLTFLoader()
  if (gltf.images?.length)
    loader.register(() => ({ name: 'TS_MGS_measurement', loadTexture: async () => new Texture() }))
  const { scene } = await loader.parseAsync(bytes, '')
  const bounds = new Box3().setFromObject(scene, true)
  const extent = bounds.getSize(new Vector3())
  let vertices = 0
  let polygons = 0
  let objects = 0
  const materials = new Set()
  /** 메시 객체 여부 판정 */
  const isMesh = (node: Object3D): node is Mesh => 'isMesh' in node && node.isMesh === true
  scene.traverse((node) => {
    if (node !== scene) objects++
    if (!isMesh(node)) return
    const geometry = node.geometry
    const positions = geometry.getAttribute('position')
    if (!positions || !positions.array.every(Number.isFinite))
      throw Error('GLB 정점이 손상되었습니다.')
    const normals = geometry.getAttribute('normal')
    const index = geometry.index
    if (
      (normals && (normals.count !== positions.count || !normals.array.every(Number.isFinite))) ||
      (index && !index.array.every((value) => value < positions.count))
    )
      throw Error('GLB 노멀 또는 삼각형 인덱스가 손상되었습니다.')
    vertices += positions.count
    polygons += (index?.count ?? positions.count) / 3
    for (const material of Array.isArray(node.material) ? node.material : [node.material])
      materials.add(material)
  })
  const center = bounds.getCenter(new Vector3())
  if (
    !extent.toArray().every((x) => Number.isFinite(x) && x > 0 && x <= 100) ||
    !vertices ||
    vertices > 1000000 ||
    !Number.isInteger(polygons) ||
    polygons > 450000 ||
    Math.abs(center.x) > 0.001 ||
    Math.abs(center.z) > 0.001 ||
    Math.abs(bounds.min.y) > 0.001
  )
    throw Error('GLB 메시 한도 또는 모델의 하단 중심 원점을 확인하세요.')
  const dimensions = { width: extent.x, depth: extent.z, height: extent.y }
  const metadataPath = path.join(path.dirname(file), 'model.json')
  const metadata = JSON.parse(await fs.readFile(metadataPath, 'utf8'))
  if (
    metadata.coordinateSystem !== 'Y_UP' ||
    metadata.unit !== 'meter' ||
    (Object.keys(dimensions) as (keyof GlbDimensions)[]).some(
      (axis) =>
        !Number.isFinite(metadata.dimensions?.[axis]) ||
        Math.abs(dimensions[axis] - metadata.dimensions[axis]) > 0.001,
    )
  )
    throw Error('Blender와 Three.js의 모델 치수가 일치하지 않습니다.')
  const warnings = []
  for (const axis of ['width', 'depth', 'height'] as const) {
    const expected = specification.expectedDimensions[axis]
    if (expected === undefined) continue
    const tolerance = Math.max(0.002, expected * 0.005)
    if (Math.abs(dimensions[axis] - expected) > tolerance) {
      const label = { width: '가로', depth: '깊이', height: '높이' }[axis]
      warnings.push(
        label +
          ' 요청 ' +
          Math.round(expected * 1000) +
          ' mm · 결과 ' +
          Math.round(dimensions[axis] * 1000) +
          ' mm · 허용 오차 ' +
          Math.round(tolerance * 1000) +
          ' mm',
      )
    }
  }
  return {
    dimensions,
    bytes: size,
    objects,
    vertices,
    polygons,
    materials: materials.size,
    textures: gltf.images?.length ?? 0,
    vertexColors: gltf.meshes.some(({ primitives }) =>
      primitives.some(({ attributes }) => attributes.COLOR_0 !== undefined),
    ),
    warnings,
  }
}

/** 명시적 계획 ID, 별칭 및 구분 기호를 기준으로 유일한 실제 부품 연결 */
const planPartId = (part: Pick<Shape, 'id' | 'planId'>, plan?: PartPlan) => {
  const parts = plan?.parts ?? []
  const key = part.planId ?? part.id
  if (parts.some(({ id }) => id === key)) return key
  /** 검증 대상에 대응하는 항목 선별 */
  const matching = (value: string) =>
    parts.filter(({ id, alias }) =>
      [id, alias].some((candidate) => referenceKey(candidate) === referenceKey(value)),
    )
  const exact = matching(key)
  if (exact.length || part.planId) return exact.length === 1 ? exact[0].id : undefined
  // 객체 ID의 구분 기호 경계를 기준으로만 계획 ID 접두사 허용
  const boundaries = [...part.id.matchAll(/[-_]/g)].map(({ index }) => index).reverse()
  for (const boundary of boundaries) {
    const matches = matching(part.id.slice(0, boundary))
    if (matches.length) return matches.length === 1 ? matches[0].id : undefined
  }
}

/**
 * 메시 바운드가 연결된 부품을 묶고 바닥과 분리된 묶음의 식별자 반환
 * @param candidate 생성 결과의 부품 바운드와 실측 치수
 * @returns 연결 검토가 필요한 묶음
 */
const detachedParts = ({
  parts,
  measured,
}: {
  parts: MeshPart[]
  measured: { dimensions: GlbDimensions }
}): Issue[] => {
  if (!parts || parts.length < 2) return []
  const tolerance = Math.max(0.002, measured.dimensions.height * 0.004)
  const pending = new Set(parts)
  const issues = []
  while (pending.size && issues.length < 4) {
    const [seed] = pending
    pending.delete(seed)
    const connected = [seed]
    for (const part of connected) {
      for (const other of pending) {
        const touches = part.lower.every(
          (low, axis) =>
            Math.max(low, other.lower[axis]) - Math.min(part.upper[axis], other.upper[axis]) <=
            tolerance,
        )
        if (touches) {
          pending.delete(other)
          connected.push(other)
        }
      }
    }
    if (connected.every(({ lower }) => lower[2] > tolerance))
      issues.push({
        id: seed.id,
        related: connected.map(({ id }) => id),
        problem:
          '연결된 부품 묶음이 바닥에 닿는 본체와 분리되어 있습니다. 의도한 간격인지 확인하세요.',
      })
  }
  return issues
}

/**
 * 최종 월드 외곽에서 접촉 제약 위반과 얇은 부품을 가로지르는 관통 후보 분리
 * @param parts Blender 변환과 치수 보정 이후의 미터 단위 외곽
 * @param alignments 설계에서 명시한 축별 정렬 관계
 * @returns 재검토할 부품과 실측 오차 목록
 */
export const assemblyIssues = (
  parts: MeshPart[] = [],
  alignments: Design['alignments'] = [],
): Issue[] => {
  const byId = new Map(parts.map((part) => [part.id, part]))
  const issues: Issue[] = []
  const constrained = new Set<string>()
  // 좌표 반올림 오차와 단순 면 접촉을 관통으로 해석하지 않도록 허용 범위 설정
  const tolerance = 0.0001
  for (const { object, target, axis, anchor, targetAnchor, offset } of alignments) {
    if (anchor === 'center' || targetAnchor === 'center' || anchor === targetAnchor || offset)
      continue
    const a = byId.get(object)
    const b = byId.get(target)
    if (!a || !b) continue
    constrained.add([object, target].sort().join(':'))
    const index = 'XYZ'.indexOf(axis)
    const delta =
      anchor === 'min' ? a.lower[index] - b.upper[index] : b.lower[index] - a.upper[index]
    const gap = Math.max(
      0,
      ...a.lower.map((low, k) =>
        k === index ? 0 : Math.max(low, b.lower[k]) - Math.min(a.upper[k], b.upper[k]),
      ),
    )
    if (Math.abs(delta) > tolerance || gap > tolerance)
      issues.push({
        id: object,
        related: [object, target],
        kind: 'contact',
        problem: `${target} 접촉 확인 필요 · ${axis}축 간격 ${(delta * 1000).toFixed(2)} mm, 횡방향 이격 ${(gap * 1000).toFixed(2)} mm`,
      })
  }

  // 외곽만으로 구멍이나 의도적인 결합을 판별할 수 없으므로 강제 이동 없이 모델에 검토 요청
  for (const inner of parts) {
    for (const outer of parts) {
      if (issues.length >= 6) return issues
      if (inner === outer) continue
      const axis = inner.lower.findIndex(
        (low, k) => low < outer.lower[k] - tolerance && inner.upper[k] > outer.upper[k] + tolerance,
      )
      if (
        axis < 0 ||
        !inner.lower.every(
          (low, k) =>
            k === axis ||
            (Math.min(inner.upper[k], outer.upper[k]) - Math.max(low, outer.lower[k]) > tolerance &&
              inner.upper[k] - low < outer.upper[k] - outer.lower[k] - tolerance),
        )
      )
        continue
      if (constrained.has([inner.id, outer.id].sort().join(':'))) continue
      const excess = inner.upper[axis] - outer.upper[axis]
      issues.push({
        id: inner.id,
        related: [inner.id, outer.id],
        kind: 'penetration',
        axis: axis === 0 ? 'X' : axis === 1 ? 'Y' : 'Z',
        problem: `${outer.id} 외곽 양면 관통 후보 · ${'XYZ'[axis]}축 상한 초과 ${(excess * 1000).toFixed(2)} mm. 의도된 관통이 아니면 맞닿는 면과 각 부품 길이 검토`,
      })
    }
  }
  return issues
}

/**
 * 전면 접촉이 필요한 경우에만 작은 부품의 돌출된 가장자리를 기준 부품에 정렬
 * @param moving 이동할 부품의 실측 외곽
 * @param target 고정 기준 부품의 실측 외곽
 * @param normal 맞닿는 면의 수직축
 * @returns 접촉면에 평행한 축의 추가 정렬 제약
 */
export const fitContact = (moving: MeshPart, target: MeshPart, normal: string) => {
  const constraints: NonNullable<Design['alignments']> = []
  for (const [i, axis] of (['X', 'Y', 'Z'] as const).entries()) {
    if (axis === normal || moving.upper[i] - moving.lower[i] >= target.upper[i] - target.lower[i])
      continue
    const anchor =
      moving.lower[i] < target.lower[i]
        ? 'min'
        : moving.upper[i] > target.upper[i]
          ? 'max'
          : undefined
    if (anchor)
      constraints.push({
        object: moving.id,
        target: target.id,
        axis,
        anchor,
        targetAnchor: anchor,
        offset: 0,
      })
  }
  return constraints
}

/** 계획 부품에 속한 메시와 실제 연산 기록에서 관찰한 특징 확인 */
const partGeometryIssues = (
  plan: PartPlan | undefined,
  parts: MeshPart[] = [],
  operations: Operation[] = [],
): Issue[] =>
  (plan?.parts ?? []).flatMap(({ id, features = [] }) => {
    const members = parts.filter((part) => planPartId(part, plan) === id)
    return features.flatMap(({ id: featureId, kind, source, confidence, unit, value }) => {
      if (source !== 'observed' || confidence === 'low') return []
      const matches = members.some((mesh) => {
        const traces = operations.filter(({ object }) => object === mesh.id)
        /** 가공 전후의 형상 변경 여부 판정 */
        const changed = (name: string, mode?: string) =>
          traces.some(
            (entry) =>
              entry.operation === name &&
              (!mode || entry.booleanMode === mode) &&
              !entry.ineffective &&
              entry.before &&
              entry.after &&
              (Math.abs((entry.after.volume ?? 0) - (entry.before.volume ?? 0)) > 1e-9 ||
                entry.after.faces > entry.before.faces),
          )
        const amplitude = Math.max(
          0,
          ...traces.flatMap(({ relief = [], measuredAmount, failed }) =>
            (failed
              ? []
              : [...relief, ...(measuredAmount === undefined ? [] : [measuredAmount])]
            ).map((offset) => (kind === 'ridge' ? offset : -offset)),
          ),
        )
        const curved = mesh.curvedEdges >= 4 && mesh.curvedArea >= 0.08
        const minimumSize = Math.min(...mesh.upper.map((n, axis) => n - mesh.lower[axis]))
        const thickness =
          traces.findLast((trace) => trace.operation === 'solidify')?.thickness ?? minimumSize
        const found = {
          curvature: curved,
          bend: changed('bend') || curved,
          recess: amplitude > 1e-5 || changed('boolean', 'DIFFERENCE'),
          ridge: amplitude > 1e-5 || changed('boolean', 'UNION'),
          opening: mesh.throughTopology,
          rounding: changed('edgeBevel') || changed('bevel') || curved,
          thickness: thickness > 1e-5,
        }[kind]
        const tooShallow = unit === 'meter' && value && amplitude > 0 && amplitude < value * 0.8
        const wrongThickness =
          kind === 'thickness' &&
          unit === 'meter' &&
          value &&
          Math.abs(thickness - value) > Math.max(0.001, value * 0.2)
        return found && !tooShallow && !wrongThickness
      })
      return matches
        ? []
        : [
            {
              id: members[0]?.id ?? id,
              featureId,
              kind,
              problem: kind + ' 형상의 실제 메시 증거 또는 지정 치수를 확인하지 못했습니다.',
            },
          ]
    })
  })

/** 계획에서 빠진 명시적 형상 요청을 실제 메시 근거에서 확인 */
const requestedGeometryIssues = (
  features: Feature['kind'][],
  parts: MeshPart[] = [],
  operations: Operation[] = [],
  prompt = '',
): Issue[] => {
  const thickness = prompt.match(
    /(?:두께|\bthickness\b)\s*(?:는|를|:|=|of)?\s*(\d+(?:\.\d+)?)\s*(mm|cm|m)(?![a-z])/i,
  )
  const value = thickness
    ? Number(thickness[1]) * ({ mm: 0.001, cm: 0.01, m: 1 }[thickness[2].toLowerCase()] ?? 1)
    : undefined
  const requirements: Feature[] = Array.from(new Set(features), (kind) => ({
    id: 'requested_' + kind,
    kind,
    source: 'observed',
  }))
  if (value && value > 0)
    requirements.push({
      id: 'requested_thickness',
      kind: 'thickness',
      source: 'observed',
      unit: 'meter',
      value,
    })
  if (!parts.length || !requirements.length) return []
  return requirements.flatMap((feature) => {
    const plan = { parts: parts.map(({ id }) => ({ id, features: [feature] })) }
    const failed = partGeometryIssues(plan, parts, operations)
    if (failed.length < parts.length) return []
    return [{ ...failed[0], global: true }]
  })
}

export { planPartId, detachedParts, partGeometryIssues, requestedGeometryIssues, verifyGlb }
