/**
 * 파일명: agent.ts
 * 설명: 대화와 도구 호출을 구분하고 실제 관찰 결과로 작업을 이어가는 에이전트 반복
 * 작성자: 이희원
 * 작성일자: 2026-11-17
 */
import { requestProposal } from '@/features/ai-assistant/model/transport.ts'
import {
  parseAgentQuestion,
  validateAgentAnswer,
  type AgentQuestion,
  type AgentAnswer,
} from '@/features/ai-assistant/model/questions.ts'
import type {
  AssistantHistory,
  AssistantToolCall,
  AssistantTurn,
} from '@/features/ai-assistant/model/proposal.ts'

/** 완결된 이전 대화와 도구 실행 묶음을 기준으로 전송 이력 크기 제한 */
export const compactAgentHistory = (history: AssistantHistory[]) => {
  let start = 0
  while (
    (JSON.stringify(history.slice(start)).length > 120000 || history.length - start > 80) &&
    start < history.length - 1
  ) {
    const next = history.findIndex((message, index) => index > start && message.role === 'user')
    if (next < 0) break
    start = next
  }
  const messages = history.slice(start).map((message) => ({ ...message }))
  /** 긴 단일 작업의 결과를 제한하되 실패 결과를 성공으로 표시하는 오류 방지 */
  for (const message of messages) {
    if (message.role !== 'tool' || message.content.length <= 4000) continue
    let status: Record<string, unknown> = {}
    try {
      const parsed = JSON.parse(message.content)
      if (parsed && typeof parsed === 'object')
        status = Object.fromEntries(
          ['ok', 'category', 'cancelled', 'deferred', 'userInputCanFix']
            .filter((key) => parsed[key] !== undefined)
            .map((key) => [key, parsed[key]]),
        )
    } catch {
      // 일반 문자열 결과는 원문 미리보기로 전달
    }
    message.content = JSON.stringify({
      ...status,
      truncated: true,
      preview: message.content.slice(0, 3000),
      note: '일부 결과 생략됨. 완료한 변경은 반복하지 말고 필요한 대상만 조회하세요.',
    })
  }
  while (JSON.stringify(messages).length > 120000 || messages.length > 80) {
    const calls = messages
      .map((message, index) => (message.tool_calls?.length ? index : -1))
      .filter((index) => index >= 0)
    if (calls.length < 2) break
    const first = calls[0]
    const next = calls[1]
    const previous =
      messages[first - 1]?.role === 'assistant' && !messages[first - 1]?.tool_calls
        ? first - 1
        : first
    const summary = messages
      .slice(first, next)
      .filter((message) => message.role === 'tool')
      .map((message) => ({ tool: message.tool_name, result: message.content.slice(0, 300) }))
    messages.splice(previous, next - previous, {
      role: 'assistant',
      content: JSON.stringify({
        note: '이전 도구 실행 기록 일부 생략됨. 완료 작업을 반복하지 말고 현재 상태를 조회해 확인 필요',
        records: summary,
      }),
    })
  }
  return messages
}

/**
 * 필요한 도구만 실행하고 완료 또는 질문 응답까지 이어가는 대화 실행
 * @param options 현재 문맥과 도구 실행 및 상태 콜백
 * @returns 실제 실행 이력과 최종 응답
 */
export const runAgent = async (options: {
  question: string
  model?: string
  history: AssistantHistory[]
  signal: AbortSignal
  context: () => unknown
  execute: (call: AssistantToolCall) => Promise<unknown>
  ask: (question: AgentQuestion, signal: AbortSignal) => Promise<AgentAnswer>
  progress: (message: string) => void
  failed?: () => void
  planned?: (target: NonNullable<AssistantTurn['target']>, reuseImage: boolean) => void
  changed?: (target: 'map' | 'scene') => boolean
  step: (
    name: string,
    state: 'running' | 'waiting' | 'done' | 'error' | 'cancelled',
    message?: string,
  ) => void
  remember: (history: AssistantHistory[]) => void
}) => {
  const messages: AssistantHistory[] = [
    ...compactAgentHistory(options.history),
    { role: 'user', content: options.question },
  ]
  /** 입력창 활성화를 실제 편집 완료로 표시하지 않도록 대기 작업 관리 */
  const pendingInputs = new Map<string, string>()
  let failure = ''
  let failedKey = ''
  let skipped = 0
  let noops = 0
  const committed = new Set<string>()
  // 화면 설정 변경과 지도 편집의 완료 근거 구분
  const viewResults = new Map<string, string>()
  /** 화면에서 직접 확인한 최종 설정값 요약 */
  const viewSummary = () => '확인된 화면 설정 · ' + [...viewResults.values()].join(' · ')
  /** 편집이 일부 반영된 경우에만 후속 실패와 미실행 건수 구분
   * @param reason 실제 실패 원인
   * @returns 화면 및 대화 이력에 남길 안내
   */
  const failureMessage = (reason: string) => {
    options.failed?.()
    return (
      (viewResults.size ? viewSummary() + '\n' : '') +
      (completed ? '완료한 작업 ' + completed + '건은 유지했습니다. ' : '') +
      '실행 실패 · ' +
      reason +
      (skipped ? ' · 미실행 ' + skipped + '건' : '')
    )
  }
  let calls = 0
  let completed = 0
  let target: AssistantTurn['target']
  let pending: AssistantToolCall[] = []
  options.remember(compactAgentHistory(messages))
  try {
    for (let round = 0; round < 24; round++) {
      options.signal.throwIfAborted()
      let streamed = ''
      // 첫 도구와 후속 작업 모두 실제 모델 응답으로 결정
      const response = (await requestProposal(
        options.question,
        JSON.stringify(options.context()),
        compactAgentHistory(messages),
        options.signal,
        options.model,
        (text) => {
          if (!options.signal.aborted && !failure && !pendingInputs.size) {
            streamed += text
            options.progress(streamed)
          }
        },
      )) as AssistantTurn
      options.signal.throwIfAborted()
      if (
        !response ||
        response.role !== 'assistant' ||
        typeof response.content !== 'string' ||
        (response.tool_calls !== undefined &&
          (!Array.isArray(response.tool_calls) || response.tool_calls.length > 8))
      )
        throw new Error('도우미 응답 형식을 확인할 수 없습니다.')
      if (
        response.target === 'scene' ||
        response.target === 'map' ||
        response.target === 'answer'
      ) {
        target = response.target
        options.planned?.(target, response.reuseImage === true)
      }
      if (!response.tool_calls?.length) {
        const content = failure
          ? failureMessage(failure)
          : pendingInputs.size
            ? '요청 전체는 아직 완료되지 않았습니다. 다음 기능은 추가 입력이나 화면 조작이 필요합니다: ' +
              [...pendingInputs.values()].join(', ') +
              '. 완료한 변경은 작업 내역에 유지됩니다.'
            : noops && !completed
              ? '요청한 작업에서 변경할 내용이 없습니다.'
              : target && target !== 'answer' && options.changed?.(target) === false
                ? target === 'map' && viewResults.size
                  ? viewSummary() + '\n지도 문서 자체는 변경되지 않았습니다.'
                  : '요청한 변경이 ' +
                    (target === 'scene' ? '3D 장면' : '지도') +
                    '에 반영되지 않았습니다. 작업 내역과 필요한 입력을 확인해 주세요.'
                : response.content
        if (!content.trim()) throw Error('AI가 응답 내용을 반환하지 않았습니다.')
        messages.push({ role: 'assistant', content })
        return content
      }
      // 모델 생성과 사용자 질문은 다른 변경 명령보다 먼저 독립적으로 처리
      if (
        response.tool_calls.some((call) =>
          ['generate_asset', 'trace_drawing_walls'].includes(call?.function?.name),
        ) &&
        response.tool_calls.length !== 1
      )
        return failureMessage('독립 모델 작업과 다른 편집을 한 번에 실행할 수 없습니다.')
      // 사용자 답변을 받기 전에 만들어진 인수는 폐기하고 최신 문맥으로 다시 판단
      const question = response.tool_calls.find((call) => call?.function?.name === 'ask_user')
      const batch = question ? [question] : response.tool_calls
      messages.push({
        role: 'assistant',
        content: response.content,
        tool_calls: batch,
      })
      pending = [...batch]
      if (response.content) options.progress(response.content)
      for (const call of batch) {
        if (
          !call?.function ||
          typeof call.function.name !== 'string' ||
          !call.function.arguments ||
          typeof call.function.arguments !== 'object' ||
          Array.isArray(call.function.arguments)
        )
          throw new Error('도구 요청 인수를 확인할 수 없습니다.')
        const name = call.function.name
        options.signal.throwIfAborted()
        if (calls >= 32) return failureMessage('도구 실행 한도에 도달했습니다.')
        const key = JSON.stringify([
          name,
          Object.entries(call.function.arguments).sort(([a], [b]) => a.localeCompare(b)),
        ])
        options.step(name, 'running')
        let observation: Record<string, unknown>
        try {
          if (failure && committed.has(key))
            throw Error('이미 완료한 작업의 중복 실행을 차단했습니다.')
          const result =
            name === 'ask_user'
              ? await (async () => {
                  const question = parseAgentQuestion(call.function.arguments)
                  const answer = validateAgentAnswer(
                    question,
                    await options.ask(question, options.signal),
                  )
                  return {
                    question: question.question,
                    fields: question.fields.map(({ id, label }) => ({ id, label })),
                    answer,
                    note: '사용자 응답입니다. 현재 문맥을 다시 확인하고 이 답변을 반영해 작업을 계속하세요.',
                  }
                })()
              : await options.execute(call)
          options.signal.throwIfAborted()
          observation = { ok: true, result }
          const outcome =
            result && typeof result === 'object' ? (result as Record<string, unknown>) : undefined
          if (
            outcome?.ok === false ||
            ['error', 'rejected', 'COMMAND_REJECTED'].includes(String(outcome?.status))
          ) {
            const reason = outcome?.message ?? outcome?.error
            throw Object.assign(
              Error(typeof reason === 'string' ? reason : '업무 명령을 실행하지 못했습니다.'),
              { code: 'COMMAND_REJECTED' },
            )
          }
          if (
            name === 'execute_app_command' &&
            outcome?.effect === 'view' &&
            outcome.status === 'completed' &&
            typeof outcome.label === 'string' &&
            typeof outcome.id === 'string' &&
            outcome.result &&
            typeof outcome.result === 'object' &&
            'checked' in outcome.result &&
            typeof outcome.result.checked === 'boolean'
          ) {
            viewResults.set(
              outcome.id,
              outcome.label.replace(/\s+/g, ' ') + (outcome.result.checked ? ' 켜짐' : ' 꺼짐'),
            )
          }
          if (name === 'execute_app_command' && Array.isArray(outcome?.resolvedCommands))
            for (const id of outcome.resolvedCommands)
              if (typeof id === 'string') pendingInputs.delete(id)
          if (name === 'place_equipment') {
            pendingInputs.delete('scene.catalog')
            pendingInputs.delete('scene.model-select')
          }
          if (
            name === 'edit_equipment' &&
            ['create', 'update'].includes(String(call.function.arguments.operation))
          )
            pendingInputs.delete('scene.designer')
          if (outcome?.replayed === true) {
            options.step(name, 'done', '기존 생성 결과 재사용')
          } else if (outcome?.status === 'noop') {
            noops++
            options.step(name, 'done', '변경할 내용 없음')
          } else if (outcome?.status === 'cancelled') {
            options.step(name, 'cancelled', '사용자 요청으로 작업 취소')
          } else if (name === 'execute_app_command' && outcome?.status === 'awaiting_user') {
            pendingInputs.set(String(outcome.id), String(outcome.label))
            options.step(name, 'waiting', '추가 입력 또는 화면 조작 필요')
          } else {
            if (name === 'execute_app_command' && outcome?.id)
              pendingInputs.delete(String(outcome.id))
            // 내부 명령 탐색 횟수는 사용자가 요청한 작업의 완료 건수에서 제외
            if (name !== 'ask_user' && name !== 'get_app_commands') {
              completed++
              committed.add(key)
            }
            options.step(name, 'done')
          }
        } catch (cause) {
          options.signal.throwIfAborted()
          const error = cause instanceof Error ? cause.message : String(cause)
          const rejected =
            cause instanceof Error && 'code' in cause && cause.code === 'COMMAND_REJECTED'
          const internal = cause instanceof TypeError || cause instanceof ReferenceError
          observation = {
            ok: false,
            error,
            ...(cause instanceof Error && 'command' in cause ? { command: cause.command } : {}),
            category: rejected ? 'rejected' : internal ? 'internal_error' : 'tool_error',
            ...(internal
              ? {
                  userInputCanFix: false,
                  note: '앱 내부 실행 오류입니다. 사용자 입력 부족으로 설명하거나 입력 질문으로 우회하지 마세요.',
                }
              : {}),
          }
          options.step(name, 'error', error)
        }
        // 동일 도구의 수정 실행이 실제 완료된 경우에만 앞선 오류 해소
        if (!observation.ok) {
          failure = String(observation.error)
          failedKey ||= key
        } else if (failedKey === key && name !== 'ask_user' && committed.has(key)) {
          failure = ''
          failedKey = ''
        }
        const serialized = JSON.stringify(observation)
        messages.push({
          role: 'tool',
          tool_name: name,
          content:
            serialized.length > 16000
              ? JSON.stringify({
                  ok: observation.ok,
                  ...(observation.ok === false
                    ? {
                        error: String(observation.error ?? '').slice(0, 1000),
                        category: observation.category,
                        userInputCanFix: observation.userInputCanFix,
                      }
                    : {}),
                  truncated: true,
                  preview: serialized.slice(0, 14000),
                  note: 'Use paginated get_map_context for full data.',
                })
              : serialized,
        })
        calls++
        pending.shift()
        // 실행 거부나 무변경 결과를 모델이 완료로 바꾸어 안내하는 상황 방지
        if (
          observation.category === 'rejected' ||
          (name === 'execute_app_command' && !observation.ok && 'command' in observation)
        ) {
          skipped += pending.length
          return failureMessage(String(observation.error))
        }
        if (!observation.ok && pending.length) {
          skipped += pending.length
          return failureMessage(failure)
        }
        const outcome = observation.result
        if (
          outcome &&
          typeof outcome === 'object' &&
          'status' in outcome &&
          outcome.status === 'noop' &&
          !pending.length
        ) {
          if (
            name === 'generate_drawing_map' &&
            !failure &&
            'message' in outcome &&
            typeof outcome.message === 'string'
          )
            return outcome.message
          return failure
            ? failureMessage(failure)
            : (completed ? '완료한 작업 ' + completed + '건은 유지했습니다. ' : '') +
                '요청한 작업에서 변경할 내용이 없습니다.'
        }
        // 필수 도면 분석 또는 치수 검증 실패 시 다른 도구를 통한 편집 우회 방지
        if (
          !observation.ok &&
          (name === 'generate_drawing_map' || (target === 'map' && name === 'inspect_drawing'))
        )
          return failureMessage(failure)
        const terminal = name === 'generate_asset' || name === 'trace_drawing_walls'
        if (terminal && !observation.ok) return failureMessage(failure)
        if (terminal && observation.ok) {
          const result = observation.result as { message?: string } | undefined
          if (result?.message) {
            messages.push({ role: 'assistant', content: result.message })
            return result.message
          }
        }
        if (
          observation.ok &&
          (observation.result as Record<string, unknown>)?.status === 'cancelled'
        )
          return '작업이 취소되어 요청을 중단했습니다. 이전에 완료한 변경은 유지됩니다.'
      }
      options.remember(compactAgentHistory(messages))
      if (calls >= 32)
        return '진행한 작업은 작업 내역에 남겼습니다. 아직 전체 요청이 끝나지 않았습니다. 이어서 진행할 수 있습니다.'
    }
    return '진행한 작업은 반영했으며 아직 확인할 내용이 남아 있습니다. 이어서 진행할 수 있습니다.'
  } catch (cause) {
    /** 최종 설명 생성 실패와 이미 완료한 작업을 구분하여 중복 실행 오인 방지 */
    if (
      !options.signal.aborted &&
      completed &&
      cause instanceof Error &&
      cause.message.startsWith('AI 응답이 출력 한도')
    )
      throw new Error(
        `완료한 작업 ${completed}건은 유지했습니다. 최종 답변이 출력 한도에 도달하여 설명을 마치지 못했습니다. 작업 내역을 확인하고 이어서 요청할 수 있습니다.`,
      )
    // 설정 반영이 확인된 경우 후속 추론 실패와 명령 실행 실패를 구분
    if (
      !options.signal.aborted &&
      viewResults.size &&
      completed === viewResults.size &&
      !pending.length &&
      !failure &&
      messages.at(-1)?.tool_name === 'execute_app_command'
    )
      throw Error(
        viewSummary() +
          '\n위 설정은 반영됐습니다. AI 후속 답변을 받지 못해 나머지 요청의 완료 여부는 확인할 수 없습니다.',
      )
    if (!options.signal.aborted && completed)
      throw Error(failureMessage(cause instanceof Error ? cause.message : String(cause)))
    throw cause
  } finally {
    for (const call of pending.filter((item) => typeof item?.function?.name === 'string'))
      messages.push({
        role: 'tool',
        tool_name: call.function.name,
        content: JSON.stringify({
          ok: false,
          cancelled: options.signal.aborted,
          deferred: true,
          note: '작업이 중단되어 현재 지도 상태를 다시 확인해야 합니다.',
        }),
      })
    options.remember(compactAgentHistory(messages))
  }
}
