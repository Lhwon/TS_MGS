/**
 * 파일명: ollama.cts
 * 설명: Ollama 주소와 모델 설정 및 HTTP 전송 오류 관리
 * 작성자: 이희원
 * 작성일자: 2026-12-11
 */
import type {
  AssistantModel,
  AssistantStatus,
  AssistantToolCall,
} from '../../src/shared/desktop/assistant.d.ts' with { 'resolution-mode': 'import' }
import { observeRequest } from './diagnostics.cjs'
import { readChatStream } from './chatStream.cjs'
import { describeModel } from './capabilities.cjs'
import { hasCode } from '../file-error.cjs'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseEnv } from 'node:util'

/** 개발 서버와 Electron에서 동일한 프로젝트 설정 파일을 읽는 시작 설정 */
const readLocalSettings = () => {
  try {
    return parseEnv(readFileSync(join(__dirname, '../..', '.env'), 'utf8'))
  } catch (error) {
    if (hasCode(error, 'ENOENT')) return {}
    throw error
  }
}
const localSettings = readLocalSettings()

/** 프로세스 재정의와 로컬 설정 파일 및 기본값의 순서로 값을 선택하는 설정 조회 */
const setting = (name: string, fallback: string) =>
  process.env[name]?.trim() || localSettings[name]?.trim() || fallback
const defaultAddress = setting('TS_MGS_AI_URL', 'http://127.0.0.1:11434')
let serverAddress = defaultAddress
export const VISION_MODEL = setting('TS_MGS_VISION_MODEL', 'qwen2.5vl:7b')
export const defaultModel = setting('TS_MGS_AI_MODEL', 'gpt-oss:20b')
/** 추론 서버가 보고한 입력 토큰 수와 문맥 한도 조회 */
const readContextOverflow = (status: number, detail: string) => {
  if (status !== 400) return undefined

  const match = detail.match(
    /request\s*\(\s*(\d+)\s+tokens\s*\)\s+exceeds the available context size\s*\(\s*(\d+)\s+tokens\s*\)/i,
  )
  if (!match) return undefined

  const inputTokens = Number(match[1])
  const contextTokens = Number(match[2])

  if (!Number.isSafeInteger(inputTokens) || !Number.isSafeInteger(contextTokens)) return undefined

  return inputTokens > contextTokens && contextTokens > 0
    ? { inputTokens, contextTokens }
    : undefined
}

interface ModelInfo {
  name?: string
  model?: string
  size: number
  details?: { parameter_size?: string; quantization_level?: string }
}
interface Responses {
  '/api/tags': { models: ModelInfo[] }
  '/api/show': {
    capabilities?: string[]
    model_info?: Record<string, string | number>
    thinking?: unknown
  }
  '/api/chat': {
    done: boolean
    done_reason?: string
    message?: { content?: string; tool_calls?: AssistantToolCall[] }
    prompt_eval_count?: number
    eval_count?: number
    eval_duration?: number
  }
}
export type RequestOptions = {
  method?: string
  body?: string
  signal?: AbortSignal
  timeout?: number
  onText?: (text: string) => void
  address?: string
}
export type OllamaFailure = Error & {
  status?: number
  detail?: string
  contextOverflow?: ReturnType<typeof readContextOverflow>
}
/** HTTP 전송 실패 시 복구에 사용할 응답 정보 확인 */
export const isOllamaFailure = (error: unknown): error is OllamaFailure =>
  error instanceof Error && 'status' in error
/**
 * 설정한 내부망 추론 서버의 고정 경로로 제한하는 요청 주소 구성
 * @param pathname 서버 API 경로
 * @returns 검증한 서버 요청 주소
 */
const endpoint = (pathname: string, address: string) => {
  const url = new URL(address)
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password)
    throw new Error('AI 서비스 주소 설정을 확인해 주세요.')
  return new URL(pathname, url)
}

/** Ollama 서버 주소의 프로토콜과 입력 범위를 검증하고 표준 주소 반환 */
const normalizeAiAddress = (address: string) => {
  const message = 'Ollama 서버 주소를 http:// 또는 https://로 시작하는 호스트 주소로 입력하세요.'
  if (typeof address !== 'string' || address.length > 512) throw new Error(message)
  const source = address.trim()
  let url
  try {
    url = new URL(source)
  } catch {
    throw new Error(message)
  }
  if (!/^https?:\/\/[^/\\?#\s]+\/?$/i.test(source) || url.username || url.password)
    throw new Error(message)
  return url.origin
}

/** 화면에서 조회할 현재 주소와 환경 기본 주소 반환 */
const aiAddress = () => ({ address: serverAddress, defaultAddress })

/** 검증된 Ollama 서버 주소를 후속 AI 요청에 반영 */
const setAiAddress = (address: string) => {
  serverAddress = normalizeAiAddress(address)
}

/**
 * 제한 시간과 취소 신호를 함께 반영하는 추론 서버 통신
 * @param pathname 서버 API 경로
 * @param options 요청 본문과 취소 신호 및 제한 시간
 * @returns 정상 응답의 JSON 데이터
 */
const requestJson = async <K extends keyof Responses>(
  pathname: K,
  { signal, onText, timeout = 120000, address = serverAddress, ...options }: RequestOptions = {},
): Promise<Responses[K]> => {
  const finish = observeRequest(pathname, options.body, timeout)
  const signals = [AbortSignal.timeout(timeout)]
  if (signal) signals.push(signal)
  try {
    const response = await fetch(endpoint(pathname, address), {
      ...options,
      signal: AbortSignal.any(signals),
      redirect: 'error',
      headers: { 'Content-Type': 'application/json' },
    })
    if (!response.ok) {
      if (response.status === 404) throw new Error('설정한 AI 모델이 서버에 없습니다.')
      let detail = ''
      try {
        const body = await response.json()
        if (typeof body.error === 'string')
          detail = body.error.replace(/[\r\n]+/g, ' ').slice(0, 1200)
      } catch {
        // JSON 오류 본문이 없는 서버에서 상태 코드만 유지하는 진단 대체
      }
      const failure: OllamaFailure = new Error(
        `AI 서비스 요청 실패 (${response.status}, ${pathname})${detail ? ` · ${detail}` : ''}`,
      )
      failure.status = response.status
      failure.detail = detail
      failure.contextOverflow = readContextOverflow(response.status, detail)
      throw failure
    }
    if (
      pathname === '/api/chat' &&
      onText &&
      response.headers.get('content-type')?.includes('ndjson')
    ) {
      const data = await readChatStream(response, onText)
      finish?.('HTTP ' + response.status, data)
      return data as Responses[K]
    }
    const data = await response.json()
    finish?.('HTTP ' + response.status, data)
    return data
  } catch (error) {
    finish?.(
      signal?.aborted
        ? '취소'
        : signals[0]?.aborted
          ? '시간 초과'
          : error instanceof Error
            ? error.message
            : '통신 실패',
    )
    if (signal?.aborted) throw new Error('AI 요청을 취소했습니다.')
    if (!(error instanceof Error)) throw error
    if (signals[0]?.aborted || error.name === 'TimeoutError')
      throw new Error('AI 응답 시간이 초과되었습니다. 다시 시도해 주세요.')
    if (error.message === 'fetch failed')
      throw new Error('AI 서비스에 연결할 수 없습니다. 연결 상태를 확인해 주세요.')
    throw error
  }
}

/**
 * 모델별 상세 조회에 실패해도 설치 목록을 사용할 수 있도록 제한 시간 안에서 기능 정보 보완
 * @param models 설치 목록에 포함된 모델 정보
 * @param address 설치 목록을 읽은 Ollama 서버 주소
 */
const addModelFeatures = async (models: AssistantModel[], address: string) => {
  const signal = AbortSignal.timeout(3500)
  let next = 0
  await Promise.all(
    Array.from({ length: Math.min(4, models.length) }, async () => {
      while (!signal.aborted && next < models.length) {
        const model = models[next++]
        try {
          const info = await requestJson('/api/show', {
            method: 'POST',
            body: JSON.stringify({ model: model.name }),
            address,
            signal,
            timeout: 2000,
          })
          const { text, vision, tools, thinking, thinkingLevels, embedding, context } =
            describeModel(info)
          const levels = ['low', 'medium', 'high'] as const
          model.features = {
            text,
            vision,
            tools,
            thinking,
            thinkingLevels: levels.filter((level) => thinkingLevels[level] !== undefined),
            embedding,
            context,
          }
        } catch {
          // 일부 모델의 상세 조회 오류가 나머지 모델 선택을 막지 않도록 기본 정보 유지
        }
      }
    }),
  )
}

/**
 * 설치 모델 목록을 확인하는 사용자용 연결 상태 조회
 * @param address 목록을 조회할 Ollama 서버 주소
 * @param includeFeatures 전체 모델 기능의 조회 여부 또는 상세 정보가 필요한 모델명
 * @returns 설치 모델과 기본 모델 및 사용 가능 상태
 */
const aiStatus = async (
  address = serverAddress,
  includeFeatures: boolean | string = false,
): Promise<AssistantStatus> => {
  const data = await requestJson('/api/tags', { timeout: 8000, address })
  if (!Array.isArray(data?.models)) throw new Error('Ollama 서버의 모델 목록을 확인할 수 없습니다.')
  const models: AssistantModel[] = data.models
    .filter((item) => typeof (item?.name ?? item?.model) === 'string')
    .map((item) => ({
      name: item.name ?? item.model ?? '',
      size: Number.isFinite(item.size) ? item.size : 0,
      parameterSize: item.details?.parameter_size ?? '',
      quantization: item.details?.quantization_level ?? '',
    }))
  if (includeFeatures === true) await addModelFeatures(models, address)
  else if (typeof includeFeatures === 'string') {
    const selected = models.find(({ name }) => name === includeFeatures)
    if (selected) await addModelFeatures([selected], address)
  }

  return { ready: models.length > 0, defaultModel, models }
}

export { aiStatus, requestJson, aiAddress, normalizeAiAddress, setAiAddress }
