/**
 * 파일명: test-map3d.cjs
 * 설명: 공유 설비 문서 및 모델 검증
 * 작성자: hwlee
 * 작성일자: 2026-11-18
 */
const fs = require('node:fs')
const path = require('node:path')
const assert = require('node:assert/strict')
const ts = require('typescript')
const cache = new Map()
/** 공유 계약의 타입 제거와 로컬 모듈 로딩 */
const load = (filename) => {
  const target = path.resolve(filename)
  if (cache.has(target)) return cache.get(target)
  const exports = {}
  cache.set(target, exports)
  const code = ts.transpileModule(fs.readFileSync(target, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText
  new Function('exports', 'require', code)(exports, (name) =>
    load(path.resolve(path.dirname(target), `${name}.ts`)),
  )
  return exports
}
const contract = load('packages/map3d/index.ts')
const library = contract.parseEquipmentLibrary(
  fs.readFileSync('public/models/default-equipment/default-equipment.json', 'utf8'),
)
assert.equal(library.assets.length, 23)
/** 표면 보강 전후 형상과 원본 텍스처 보존 및 반복 변환 무변경 검증 */
const { enhanceGlb } = require('./enhance-glb-materials.cjs')
for (const asset of library.assets) {
  if (!asset.glb?.data) continue
  const before = Buffer.from(asset.glb.data, 'base64')
  const after = enhanceGlb(before)
  /** 검증에 필요한 현재 데이터 조회 */
  const read = (bytes) => JSON.parse(bytes.toString('utf8', 20, 20 + bytes.readUInt32LE(12)))
  const original = read(before)
  const improved = read(after)
  assert.deepEqual(improved.nodes, original.nodes)
  assert.deepEqual(improved.scenes, original.scenes)
  const sourceOffset = 28 + before.readUInt32LE(12)
  const targetOffset = 28 + after.readUInt32LE(12)
  assert.deepEqual(
    after.subarray(targetOffset, targetOffset + original.buffers[0].byteLength),
    before.subarray(sourceOffset, sourceOffset + original.buffers[0].byteLength),
  )
  original.meshes.forEach((mesh, meshIndex) =>
    mesh.primitives.forEach((primitive, index) => {
      const next = improved.meshes[meshIndex].primitives[index]
      assert.equal(next.indices, primitive.indices)
      assert.equal(next.attributes.POSITION, primitive.attributes.POSITION)
      assert.equal(next.attributes.NORMAL, primitive.attributes.NORMAL)
      if (improved.materials?.[next.material]?.normalTexture)
        assert.notEqual(next.attributes.TEXCOORD_0, undefined)
    }),
  )
  original.materials?.forEach((material, index) => {
    assert.deepEqual(
      improved.materials[index].pbrMetallicRoughness?.baseColorTexture,
      material.pbrMetallicRoughness?.baseColorTexture,
    )
    assert.deepEqual(
      improved.materials[index].pbrMetallicRoughness?.baseColorFactor,
      material.pbrMetallicRoughness?.baseColorFactor,
    )
    if (material.normalTexture) assert.deepEqual(improved.materials[index], material)
  })
  assert.deepEqual(enhanceGlb(after), after)
}
assert.ok(library.assets.every((asset) => asset.id.startsWith('builtin-')))
for (const tier of [1, 2, 3, 4]) {
  const rack = library.assets.find((asset) => asset.name === `보관 랙 · ${tier}단`)
  const buffer = Buffer.from(rack.glb.data, 'base64')
  const { nodes, materials, images } = JSON.parse(
    buffer.toString('utf8', 20, 20 + buffer.readUInt32LE(12)),
  )
  assert.equal(nodes.filter((node) => node.name?.startsWith('storage-deck-')).length, tier)
  assert.equal(nodes.filter((node) => node.name === 'rack-diagonal-brace').length, tier * 2)
  assert.equal(images[0].mimeType, 'image/png')
  assert.ok(
    materials.find((material) => material.name === 'rackDeck').pbrMetallicRoughness
      .baseColorTexture,
  )
  assert.ok(
    materials.find((material) => material.name === 'rackUpright').pbrMetallicRoughness
      .baseColorTexture,
  )
}
assert.deepEqual(library.assets[0].glb.size, { x: 2500, y: 2500, z: 3850 })
const document = contract.emptyFacilityDocument()
document.mapRef = {
  name: 'fixture',
  geometryKey: contract.mapGeometryKey([{ id: 1, x: 1000, y: 2000 }]),
}
document.assets = library.assets
document.instances = [
  {
    id: 'placed',
    assetId: library.assets[0].id,
    name: 'Rack',
    position: { x: 100, y: 200, z: 300 },
    rotation: 90,
    scale: { x: 1.5, y: 0.8, z: 1.2 },
  },
]
const files = contract.exportFacilityFiles(document)
const roundtrip = contract.importFacilityFiles(
  JSON.stringify(files.layout),
  JSON.stringify(files.library),
)
/** 지도 참조 없이 읽기와 다른 지도의 포트 누락에 대한 저장 좌표 보존 검증 */
const independent = JSON.parse(JSON.stringify(document))
delete independent.mapRef
assert.equal(contract.parseFacilityDocument(JSON.stringify(independent)).instances.length, 1)
const anchored = {
  ...independent.instances[0],
  portId: 'other-port',
  portOffset: { x: 10, y: 20, z: 30 },
}
assert.deepEqual(contract.resolveFacilityInstance(anchored, []).position, anchored.position)
assert.deepEqual(
  contract.resolveFacilityInstance(anchored, [{ id: 'other-port', x: 1000, y: 2000 }]).position,
  { x: 1010, y: 2020, z: 30 },
)
assert.deepEqual(roundtrip.instances, document.instances)
assert.equal(roundtrip.assets[0].glb.data, library.assets[0].glb.data)
const ceiling = load('src/entities/facility/interiorModels.ts').createInteriorModel('ceiling')
const wall = load('src/entities/facility/interiorModels.ts').createInteriorModel('wall')
const section = {
  ...document,
  assets: [library.assets[0], ceiling, wall],
  instances: [
    { ...document.instances[0], attachedTo: 'roof' },
    { ...document.instances[0], id: 'roof', assetId: ceiling.id, cutawayRole: 'ceiling' },
    { ...document.instances[0], id: 'legacy-wall', assetId: wall.id },
    { ...document.instances[0], id: 'wall-sign', attachedTo: 'legacy-wall' },
  ],
}
const sectionFiles = contract.exportFacilityFiles(section)
const sectionRoundtrip = contract.importFacilityFiles(
  JSON.stringify(sectionFiles.layout),
  JSON.stringify(sectionFiles.library),
)
assert.deepEqual(sectionRoundtrip.instances, section.instances)
assert.equal(contract.facilityCutawayRole(sectionRoundtrip.instances[2], wall), 'wall')
const withoutRoof = contract.validateFacilityPlacements(
  sectionRoundtrip,
  sectionRoundtrip.instances.filter(({ id }) => id !== 'roof'),
)
assert.equal(withoutRoof.instances[0].attachedTo, undefined)
assert.equal(withoutRoof.instances[2].attachedTo, 'legacy-wall')
const lightingAsset = {
  ...library.assets[0],
  catalogCategory: 'lighting',
  light: { kind: 'line', temperature: 5300 },
}
const lightingDocument = { ...document, assets: [lightingAsset] }
const lightingFiles = contract.exportFacilityFiles(lightingDocument)
const lightingRoundtrip = contract.importFacilityFiles(
  JSON.stringify(lightingFiles.layout),
  JSON.stringify(lightingFiles.library),
)
assert.deepEqual(contract.facilityLight(lightingRoundtrip.assets[0]), lightingAsset.light)
assert.throws(() =>
  contract.exportFacilityFiles({
    ...lightingDocument,
    assets: [{ ...lightingAsset, light: { kind: 'line', temperature: 12001 } }],
  }),
)
const movedPlacements = contract.validateFacilityPlacements(roundtrip, [
  { ...roundtrip.instances[0], position: { x: 123, y: 456, z: 789 } },
])
assert.equal(movedPlacements.assets, roundtrip.assets)
assert.deepEqual(movedPlacements.instances[0].position, { x: 123, y: 456, z: 789 })
assert.throws(() =>
  contract.validateFacilityPlacements(roundtrip, [
    { ...roundtrip.instances[0], scale: { x: 0, y: 1, z: 1 } },
  ]),
)
const tinyGlb = {
  ...library.assets[0],
  glb: { ...library.assets[0].glb, size: { x: 2.5, y: 2500, z: 2.14400005341 } },
}
const tinyGlbDocument = contract.parseFacilityDocument(
  JSON.stringify({ ...document, assets: [tinyGlb] }),
)
const resizedGlb = contract.validateFacilityPlacements(tinyGlbDocument, [
  { ...tinyGlbDocument.instances[0], scale: { x: 1, y: 1 / 2500, z: 2500 / tinyGlb.glb.size.z } },
])
const resizedFiles = contract.exportFacilityFiles(resizedGlb)
const resizedRoundtrip = contract.importFacilityFiles(
  JSON.stringify(resizedFiles.layout),
  JSON.stringify(resizedFiles.library),
)
assert.equal(resizedRoundtrip.instances[0].scale.z * tinyGlb.glb.size.z, 2500)
assert.equal(resizedRoundtrip.instances[0].scale.y * tinyGlb.glb.size.y, 1)
assert.throws(() =>
  contract.validateFacilityPlacements(tinyGlbDocument, [
    {
      ...resizedGlb.instances[0],
      scale: { ...resizedGlb.instances[0].scale, z: 100001 / tinyGlb.glb.size.z },
    },
  ]),
)
const { createInteriorModel, fillLegacyStainlessPipe } = load(
  'src/entities/facility/interiorModels.ts',
)
const interior = contract.emptyFacilityDocument()
interior.assets = [createInteriorModel('doorway'), createInteriorModel('glass')]
interior.instances = [
  { ...document.instances[0], assetId: interior.assets[0].id, wallOpacity: 0.35 },
]
const interiorFiles = contract.exportFacilityFiles(interior)
const restoredInterior = contract.importFacilityFiles(
  JSON.stringify(interiorFiles.layout),
  JSON.stringify(interiorFiles.library),
)
assert.equal(restoredInterior.instances[0].wallOpacity, 0.35)
assert.equal(restoredInterior.assets[0].parts.filter((part) => part.wall).length, 3)
assert.equal(restoredInterior.assets[0].parts.find((part) => part.name === '문짝').wall, undefined)
assert.equal(restoredInterior.assets[1].parts.find((part) => part.name === '유리').opacity, 0.32)
assert.equal(restoredInterior.assets[1].parts.length, 1)
const pipe = createInteriorModel('stainless-pipe')
const restoredPipe = contract.parseFacilityDocument(
  JSON.stringify({
    ...contract.emptyFacilityDocument(),
    assets: [pipe],
  }),
).assets[0]
assert.equal(restoredPipe.catalogCategory, 'interior')
assert.equal(restoredPipe.parts.length, 1)
assert.equal(restoredPipe.parts[0].surface, 'stainlessSteel')
assert.deepEqual(restoredPipe.parts[0].size, { x: 40, y: 40, z: 2600 })
const hollowPipe = {
  ...restoredPipe,
  parts: [
    [-19, 0, 2, 40],
    [0, -19, 36, 2],
    [19, 0, 2, 40],
    [0, 19, 36, 2],
  ].map(([x, y, width, depth], index) => ({
    ...restoredPipe.parts[0],
    id: `part-${index + 1}`,
    position: { x, y, z: 1300 },
    size: { x: width, y: depth, z: 2600 },
  })),
}
const filledPipe = fillLegacyStainlessPipe(hollowPipe)
assert.equal(filledPipe.id, hollowPipe.id)
assert.equal(filledPipe.parts.length, 1)
assert.deepEqual(filledPipe.parts[0].size, restoredPipe.parts[0].size)
assert.deepEqual(filledPipe.parts[0].position, restoredPipe.parts[0].position)
hollowPipe.parts[0].size.z = 2400
assert.equal(fillLegacyStainlessPipe(hollowPipe), hollowPipe)
const doorWall = createInteriorModel('wall')
assert.equal(contract.surfaceForPart(doorWall.parts[0]), 'plaster')
doorWall.parts[0].surface = 'wood'
const withDoor = {
  ...document.instances[0],
  assetId: doorWall.id,
  scale: { x: 2, y: 1, z: 1 },
  wallDoors: [{ id: 'entrance', offset: 500, width: 1040, height: 2160 }],
}
const attached = contract.exportFacilityFiles({
  ...contract.emptyFacilityDocument(),
  assets: [doorWall],
  instances: [withDoor],
})
const restoredWall = contract.importFacilityFiles(
  JSON.stringify(attached.layout),
  JSON.stringify(attached.library),
)
assert.deepEqual(restoredWall.instances[0].wallDoors, withDoor.wallDoors)
assert.equal(restoredWall.assets[0].parts[0].surface, 'wood')
const opening = contract.instanceParts(restoredWall.assets[0], restoredWall.instances[0])
assert.equal(opening.find((part) => part.name === '상부 벽체').size.x * 2, 1040)
assert.ok(
  opening.filter((part) => part.wall).every((part) => contract.surfaceForPart(part) === 'wood'),
)
assert.equal(contract.surfaceForPart(opening.find((part) => part.name === '문틀')), 'paintedSteel')
assert.equal(contract.surfaceForPart(opening.find((part) => part.name === '문짝')), 'wood')
// 벽의 축별 배율을 적용한 열린 문짝 치수와 개구부의 보존 및 파일 왕복 검증
const withOpenDoor = {
  ...withDoor,
  scale: { x: 2, y: 1.4, z: 1 },
  wallDoors: [{ ...withDoor.wallDoors[0], open: true }],
}
const openDoorFiles = contract.exportFacilityFiles({
  ...contract.emptyFacilityDocument(),
  assets: [doorWall],
  instances: [withOpenDoor],
})
const restoredOpenDoor = contract.importFacilityFiles(
  JSON.stringify(openDoorFiles.layout),
  JSON.stringify(openDoorFiles.library),
).instances[0]
assert.deepEqual(restoredOpenDoor.wallDoors, withOpenDoor.wallDoors)
const openParts = contract.instanceParts(doorWall, restoredOpenDoor)
const openLeaf = openParts.find((part) => part.name === '문짝')
const closedLeaf = opening.find((part) => part.name === '문짝')
assert.equal(openLeaf.rotation, -90)
assert.ok(openLeaf.position.y < doorWall.parts[0].position.y)
assert.ok(
  Math.abs(openLeaf.size.x * withOpenDoor.scale.y - closedLeaf.size.x * withDoor.scale.x) < 1e-9,
)
assert.equal(openLeaf.size.y * withOpenDoor.scale.x, 45)
assert.deepEqual(
  openParts.filter((part) => part.wall),
  opening.filter((part) => part.wall),
)
const windowOpening = {
  id: 'window',
  kind: 'window',
  offset: -1250,
  width: 1200,
  height: 1000,
  sill: 900,
}
// 문틀과 유리 없이 상하좌우 벽체만 남기는 독립 개구부의 저장 및 검증
const emptyOpening = { ...windowOpening, kind: 'opening' }
const cutWall = { ...withDoor, wallDoors: [emptyOpening] }
assert.deepEqual(contract.parseWallDoors(cutWall.wallDoors, cutWall, doorWall), cutWall.wallDoors)
const cutParts = contract.instanceParts(doorWall, cutWall)
assert.equal(cutParts.length, 4)
assert.ok(cutParts.every((part) => part.wall))
assert.throws(() => contract.parseWallDoors([{ ...emptyOpening, open: true }], cutWall, doorWall))
assert.throws(() => contract.parseWallDoors([{ ...emptyOpening, width: 0 }], cutWall, doorWall))
const mixed = { ...withDoor, wallDoors: [...withDoor.wallDoors, windowOpening] }
const mixedParts = contract.instanceParts(doorWall, {
  ...mixed,
  wallDoors: contract.parseWallDoors(mixed.wallDoors, mixed, doorWall),
})
assert.equal(mixedParts.find((part) => part.name === '하부 벽체').size.z, 900)
assert.equal(mixedParts.find((part) => part.name === '유리').surface, 'glass')
assert.equal(contract.wallDoorLimits([windowOpening]).height, 1900)
assert.equal(contract.wallOpeningPartBudget(mixed.wallDoors), 15)
assert.throws(() => contract.parseWallDoors([{ ...windowOpening, sill: 2000 }], mixed, doorWall))
assert.throws(
  () =>
    contract.parseWallDoors(
      [withDoor.wallDoors[0], { ...windowOpening, offset: 500 }],
      mixed,
      doorWall,
    ),
  /겹칩니다/,
)
assert.equal(opening.find((part) => part.name === '문짝').wall, undefined)
assert.throws(
  () =>
    contract.parseWallDoors(
      [...withDoor.wallDoors, { ...withDoor.wallDoors[0], id: 'duplicate-position' }],
      withDoor,
      doorWall,
    ),
  /겹칩니다/,
)
const floor = {
  id: 'showroom-tile',
  name: '관람 구역',
  points: [
    { x: 0, y: 0 },
    { x: 2000, y: 0 },
    { x: 2000, y: 1200 },
    { x: 0, y: 1200 },
  ],
  material: 'tile',
  color: '#c7c3b8',
  repeatMm: 600,
  rotation: 30,
}
const paint = {
  id: 'paint-line',
  name: 'Paint',
  shape: 'line',
  color: '#fbcd26',
  widthMm: 82.5,
  filled: false,
  points: [
    { x: 30, y: 50 },
    { x: 180, y: 50 },
    { x: 180, y: 160 },
  ],
}
const paintFiles = contract.exportFacilityFiles({
  ...contract.emptyFacilityDocument(),
  floorMarkings: [paint],
})
assert.deepEqual(
  contract.importFacilityFiles(
    JSON.stringify(paintFiles.layout),
    JSON.stringify(paintFiles.library),
  ).floorMarkings,
  [paint],
)
assert.throws(
  () => contract.parseFloorMarkings([{ ...paint, points: [paint.points[0], paint.points[0]] }]),
  /폭과 꼭짓점/,
)
assert.throws(() => contract.parseFloorMarkings([{ ...paint, color: 'yellow' }]), /도형과 색상/)
assert.throws(() => contract.parseFloorMarkings([paint, paint]), /도형과 색상/)

const floorFiles = contract.exportFacilityFiles({
  ...contract.emptyFacilityDocument(),
  floors: [floor],
})
/** 광택과 반사 설정의 저장 왕복 및 파일 경계의 잘못된 값 거부 검증 */
const finish = {
  roughness: 0.2,
  specularIntensity: 0.75,
  clearcoat: 0.6,
  clearcoatRoughness: 0.3,
  envMapIntensity: 1.8,
  reflectionStrength: 0.35,
  reflectionBlur: 0.7,
}
const finishedFloor = { ...floor, finish }
const finishedFiles = contract.exportFacilityFiles({
  ...contract.emptyFacilityDocument(),
  floors: [finishedFloor],
})
assert.deepEqual(
  contract.importFacilityFiles(
    JSON.stringify(finishedFiles.layout),
    JSON.stringify(finishedFiles.library),
  ).floors,
  [finishedFloor],
)
assert.equal(contract.parseFloorAreas([floor])[0].finish, undefined)
assert.deepEqual(contract.resolveFloorFinish({ material: 'showroom-epoxy' }), {
  roughness: 0.34,
  specularIntensity: 0.8,
  clearcoat: 0.8,
  clearcoatRoughness: 0.22,
  envMapIntensity: 1.6,
  reflectionStrength: 0.42,
  reflectionBlur: 0.45,
})
for (const [key, value] of Object.entries(finish)) {
  assert.equal(contract.parseFloorAreas([{ ...floor, finish: { [key]: 0 } }])[0].finish[key], 0)
  for (const bad of [-0.1, key === 'envMapIntensity' ? 3.1 : 1.1, '0.5', null, NaN, Infinity])
    assert.throws(() => contract.parseFloorAreas([{ ...floor, finish: { [key]: bad } }]), /광택/)
  assert.equal(contract.parseFloorAreas([finishedFloor])[0].finish[key], value)
}
for (const bad of [null, [], 'gloss'])
  assert.throws(() => contract.parseFloorAreas([{ ...floor, finish: bad }]), /광택/)
assert.deepEqual(floorFiles.layout.floors, [floor])
assert.deepEqual(
  contract.importFacilityFiles(
    JSON.stringify(floorFiles.layout),
    JSON.stringify(floorFiles.library),
  ).floors,
  [floor],
)
assert.throws(
  () =>
    contract.parseFloorAreas([
      {
        ...floor,
        points: [floor.points[0], floor.points[2], floor.points[1], floor.points[3]],
      },
    ]),
  /교차/,
)
assert.throws(() =>
  contract.exportFacilityFiles({
    ...interior,
    instances: [{ ...interior.instances[0], wallOpacity: 1.01 }],
  }),
)
assert.throws(() =>
  contract.parseFacilityDocument(
    JSON.stringify({
      ...document,
      instances: [{ ...document.instances[0], scale: { x: 0, y: 1, z: 1 } }],
    }),
  ),
)
assert.throws(
  () =>
    contract.parseFacilityDocument(
      JSON.stringify({
        ...document,
        instances: Array.from({ length: 10000 }, (_, i) => ({
          ...document.instances[0],
          id: `rack-${i}`,
        })),
      }),
    ),
  /100,000/,
)
assert.throws(() => contract.decodeEmbeddedGlb('abcd'))
const original = Buffer.from(library.assets[0].glb.data, 'base64')
const jsonLength = original.readUInt32LE(12)
const json = JSON.parse(original.subarray(20, 20 + jsonLength).toString())
assert.equal(json.nodes.filter((node) => node.name?.startsWith('storage-deck-')).length, 2)
assert.equal(json.nodes.filter((node) => node.name?.startsWith('stacked-load-')).length, 0)
const deckHeights = json.nodes
  .filter((node) => node.name?.startsWith('storage-deck-'))
  .map((node) => Math.round((node.translation?.[1] ?? node.matrix[13]) * 1000))
assert.deepEqual(deckHeights, [1970, 3840])
assert.equal(json.nodes.filter((node) => node.name === 'rack-anchor-bolt').length, 8)
assert.equal(json.nodes.filter((node) => node.name?.startsWith('rack-upright-')).length, 4)
assert.equal(json.nodes.filter((node) => /^rack-beam-\d/.test(node.name ?? '')).length, 4)
assert.equal(json.nodes.filter((node) => node.name?.startsWith('rack-foot-')).length, 4)
for (const node of json.nodes.filter((node) =>
  /^(storage-deck-|rack-upright-|rack-beam-\d|rack-foot-)/.test(node.name ?? ''),
)) {
  assert.ok(
    !node.rotation ||
      node.rotation.every((value, index) => Math.abs(value - (index === 3 ? 1 : 0)) < 1e-7),
  )
  if (node.matrix)
    for (const index of [1, 2, 4, 6, 8, 9]) assert.ok(Math.abs(node.matrix[index]) < 1e-7)
}
for (const [name, hex] of Object.entries({
  rackFrame: '#315570',
  rackBeam: '#D87932',
  rackDeck: '#A5ADB2',
  rackFoot: '#414A50',
})) {
  const expected = new (require('three').Color)(hex).toArray()
  const actual = json.materials.find((material) => material.name === name).pbrMetallicRoughness
    .baseColorFactor
  expected.forEach((value, index) => assert.ok(Math.abs(actual[index] - value) < 1e-6))
}
json.buffers[0].uri = 'https://example.com/external.bin'
const content = Buffer.from(
  JSON.stringify(json).padEnd(Math.ceil(JSON.stringify(json).length / 4) * 4, ' '),
)
const malicious = Buffer.alloc(20 + content.length)
malicious.writeUInt32LE(0x46546c67, 0)
malicious.writeUInt32LE(2, 4)
malicious.writeUInt32LE(malicious.length, 8)
malicious.writeUInt32LE(content.length, 12)
malicious.writeUInt32LE(0x4e4f534a, 16)
content.copy(malicious, 20)
assert.throws(() => contract.decodeEmbeddedGlb(malicious.toString('base64')), /단일 GLB/)
console.log(
  'Map3D GLB contract: catalog, dimensions, export roundtrip, scaling, buffer budget and self-contained asset validation passed',
)
