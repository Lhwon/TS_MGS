/** CPM 현장 프로젝트의 기존 배치를 보존하는 상세 모델 적용 및 검증 */
const fs = require('node:fs/promises')
const path = require('node:path')
const { createHash } = require('node:crypto')
const assert = require('node:assert/strict')
const { loadSource } = require('./load-source.cjs')
const { openMapFolder } = require('../electron/map-files.cjs')
const {
  openMapScene,
  saveMapScene,
  createSceneAccess,
} = require('../packages/map3d/localFiles.cjs')
const { previewLegacy } = loadSource('src/entities/map/model/legacy.ts')
const {
  parseEquipmentLibrary,
  parseFacilitySceneFile,
  resolveFacilityInstance,
  validateFacilityDraft,
} = loadSource('packages/map3d/index.ts')

/** 급기 도면에 높이 표기가 있는 Spray 구역의 천장 아랫면 높이 정의 */
const SPRAY_CEILING_HEIGHT_MM = 4200
const prefix = 'ceram-mp5-'
const changeIds = ['storage-rack', 'roller-conveyor', 'discrete-spray', 'lehr']

/** 기존 장비의 평면 배치에 맞춘 천장 및 참고용 조명 배치 */
const addSprayCeilings = (scene, assets, ports) => {
  const sheet = assets.get(prefix + 'spray-ceiling-panel')
  const light = assets.get(prefix + 'spray-linear-led')
  const spray = assets.get(prefix + 'discrete-spray')
  const zones = scene.instances.filter((instance) => instance.assetId === spray.id)
  if (!zones.length) throw new Error('현재 맵에서 Discrete Spray 설비를 확인하지 못했습니다.')
  const placements = []
  for (const sample of zones) {
    const { position, rotation, scale } = resolveFacilityInstance(sample, ports)
    const angle = (rotation * Math.PI) / 180
    const width = spray.glb.size.x * (scale?.x ?? 1) + 1200
    const length = spray.glb.size.y * (scale?.y ?? 1) + 1200
    const panels = Math.ceil(length / 2400)
    const panelLength = length / panels
    for (let index = 0; index < panels; index++) {
      const distance = (index + 0.5) * panelLength - length / 2
      const x = position.x - distance * Math.sin(angle)
      const y = position.y + distance * Math.cos(angle)
      const id = 'cpm-cad-ceiling-' + sample.id + '-' + (index + 1)
      placements.push({
        id,
        assetId: sheet.id,
        name: sample.name + ' 천장 패널',
        position: { x, y, z: SPRAY_CEILING_HEIGHT_MM },
        rotation,
        cutawayRole: 'ceiling',
        scale: { x: width / sheet.glb.size.x, y: panelLength / sheet.glb.size.y, z: 1 },
      })
      if (index % 2 === 0)
        placements.push({
          id: id.replace('ceiling', 'light'),
          assetId: light.id,
          name: sample.name + ' 선형 조명 · 참고 배치',
          position: { x, y, z: SPRAY_CEILING_HEIGHT_MM - light.glb.size.z - 8 },
          rotation,
          attachedTo: id,
        })
    }
  }
  return placements
}

/** 파일 및 외부 모델을 검증하고 원본 백업 후 현장에 적용 */
const main = async () => {
  const [, , sourcePath, libraryFile, targetPath, option] = process.argv
  if (!sourcePath || !libraryFile || !targetPath || (option && option !== '--apply'))
    throw new Error('원본 MAP과 모델 라이브러리 및 검증용 MAP 또는 적용할 MAP 경로가 필요합니다.')
  const source = await openMapFolder(path.resolve(sourcePath))
  const target = path.resolve(targetPath)
  const applying = path.relative(source.directory, target) === ''
  if (applying !== (option === '--apply'))
    throw new Error('운영 프로젝트 적용에만 --apply를 지정하세요.')
  const sourceFile = await openMapScene(source.directory, true)
  if (!sourceFile) throw new Error('보존할 기존 3D 프로젝트가 없습니다.')
  const access = createSceneAccess()
  try {
    const original = access.register(sourceFile)
    const scene = parseFacilitySceneFile(original)
    const previous = structuredClone(
      scene.instances.filter((instance) => !instance.id.startsWith('cpm-cad-')),
    )
    const library = parseEquipmentLibrary(await fs.readFile(path.resolve(libraryFile), 'utf8'))
    const updates = new Map(library.assets.map((asset) => [asset.id, asset]))
    let replacements = 0
    scene.assets = scene.assets.map((asset) => {
      const update = updates.get(asset.id)
      if (!update) return asset
      updates.delete(asset.id)
      if (!changeIds.includes(asset.id.slice(prefix.length))) return update
      if (!asset.glb || !update.glb)
        throw new Error('대상 모델의 원본 치수가 없습니다: ' + asset.id)
      replacements++
      return { ...asset, glb: { ...update.glb, size: asset.glb.size } }
    })
    if (replacements !== changeIds.length)
      throw new Error('기존 CPM 모델 집합과 라이브러리가 일치하지 않습니다.')
    scene.assets.push(...updates.values())
    scene.instances = previous
    const map = previewLegacy(source.content, source.name, source.portGroups)
    const placements = addSprayCeilings(
      scene,
      new Map(scene.assets.map((asset) => [asset.id, asset])),
      map.ports,
    )
    scene.instances = [...previous, ...placements]
    const draft = validateFacilityDraft(scene)
    if (applying) {
      const file = path.join(target, '3D', 'project.map3d.json')
      const current = await fs.readFile(file, 'utf8')
      if (current !== original.content)
        throw new Error('처리 중 원본 삼차원 프로젝트가 바뀌었습니다.')
      const hash = createHash('sha256').update(current).digest('hex')
      const backup = file + '.before-cad-' + hash.slice(0, 12) + '.bak'
      await fs
        .copyFile(file, backup, require('node:fs').constants.COPYFILE_EXCL)
        .catch(async (error) => {
          if (error.code !== 'EEXIST' || (await fs.readFile(backup, 'utf8')) !== current)
            throw error
        })
    } else {
      await fs.mkdir(target, { recursive: true })
    }
    const { scene: result } = await saveMapScene(
      target,
      'project.map3d.json',
      JSON.stringify(draft),
      (reference, texture) => access.read(reference, original.grant, texture),
    )
    const output = access.register(result)
    const saved = parseFacilitySceneFile(output)
    assert.equal(saved.version, 2)
    assert.deepEqual(saved.instances, draft.instances)
    assert.deepEqual(
      saved.instances.filter((instance) => !instance.id.startsWith('cpm-cad-')),
      previous,
    )
    for (const { glb } of saved.assets) if (glb) await access.read(glb, output.grant)
    console.log(
      JSON.stringify(
        {
          target,
          map: source.name,
          models: replacements,
          originalPlacements: previous.length,
          ceilings: placements.filter((instance) => instance.cutawayRole === 'ceiling').length,
          lights: placements.filter((instance) => instance.attachedTo).length,
          catalog: saved.assets.length - JSON.parse(output.content).assets.length,
        },
        null,
        2,
      ),
    )
  } finally {
    await access.dispose()
  }
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
