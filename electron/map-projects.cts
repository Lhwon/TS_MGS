/**
 * 파일명: map-projects.cts
 * 설명: 공용 MGS 프로젝트와 RCS 목록 조회 및 신규 작업 폴더 구성
 * 작성자: 이희원
 * 작성일자: 2026-12-11
 */
import path from 'node:path'
import { constants, copyFile, lstat, mkdir, mkdtemp, readdir, rename, rm } from 'node:fs/promises'
import { hasCode } from './file-error.cjs'
import type {
  MapProjectSelection,
  MapProjectList,
  MapFolderRequest,
} from '../src/shared/desktop/bridge.d.ts' with {
  'resolution-mode': 'import',
}

// 기존 MGS와 공유하는 Windows 공용 폴더
const root = path.join(process.env.PUBLIC || 'C:\\Users\\Public', '!BEM_SOFT')

/**
 * 사용자 입력에서 단일 Windows 폴더 이름만 허용
 * @param value 프로젝트 또는 RCS 이름
 * @returns 공백을 정리한 폴더명
 * @throws 예약 이름이나 경로 문자가 들어간 경우
 */
const folderName = (value: unknown) => {
  const name = typeof value === 'string' ? value.trim() : ''
  if (
    !name ||
    name.length > 255 ||
    name.startsWith('!') ||
    name.endsWith('.') ||
    /[\\/:*?"<>|\x00-\x1f]/.test(name) ||
    /^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³]) *(?:\.|$)/i.test(name)
  )
    throw new Error('프로젝트와 RCS에 사용할 수 있는 폴더 이름을 입력하세요.')
  return name
}

/**
 * 상위 경로부터 일반 폴더 여부를 확인하여 연결 경로로 이탈 방지
 * @param directory 확인할 폴더
 * @returns 존재하는 일반 폴더 여부
 */
const exists = async (directory: string) => {
  const info = await lstat(directory).catch((error) => {
    if (hasCode(error, 'ENOENT')) return
    throw error
  })
  if (!info) return false
  if (!info.isDirectory() || info.isSymbolicLink())
    throw new Error('파일 또는 연결 폴더는 프로젝트 경로로 사용할 수 없습니다.')
  return true
}

/** 시스템 관리 폴더와 연결 폴더를 제외한 선택 목록 반환 */
const folders = async (directory: string) => {
  if (!(await exists(directory))) return []
  return (await readdir(directory, { withFileTypes: true }))
    .filter(
      (entry) => entry.isDirectory() && !entry.isSymbolicLink() && !entry.name.startsWith('!'),
    )
    .map((entry) => entry.name)
    .sort((a, b) => a.localeCompare(b, 'ko', { numeric: true }))
}

/**
 * 최근 경로를 열지 않고 선택 가능한 기존 항목과 대조
 * @param previous 마지막 RCS 또는 MAP 경로와 장비 및 사이트 선택값
 * @returns 프로젝트별 RCS와 최근 선택값
 */
export const listMapProjects = async (previous?: {
  folder: string
  agv?: string
  site?: string
}): Promise<MapProjectList> => {
  const names = await folders(root)
  const projects = await Promise.all(
    names.map(async (name) => ({
      name,
      agvs: await Promise.all(
        (await folders(path.join(root, name, 'GS'))).map(async (agv) => ({
          name: agv,
          sites: await folders(path.join(root, name, 'GS', agv, 'SITE')),
        })),
      ),
      rcs: await folders(path.join(root, name, 'RCS')),
    })),
  )
  if (previous) {
    const folder = previous.folder
    for (const project of projects) {
      for (const rcs of project.rcs) {
        const site = path.join(root, project.name, 'RCS', rcs)
        if (!path.relative(site, folder) || !path.relative(path.join(site, 'MAP'), folder))
          return {
            root,
            projects,
            recent: {
              project: project.name,
              rcs,
              agv: previous.agv ?? '',
              site: previous.site ?? '',
            },
          }
      }
    }
    // 공용 폴더 밖에서 별도 선택한 기존 작업도 사용자 요청 시 복원 가능
    if (
      path.relative(root, folder).startsWith('..') ||
      path.isAbsolute(path.relative(root, folder))
    )
      return { root, projects, external: folder }
  }
  return { root, projects }
}

/** 기존 폴더 보존 및 없는 폴더만 생성 */
const ensureFolder = async (directory: string) => {
  if (await exists(directory)) return false
  await mkdir(directory)
  return true
}

/** 신규 폴더에만 원본 프로그램의 기본 파일을 덮어쓰기 없이 복사 */
const copyFolder = async (source: string, target: string) => {
  for (const entry of await readdir(source, { withFileTypes: true })) {
    const from = path.join(source, entry.name)
    const to = path.join(target, entry.name)
    if (entry.isSymbolicLink()) throw new Error('연결 폴더나 링크 파일은 복사할 수 없습니다.')
    if (entry.isDirectory()) {
      await ensureFolder(to)
      await copyFolder(from, to)
    } else if (entry.isFile()) await copyFile(from, to, constants.COPYFILE_EXCL)
  }
}

/**
 * 선택 가능한 상위 폴더를 순서대로 확인하여 잘못된 참조와 연결 경로 차단
 * @param segments 공용 폴더 아래의 검증된 이름 목록
 * @returns 실제로 존재하는 폴더
 */
const requireFolder = async (...segments: string[]) => {
  let directory = root
  if (!(await exists(root))) throw new Error('공용 프로젝트 폴더가 없습니다.')
  for (const segment of segments) {
    directory = path.join(directory, segment)
    if (!(await exists(directory))) throw new Error('폴더가 없습니다. 상위 항목을 다시 선택하세요.')
  }
  return directory
}

/** 원본 MGS와 동일한 종류별 기본 폴더와 템플릿 구성 */
const initializeFolder = async (kind: MapFolderRequest['kind'], directory: string) => {
  const defaults = path.join(root, '!Default_PJT')
  if ((kind === 'project' || kind === 'rcs') && (await exists(defaults))) {
    const template = kind === 'project' ? defaults : path.join(defaults, '!Default_RCS')
    if (await exists(template)) await copyFolder(template, directory)
  }
  const structure = {
    project: ['GS', 'RCS'],
    agv: ['DATA/SETTING'],
    site: ['DATA/CORRECT_RELATIVE', 'DATA/CORRECT_ABSOLUTE'],
    rcs: ['CMD', 'DATA/TRAFFIC', 'MAP', 'SETTING'],
  }
  for (const child of structure[kind]) await mkdir(path.join(directory, child), { recursive: true })
}

/**
 * 새 폴더를 만들거나 선택한 형제 폴더의 데이터를 복사
 * @param request 종류와 상위 선택값 및 새 이름과 선택적 복사 원본
 * @returns 목록에서 다시 선택할 이름
 * @throws 유효하지 않은 입력 또는 대상 중복 및 복사 실패
 */
export const createMapFolder = async (request: MapFolderRequest) => {
  const name = folderName(request?.name)
  const kind = request.kind
  if (!['project', 'agv', 'site', 'rcs'].includes(kind))
    throw new Error('생성할 항목을 확인하세요.')
  const source = request.source === undefined ? undefined : folderName(request.source)
  if (kind === 'site' && source) throw new Error('SITE 복사는 지원하지 않습니다.')

  // 선택한 상위 항목 아래에서만 신규 생성 허용
  let parent = root
  if (kind === 'project') await ensureFolder(root)
  else {
    const project = folderName(request.project)
    if (kind === 'site') {
      parent = path.join(await requireFolder(project, 'GS', folderName(request.agv)), 'SITE')
    } else {
      parent = path.join(await requireFolder(project), kind === 'rcs' ? 'RCS' : 'GS')
    }
    await ensureFolder(parent)
  }

  const target = path.join(parent, name)
  if (await exists(target)) throw new Error('같은 이름의 폴더가 이미 있습니다.')
  const from = source ? path.join(parent, source) : undefined
  if (from && !(await exists(from))) throw new Error('복사할 원본 폴더가 없습니다.')

  // 복사 완료 전까지 선택 목록에서 제외하고 실패 시 이번 작업의 임시 폴더만 정리
  const staging = await mkdtemp(path.join(parent, '!create-'))
  try {
    if (from) await copyFolder(from, staging)
    else await initializeFolder(kind, staging)
    if (await exists(target)) throw new Error('같은 이름의 폴더가 이미 있습니다.')
    await rename(staging, target)
    return name
  } catch (error) {
    if (path.dirname(staging) === parent && path.basename(staging).startsWith('!create-'))
      await rm(staging, { recursive: true, force: true })
    throw error
  }
}

/**
 * 원본 선택 창의 네 항목 검증 후 지도 폴더 준비
 * @param selection 선택한 프로젝트, AGV, SITE, ACS 이름
 * @returns 현장의 최신 맵을 조회할 MAP 경로
 */
export const prepareMapProject = async (selection: MapProjectSelection) => {
  const project = folderName(selection?.project)
  const agv = folderName(selection.agv)
  const site = folderName(selection.site)
  const rcs = folderName(selection.rcs)
  await requireFolder(project, 'GS', agv, 'SITE', site)
  const maps = path.join(await requireFolder(project, 'RCS', rcs), 'MAP')
  await ensureFolder(maps)
  return maps
}
