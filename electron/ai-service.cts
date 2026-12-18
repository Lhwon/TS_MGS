/**
 * 파일명: ai-service.cts
 * 설명: 내부망 추론 서버 연결과 제한된 지도 작업 제안 생성 및 취소 처리
 * 작성자: 이희원
 * 작성일자: 2026-11-18
 */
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

import { report } from './ai/diagnostics.cjs'
export { withDiagnostics } from './ai/diagnostics.cjs'
import { reviewReply, needsReview, alreadyAnswered } from './ai/clarification.cjs'
import { checkMeasurements } from './ai/measurements.cjs'
import { mapOnly, planTask, discoveryRequest } from './ai/task-plan.cjs'
import { describeModel, resolveAssistantThink } from './ai/capabilities.cjs'
import { tools, appToolsForRequest, followsDrawing, reviewingDrawing } from './assistant-tools.cjs'
import { runRequest } from './ai/requests.cjs'
import { requestJson, defaultModel, isOllamaFailure } from './ai/ollama.cjs'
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
export { aiAnalyzeDrawing } from './ai/drawing.cjs'
export { cancelAi } from './ai/requests.cjs'

/**
 * 실행 실패나 잘린 응답을 작도 완료 증거로 오인하지 않도록 실제 지도 검토 결과 확인
 * @param content 편집 도구의 직렬화 결과
 * @returns 성공한 편집의 관찰 데이터 존재 여부
 */
const hasMapReview = (content: string) => {
  try {
    const event = JSON.parse(content)

    return event?.ok === true && !!event.result?.review
  } catch {
    return false
  }
}
/**
 * 현재 요청에서 재사용할 수 있는 도면 전체 관찰 확인
 * @param messages 현재 대화와 도구 결과
 * @returns 이번 요청에서 성공한 전체 관찰 존재 여부
 */
const hasDrawingOverview = (messages: AssistantHistory[]) =>
  messages.slice(messages.findLastIndex(({ role }) => role === 'user') + 1).some((message) => {
    if (message.role !== 'tool' || message.tool_name !== 'inspect_drawing') return false
    
    try {
      const observation = JSON.parse(message.content)
      
      return observation?.ok === true && typeof observation.result?.routeColor === 'string'
    } catch {
      return false
    }
  })

export {
  requestJson,
  defaultModel,
  aiStatus,
  aiAddress,
  normalizeAiAddress,
  setAiAddress,
} from './ai/ollama.cjs'

// 실행 명령, 사용자 입력 및 편집이 섞인 복합 도구를 제외한 조회 전용 목록
const referenceTools = new Set([
  'search_mgs_training',
  'get_app_commands',
  'get_map_context',
  'inspect_map_profile',
  'audit_port_references',
  'measure_path',
])

/**
 * 대화와 제한된 지도 정보를 구조화된 작업 제안으로 변환하는 추론 요청
 * @param payload 요청 식별자와 질문 및 지도 정보와 이전 대화
 * @param signal 외부 요청 종료 신호
 * @returns 추론 원문을 제외한 작업 제안
 */
export const aiPropose = async (
  payload: Parameters<IpcRequests['ai:propose']>[0],
  signal?: AbortSignal,
  onText?: (text: string) => void,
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
        (item.role === 'tool' &&
          item.tool_name !== 'trace_drawing_walls' &&
          item.tool_name !== 'generate_asset' &&
          !tools.some((tool) => tool.function.name === item.tool_name)) ||
        (item.tool_calls !== undefined &&
          (item.role !== 'assistant' ||
            !Array.isArray(item.tool_calls) ||
            item.tool_calls.length > 8 ||
            item.tool_calls.some(
              (call) =>
                !call?.function ||
                (call.function.name !== 'trace_drawing_walls' &&
                  call.function.name !== 'generate_asset' &&
                  !tools.some((tool) => tool.function.name === call.function.name)) ||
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
    const capabilities = describeModel(info)
    if (capabilities.text === false)
      throw new Error('선택한 모델은 대화를 지원하지 않습니다. 대화용 모델을 선택해 주세요.')
    const supportsTools = capabilities.tools === true
    const available = appToolsForRequest(payload.context, messages)
    const think = resolveAssistantThink(capabilities, payload.think)
    const modelContext = Math.min(capabilities.context || CONTEXT_TOKENS, CONTEXT_TOKENS)
    // 구조화 출력만 지원하는 모델도 기존 독립 모델 제작 경로 사용 가능
    report(
      '요청 계획 확인 · 도구 지원 ' +
        supportsTools +
        ' · 비전 지원 ' +
        (capabilities.vision ?? '미확인') +
        ' · 문맥 상한 ' +
        modelContext,
    )
    const plan = await planTask(
      messages,
      payload.context,
      model,
      requestSignal,
      think,
      modelContext,
      supportsTools,
    )
    requestSignal.throwIfAborted()
    if (plan)
      report('작업 계획 · ' + (plan.target ?? '대화') + ' · 도면 확인 ' + Boolean(plan.inspect))
    if (plan?.content) return { role: 'assistant', content: plan.content, tool_calls: [] }
    if (plan?.call)
      return { role: 'assistant', content: '', tool_calls: [{ type: 'function', ...plan.call }] }
    if (
      plan?.first &&
      supportsTools &&
      available.tools.some((tool) => tool.function.name === plan.first.name)
    )
      return {
        role: 'assistant',
        content: '',
        target: plan.target,
        tool_calls: [{ type: 'function', function: plan.first }],
      }
    // 모호한 좌표나 치수를 묻기 전에 모델이 선택한 참조 자료를 읽기 전용으로 확인
    if (!supportsTools && (plan?.target === 'map' || plan?.target === 'scene'))
      return {
        role: 'assistant',
        content:
          '선택한 모델은 지도와 장면 편집에 필요한 도구 호출을 지원하지 않습니다. 도구 호출이 가능한 모델을 선택해 주세요.',
        tool_calls: [],
      }
    if (plan?.walls)
      return {
        role: 'assistant',
        content: '',
        target: 'scene',
        reuseImage: plan.reuseImage,
        tool_calls: [
          { type: 'function', function: { name: 'trace_drawing_walls', arguments: plan.walls } },
        ],
      }
    // 모델이 도면을 근거로 선택하면 읽기 전용 분석을 먼저 수행하고 편집 도구는 관찰 후 결정
    if (plan?.inspect && plan.target === 'answer' && capabilities.vision !== true)
      return {
        role: 'assistant',
        target: 'answer',
        content:
          capabilities.vision === false
            ? '선택한 모델은 이미지 분석을 지원하지 않습니다. 이미지를 해석하려면 Vision 지원 모델을 선택해 주세요.'
            : '선택한 모델의 이미지 분석 지원 여부를 확인할 수 없습니다. Vision 지원이 확인된 모델을 선택해 주세요.',
        tool_calls: [],
      }
    if (
      plan?.inspect &&
      (plan.target === 'scene' ||
        ((plan.target === 'map' || plan.target === 'answer') && capabilities.vision === true))
    )
      return {
        role: 'assistant',
        content: '',
        target: plan.target,
        reuseImage: plan.reuseImage,
        tool_calls: [
          {
            type: 'function',
            function: { name: 'inspect_drawing', arguments: { detail: 'overview' } },
          },
        ],
      }
    // 설명 응답은 추가 검색 후에도 읽기 전용으로 제한하고 동적 명령 별칭 제외
    const answering = plan?.target === 'answer'
    const last = messages.at(-1)
    const drawingAnswer = answering && last?.role === 'tool' && last.tool_name === 'inspect_drawing'
    const canAct = supportsTools && !drawingAnswer && (!answering || plan.training === true)
    const editing = plan?.target === 'map' || plan?.target === 'scene'
    // 장면 편집에 경로 복원과 지도 변경 전용 도구가 끼어드는 상황 방지
    let activeTools = !canAct
      ? []
      : answering
        ? available.tools.filter(({ function: fn }) => referenceTools.has(fn.name))
        : plan?.target === 'scene'
          ? available.tools.filter(({ function: fn }) => !mapOnly.has(fn.name))
          : available.tools
    // 지도 요약 조회가 도면 설계와 무관한 전체 화면 명령을 다시 활성화하지 않도록 제한
    const drawingReview = plan?.target === 'map' && plan.pending && reviewingDrawing(messages)
    // 연속 경로 생성 직후 실제 좌표와 연결 검토를 우선해 동일 경로 재생성 방지
    if (
      plan?.target === 'map' &&
      plan.pending === false &&
      last?.role === 'tool' &&
      last.tool_name === 'draw_map' &&
      hasMapReview(last.content) &&
      messages
        .at(-2)
        ?.tool_calls?.some(
          (call) =>
            call.function.name === 'draw_map' && call.function.arguments.operation === 'polyline',
        )
    ) {
      const review = await reviewReply(
        model,
        [
          { role: 'user', content: payload.prompt },
          { role: 'tool', content: last.content },
        ],
        '',
        requestSignal,
        modelContext,
        think,
      )
      if (review?.content || review?.tool_calls?.length)
        return { role: 'assistant', target: 'map', ...review }
    }
    // 첨부나 기존 도형이 없는 지도에서는 빈 데이터에 적용할 수 없는 도구 설명 비용 절감
    const plainMap = plan?.target === 'map' && available.emptyMap
    if (plainMap) {
      const candidates = new Set([
        'ask_user',
        'draw_map',
        'edit_map',
        'get_app_commands',
        'execute_app_command',
        'get_map_context',
        'inspect_map_profile',
        'history',
        'search_mgs_training',
      ])
      activeTools = activeTools.filter(
        ({ function: fn }) => candidates.has(fn.name) || available.bindings.has(fn.name),
      )
    }
    // 갱신 전 명령을 실행하지 않고 모델이 고른 기능의 계약만 재조회
    if (canAct && !answering && last?.role === 'tool' && last.tool_name === 'execute_app_command') {
      const query = await discoveryRequest(
        last.content,
        payload.context,
        payload.prompt,
        !!(editing && plan.pending),
        model,
        requestSignal,
        think,
        modelContext,
      )
      if (query)
        return {
          role: 'assistant',
          content: '',
          tool_calls: [
            { type: 'function', function: { name: 'get_app_commands', arguments: query } },
          ],
        }
    }
    if (drawingReview) {
      // 현재 화면에서 실제 명령을 공개한 경우에만 작도 중 공통 도구 탐색과 실행 허용
      const capabilities = JSON.parse(payload.context)?.capabilities
      activeTools = activeTools.filter(
        (tool) =>
          followsDrawing(tool) ||
          (capabilities?.discovery === 'get_app_commands' &&
            tool.function.name === 'get_app_commands') ||
          (capabilities?.execution === 'execute_app_command' &&
            tool.function.name === 'execute_app_command'),
      )
    }

    // 이미 확보한 전체 관찰을 재사용하고 필요할 때만 객체 상세 관찰 허용
    const overviewComplete = hasDrawingOverview(messages)
    if (overviewComplete) {
      activeTools = activeTools.map((entry) => {
        const fn = entry.function
        if (fn.name !== 'inspect_drawing') return entry
        return {
          ...entry,
          function: {
            ...fn,
            description:
              'Reuse the existing drawing overview. Use this tool only for additional equipment or text details.',
            parameters: {
              ...fn.parameters,
              properties: {
                ...fn.parameters.properties,
                detail: { type: 'string', enum: ['objects'] },
              },
              required: [...fn.parameters.required, 'detail'],
            },
          },
        }
      })
    }

    let reviewContext: { role: string; content: string }[] = []
    /**
     * 현재 문맥의 남은 공간 내에서 채팅과 도구 호출의 출력 예산을 산정하여 전송
     * @param recovery 이전 실행 기록 축약 여부
     * @param contextLimit 모델 또는 서버가 제한한 요청 문맥 크기
     * @param retry 앞선 응답을 재검토하는 이유
     * @returns Ollama 응답
     */
    const chat = (
      recovery: boolean,
      contextLimit?: number,
      retry?: 'printedTool' | 'decision' | 'observation' | 'length',
    ) => {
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
      const compact = contextLimit || estimateTokens(payload.prompt) > inputTokens / 3
      const requestTools =
        compactTools ?? (compact ? compactToolDescriptions(activeTools) : activeTools)

      const prepared = prepareChatMessages(messages, payload.context, supportsTools, {
        recovery,
        target: retry === 'observation' ? 'answer' : plan?.target,
        clarify: retry === 'printedTool',
        review: retry === 'decision',
        plainMap,
        drawingAnswer,
        activeTools: requestTools,
        inputTokens,
      })

      // 실제 전송하는 대화와 도구 계약 및 템플릿 여유를 제외한 생성 공간 산정
      const inputCost = estimateTokens({
        messages: prepared,
        ...(canAct ? { tools: requestTools } : {}),
      })
      const availableOutput = contextTokens - inputCost - CONTEXT_TEMPLATE_RESERVE
      if (availableOutput <= 0) throw new Error(CONTEXT_ERROR_MESSAGE)

      // 높은 추론 수준이나 출력 중단 복구에서만 남은 문맥을 생성에 사용
      const useAvailableOutput = retry === 'length' || (think && think !== 'low')
      const outputTokens = useAvailableOutput
        ? availableOutput
        : Math.min(availableOutput, baseOutputTokens)

      // 앱 상태와 대화 기록을 재사용하되 도구 요청용 시스템 지침은 제외
      if (!retry && !recovery) reviewContext = prepared.slice(1)
      // 잘린 응답과 재생성한 본문을 화면에서 연결하지 않도록 복구 응답은 완료 후 반환
      if (retry || recovery) report('후속 추론 · ' + (retry || '문맥 조정'))
      const stream = retry !== 'decision' && retry !== 'length' && !editing && !!onText
      return requestJson('/api/chat', {
        method: 'POST',
        signal: requestSignal,
        onText: stream ? onText : undefined,
        body: JSON.stringify({
          model,
          stream,
          think,
          ...(canAct ? { tools: requestTools } : {}),
          options: { temperature: 0, num_ctx: contextTokens, num_predict: outputTokens },
          messages: prepared,
        }),
      })
    }
    let result: Awaited<ReturnType<typeof chat>>
    let recovered = false
    try {
      result = await chat(false)
    } catch (error) {
      if (!isOllamaFailure(error)) throw error
      const contextLimit = error.contextOverflow?.contextTokens
      const syntaxError =
        canAct &&
        [400, 500].includes(error.status ?? 0) &&
        /ask_user|tool call parsing failed|invalid arguments in call to tool|failed to produce valid json arguments/i.test(
          error.detail ?? '',
        )
      if (syntaxError) {
        // 손상된 인수의 직접 실행 없이 원본 문맥과 구조화된 응답으로 한 번만 복구
        requestSignal.throwIfAborted()
        const decision = await reviewReply(
          model,
          reviewContext,
          '',
          requestSignal,
          modelContext,
          think,
        )
        if (decision && !decision.content && !decision.tool_calls?.length)
          throw new Error(
            'AI가 작업에 필요한 입력 형식을 만들지 못했습니다. 작업 내역을 확인해 주세요.',
          )
        try {
          result = decision
            ? { done: true, message: decision }
            : await chat(false, undefined, 'decision')
        } catch (retryError) {
          requestSignal.throwIfAborted()
          if (isOllamaFailure(retryError) && [400, 500].includes(retryError.status ?? 0))
            throw new Error(
              'AI가 도구 입력 형식을 다시 구성하지 못했습니다. 작업 내역에서 진행 상태를 확인하세요.',
            )
          throw retryError
        }
      } else {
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
      }
      recovered = true
    }
    // 도면 관찰 전의 도구를 다시 요청하면 전체 호출을 폐기하고 현재 계약으로만 한 번 재판단
    /** @param call 이번 추론에서 허용한 도구와 모드인지 검증할 호출 */
    const offered = (call: AssistantToolCall) => {
      const name = call?.function?.name
      if (
        overviewComplete &&
        name === 'inspect_drawing' &&
        call.function.arguments?.detail !== 'objects'
      )
        return false

      return activeTools.some((tool) => tool.function.name === name)
    }
    if (
      !recovered &&
      (drawingReview || overviewComplete) &&
      activeTools.length &&
      result.done &&
      result.done_reason !== 'length' &&
      Array.isArray(result.message?.tool_calls) &&
      result.message.tool_calls.some((call) => !offered(call))
    ) {
      requestSignal.throwIfAborted()
      result = await chat(false, undefined, 'decision')
      recovered = true
    }
    // 변경 후 빈 응답은 관찰 결과 확인만 한 번 재요청하고 편집 재실행 차단
    if (
      !recovered &&
      editing &&
      (plan.pending === false || messages.at(-1)?.tool_name === 'execute_app_command') &&
      messages.at(-1)?.role === 'tool' &&
      result?.done &&
      result.done_reason !== 'length' &&
      result.message &&
      !result.message.tool_calls?.length &&
      !result.message.content?.trim()
    ) {
      requestSignal.throwIfAborted()
      activeTools = activeTools.filter(({ function: fn }) => referenceTools.has(fn.name))
      result = await chat(false, undefined, 'observation')
      recovered = true
    }
    // 본문 속 예시 코드를 실행하지 않고 사용자 지시에 대한 정식 호출만 한 번 재요청
    /** 텍스트로 출력된 도구 요청 확인 */
    const printedTool = () =>
      supportsTools &&
      result?.done &&
      !result.message?.tool_calls?.length &&
      typeof result.message?.content === 'string' &&
      result.message.content.includes('\x60\x60\x60') &&
      ((editing && plan.pending) ||
        activeTools.some((tool) => result.message?.content?.includes(tool.function.name)))
    if (
      !recovered &&
      (messages.at(-1)?.role === 'user' ||
        (editing && plan.pending && needsReview('', last, true))) &&
      printedTool() &&
      result.done_reason !== 'length'
    ) {
      requestSignal.throwIfAborted()
      result = await chat(false, undefined, 'printedTool')
      recovered = true
    }
    // 첫 응답의 본문을 명령으로 해석하지 않고 동일한 원본 문맥에서 한 번만 재판단
    if (
      !recovered &&
      canAct &&
      !answering &&
      result.done &&
      result.done_reason !== 'length' &&
      !result.message?.tool_calls?.length &&
      typeof result.message?.content === 'string' &&
      needsReview(result.message.content, messages.at(-1), editing && plan.pending)
    ) {
      requestSignal.throwIfAborted()
      const decision = await reviewReply(
        model,
        reviewContext,
        result.message.content,
        requestSignal,
        modelContext,
        think,
      )
      result = decision
        ? { done: true, message: decision }
        : await chat(false, undefined, 'decision')
      recovered = true
    }
    /** 잘린 응답의 도구를 실행하지 않고 축약한 실행 기록으로 추론 한 번 복구 */
    if (result.done_reason === 'length' && !recovered) {
      requestSignal.throwIfAborted()
      result = await chat(true, undefined, 'length')
    }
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
      calls.some(
        (call) =>
          !supportsTools ||
          !call?.function ||
          !offered(call) ||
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
      const name = call.function.name
      if (!referenceTools.has(name) && name !== 'inspect_map' && name !== 'inspect_drawing') {
        readQueries.clear()
        return true
      }
      const key = JSON.stringify([
        name,
        Object.entries(call.function.arguments).sort(([left], [right]) =>
          left.localeCompare(right),
        ),
      ])
      if (readQueries.has(key)) return false
      readQueries.add(key)
      return true
    })
    const checked = checkMeasurements(
      payload.context,
      messages,
      uniqueCalls.map((call) => ({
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
    if (alreadyAnswered(messages, checked))
      return {
        role: 'assistant',
        content:
          '이미 답변한 질문이 반복되어 작업을 멈췄습니다. 입력한 내용을 확인한 후 추가 지시를 보내 주세요.',
        tool_calls: [],
      }

    return {
      role: 'assistant',
      ...(plan?.target === 'answer' || plan?.target === 'scene' || plan?.target === 'map'
        ? { target: plan.target, reuseImage: plan.reuseImage }
        : {}),
      content: printedTool()
        ? '도구 예시만 반환되어 실행된 작업이 없습니다.\n' + result.message.content
        : String(result.message.content ?? ''),
      tool_calls: checked,
    }
  })
}
