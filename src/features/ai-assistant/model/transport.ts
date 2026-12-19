/**
 * 파일명: transport.ts
 * 설명: 데스크톱과 웹 개발 환경의 AI 요청 및 취소를 통합하는 통신
 * 작성자: 이희원
 * 작성일자: 2026-11-17
 */
import { turnId } from './task.ts'
import { listenToBackend, logFor } from './diagnostics.ts'
import type { IpcRequests, RouteMeasurement } from '@/shared/desktop/bridge.d.ts'
import type {
  AssistantModelFeatures,
  AssistantStatus,
  AssistantThink,
} from '@/shared/desktop/assistant.d.ts'
import type { AssistantHistory } from '@/features/ai-assistant/model/proposal.ts'
import type { DrawingVision } from '@/entities/map/model/map.ts'

export type { AssistantModel, AssistantStatus } from '@/shared/desktop/assistant.d.ts'
/**
 * 개발 서버의 동일 출처 AI 경로를 호출하는 JSON 요청
 * @param path 상태 또는 작업 제안 경로
 * @param options 요청 본문과 취소 신호
 * @returns 응답 JSON 데이터
 */
const webRequest = async (
  path: string,
  options?: RequestInit,
  onText?: (text: string) => void,
): Promise<unknown> => {
  const log = options?.signal ? logFor(options.signal) : undefined
  const stream = Boolean(log || onText)
  const response = await fetch(`/api/assistant/${path}`, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...(stream ? { Accept: 'application/x-ndjson' } : {}),
    },
  })

  if (stream && response.headers.get('content-type')?.includes('ndjson')) {
    if (!response.body) throw Error('응답을 읽을 수 없습니다.')
    const reader = response.body.pipeThrough(new TextDecoderStream()).getReader()
    let buffer = ''
    let size = 0
    try {
      for (;;) {
        const { done, value } = await reader.read()
        size += value?.length ?? 0
        if (size > 1500000) throw Error('AI 응답 범위를 초과했습니다.')
        const lines = (buffer + (value ?? '')).split('\n')
        buffer = done ? '' : (lines.pop() ?? '')
        for (const line of lines) {
          if (!line.trim()) continue
          const event = JSON.parse(line)
          if (typeof event?.error === 'string') throw Error(event.error)
          if (typeof event?.diagnostic === 'string') {
            log?.('서버', event.diagnostic)
            continue
          }
          if (event?.result) return event.result
          if (typeof event?.text !== 'string') throw Error('잘못된 스트리밍 응답입니다.')
          onText?.(event.text)
        }
        if (done) throw Error('AI 응답이 중단되었습니다.')
      }
    } finally {
      await reader.cancel().catch(() => {})
      reader.releaseLock()
    }
  }
  if (!response.headers.get('content-type')?.includes('application/json'))
    throw new Error('AI 기능을 사용하려면 데스크톱 앱을 다시 실행해 주세요.')

  const result = await response.json()

  if (!response.ok) throw new Error(result.error || 'AI 요청 실패')

  return result
}

/** 서버에서 확인한 모델 기능 및 문맥 길이 검증 */
const readModelFeatures = (value: unknown): AssistantModelFeatures | undefined => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return

  const input = value as Record<string, unknown>
  const features: AssistantModelFeatures = {}
  for (const key of ['text', 'vision', 'tools', 'thinking', 'embedding'] as const) {
    const feature = input[key]
    if (typeof feature === 'boolean') features[key] = feature
  }
  const context = input.context
  if (typeof context === 'number' && Number.isSafeInteger(context) && context > 0)
    features.context = context
  if (Array.isArray(input.thinkingLevels)) {
    features.thinkingLevels = input.thinkingLevels.filter(
      (level: unknown): level is AssistantThink =>
        level === 'low' || level === 'medium' || level === 'high',
    )
  }

  return features
}

/**
 * AI 서버와 모델의 사용 가능 상태 확인
 * @param includeFeatures 설정 목록에 표시할 상세 기능의 요청 여부
 */
export const checkAssistant = async (includeFeatures: boolean | string = false) => {
  if (window.desktop && !window.desktop.aiStatus)
    throw new Error('AI 기능을 사용하려면 앱을 다시 실행해 주세요.')
  const query =
    typeof includeFeatures === 'string'
      ? new URLSearchParams({ model: includeFeatures }).toString()
      : includeFeatures
        ? 'features=1'
        : ''
  const status = window.desktop?.aiStatus
    ? await window.desktop.aiStatus(includeFeatures)
    : await webRequest(query ? 'status?' + query : 'status')
  if (
    !status ||
    typeof status !== 'object' ||
    !('ready' in status) ||
    typeof status.ready !== 'boolean' ||
    !('models' in status) ||
    !Array.isArray(status.models)
  )
    throw new Error('AI 연결 상태와 설치 모델 목록을 확인할 수 없습니다.')

  const defaultModel = 'defaultModel' in status ? status.defaultModel : ''
  const glbAvailable = 'glbAvailable' in status ? status.glbAvailable : undefined
  if (
    typeof defaultModel !== 'string' ||
    (glbAvailable !== undefined && typeof glbAvailable !== 'boolean')
  )
    throw Error('AI 서버의 기본 모델 또는 생성 지원 정보가 올바르지 않습니다.')

  // 모델명만 제공하는 구형 서버의 선택 정보 보완
  const models = status.models.map((item: unknown) => {
    if (
      !item ||
      typeof item !== 'object' ||
      !('name' in item) ||
      typeof item.name !== 'string' ||
      !item.name.trim()
    )
      throw new Error('설치된 AI 모델 이름을 확인할 수 없습니다.')
    return {
      name: item.name,
      size:
        'size' in item &&
        typeof item.size === 'number' &&
        Number.isFinite(item.size) &&
        item.size >= 0
          ? item.size
          : 0,
      parameterSize:
        'parameterSize' in item && typeof item.parameterSize === 'string' ? item.parameterSize : '',
      quantization:
        'quantization' in item && typeof item.quantization === 'string' ? item.quantization : '',
      features: 'features' in item ? readModelFeatures(item.features) : undefined,
    }
  })
  return {
    ready: status.ready,
    defaultModel,
    glbAvailable,
    models,
  } satisfies AssistantStatus
}

/**
 * 질문과 현재 지도 정보를 전달하고 요청 취소를 연결하는 작업 제안 조회
 * @param prompt 사용자 질문
 * @param context 제한된 지도 문맥 문자열
 * @param history 이전 사용자 질문과 응답
 * @param signal 요청 취소 신호
 * @returns 검증 전 AI 작업 제안
 */
export const requestProposal = async (
  prompt: string,
  context: string,
  history: AssistantHistory[],
  signal: AbortSignal,
  model?: string,
  onText?: (text: string) => void,
  think?: AssistantThink,
): Promise<unknown> => {
  if (signal.aborted) throw new Error('AI 요청을 취소했습니다.')

  // 웹 요청과 같은 JSON 계약으로 중첩된 반응형 대화 이력을 일반 데이터로 변환하는 데스크톱 통신 경계
  const payload = JSON.parse(
    JSON.stringify({
      id: crypto.randomUUID(),
      turnId: turnId(signal),
      prompt,
      context,
      history,
      model,
      think,
    }),
  )

  if (!window.desktop)
    return webRequest('propose', { method: 'POST', body: JSON.stringify(payload), signal }, onText)

  if (!window.desktop.aiPropose) throw new Error('AI 기능을 사용하려면 앱을 다시 실행해 주세요.')

  const unsubscribe = onText
    ? window.desktop.onAiText?.((event) => {
        if (event.id === payload.id && !signal.aborted) onText(event.text)
      })
    : undefined
  /** 진행 중인 요청 취소 */
  const cancel = () => window.desktop?.cancelAi?.(payload.id)

  const stopLog = listenToBackend(signal, payload.id)
  signal.addEventListener('abort', cancel, { once: true })

  try {
    return await window.desktop.aiPropose(payload)
  } catch (cause) {
    /** Electron 호출 접두어를 제거하고 실제 서비스 오류 내용만 전달 */
    const message = cause instanceof Error ? cause.message : String(cause)
    throw new Error(message.replace(/^Error invoking remote method '[^']+':\s*(?:Error:\s*)?/, ''))
  } finally {
    unsubscribe?.()
    stopLog?.()
    signal.removeEventListener('abort', cancel)
  }
}

/**
 * 도면 비전 해석의 취소와 데스크톱 브리지를 연결하는 이미지 요청
 * @param image 축소한 도면의 데이터 주소
 * @param task 전체 또는 개별 객체 분석 범위
 * @param model 현재 선택한 추론 모델
 * @param instruction 도면에서 확인할 사용자 지정 조건
 * @param measurements 도면 원본의 색상별 연결망 관측값
 * @param signal 요청 취소 신호
 * @returns 색상과 의미 해석
 */
export const analyzeDrawing = async (
  image: string,
  signal: AbortSignal,
  task: Parameters<IpcRequests['ai:drawing']>[0]['task'] = 'overview',
  model?: string,
  measurements?: RouteMeasurement[],
  instruction?: string,
  think?: AssistantThink,
): Promise<DrawingVision> => {
  logFor(signal)?.('비전', '도면 분석 요청', { task, model, measurements: measurements?.length })
  const payload = {
    id: crypto.randomUUID(),
    turnId: turnId(signal),
    image,
    task,
    model,
    measurements,
    instruction,
    think,
  }
  /** 도면 분석 단계에서 요청한 사용자 확인을 지도 적용 전 공통 실행기로 반환 */
  const observation = (result: DrawingVision) => {
    signal.throwIfAborted()
    if (result.ask_user)
      throw Object.assign(Error('도면 해석에 필요한 사용자 확인 대기'), {
        question: result.ask_user,
      })
    return result
  }
  if (!window.desktop)
    return observation(
      (await webRequest('drawing', {
        method: 'POST',
        body: JSON.stringify(payload),
        signal,
      })) as DrawingVision,
    )
  if (!window.desktop.aiAnalyzeDrawing)
    throw new Error('도면 분석을 사용하려면 앱을 다시 실행하세요.')
  if (signal.aborted) throw new Error('도면 분석을 취소했습니다.')
  /** 진행 중인 요청 취소 */
  const cancel = () => window.desktop?.cancelAi?.(payload.id)
  const stopLog = listenToBackend(signal, payload.id)
  signal.addEventListener('abort', cancel, { once: true })
  try {
    return observation(await window.desktop.aiAnalyzeDrawing(payload))
  } finally {
    stopLog?.()
    signal.removeEventListener('abort', cancel)
  }
}
