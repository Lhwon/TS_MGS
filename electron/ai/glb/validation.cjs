/**
 * 파일명: validation.cjs
 * 설명: GLB 컨테이너와 Three.js 형상 및 원점·치수 검증
 * 작성자: 이희원
 * 작성일자: 2026-12-07
 */
const fs = require('node:fs/promises')
const path = require('node:path')
const { pathToFileURL } = require('node:url')

/** 배포 환경의 GLTFLoader 애드온을 패키징된 외부 리소스에서 로드 */
const threeModules = () => {
  const packaged = process.resourcesPath && /[\\/]app\.asar[\\/]/.test(__dirname)
  if (!packaged) return Promise.all([import('three/addons/loaders/GLTFLoader.js'), import('three')])
  const source = (name) => pathToFileURL(path.join(process.resourcesPath, 'glb-three', name)).href
  return Promise.all([
    import(source('examples/jsm/loaders/GLTFLoader.js')),
    import(source('build/three.module.js')),
  ])
}

/** Blender가 내장한 PNG의 버퍼 범위 및 해상도 검증 */
const validateTextures = (gltf, raw) => {
  const images = gltf.images ?? []
  const textures = gltf.textures ?? []
  const binaryHeader = 20 + raw.readUInt32LE(12)
  const binaryStart = binaryHeader + 8
  const pngHeader = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])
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
    const length = view?.byteLength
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
const verifyGlb = async (file, specification) => {
  const { size } = await fs.stat(file)
  const {
    MAX_GLB_BYTES,
    validateGlbBytes,
    embeddedGlbPartCount,
  } = require('../../../packages/map3d/glbData.ts')
  if (size < 20 || size > MAX_GLB_BYTES) throw Error('GLB 파일 크기 제한은 12MB입니다.')
  const bytes = Uint8Array.from(await fs.readFile(file)).buffer
  validateGlbBytes(bytes)
  const raw = Buffer.from(bytes)
  const gltf = JSON.parse(raw.toString('utf8', 20, 20 + raw.readUInt32LE(12)))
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
  const [{ GLTFLoader }, { Box3, Vector3 }] = await threeModules()
  const loader = new GLTFLoader()
  if (gltf.images?.length)
    loader.register(() => ({ name: 'TS_MGS_measurement', loadTexture: async () => null }))
  const { scene } = await loader.parseAsync(bytes, '')
  const bounds = new Box3().setFromObject(scene, true)
  const extent = bounds.getSize(new Vector3())
  let vertices = 0
  let polygons = 0
  let objects = 0
  const materials = new Set()
  scene.traverse((node) => {
    if (node !== scene) objects++
    if (!node.isMesh) return
    const positions = node.geometry.getAttribute('position')
    if (!positions || !positions.array.every(Number.isFinite))
      throw Error('GLB 정점이 손상되었습니다.')
    const normals = node.geometry.getAttribute('normal')
    const index = node.geometry.index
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
    Object.keys(dimensions).some(
      (axis) =>
        !Number.isFinite(metadata.dimensions?.[axis]) ||
        Math.abs(dimensions[axis] - metadata.dimensions[axis]) > 0.001,
    )
  )
    throw Error('Blender와 Three.js의 모델 치수가 일치하지 않습니다.')
  const warnings = []
  for (const [axis, expected] of Object.entries(specification.expectedDimensions)) {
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

module.exports = { verifyGlb }
