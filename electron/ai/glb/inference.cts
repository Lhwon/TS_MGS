/**
 * 파일명: inference.cts
 * 설명: GLB 구조화 추론의 문맥 한도와 단계별 실행 예산 관리
 * 작성자: 이희원
 * 작성일자: 2026-12-11
 */
import type { GlbStep } from '../../../src/shared/desktop/glb.d.ts' with {
  'resolution-mode': 'import',
}

import { isOllamaFailure, type requestJson, type RequestOptions } from '../ollama.cjs'
type ChatRequest = (
  path: '/api/chat',
  options: RequestOptions,
) => ReturnType<typeof requestJson<'/api/chat'>>
interface Inference {
  phase?: GlbStep
  images?: number
  input?: number
  output?: number
  reason?: string
  error?: string
}
export interface Metrics {
  inference: (Inference & { ms: number })[]
  stages: { state: GlbStep; ms: number }[]
  repairs: number
  recovery: unknown[]
  engine?: string
}
const MAX_MODELING_CONTEXT_TOKENS = 32768
const MODELING_CONTEXT_STEP = 4096
const MODELING_CONTEXT_RESERVE = 512
/** 연결 실패와 구분해 재요청할 수 있는 구조화 출력 오류 생성 */
const outputError = (message: string) =>
  Object.assign(new Error(message), { invalidStructuredOutput: true })

/** 로컬 추론의 응답 상태와 구조화 JSON 한도 검증 */
export const structured = async <T = unknown,>(
  request: ChatRequest,
  model: string,
  format: unknown,
  messages: unknown[],
  signal: AbortSignal,
  tokens: number,
  context = 8192,
): Promise<T> => {
  /** 모델 추론 요청 전달 */
  const send = (think: boolean | undefined, contextTokens: number) =>
    request('/api/chat', {
      method: 'POST',
      signal,
      body: JSON.stringify({
        model,
        stream: false,
        think,
        format,
        options: {
          temperature: 0,
          repeat_penalty: 1.08,
          num_ctx: contextTokens,
          num_predict: tokens,
        },
        messages,
      }),
    })
  let think: boolean | undefined = false

  /** 추론 옵션을 지원하지 않는 모델의 요청 호환 처리 */
  const requestOutput = async (contextTokens: number) => {
    try {
      return await send(think, contextTokens)
    } catch (cause) {
      if (
        !(cause instanceof Error) ||
        think === undefined ||
        !/does not support thinking|thinking is not supported/i.test(cause.message)
      )
        throw cause

      think = undefined
      return send(think, contextTokens)
    }
  }

  let result
  try {
    result = await requestOutput(context)
  } catch (cause) {
    if (!isOllamaFailure(cause) || !cause.contextOverflow) throw cause

    // 원본 명세와 참고 사진을 유지하기 위한 입력과 출력 토큰 여유 계산
    const required = cause.contextOverflow.inputTokens + tokens + MODELING_CONTEXT_RESERVE
    const expanded = Math.ceil(required / MODELING_CONTEXT_STEP) * MODELING_CONTEXT_STEP
    if (expanded <= context || expanded > MAX_MODELING_CONTEXT_TOKENS) throw cause

    signal.throwIfAborted()
    result = await requestOutput(expanded)
  }
  if (
    !result?.done ||
    result.done_reason === 'length' ||
    typeof result.message?.content !== 'string' ||
    result.message.content.length > 180000
  )
    throw outputError('Ollama의 구조화 응답이 완료되지 않았거나 출력 한도를 초과했습니다.')
  try {
    return JSON.parse(result.message.content)
  } catch {
    throw outputError('Ollama가 유효한 JSON을 반환하지 않았습니다.')
  }
}

/** 각 생성 요청에서 관측한 속도와 마감 시각에 따른 추론 자원 제한 */
export const createInference = (request: typeof requestJson, deadline: number) => {
  const metrics: Metrics = { inference: [], stages: [], repairs: 0, recovery: [] }
  let modelLimit = MAX_MODELING_CONTEXT_TOKENS
  let tokensPerSecond: number | undefined

  /** 작업 내 Ollama 호출 시간과 실제 토큰 사용량 수집 */
  const modelRequest: ChatRequest = async (pathname, options) => {
    const input = JSON.parse(options.body ?? '{}')
    if (input.options?.num_ctx > modelLimit)
      throw outputError('선택한 모델의 컨텍스트 한도를 초과했습니다.')

    const start = Date.now()
    const entry: Inference = {
      phase: metrics.stages.at(-1)?.state,
      images: input.messages?.reduce(
        (count: number, message: { images?: string[] }) => count + (message.images?.length ?? 0),
        0,
      ),
    }
    try {
      const output = await request(pathname, options)
      entry.input = output.prompt_eval_count
      entry.output = output.eval_count
      entry.reason = output.done_reason
      if (
        output.eval_count &&
        output.eval_duration &&
        output.eval_count > 40 &&
        output.eval_duration > 0
      )
        tokensPerSecond = (output.eval_count * 1e9) / output.eval_duration
      return output
    } catch (cause) {
      entry.error =
        isOllamaFailure(cause) && cause.contextOverflow
          ? 'context'
          : String(cause instanceof Error ? cause.message : cause)
      throw cause
    } finally {
      metrics.inference.push({ ...entry, ms: Date.now() - start })
    }
  }

  /** 관측된 생성 속도와 남은 시간을 기준으로 후속 단계 예산 확보 */
  const stageTime = (tokens: number, ceiling: number, reserve: number) =>
    Math.max(
      0,
      Math.min(
        deadline - Date.now() - reserve,
        ceiling,
        tokensPerSecond
          ? Math.max(12000, Math.floor((tokens / tokensPerSecond + 7) * 1000))
          : ceiling,
      ),
    )

  /** 서버가 보고한 모델별 문맥 한도 적용 */
  const limitContext = (tokens: number) => {
    modelLimit = Math.min(modelLimit, tokens)
    return modelLimit
  }
  return { modelRequest, metrics, stageTime, limitContext }
}
