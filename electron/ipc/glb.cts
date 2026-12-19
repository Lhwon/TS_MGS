/**
 * 파일명: glb.cts
 * 설명: 모델 생성 진행 알림과 Blender 설정 및 파일 저장 처리
 * 작성자: 이희원
 * 작성일자: 2026-12-11
 */
import type { Bridge } from './bridge.cjs'
import type { BrowserWindow, Dialog } from 'electron'
import path from 'node:path'

import { copyFile, constants } from 'node:fs/promises'
import type { createGlbService } from '../ai/glb/service.cjs'
import type { GlbProgress } from '../../src/shared/desktop/bridge.d.ts' with {
  'resolution-mode': 'import',
}

/** 생성 작업과 파일 선택 대화상자 연결 */
export const registerGlb = (
  { handle }: Bridge,
  window: BrowserWindow,
  dialog: Dialog,
  glb: ReturnType<typeof createGlbService>,
) => {
  handle('ai:glb-turn', (event, payload) => {
    return glb
      .turn(payload, (progress: GlbProgress) => {
        if (!event.sender.isDestroyed()) event.sender.send('ai:glb-progress', progress)
      })
      .catch((error: unknown) => {
        // Electron 예외 전송 시 사라지는 중단 코드를 제한된 응답 계약으로 전달
        if (
          error instanceof Error &&
          'code' in error &&
          (error.code === 'PERMISSION_DENIED' ||
            error.code === 'BUDGET_EXCEEDED' ||
            error.code === 'CANCELLED')
        )
          return { status: 'stopped' as const, code: error.code, message: error.message }
        throw error
      })
  })
  handle('ai:glb-read', (_event, id) => {
    return glb.read(id)
  })
  handle('ai:glb-save', async (_event, id) => {
    const artifact = glb.file(id)
    const selection = await dialog.showSaveDialog(window, {
      defaultPath: artifact.info.fileName,
      filters: [{ name: 'glTF Binary', extensions: ['glb'] }],
    })
    if (selection.canceled || !selection.filePath) return false
    const destination =
      path.extname(selection.filePath).toLowerCase() === '.glb'
        ? selection.filePath
        : selection.filePath + '.glb'
    await copyFile(glb.file(id).output, destination, constants.COPYFILE_EXCL).catch((error) => {
      if (error.code === 'EEXIST') throw Error('기존 파일과 다른 저장 이름을 입력하세요.')
      throw error
    })
    return true
  })
  handle('ai:blender-status', () => {
    return glb.status()
  })
  handle('ai:blender-test', () => {
    return glb.test()
  })
  handle('ai:blender-select', async () => {
    const selection = await dialog.showOpenDialog(window, {
      title: 'Blender 실행 파일 선택',
      properties: ['openFile'],
      filters: process.platform === 'win32' ? [{ name: 'Blender', extensions: ['exe'] }] : [],
    })
    return selection.canceled ? null : glb.configure(selection.filePaths[0])
  })
}
