/**
 * 파일명: projectFiles.mjs
 * 설명: 장면 프로젝트 저장 자료 구성
 * 작성자: hwlee
 * 작성일자: 2026-12-04
 */
const encoder = new TextEncoder()

/**
 * 기본 퀵셔터 GLB의 열림과 닫힘 모델 판별
 *
 * @param asset 모델 분류와 GLB 파일 정보
 * @returns 기본 퀵셔터 모델의 상태
 */
export const quickShutterState = (asset) => {
  if (asset?.kind !== 'equipment') return

  const name = asset.glb?.sourceName
  if (name === 'quick-shutter-open.glb') return 'open'
  if (name === 'quick-shutter-closed.glb') return 'closed'
}

/** 운영 배치와 편집 카탈로그 및 리소스에 공통 프로젝트 경로 할당 */
export const prepareProjectFiles = async (document, storage, deployment = false) => {
  const project = { ...document, version: 2 }
  delete project.mapRef
  delete project.editorCatalog
  const used = new Set(project.instances.map(({ assetId }) => assetId))
  if (project.assets.some((asset) => used.has(asset.id) && quickShutterState(asset) === 'open')) {
    const closed = project.assets.find((asset) => quickShutterState(asset) === 'closed')
    if (closed) used.add(closed.id)
  }
  const operation = project.assets.filter(({ id }) => used.has(id))
  const catalog = deployment ? [] : project.assets.filter(({ id }) => !used.has(id))
  const modelUris = new Map()

  /** 모델 해시를 기준으로 배치와 카탈로그에서 같은 바이너리 재사용 */
  const prepareModel = async (asset, inCatalog) => {
    const reference = asset.glb
    if (!reference) return asset
    const embedded = Object.hasOwn(reference, 'data')
      ? storage.decodeModel(reference.data)
      : undefined
    const hash = embedded
      ? await storage.hash(embedded)
      : storage.reference(reference, false, true).hash
    let uri = modelUris.get(hash)
    if (!uri) {
      const deployed = 'models/' + hash + '.glb'
      uri = inCatalog && !(await storage.has(deployed, hash)) ? 'catalog/' + deployed : deployed
      await storage.put(uri, hash, () => embedded ?? storage.read(reference, false))
      modelUris.set(hash, uri)
    }
    return { ...asset, glb: { uri, hash, size: reference.size, sourceName: reference.sourceName } }
  }
  const assets = []
  for (const asset of operation) assets.push(await prepareModel(asset, false))
  project.assets = assets

  if (catalog.length) {
    const models = []
    for (const asset of catalog) models.push(await prepareModel(asset, true))
    const content = JSON.stringify({ format: 'bem-map3d-catalog', version: 2, assets: models })
    const bytes = encoder.encode(content)
    const hash = await storage.hash(bytes)
    project.editorCatalog = 'catalog/' + hash + '.json'
    await storage.put(project.editorCatalog, hash, () => bytes)
  }
  if (project.floors) {
    const floors = []
    for (const area of project.floors) {
      let { texture } = area
      let bytes
      if (!texture && area.material === 'showroom-epoxy' && storage.builtInTexture) {
        bytes = await storage.builtInTexture()
        const hash = await storage.hash(bytes)
        texture = { uri: 'textures/' + hash + '.webp', hash }
      }
      if (texture) {
        const reference = storage.reference(texture, true)
        await storage.put(
          reference.uri,
          reference.hash,
          () => bytes ?? storage.read(reference, true),
        )
      }
      floors.push(texture ? { ...area, texture } : area)
    }
    project.floors = floors
  }
  return JSON.stringify(project, null, 2)
}
