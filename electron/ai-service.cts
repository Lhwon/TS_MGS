/**
 * 파일명: ai-service.cts
 * 설명: 내부망 추론 서버 연결과 제한된 지도 작업 제안 생성 및 취소 처리
 * 작성자: 이희원
 * 작성일자: 2026-11-18
 */
import { executionKey, isObservation, policyFor } from './toolContracts.js'
import type {
  AssistantHistory,
  AssistantToolCall,
  AssistantTurn,
} from '../src/shared/desktop/assistant.d.ts' with {
  'resolution-mode': 'import',
}
import type { IpcRequests } from '../src/shared/desktop/bridge.d.ts' with {
  'resolution-mode': 'import',
}

import { system } from './ai/prompts.cjs'
import { report } from './ai/diagnostics.cjs'
export { withDiagnostics } from './ai/diagnostics.cjs'
import { checkMeasurements } from './ai/measurements.cjs'
import { resolveAssistantThink } from './ai/capabilities.cjs'
import { tools, appToolsForRequest } from './assistant-tools.cjs'
import { runRequest } from './ai/requests.cjs'
import {
  requestJson,
  defaultModel,
  isOllamaFailure,
  withModel,
  modelFeatures,
} from './ai/ollama.cjs'
import {
  estimateTokens,
  prepareChatMessages,
  compactToolDescriptions,
  CONTEXT_TOKENS,
  OUTPUT_TOKENS,
  INPUT_TOKENS,
  CONTEXT_TEMPLATE_RESERVE,
  CONTEXT_RETRY_OUTPUT_TOKENS,
  CONTEXT_ERROR_MESSAGE,
} from './ai/chat-context.cjs'
export { cancelAi } from './ai/requests.cjs'
export { aiAnalyzeDrawing } from './ai/drawing.cjs'

export {
  requestJson,
  defaultModel,
  aiStatus,
  aiAddress,
  normalizeAiAddress,
  setAiAddress,
} from './ai/ollama.cjs'

type Proposal = Parameters<IpcRequests['ai:propose']>[0]
type Catalog = ReturnType<typeof appToolsForRequest>
type ChatResult = Awaited<ReturnType<typeof requestJson<'/api/chat'>>>

/** IPC로 받은 대화의 역할과 도구 이력 제한 확인 */
const conversation = (payload: Proposal) => {
  if (
    !payload ||
    typeof payload.id !== 'string' ||
    !/^[\w-]{1,80}$/.test(payload.id) ||
    typeof payload.prompt !== 'string' ||
    !payload.prompt.trim() ||
    payload.prompt.length > 4000 ||
    typeof payload.context !== 'string' ||
    payload.context.length > 100000 ||
    (payload.model !== undefined &&
      (typeof payload.model !== 'string' || !payload.model.trim() || payload.model.length > 200))
  )
    throw new Error('AI 요청 데이터가 올바르지 않습니다.')
  const history = Array.isArray(payload.history) ? payload.history : []
  if (
    history.length > 100 ||
    JSON.stringify(history).length > 240000 ||
    history.some(
      (item) =>
        !item ||
        !['user', 'assistant', 'tool'].includes(item.role) ||
        typeof item.content !== 'string' ||
        item.content.length > 30000 ||
        (item.role === 'tool' && !tools.some((tool) => tool.function.name === item.tool_name)) ||
        (item.tool_calls !== undefined &&
          (item.role !== 'assistant' ||
            !Array.isArray(item.tool_calls) ||
            item.tool_calls.length > 8 ||
            item.tool_calls.some(
              (call) =>
                !call?.function ||
                !tools.some((tool) => tool.function.name === call.function.name) ||
                !call.function.arguments ||
                typeof call.function.arguments !== 'object' ||
                Array.isArray(call.function.arguments),
            ))),
    )
  )
    throw new Error('AI 대화 데이터가 올바르지 않습니다.')
  const messages: AssistantHistory[] = history.map((item) => ({
    role: item.role,
    content: item.content,
    ...(item.role === 'tool' ? { tool_name: item.tool_name } : {}),
    ...(item.tool_calls
      ? {
          tool_calls: item.tool_calls.map((call) => ({
            type: 'function',
            function: { name: call.function.name, arguments: call.function.arguments },
          })),
        }
      : {}),
  }))
  if (
    messages.findLast((item) => item.role === 'user')?.content !== payload.prompt ||
    (messages.at(-1)?.role === 'assistant' && !messages.at(-1)?.tool_calls?.length)
  )
    messages.push({ role: 'user', content: payload.prompt })

  return messages
}
/**
 * 안내 본문에 출력된 도구 예제를 실행 데이터와 구분
 * @param result 도구 호출 여부를 포함한 원본 응답
 * @returns 등록된 호출을 코드 블록으로만 표시했는지 여부
 */
const printedExample = (result: ChatResult) => {
  const body = result.message?.content ?? ''
  return (
    !result.message?.tool_calls?.length &&
    body.includes(String.fromCharCode(96).repeat(3) + 'json') &&
    tools.some((entry) => body.includes(entry.function.name))
  )
}

interface Step {
  payload: Proposal
  messages: AssistantHistory[]
  model: string
  requestSignal: AbortSignal
  think: ReturnType<typeof resolveAssistantThink>
  capabilities: Awaited<ReturnType<typeof modelFeatures>>
  available: Catalog
  onText?: (text: string) => void
}

/**
 * 현재 노출한 호출만 승인하고 화면 명령 별칭을 원래 식별자로 복원
 * @param step 요청별 계약과 이력
 * @param result 완료된 모델 응답
 * @returns 실행 전 정규화한 응답
 */
const normalizeTurn = (step: Step, result: ChatResult): AssistantTurn => {
  const { payload, messages, available, capabilities } = step
  // 직전 모델 요청에 없는 이름은 거부
  const offered = (call: AssistantToolCall) =>
    available.tools.some((tool) => tool.function.name === call.function.name)
  const supportsTools = capabilities.tools === true || structured(step)
  if (result.done_reason === 'length')
    throw new Error(
      'AI 응답이 출력 한도에 도달했습니다. 완료된 작업은 유지되며 다음 메시지에서 이어갈 수 있습니다.',
    )
  if (
    !result?.done ||
    !result.message ||
    (result.message.content !== undefined && typeof result.message.content !== 'string')
  )
    throw new Error('AI 서버가 완료된 응답을 반환하지 않았습니다. 다시 요청해 주세요.')
  const calls = result.message.tool_calls ?? []
  if (
    !Array.isArray(calls) ||
    calls.length > 8 ||
    calls.some((call) => !supportsTools || !call?.function || !offered(call))
  )
    throw new Error('지원하지 않는 도구 요청입니다.')
  if (!calls.length && !result.message.content?.trim())
    throw new Error('AI가 응답 내용을 반환하지 않았습니다.')
  // 같은 응답에 반복된 읽기 전용 조회만 제거하여 중복 실행 방지
  const readQueries = new Set<string>()
  const uniqueCalls = calls
    .map((call): AssistantToolCall => {
      const args = call.function.arguments
      if (args && typeof args === 'object' && !Array.isArray(args))
        return { function: call.function }
      // 잘못된 최상위 인수는 실행하지 않고 안전한 이력 형식과 실제 오류를 함께 보존
      const reason = '도구 인수는 JSON 객체여야 합니다.'
      const issue = {
        field: 'arguments',
        code: 'type',
        expected: { type: 'object' },
        actualType: Array.isArray(args) ? 'array' : args === null ? 'null' : typeof args,
        reason,
      }
      return {
        function: { name: call.function.name, arguments: {} },
        validation: { message: reason, fields: ['arguments'], issue },
      }
    })
    .filter((call) => {
      const name = call.function.name
      if (!isObservation(name, call.function.arguments)) {
        readQueries.clear()
        return true
      }
      const key = executionKey(call)
      if (readQueries.has(key)) return false
      readQueries.add(key)
      return true
    })
  const checked = checkMeasurements(
    payload.context,
    messages,
    uniqueCalls.map((call) => ({
      type: 'function',
      ...(call.validation && { validation: call.validation }),
      function: available.bindings.has(call.function.name)
        ? {
            name: 'execute_app_command',
            arguments: {
              id: available.bindings.get(call.function.name),
              arguments: call.function.arguments,
            },
          }
        : ['execute_app_command', 'get_app_commands'].includes(call.function.name) &&
            typeof call.function.arguments.id === 'string' &&
            available.commandIds.has(call.function.arguments.id)
          ? {
              name: call.function.name,
              arguments: {
                ...call.function.arguments,
                id: available.commandIds.get(call.function.arguments.id),
              },
            }
          : { name: call.function.name, arguments: call.function.arguments },
    })),
  )
  return {
    role: 'assistant',
    content:
      (printedExample(result) ? '도구 예시만 반환되어 실행된 작업이 없습니다.\n' : '') +
      String(result.message.content ?? ''),
    tool_calls: checked,
  }
}

/**
 * 도구 호출 미지원 서버에서만 구조화 응답 사용
 * @param step IPC에서 받은 실제 앱 문맥
 * @returns 구조화된 행동 응답 필요 여부
 */
const structured = (step: Step) => step.capabilities.tools !== true && Boolean(step.payload.turnId)

/**
 * 매번 현재 상태와 같은 도구 계약으로 후속 판단 요청
 * @param step 실행 중인 요청
 * @param recovery 이력 축약 또는 출력 한도 복구
 * @param contextLimit 서버가 보고한 문맥 상한
 * @returns 모델의 단일 행동
 */
const chat = async (
  step: Step,
  recovery?: 'history' | 'length' | 'syntax' | 'empty',
  contextLimit?: number,
) => {
  const { messages, model, payload, requestSignal, think, capabilities, onText } = step
  // 호출 예시를 텍스트로만 출력한 모델은 기존 한 번의 재시도를 구조화된 형식으로 제한
  const useFormat = structured(step) || recovery === 'syntax'
  const supportsTools = capabilities.tools === true && !useFormat
  // 업무 분류 없이 전체 도구 이름 및 인수 계약 제공
  const activeTools = step.available.active.filter(
    (entry) =>
      recovery !== 'empty' ||
      ['read', 'question'].includes(policyFor(entry.function.name)?.effect ?? ''),
  )
  if (!contextLimit && capabilities.context && capabilities.context < CONTEXT_TOKENS)
    contextLimit = capabilities.context
  const contextTokens = contextLimit ?? CONTEXT_TOKENS
  // 작은 문맥에서는 확장된 도구 계약의 비용만큼 출력 예산을 조정해 관찰 이력 보존
  const compactTools = contextLimit ? compactToolDescriptions(activeTools) : undefined
  const toolCost = compactTools ? estimateTokens(compactTools) : 0
  const baseOutputTokens = contextLimit
    ? Math.min(CONTEXT_RETRY_OUTPUT_TOKENS, Math.floor((contextTokens - toolCost) / 4))
    : OUTPUT_TOKENS
  if (baseOutputTokens <= 0) throw new Error(CONTEXT_ERROR_MESSAGE)
  const inputTokens = contextLimit
    ? contextTokens - baseOutputTokens - CONTEXT_TEMPLATE_RESERVE
    : INPUT_TOKENS
  // 긴 단일 질문이 도구 설명에 밀리지 않도록 매개변수 계약을 보존한 축약
  const compact = contextLimit || estimateTokens(activeTools) > inputTokens / 8
  const requestTools =
    compactTools ?? (compact ? compactToolDescriptions(activeTools) : activeTools)

  const prepared = prepareChatMessages(messages, payload.context, supportsTools, {
    recovery: recovery === 'history',
    activeTools: requestTools,
    inputTokens,
  })

  // 함수 호출을 제공하지 않는 모델도 같은 도구 이름과 검증기를 사용
  const format = useFormat
    ? {
        type: 'object',
        properties: {
          content: { type: 'string' },
          tool: { type: 'string', enum: ['', ...activeTools.map((tool) => tool.function.name)] },
          arguments: { type: 'string' },
        },
        required: ['content', 'tool', 'arguments'],
      }
    : undefined
  if (format)
    prepared[0].content =
      system +
      '\n한국어로 답변하세요. JSON content는 답변, tool은 호출 이름 또는 빈 문자열, arguments는 인수 객체를 직렬화한 JSON 문자열입니다. ' +
      JSON.stringify(requestTools)
  // 실제 전송하는 대화와 도구 계약 및 템플릿 여유를 제외한 생성 공간 산정
  const inputCost = estimateTokens({
    messages: prepared,
    ...(supportsTools ? { tools: requestTools } : {}),
  })
  const availableOutput = contextTokens - inputCost - CONTEXT_TEMPLATE_RESERVE
  if (availableOutput <= 0) throw new Error(CONTEXT_ERROR_MESSAGE)

  // 높은 추론 수준이나 출력 중단 복구에서만 남은 문맥을 생성에 사용
  const useAvailableOutput = recovery === 'length' || (think && think !== 'low')
  const outputTokens = useAvailableOutput
    ? availableOutput
    : Math.min(availableOutput, baseOutputTokens)

  // 재시도 응답은 중단된 본문과 혼합되지 않도록 일괄 전달
  const stream = !format && !recovery && !!onText
  const result = await requestJson('/api/chat', {
    method: 'POST',
    signal: requestSignal,
    onText: stream ? onText : undefined,
    body: JSON.stringify({
      model,
      stream,
      think,
      ...(supportsTools ? { tools: requestTools } : { format }),
      options: { temperature: 0, num_ctx: contextTokens, num_predict: outputTokens },
      messages: prepared,
    }),
  })
  requestSignal.throwIfAborted()
  if (format && result.message && result.done_reason !== 'length') {
    // 도구를 지원하는 서버가 재시도에서도 정식 호출을 반환하면 기존 권한 및 인수 검사로 전달
    if (result.message.tool_calls?.length) {
      if (capabilities.tools === true) return result
      throw Error('지원하지 않는 도구 요청입니다.')
    }
    // 서버가 형식 제한을 무시하고 다시 출력한 예시는 실제 호출로 해석하지 않도록 유지
    if (printedExample(result)) return result
    const data = JSON.parse(result.message.content ?? '')
    if (
      typeof data.content !== 'string' ||
      typeof data.tool !== 'string' ||
      typeof data.arguments !== 'string'
    )
      throw Error('구조화된 응답 형식이 잘못되었습니다.')
    // 구조화 응답의 JSON 문자열 오류도 실행 경계의 인수 위반으로 전달
    let args
    if (data.tool) {
      try {
        args = JSON.parse(data.arguments)
      } catch {
        args = data.arguments
      }
    }
    result.message = {
      content: data.content,
      tool_calls: data.tool ? [{ function: { name: data.tool, arguments: args } }] : [],
    }
  }
  return result
}

/** 현재 도구가 수정 가능한 오류를 보고했는지 확인 */
const isRecoverable = (message: AssistantHistory) => {
  if (message.role !== 'tool') return false
  try {
    const result = JSON.parse(message.content)
    return result?.ok === false && result.recoverable === true
  } catch {
    return false
  }
}

/**
 * 전송 형식 또는 문맥 한도 오류만 제한적으로 재시도
 * @param step 요청별 모델 및 취소 범위
 * @returns 최초 응답 또는 복구한 응답
 */
const complete = async (step: Step) => {
  try {
    const result = await chat(step)
    if (result.done_reason !== 'length') {
      if (printedExample(result)) return chat(step, 'syntax')
      if (
        result.done &&
        step.messages.at(-1)?.role === 'tool' &&
        !result.message?.tool_calls?.length
      ) {
        // 복구 가능한 실패 뒤 설명만 돌아오면 기존 단일 형식 재시도로 다음 행동 선택 기회 제공
        const last = step.messages.at(-1)
        if (last && isRecoverable(last)) return chat(step, 'syntax')
        // 정상 도구 결과에 대한 본문은 그대로 반환하고 빈 답변에만 조회 전용 복구 적용
        if (result.message?.content?.trim()) return result
        const follow = await chat(step, 'empty')
        if (
          follow.message?.tool_calls?.some(
            (call) =>
              call.function.name !== 'ask_user' &&
              !isObservation(call.function.name, call.function.arguments),
          )
        )
          throw Error('후속 확인 중 변경 호출을 거부했습니다.')
        return follow
      }
      return result
    }
    // 잘린 호출은 실행하지 않고 남은 문맥으로 다시 요청
    step.requestSignal.throwIfAborted()
    return await chat(step, 'length')
  } catch (error) {
    if (!isOllamaFailure(error)) throw error
    const limit = error.contextOverflow?.contextTokens
    if (
      !limit &&
      !/no user query found in messages|error parsing tool call|failed to parse tool call|invalid arguments/i.test(
        error.detail ?? '',
      )
    )
      throw error
    step.requestSignal.throwIfAborted()
    try {
      return await chat(step, limit ? undefined : 'history', limit)
    } catch (retry) {
      if (isOllamaFailure(retry) && retry.contextOverflow) throw Error(CONTEXT_ERROR_MESSAGE)
      throw retry
    }
  }
}

/**
 * IPC 요청과 모델 수명을 연결하여 한 번의 추론만 수행
 * @param payload 현재 사용자 요청과 관찰 이력
 * @param signal 취소 신호
 * @param onText 응답 조각 전달
 * @returns 일반 답변 또는 도구 호출
 */
export const aiPropose = async (
  payload: Parameters<IpcRequests['ai:propose']>[0],
  signal?: AbortSignal,
  onText?: (text: string) => void,
): Promise<AssistantTurn> => {
  const messages = conversation(payload)
  return withModel(payload, defaultModel, (model) =>
    runRequest(payload.id, signal, async (requestSignal) => {
      const capabilities = await modelFeatures(model, requestSignal)
      if (capabilities.text === false)
        throw new Error('선택한 모델은 대화를 지원하지 않습니다. 대화용 모델을 선택해 주세요.')
      const supportsTools = capabilities.tools === true
      const available = appToolsForRequest(payload.context, messages)
      const think = resolveAssistantThink(capabilities, payload.think)

      report(
        '모델 도구 지원 ' + supportsTools + ' · 비전 지원 ' + (capabilities.vision ?? '미확인'),
      )
      const step = {
        payload,
        model,
        messages,
        requestSignal,
        think,
        capabilities,
        available,
        onText,
      }
      const result = await complete(step)
      requestSignal.throwIfAborted()
      return normalizeTurn(step, result)
    }),
  )
}
