/**
 * 파일명: scene.cts
 * 설명: 지도 프로젝트와 삼차원 장면 및 임시 리소스 연결
 * 작성자: 이희원
 * 작성일자: 2026-12-11
 */
import type { Bridge } from './bridge.cjs'
import type { BrowserWindow, Dialog } from 'electron'
import path from 'node:path'

import { mkdir } from 'node:fs/promises'
import {
  openSceneFile,
  openMapScene,
  saveMapScene,
  createSceneAccess,
} from '../../packages/map3d/localFiles.cjs'

/** 승인된 지도 세션과 삼차원 리소스 저장소 연결 */
export const registerScene = (
  { handle }: Bridge,
  window: BrowserWindow,
  dialog: Dialog,
  lookup: (token: string) => string | undefined,
) => {
  const sceneAccess = createSceneAccess()
  const builtInTexture = path.join(__dirname, '../../packages/map3d/showroom-epoxy.webp')
  handle('scene:open', async () => {
    const result = await dialog.showOpenDialog(window, {
      title: '3D 시설·설비 JSON 열기',
      properties: ['openFile'],
      filters: [{ name: '3D JSON', extensions: ['json'] }],
    })
    return result.canceled
      ? null
      : sceneAccess.register(await openSceneFile(result.filePaths[0], true))
  })
  handle('scene:read-project', async (_event, token) => {
    const directory = lookup(token)
    if (!directory) throw new Error('프로젝트 지도를 다시 열어 삼차원 저장 위치를 연결하세요.')
    return sceneAccess.register(await openMapScene(directory, true))
  })
  /** 현재 지도 위치 식별자 또는 프로젝트 선택에 따른 삼차원 저장 기준 조회 */
  const resolveSceneProject = async (token?: string) => {
    if (token !== undefined) {
      const directory = lookup(token)
      if (!directory) throw new Error('프로젝트 지도를 다시 열어 저장 위치를 연결하세요.')
      return directory
    }
    const result = await dialog.showOpenDialog(window, {
      title: '3D 데이터를 저장할 프로젝트의 RCS 또는 MAP 폴더 선택',
      properties: ['openDirectory', 'createDirectory'],
    })
    if (result.canceled) return null
    const directory = result.filePaths[0]
    return path.basename(directory).toLowerCase() === 'map'
      ? directory
      : path.join(directory, 'MAP')
  }
  /** 선택한 설계의 GLB 바이너리와 재질에 대한 로컬 읽기 */
  handle('scene:read-resource', async (_event, reference) => {
    const bytes = await sceneAccess.readEditor(
      reference,
      reference?.uri?.startsWith('textures/') === true,
    )
    return bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength
      ? bytes.buffer
      : bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)
  })
  /** 파일 선택으로 등록된 원본 모델을 저장까지 임시 보관 */
  handle('scene:stage-model', (_event, bytes) => {
    return sceneAccess.stage(bytes)
  })
  /** 검증된 바닥 이미지를 프로젝트 저장 전까지 해시별로 임시 등록 */
  handle('scene:stage-texture', (_event, bytes) => {
    return sceneAccess.stage(bytes, true)
  })
  /** 프로젝트 폴더에서 운영 구성과 편집 자료의 파일 저장 처리 */
  handle('scene:save', async (_event, content, _name, token) => {
    const directory = await resolveSceneProject(token)
    if (!directory) return null
    await mkdir(directory, { recursive: true })
    const { scene } = await saveMapScene(
      directory,
      'project.map3d.json',
      content,
      sceneAccess.readEditor,
      { builtInTexture },
    )
    return sceneAccess.register(scene)
  })
  /** 현재 설계와 구분되는 운영용 배치 추출 처리 */
  handle('scene:export', async (_event, content, token) => {
    const directory = await resolveSceneProject(token)
    if (!directory) return null
    await mkdir(directory, { recursive: true })
    const { scene } = await saveMapScene(directory, 'map3d.json', content, sceneAccess.readEditor, {
      builtInTexture,
      deployment: true,
    })
    return scene.root
  })
  return sceneAccess.dispose
}
