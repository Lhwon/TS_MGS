/**
 * 파일명: inference.cts
 * 설명: GLB 구조화 추론의 문맥 한도와 단계별 실행 예산 관리
 * 작성자: 이희원
 * 작성일자: 2026-12-11
 */
import type { GlbStep } from '../../../src/shared/desktop/glb.d.ts' with {
  'resolution-mode': 'import',
}

import type { OllamaThink } from '../capabilities.cjs'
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
  const requestOutput = (contextTokens: number) =>
    request('/api/chat', {
      method: 'POST',
      signal,
      body: JSON.stringify({
        model,
        stream: false,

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
export const createInference = (
  request: typeof requestJson,
  deadline: number,
  resolveThink?: (signal?: AbortSignal) => Promise<OllamaThink | undefined>,
  ask?: (question: string) => never,
) => {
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
      // 대화와 같은 기능 정보에 근거하여 지원하는 추론값만 전달
      const think = await resolveThink?.(options.signal)
      options.signal?.throwIfAborted()
      // 구조화 명세를 작성할 수 없는 경우에도 같은 사용자 질문 경계로 복귀
      if (ask && input.format && Array.isArray(input.messages)) {
        input.format = {
          anyOf: [
            input.format,
            {
              type: 'object',
              properties: { ask_user: { type: 'string' } },
              required: ['ask_user'],
              additionalProperties: false,
            },
          ],
        }
        input.messages.unshift({
          role: 'system',
          content:
            'If and only if an essential user decision or required exact measurement is missing from the supplied evidence, return only {"ask_user":"one concise Korean question"}. Otherwise return the requested design JSON. Do not ask about internal APIs or optional details.',
        })
      }
      const output = await request(pathname, {
        ...options,
        body: JSON.stringify({ ...input, think }),
      })
      // 불완전한 JSON과 사용자 취소 이후의 응답은 질문으로 해석하지 않도록 차단
      options.signal?.throwIfAborted()
      if (ask && output.done && output.done_reason !== 'length' && output.message?.content) {
        let value: unknown
        try {
          value = JSON.parse(output.message.content)
        } catch {
          // 잘못된 JSON은 기존 구조화 응답 검증기로 전달
        }
        if (
          value &&
          typeof value === 'object' &&
          Object.keys(value).length === 1 &&
          'ask_user' in value &&
          typeof value.ask_user === 'string' &&
          value.ask_user.trim() &&
          value.ask_user.length <= 2000
        )
          ask(value.ask_user.trim())
      }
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
