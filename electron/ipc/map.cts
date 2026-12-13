/**
 * 파일명: map.cts
 * 설명: 지도 프로젝트 선택과 저장 및 프로젝트 위치 식별자 관리
 * 작성자: 이희원
 * 작성일자: 2026-12-11
 */
import type { MapProjectSelection } from '../../src/shared/desktop/bridge.d.ts' with {
  'resolution-mode': 'import',
}
import { createMapFolder, listMapProjects, prepareMapProject } from '../map-projects.cjs'
import { hasCode } from '../file-error.cjs'
import type { Bridge } from './bridge.cjs'
import type { BrowserWindow, Dialog } from 'electron'
import path from 'node:path'

import type { Shell } from 'electron'
import { randomUUID } from 'node:crypto'
import { readFile, writeFile, mkdir, rename, unlink } from 'node:fs/promises'
import {
  readMapFile,
  readMapSample,
  openMapFolder,
  readProjectBayFilter,
  saveProjectBayFilter,
  readProjectBlockData,
  MAX_BYTES,
} from '../map-files.cjs'
import { readOperation } from '../map-save-settings.cjs'
import { readMapData, writeMapData } from '../map-data.cjs'
import { saveMapVersion, backupMapVersion } from '../save-map.cjs'

/** 창별 지도 세션을 등록하고 장면 저장에 필요한 위치 조회만 제공 */
export const registerMap = (
  { handle }: Bridge,
  window: BrowserWindow,
  dialog: Dialog,
  shell: Shell,
  userData: string,
) => {
  const mapLocations = new Map<string, string>()
  let destination: { token: string; selection?: MapProjectSelection } | undefined
  let activeProject: { directory: string; token: string; agv?: string } | undefined
  /** 등록된 프로젝트 위치 반환 */
  const lookup = (token: string) =>
    typeof token === 'string' ? mapLocations.get(token) : undefined
  /** 실제 지도 폴더에 연결된 편집 세션 반환 */
  const activateProject = (directory: string, agv?: string) => {
    if (
      activeProject &&
      path.relative(activeProject.directory, directory) === '' &&
      (!agv || agv === activeProject.agv)
    )
      return activeProject.token
    const token = randomUUID()
    mapLocations.set(token, directory)
    activeProject = { directory, token, agv }
    return token
  }
  /** 다음 실행에서 복원할 프로젝트 폴더 저장 */
  const rememberProject = async (folder: string, selection?: MapProjectSelection) => {
    const settingsDirectory = userData
    await mkdir(settingsDirectory, { recursive: true })
    await writeFile(
      path.join(settingsDirectory, 'map-project.json'),
      JSON.stringify({ folder, agv: selection?.agv, site: selection?.site }),
      'utf8',
    )
  }
  /** 선택한 프로젝트의 최신 지도 또는 빈 상태에 접근할 수 있는 편집 세션 발급 */
  const selectProject = async (
    folder: string,
    remember = true,
    selection?: MapProjectSelection,
  ) => {
    const { directory, ...data } = await openMapFolder(folder, true)
    if (remember) await rememberProject(folder, selection)
    const token = activateProject(directory, selection?.agv)
    return { ...data, token, project: path.basename(path.dirname(directory)) }
  }
  /** 최근 폴더 경로만 읽어 사용자 선택 전 지도 로딩 방지 */
  const recentFolder = async () => {
    try {
      const state = JSON.parse(await readFile(path.join(userData, 'map-project.json'), 'utf8'))
      if (typeof state?.folder === 'string' && path.isAbsolute(state.folder))
        return {
          folder: String(state.folder),
          agv: typeof state.agv === 'string' ? String(state.agv) : undefined,
          site: typeof state.site === 'string' ? String(state.site) : undefined,
        }
    } catch (error) {
      if (!hasCode(error, 'ENOENT') && !(error instanceof SyntaxError)) throw error
    }
  }
  handle('map:create-folder', (_event, request) => createMapFolder(request))
  handle('map:read-sample', async (_event, token, offset) => {
    const session = activeProject
    if (!session || session.token !== token) throw Error('활성 프로젝트를 다시 확인하세요.')
    try {
      const sample = await readMapSample(session.directory, offset)
      if (session !== activeProject) throw Error('프로젝트 변경')
      return sample
    } catch {
      throw Error('활성 프로젝트의 지도 표본을 읽을 수 없습니다.')
    }
  })
  handle('map:list-projects', async () => listMapProjects(await recentFolder()))
  handle('map:restore-project', async () => {
    const folder = (await recentFolder())?.folder
    return folder ? selectProject(folder, false) : null
  })
  handle('map:open', async () => {
    const result = await dialog.showOpenDialog(window, {
      title: 'Select a Map',
      defaultPath: activeProject?.directory,
      properties: ['openFile'],
      filters: [
        { name: 'MGS 지도', extensions: ['jmapx'] },
        { name: 'TS_MGS JSON 지도', extensions: ['json'] },
      ],
    })
    if (result.canceled) return null
    const filePath = result.filePaths[0]
    const file = await readMapFile(filePath)
    const directory = path.dirname(filePath)
    // 프로젝트 외부의 지도는 저장 시 현장을 다시 선택하도록 위치 연결 해제
    if (
      file.name.toLowerCase().endsWith('.jmapx') &&
      path.basename(directory).toLowerCase() !== 'map'
    ) {
      activeProject = undefined
      return file
    }
    if (path.basename(directory).toLowerCase() === 'map' && activeProject?.directory !== directory)
      await rememberProject(directory)
    const token = activateProject(directory)
    return { ...file, token }
  })
  handle('map:open-folder', async (_event, selection) => {
    if (selection !== undefined)
      return selectProject(await prepareMapProject(selection), true, selection)
    const result = await dialog.showOpenDialog(window, {
      title: '기존 MGS의 RCS 또는 MAP 폴더 선택',
      properties: ['openDirectory'],
    })
    if (result.canceled) return null
    return selectProject(result.filePaths[0])
  })
  handle('map:operation', (_event, token) => {
    const directory = lookup(token)
    if (!directory) throw new Error('저장 대상 프로젝트를 다시 선택하세요.')
    return readOperation(directory)
  })
  handle('map:select-save-project', async (_event, selection) => {
    let folder
    if (selection === 'recent') {
      folder = (await recentFolder())?.folder
      if (!folder) throw new Error('최근 프로젝트를 찾을 수 없습니다.')
    } else if (selection !== undefined) folder = await prepareMapProject(selection)
    else {
      const result = await dialog.showOpenDialog(window, {
        title: 'Project Select · RCS 또는 MAP 폴더',
        defaultPath: activeProject && path.dirname(activeProject.directory),
        properties: ['openDirectory', 'createDirectory'],
      })
      if (result.canceled) return null
      folder = result.filePaths[0]
    }
    const directory =
      path.basename(folder).toLowerCase() === 'map' ? folder : path.join(folder, 'MAP')
    if (destination) mapLocations.delete(destination.token)
    const token = randomUUID()
    destination = { token, selection: selection === 'recent' ? undefined : selection }
    mapLocations.set(token, directory)
    return token
  })
  handle('map:read-data', async (_event, token, name, kind) => {
    const directory = lookup(token)
    if (!directory || activeProject?.token !== token) throw Error('먼저 프로젝트를 선택하세요.')
    return readMapData(directory, name, kind, activeProject.agv)
  })
  handle('map:write-data', async (_event, token, name, kind, content, version) => {
    const directory = lookup(token)
    if (!directory || activeProject?.token !== token) throw Error('먼저 프로젝트를 선택하세요.')
    return writeMapData(directory, name, kind, content, version, activeProject.agv)
  })
  handle('map:read-bay-filter', async (_event, token) => {
    const directory = lookup(token)
    return directory ? readProjectBayFilter(directory) : []
  })
  handle('map:save-bay-filter', async (_event, token, list) => {
    const directory = lookup(token)
    if (!directory) throw new Error('먼저 프로젝트를 선택하세요.')
    await saveProjectBayFilter(directory, list)
  })
  handle('map:read-block-data', async (_event, token, name, type) => {
    const directory = lookup(token)
    return directory ? readProjectBlockData(directory, name, type) : null
  })
  handle('map:show-folder', async (_event, token) => {
    const directory = lookup(token)
    if (!directory) throw new Error('먼저 프로젝트 지도를 열거나 저장하세요.')
    const folder =
      path.basename(directory).toLowerCase() === 'map' ? path.dirname(directory) : directory
    const error = await shell.openPath(folder)
    if (error) throw new Error(error)
  })
  handle('map:save', async (_event, content, name, options = {}) => {
    if (typeof content !== 'string' || Buffer.byteLength(content) > MAX_BYTES)
      throw new Error('저장 데이터가 유효하지 않습니다.')
    if (content.replace(/^\uFEFF/, '').startsWith('Ver.')) {
      let directory = options.token ? lookup(options.token) : activeProject?.directory
      if (options.token && !directory) throw new Error('저장 대상 프로젝트를 다시 선택하세요.')
      let selectedFolder
      if (
        !directory ||
        path.basename(directory).toLowerCase() !== 'map' ||
        options.saveAs === true
      ) {
        const result = await dialog.showOpenDialog(window, {
          title: 'MGS 프로젝트 저장 위치 선택 · RCS 또는 MAP 폴더',
          properties: ['openDirectory', 'createDirectory'],
        })
        if (result.canceled) return null
        const folder = result.filePaths[0]
        selectedFolder = folder
        directory =
          path.basename(folder).toLowerCase() === 'map' ? folder : path.join(folder, 'MAP')
      }
      const savedName = await saveMapVersion(
        directory,
        content,
        options.groups ?? '',
        options.auxiliary ?? {},
        {
          mapOnly: options.mapOnly === true,
          sourceName: name,
          sourceDirectory: options.sourceToken ? lookup(options.sourceToken) : undefined,
          operation: options.operation,
          parts: options.parts,
        },
      )
      let warning
      if (options.backup !== false && options.mapOnly !== true) {
        try {
          await backupMapVersion(directory, savedName, options.parts)
        } catch {
          warning = '지도 저장 완료 · !COMPRESSED 압축 백업 실패'
        }
      }
      const target =
        !selectedFolder && destination && destination.token === options.token
          ? destination
          : undefined
      if (selectedFolder || target || activeProject?.directory !== directory) {
        try {
          await rememberProject(directory, target?.selection)
        } catch {
          warning = [warning, '지도 저장 완료 · 최근 프로젝트 기억 실패']
            .filter(Boolean)
            .join(' · ')
        }
      }
      if (target) {
        activeProject = { directory, token: target.token, agv: target.selection?.agv }
        destination = undefined
      }
      const token = activateProject(directory)
      return { name: savedName, token, warning }
    }
    const parsed = JSON.parse(content)
    if (parsed.format !== 'ts-mgs' || parsed.version !== 1)
      throw new Error('TS_MGS JSON 형식만 저장할 수 있습니다.')
    const savedPath = await saveJsonDialog(content, name, 'TS_MGS 지도 저장')
    if (!savedPath) return null
    const token = randomUUID()
    mapLocations.set(token, path.dirname(savedPath))
    return { name: path.basename(savedPath), token }
  })
  /**
   * 사용자가 선택한 파일에 임시 쓰기와 교체를 적용하는 원자적 문서 저장
   * 쓰기 실패 시 임시 파일을 정리하고 완료한 파일명만 반환하는 저장 결과 처리
   *
   * @param content 파일에서 읽은 원본 문자열
   * @param name 파일 또는 모델을 구분하는 표시 이름
   * @param title 파일 저장 대화상자에 표시할 작업 이름
   * @returns 저장을 완료한 전체 파일 경로 또는 사용자 취소 결과
   */
  const saveJsonDialog = async (content: string, name: string, title: string) => {
    const defaultName =
      typeof name === 'string'
        ? path
            .basename(name)
            .replace(/[^\p{L}\p{N}_. -]/gu, '_')
            .slice(0, 120)
        : 'Untitled.tsmgs.json'
    const result = await dialog.showSaveDialog(window, {
      title,
      defaultPath: defaultName.endsWith('.json') ? defaultName : `${defaultName}.tsmgs.json`,
      filters: [{ name: 'JSON', extensions: ['json'] }],
    })
    if (result.canceled || !result.filePath) return null
    if (!result.filePath.toLowerCase().endsWith('.json'))
      throw new Error('저장 확장자는 .json이어야 합니다.')
    const temporary = `${result.filePath}.${randomUUID()}.tmp`
    try {
      await writeFile(temporary, content, { encoding: 'utf8', flag: 'wx' })
      await rename(temporary, result.filePath)
    } finally {
      await unlink(temporary).catch(() => {})
    }
    return result.filePath
  }
  return lookup
}
