/**
 * 파일명: browserSceneProject.ts
 * 설명: 브라우저 장면 파일 선택 및 저장
 * 작성자: hwlee
 * 작성일자: 2026-12-04
 */
import {
  decodeEmbeddedGlb,
  embeddedGlbPartCount,
  MAX_GLB_BYTES,
  MAX_SCENE_BYTES,
  parseSceneResource,
  sceneFilesReader,
  sceneResourceHash,
  validateGlbBytes,
  type FacilityDocument,
  type SceneFile,
  type SceneResourceReader,
} from '@bem/map3d'
import { prepareProjectFiles } from '@bem/map3d/project-files'
import showroomEpoxyUrl from '@bem/map3d/showroom-epoxy.webp'
import { readSceneResource } from '@/entities/facility/api/sceneResources.ts'
import { downloadFile } from '@/shared/lib/files/fileDialogs.ts'

type SceneDirectoryPicker = (options: {
  id: string
  mode: 'readwrite'
}) => Promise<FileSystemDirectoryHandle>
type SceneTarget = FileSystemDirectoryHandle | 'download'
type Bytes = Uint8Array<ArrayBuffer>
type OpenedScene = { file: SceneFile; reader: SceneResourceReader }
const encoder = new TextEncoder()
/** 파일 부재 오류 구분 */
const isMissing = (cause: unknown) =>
  cause instanceof DOMException && cause.name === 'NotFoundError'
/** 파일 선택 취소 여부 판정 */
const isCancellation = (cause: unknown) =>
  cause instanceof DOMException && cause.name === 'AbortError'

/** 사용자에게 프로젝트 경로를 직접 선택받아 데스크톱과 같은 3D 폴더 사용 */
export const chooseBrowserSceneTarget = async (): Promise<SceneTarget | null> => {
  const picker = (window as Window & { showDirectoryPicker?: SceneDirectoryPicker })
    .showDirectoryPicker
  if (!picker) return 'download'
  try {
    const selected = await picker.call(window, { id: 'ts-mgs-scene-project', mode: 'readwrite' })
    const name = selected.name.toLowerCase()
    if (name === '3d') return selected
    const map =
      name === 'map' ? selected : await selected.getDirectoryHandle('MAP', { create: true })
    return await map.getDirectoryHandle('3D', { create: true })
  } catch (cause) {
    if (isCancellation(cause)) return null
    if (cause instanceof DOMException && cause.name === 'SecurityError') return 'download'
    throw cause
  }
}

/** 선택한 디렉터리에서 프로젝트 내부의 파일 핸들만 조회 */
const accessFile = async (root: FileSystemDirectoryHandle, path: string, create = false) => {
  const parts = path.split('/')
  const filename = parts.pop()!
  let directory = root
  for (const part of parts) directory = await directory.getDirectoryHandle(part, { create })
  return directory.getFileHandle(filename, { create })
}
/** 파일 핸들의 본문 읽기 */
const readFile = async (root: FileSystemDirectoryHandle, path: string) => {
  try {
    return await (await accessFile(root, path)).getFile()
  } catch (cause) {
    if (!isMissing(cause)) throw cause
  }
}

/** 파일 크기 한도 검증 */
const checkBytes = async (path: string, bytes: ArrayBuffer, expected: string) => {
  const limit = /\.(json|bak)$/i.test(path) ? MAX_SCENE_BYTES : MAX_GLB_BYTES
  if (
    !bytes.byteLength ||
    bytes.byteLength > limit ||
    (await sceneResourceHash(bytes)) !== expected
  )
    throw new Error('리소스의 크기 또는 해시를 확인하세요: ' + path)
  const extension = path.toLowerCase().split('.').at(-1)
  if (extension === 'glb') {
    validateGlbBytes(bytes)
    if (embeddedGlbPartCount(bytes) > 2048)
      throw new Error('GLB 도형은 모델당 2048개 이하여야 합니다.')
  } else if (
    extension === 'webp' ||
    extension === 'png' ||
    extension === 'jpg' ||
    extension === 'jpeg'
  ) {
    const header = new DataView(bytes)
    const webp =
      bytes.byteLength >= 12 &&
      header.getUint32(0) === 0x52494646 &&
      header.getUint32(8) === 0x57454250 &&
      header.getUint32(4, true) + 8 === bytes.byteLength
    const png =
      bytes.byteLength >= 8 &&
      header.getUint32(0) === 0x89504e47 &&
      header.getUint32(4) === 0x0d0a1a0a
    const jpeg =
      bytes.byteLength >= 3 && header.getUint16(0) === 0xffd8 && header.getUint8(2) === 0xff
    if (!(extension === 'webp' ? webp : extension === 'png' ? png : jpeg))
      throw new Error('외부 이미지 파일의 형식이 유효하지 않습니다: ' + path)
  }
}

/** 선택한 파일에 내용 기록 */
const writeFile = async (root: FileSystemDirectoryHandle, path: string, bytes: Bytes) => {
  const writable = await (await accessFile(root, path, true)).createWritable()
  try {
    await writable.write(bytes)
    await writable.close()
  } catch (cause) {
    await writable.abort().catch(() => {})
    throw cause
  }
}

/** 장면 파일 본문 해석 */
const readJson = async (file: File) => {
  if (file.size > MAX_SCENE_BYTES) throw new Error('삼차원 설계 파일은 32MB 이하여야 합니다.')
  return file.text()
}

/** 매니페스트가 가리키는 편집 카탈로그만 검증 후 복원 */
const readCatalog = async (
  project: { version?: number; editorCatalog?: unknown },
  find: (uri: string) => File | undefined | Promise<File | undefined>,
) => {
  if (project.version !== 2 || project.editorCatalog === undefined) return
  const uri = project.editorCatalog
  if (typeof uri !== 'string' || !/^catalog\/[0-9a-f]{64}\.json$/.test(uri))
    throw new Error('편집용 모델 목록 경로를 확인하세요.')
  const file = await find(uri)
  if (!file) throw new Error('편집용 모델 목록 파일이 없습니다: ' + uri)
  if (file.size > MAX_SCENE_BYTES) throw new Error('편집용 모델 목록은 32MB 이하여야 합니다.')
  const bytes = await file.arrayBuffer()
  await checkBytes(uri, bytes, uri.slice(8, -5))
  return new TextDecoder().decode(bytes)
}

/** 장면 및 부속 파일 선택 */
const pickSceneFiles = () =>
  new Promise<File[]>((resolve) => {
    const input = document.createElement('input')
    input.type = 'file'
    input.webkitdirectory = true
    input.hidden = true
    /** 진행 중인 작업 마무리 */
    const finish = () => {
      const files = [...(input.files ?? [])]
      input.remove()
      resolve(files)
    }
    input.addEventListener('change', finish, { once: true })
    input.addEventListener('cancel', finish, { once: true })
    document.body.append(input)
    input.click()
  })

/** MAP, 3D 및 두 종류의 구형 배치 파일을 포함한 설계 폴더 열기 */
export const openBrowserSceneFolder = async (): Promise<OpenedScene | null> => {
  const files = await pickSceneFiles()
  if (!files.length) return null
  const root = files[0].webkitRelativePath.split('/')[0].toLowerCase()
  const paths = new Map(files.map((file) => [file.webkitRelativePath.toLowerCase(), file]))
  for (const prefix of [root + '/3d/', root + '/map/3d/', root + '/']) {
    const project = paths.get(prefix + 'project.map3d.json') ?? paths.get(prefix + 'map3d.json')
    if (!project) continue
    const content = await readJson(project)
    const header = JSON.parse(content.replace(/^\uFEFF/, ''))
    const library = paths.get(prefix + 'equipment.json')
    if (header.format === 'bem-map3d-layout' && !library)
      throw new Error('map3d.json과 equipment.json이 함께 있는 폴더를 선택하세요.')
    const file = {
      name: project.name,
      content,
      catalog: await readCatalog(header, (uri) => paths.get(prefix + uri)),
      library:
        header.format === 'bem-map3d-layout' && library ? await readJson(library) : undefined,
    }
    return { file, reader: sceneFilesReader(project, files) }
  }
  throw new Error('project.map3d.json이 들어 있는 MAP 또는 3D 폴더를 선택하세요.')
}

/** 디렉터리 저장을 선택한 경우에만 기존 설계 또는 운영 파일의 변경 기준 조회 */
export const sceneFileVersion = async (target: SceneTarget, deployment: boolean) => {
  if (target === 'download') return
  const file = await readFile(target, deployment ? 'map3d.json' : 'project.map3d.json')
  return file ? file.lastModified + '-' + file.size : undefined
}

/** 같은 리소스를 재사용하고 매니페스트를 마지막에 기록하거나 동일한 폴더를 ZIP으로 전달 */
export const saveBrowserSceneProject = async (
  target: SceneTarget,
  document: FacilityDocument,
  deployment = false,
): Promise<OpenedScene | null> => {
  const name = deployment ? 'map3d.json' : 'project.map3d.json'
  const folder = target === 'download' ? undefined : target
  const zipEntries: Record<string, Bytes> = {}
  /** 참조 파일 존재 여부 확인 */
  const has = async (uri: string, hash: string) => {
    const file = folder && (await readFile(folder, uri))
    if (!file?.size) return false
    const limit = /\.(json|bak)$/i.test(uri) ? MAX_SCENE_BYTES : MAX_GLB_BYTES
    if (file.size > limit) throw new Error('기존 리소스가 너무 큽니다: ' + uri)
    await checkBytes(uri, await file.arrayBuffer(), hash)
    return true
  }
  /** 저장 대상 파일 등록 */
  const put = async (uri: string, hash: string, provide: () => Bytes | Promise<Bytes>) => {
    if (await has(uri, hash)) return
    const bytes = await provide()
    await checkBytes(uri, bytes.buffer, hash)
    if (folder) await writeFile(folder, uri, bytes)
    else zipEntries['3D/' + uri] = bytes
  }
  let builtInTexture: Promise<Bytes> | undefined
  const content = await prepareProjectFiles(
    document,
    {
      decodeModel: (data) => new Uint8Array(decodeEmbeddedGlb(data)),
      reference: parseSceneResource,
      hash: (bytes) => sceneResourceHash(bytes.buffer),
      read: async (reference) => new Uint8Array(await readSceneResource(reference)),
      has,
      put,
      builtInTexture: () =>
        (builtInTexture ??= fetch(showroomEpoxyUrl).then(async (response) => {
          if (!response.ok) throw new Error('기본 에폭시 이미지를 읽을 수 없습니다.')
          return new Uint8Array(await response.arrayBuffer())
        })),
    },
    deployment,
  )
  const manifest = encoder.encode(content)
  if (manifest.byteLength > MAX_SCENE_BYTES) throw new Error('삼차원 설계 파일이 너무 큽니다.')

  if (!folder) {
    zipEntries['3D/' + name] = manifest
    const { zipSync } = await import('three/examples/jsm/libs/fflate.module.js')
    const zip = new Uint8Array(zipSync(zipEntries, { level: 0 }))
    downloadFile(
      new Blob([zip], { type: 'application/zip' }),
      deployment ? '3D-export.zip' : '3D-project.zip',
    )
    return null
  }

  const previous = await readFile(folder, name)
  if (previous?.size) {
    const old = JSON.parse((await readJson(previous)).replace(/^\uFEFF/, ''))
    if (old.version === 1) {
      const bytes = new Uint8Array(await previous.arrayBuffer())
      const hash = await sceneResourceHash(bytes.buffer)
      await put(name + '.v1-' + hash + '.bak', hash, () => bytes)
    }
  }
  const catalog = await readCatalog(JSON.parse(content), (uri) => readFile(folder, uri))
  await writeFile(folder, name, manifest)
  /** 파일 참조 조회 함수 구성 */
  const reader: SceneResourceReader = async (reference) => {
    const { uri, hash } = parseSceneResource(reference, reference.uri.startsWith('textures/'), true)
    const file = await readFile(folder, uri)
    if (!file) throw new Error('프로젝트 리소스 파일을 찾을 수 없습니다: ' + uri)
    if (file.size > MAX_GLB_BYTES) throw new Error('프로젝트 리소스 파일이 너무 큽니다: ' + uri)
    const bytes = await file.arrayBuffer()
    await checkBytes(uri, bytes, hash)
    return bytes
  }
  return { file: { name, content, catalog }, reader }
}
