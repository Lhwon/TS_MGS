/**
  ● 파일명: ai-service.cts
  ● 설명: 내부망 추론 서버 연결과 제한된 지도 작업 제안 생성 및 취소 처리
  ● 작성자: 이희원
  ● 작성일자: 2026-11-18
 */
import type { AssistantHistory, AssistantTurn } from '../src/shared/desktop/assistant.d.ts' with {
  'resolution-mode': 'import',
}
import type { IpcRequests } from '../src/shared/desktop/bridge.d.ts' with {
  'resolution-mode': 'import',
}

import { tools, appToolsForRequest } from './assistant-tools.cjs'
import { runRequest } from './ai/requests.cjs'
import { requestJson, defaultModel, isOllamaFailure } from './ai/ollama.cjs'
import {
  prepareChatMessages,
  compactToolDescriptions,
  CONTEXT_TOKENS,
  OUTPUT_TOKENS,
  INPUT_TOKENS,
  CONTEXT_TEMPLATE_RESERVE,
  CONTEXT_RETRY_OUTPUT_TOKENS,
  CONTEXT_ERROR_MESSAGE,
} from './ai/chat-context.cjs'
export { aiAnalyzeDrawing } from './ai/drawing.cjs'
export { cancelAi } from './ai/requests.cjs'
export {
  requestJson,
  defaultModel,
  aiStatus,
  aiAddress,
  normalizeAiAddress,
  setAiAddress,
} from './ai/ollama.cjs'
/**
 * 대화와 제한된 지도 정보를 구조화된 작업 제안으로 변환하는 추론 요청
 * @param payload 요청 식별자와 질문 및 지도 정보와 이전 대화
 * @param signal 외부 요청 종료 신호
 * @returns 추론 원문을 제외한 작업 제안
 */
export const aiPropose = async (
  payload: Parameters<IpcRequests['ai:propose']>[0],
  signal?: AbortSignal,
): Promise<AssistantTurn> => {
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
  return runRequest(payload.id, signal, async (requestSignal) => {
    const model = payload.model ?? defaultModel
    const info = await requestJson('/api/show', {
      method: 'POST',
      signal: requestSignal,
      timeout: 8000,
      body: JSON.stringify({ model }),
    })
    const capabilities = info.capabilities ?? []
    if (!capabilities.includes('completion'))
      throw new Error('선택한 모델은 대화를 지원하지 않습니다. 대화용 모델을 선택해 주세요.')
    const supportsTools = capabilities.includes('tools')
    const supportsThinking = capabilities.includes('thinking')
    const available = appToolsForRequest(payload.context, messages)
    const activeTools = available.tools
    const isGptOss =
      info.model_info?.['general.architecture'] === 'gptoss' || /(^|\/)gpt-oss(?=:|$)/.test(model)
    /** 문맥 또는 도구 구문 오류 복구에서도 실행 없이 동일 추론 요청만 재구성하는 전송 */
    const chat = (recovery: boolean, contextLimit?: number) => {
      const contextTokens = contextLimit ?? CONTEXT_TOKENS
      const outputTokens = contextLimit
        ? Math.min(CONTEXT_RETRY_OUTPUT_TOKENS, Math.floor(contextTokens / 4))
        : OUTPUT_TOKENS
      const inputTokens = contextLimit
        ? contextTokens - outputTokens - CONTEXT_TEMPLATE_RESERVE
        : INPUT_TOKENS
      const requestTools = contextLimit ? compactToolDescriptions(activeTools) : activeTools

      return requestJson('/api/chat', {
        method: 'POST',
        signal: requestSignal,
        body: JSON.stringify({
          model,
          stream: false,
          ...(supportsThinking ? { think: isGptOss ? 'low' : false } : {}),
          ...(supportsTools ? { tools: requestTools } : {}),
          options: { temperature: 0, num_ctx: contextTokens, num_predict: outputTokens },
          messages: prepareChatMessages(messages, payload.context, supportsTools, {
            recovery,
            activeTools: requestTools,
            inputTokens,
          }),
        }),
      })
    }
    let result
    let recovered = false
    try {
      result = await chat(false)
    } catch (error) {
      if (!isOllamaFailure(error)) throw error
      const contextLimit = error.contextOverflow?.contextTokens
      if (
        !contextLimit &&
        (![400, 500].includes(error.status ?? 0) ||
          !/no user query found in messages|error parsing tool call/i.test(error.detail ?? ''))
      )
        throw error
      requestSignal.throwIfAborted()
      try {
        result = await chat(!contextLimit, contextLimit)
      } catch (retryError) {
        if (isOllamaFailure(retryError) && retryError.contextOverflow)
          throw new Error(CONTEXT_ERROR_MESSAGE)
        throw retryError
      }
      recovered = true
    }
    /** 잘린 응답의 도구를 실행하지 않고 축약한 실행 기록으로 추론 한 번 복구 */
    if (result.done_reason === 'length' && !recovered) {
      requestSignal.throwIfAborted()
      result = await chat(true)
    }
    if (result.done_reason === 'length')
      throw new Error(
        'AI 응답이 출력 한도에 도달했습니다. 완료된 작업은 유지되며 다음 메시지에서 이어갈 수 있습니다.',
      )
    if (!result.done || !result.message)
      throw new Error('AI 서버가 완료된 응답을 반환하지 않았습니다. 다시 요청해 주세요.')
    const calls = result.message.tool_calls ?? []
    if (
      !Array.isArray(calls) ||
      calls.length > 8 ||
      calls.some(
        (call) =>
          !activeTools.some((tool) => tool.function.name === call.function?.name) ||
          !call.function.arguments ||
          typeof call.function.arguments !== 'object' ||
          Array.isArray(call.function.arguments),
      )
    )
      throw new Error('지원하지 않는 도구 요청입니다.')
    if (!calls.length && !result.message.content?.trim())
      throw new Error('AI가 응답 내용을 반환하지 않았습니다.')
    /** 같은 응답에 반복된 읽기 전용 조회만 제거하여 중복 실행 방지 */
    const readQueries = new Set()
    const uniqueCalls = calls.filter((call) => {
      if (
        !['get_map_context', 'get_app_commands', 'inspect_map', 'audit_port_references'].includes(
          call.function.name,
        )
      ) {
        readQueries.clear()
        return true
      }
      const key = JSON.stringify([
        call.function.name,
        Object.entries(call.function.arguments).sort(([left], [right]) =>
          left.localeCompare(right),
        ),
      ])
      if (readQueries.has(key)) return false
      readQueries.add(key)
      return true
    })
    return {
      role: 'assistant',
      content: String(result.message.content ?? ''),
      tool_calls: uniqueCalls.map((call) => ({
        type: 'function',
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
              available.bindings.has(call.function.arguments.id)
            ? {
                name: call.function.name,
                arguments: {
                  ...call.function.arguments,
                  id: available.bindings.get(call.function.arguments.id),
                },
              }
            : { name: call.function.name, arguments: call.function.arguments },
      })),
    }
  })
}
