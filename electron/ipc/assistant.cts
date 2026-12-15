/**
 * 파일명: assistant.cts
 * 설명: Ollama 설정 복원과 지도 도구 및 도면 분석 IPC 연결
 * 작성자: 이희원
 * 작성일자: 2026-12-11
 */

import { hasCode } from '../file-error.cjs'
import { readFile, writeFile, rename, unlink, mkdir } from 'node:fs/promises'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import {
  aiStatus,
  aiPropose,
  aiAnalyzeDrawing,
  aiAddress,
  normalizeAiAddress,
  setAiAddress,
} from '../ai-service.cjs'
import { readCadDrawing } from '../cad-drawing.cjs'
import type { Bridge } from './bridge.cjs'

/** 사용자 설정에서 Ollama 주소 복원 후 지도 에이전트 요청 등록 */
export const registerAssistant = async ({ handle }: Bridge, userData: string) => {
  const ollamaSettingsPath = path.join(userData, 'ollama.json')
  // 사용자 설정에서 Ollama 주소 복원 및 환경 기본 주소로의 대체
  try {
    const { address } = JSON.parse(await readFile(ollamaSettingsPath, 'utf8'))
    setAiAddress(address)
  } catch (error) {
    if (!hasCode(error, 'ENOENT')) console.warn('Ollama 주소 설정을 읽을 수 없습니다.')
  }

  handle('ai:status', async (_event, includeFeatures) => {
    const detail =
      typeof includeFeatures === 'string' && includeFeatures.length <= 200
        ? includeFeatures
        : includeFeatures === true
    return { ...(await aiStatus(undefined, detail)), glbAvailable: true }
  })
  handle('ai:ollama-settings', () => {
    return aiAddress()
  })
  handle('ai:ollama-test', (_event, address) => {
    return aiStatus(normalizeAiAddress(address), true)
  })
  handle('ai:ollama-apply', async (_event, input, model) => {
    const address = normalizeAiAddress(input)
    const status = await aiStatus(address)
    if (model !== undefined && !status.models.some(({ name }) => name === model))
      throw new Error('선택한 모델이 이 서버에 없습니다. 설치 모델 목록을 다시 확인해 주세요.')

    const temporary = `${ollamaSettingsPath}.${randomUUID()}`
    try {
      await mkdir(path.dirname(ollamaSettingsPath), { recursive: true })
      await writeFile(temporary, JSON.stringify({ address }), { flag: 'wx' })
      await rename(temporary, ollamaSettingsPath)
      setAiAddress(address)
    } finally {
      await unlink(temporary).catch(() => {})
    }
    return { address, status: { ...status, glbAvailable: true } }
  })
  handle('ai:propose', async (event, payload) => {
    const frame = event.senderFrame
    return aiPropose(payload, undefined, (text) => {
      if (!event.sender.isDestroyed() && frame === event.sender.mainFrame)
        event.sender.send('ai:text', { id: payload.id, text })
    })
  })
  handle('ai:cad-drawing', async (_event, path) => {
    return readCadDrawing(path)
  })
  handle('ai:drawing', async (_event, payload) => {
    return aiAnalyzeDrawing(payload)
  })
}
