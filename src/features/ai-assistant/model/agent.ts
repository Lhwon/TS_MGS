/**
 * 파일명: agent.ts
 * 설명: 대화와 도구 호출을 구분하고 실제 관찰 결과로 작업을 이어가는 에이전트 반복
 * 작성자: 이희원
 * 작성일자: 2026-11-17
 */
import { logFor } from './diagnostics.ts'
import { requestProposal } from '@/features/ai-assistant/model/transport.ts'
import { createTaskBudget } from './task.ts'
import {
  createExecution,
  prepareBatch,
  observationMessage,
  type ExecutionOptions,
  type FailedObservation,
} from './toolExecution.ts'
import { executionKey, isObservation } from '@/shared/lib/agent/toolContracts.ts'
import type {
  AssistantHistory,
  AssistantToolCall,
  AssistantTurn,
} from '@/features/ai-assistant/model/proposal.ts'
import type { AssistantThink } from '@/shared/desktop/assistant.d.ts'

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
          [
            'ok',
            'status',
            'category',
            'recoverable',
            'issue',
            'cancelled',
            'deferred',
            'userInputCanFix',
          ]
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

interface AgentOptions extends ExecutionOptions {
  question: string
  model?: string
  think?: AssistantThink
  history: AssistantHistory[]
  context: () => unknown
  progress: (message: string) => void
  failed?: () => void

  // 재생성 버튼으로 명시한 첫 호출도 같은 이력과 예산으로 처리
  initial?: AssistantToolCall
  remember: (history: AssistantHistory[]) => void
}

/** 현재 요청의 최신 상태를 직렬화하고 스트리밍과 최종 응답의 실행 범위 확인 */
const propose = async (
  options: AgentOptions,
  messages: AssistantHistory[],
  allowProgress: boolean,
) => {
  const log = logFor(options.signal)
  let streamed = ''
  // 첫 도구와 후속 작업 모두 실제 모델 응답으로 결정
  const response = (await requestProposal(
    options.question,
    JSON.stringify(options.context()),
    compactAgentHistory(messages),
    options.signal,
    options.model,
    (text) => {
      if (!options.signal.aborted && allowProgress) {
        if (!streamed) log?.('추론', '첫 답변 조각 수신')
        streamed += text
        options.progress(streamed)
      }
    },
    options.think,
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
  log?.(
    '추론',
    '응답 · 본문 ' +
      response.content.length +
      '자 · 도구 ' +
      (response.tool_calls?.length ?? 0) +
      '건',
  )

  return response
}

/** 대화 요청의 단일 실행 루프와 중단 이후 미실행 도구의 이력 정리 */
export const runAgent = async (options: AgentOptions) => {
  const execution = createExecution(options)

  const { pendingInputs, viewResults } = execution
  const budget = createTaskBudget(options.signal)
  const log = logFor(options.signal)
  const messages: AssistantHistory[] = [
    ...compactAgentHistory(options.history),
    { role: 'user', content: options.question },
  ]

  // 해결되지 않은 결과만 유지하고 다른 업무의 성공으로 덮어쓰기 방지
  const failures = new Map<string, string>()
  const unchanged = new Map<string, string>()
  let pending: AssistantToolCall[] = []
  let initial = options.initial
  let readOnly = false
  let expectsEdit = false
  // 동일한 실패 호출을 다시 실행하지 않고 한 번만 교정 근거를 재전달
  let lastError: { key: string; observation: FailedObservation; repeated: boolean } | undefined
  const noChange = new Map<string, number>()
  let missing: { scope: string; directTool?: string; discovered: boolean } | undefined
  const deferred = new Set<string>()

  const viewSummary = () => '확인된 화면 설정 · ' + [...viewResults.values()].join(' · ')

  /** 조회 성공 횟수와 실제 문서 변경 결과를 구분하는 안내 반환 */
  const completionNotice = () => {
    if (!execution.completed && expectsEdit) return '문서가 변경되지 않았습니다. '
    if (!execution.completed && execution.observed)
      return '조회로 완료한 작업 ' + execution.observed + '건은 유지했습니다. '
    return execution.completed ? '완료한 작업 ' + execution.completed + '건은 유지했습니다. ' : ''
  }

  /**
   * 실제 미완료 사유와 이미 처리된 변경 건수를 분리
   * @param reason 실행 중단 사유
   * @returns 사용자 안내
   */
  const failureMessage = (reason: string) => {
    options.failed?.()
    return (
      (viewResults.size ? viewSummary() + '\n' : '') +
      completionNotice() +
      '실행 실패 · ' +
      reason +
      (pending.length + deferred.size ? ' · 미실행 ' + (pending.length + deferred.size) + '건' : '')
    )
  }

  /**
   * 실행 증거와 미완료 상태를 우선 반영하고 최종 답변 보존
   * @param response 모델의 최종 응답
   * @returns 확인된 작업 결과
   */
  const finish = (response: AssistantTurn) => {
    let content = response.content.trim()
    if (failures.size) content = failureMessage([...failures.values()].join(' · '))
    else if (deferred.size) content = failureMessage('보류된 작업이 남아 있습니다.')
    else if (pendingInputs.size)
      content =
        '요청 전체는 아직 완료되지 않았습니다. 추가 입력이나 화면 조작이 필요합니다: ' +
        [...pendingInputs.values()].join(', ')
    else if (expectsEdit && !execution.completed && !unchanged.size)
      content = failureMessage('요청한 변경이 문서에 반영되지 않았습니다.')
    else if (unchanged.size)
      content = [...unchanged.values()].join(' · ') + (execution.completed ? '\n' + content : '')
    if (!content) throw Error('AI가 응답 내용을 반환하지 않았습니다.')
    messages.push({ role: 'assistant', content })
    return content
  }

  /**
   * 실행 결과마다 실제 상태를 관찰로 기록하고 복구 가능한 오류를 모델에 전달
   * @param call 제안된 단일 도구
   * @returns 실행 중단이 필요한 경우에만 안내 반환
   */
  const perform = async (call: AssistantToolCall) => {
    const { name, arguments: args } = call.function
    if (!budget.available()) return failureMessage('도구 실행 한도에 도달했습니다.')
    const key = executionKey(call)
    const duplicate = execution.duplicate(key)
    // 동일 도구 안에서도 다른 명령이나 연산이 실패를 상쇄하지 않도록 분리
    const scope = name + ':' + String(args.id ?? args.operation ?? '')
    const invalidSelector = name + ':invalid-selector'
    // 같은 입력이 실패한 상태에서 새 근거 없이 반복된 실행 방지
    if ((noChange.get(key) ?? 0) >= 2)
      return failureMessage('동일한 요청에 변경할 내용이 없어 반복을 중단했습니다.')
    const repeated = lastError?.key === key ? lastError : undefined
    if (repeated && (repeated.repeated || !repeated.observation.recoverable || name === 'ask_user'))
      return failureMessage([...failures.values()].join(' · '))
    if (duplicate) return failureMessage(duplicate)
    if (missing && !missing.discovered && name === 'execute_app_command')
      return failureMessage(failures.get(missing.scope) ?? '명령 계약을 다시 확인하세요.')
    deferred.delete(key)
    const started = performance.now()
    log?.('호출', name, args)
    const observation = repeated
      ? {
          ...repeated.observation,
          note: '동일한 실패 입력으로 실행하지 않았습니다. 인수를 수정하거나 필요한 정보를 조회하고 사용자 확인이 필요하면 ask_user를 호출하세요.',
        }
      : await execution.execute(call, key, true)
    log?.(
      observation.ok ? '결과' : '오류',
      name + ' · ' + Math.round(performance.now() - started) + 'ms',
      observation,
    )
    const message = observationMessage(name, observation)
    messages.push(message)
    budget.consume()
    pending.shift()
    if (observation.status === 'cancelled')
      return '작업이 취소되어 요청을 중단했습니다. 이전에 완료한 변경은 유지됩니다.'
    if (!observation.ok) {
      const selector = observation.issue?.field
      failures.set(
        selector === 'operation' ||
          (selector === 'id' &&
            !observation.issue?.directTool &&
            observation.category !== 'missing_command')
          ? invalidSelector
          : scope,
        observation.error,
      )
      lastError = { key, observation, repeated: !!repeated }
      if (!observation.recoverable && observation.category !== 'internal_error')
        return failureMessage(observation.error)
      // 설계 중 모델이 명시한 질문도 같은 요청의 이력과 예산으로 처리
      if (observation.question)
        initial = { function: { name: 'ask_user', arguments: { question: observation.question } } }
      if (observation.category === 'missing_command')
        missing = {
          scope,
          discovered: false,
          directTool:
            typeof observation.issue?.directTool === 'string'
              ? observation.issue.directTool
              : undefined,
        }
      // 선행 호출 실패 시 남은 의존 작업을 실행하지 않고 재계획 요청
      for (const skipped of pending) {
        deferred.add(executionKey(skipped))
        messages.push(
          observationMessage(skipped.function.name, {
            ok: false,
            deferred: true,
            recoverable: observation.recoverable,
            status: 'failed',
            category: 'tool_error',
            error: '선행 작업 실패로 보류됨',
          }),
        )
      }
      pending = []
      return
    }
    lastError = undefined
    // 명령 조회는 재시도만 허용하고 실제 대체 명령이 성공한 시점에 실패 해제
    if (missing && name === 'get_app_commands') missing.discovered = true
    if (missing && (name === 'execute_app_command' || name === missing.directTool)) {
      failures.delete(missing.scope)
      missing = undefined
    }
    failures.delete(scope)
    if (!isObservation(name, args)) failures.delete(invalidSelector)
    unchanged.delete(scope)
    // 문서 또는 사용자가 제공한 근거가 바뀌면 다시 시도할 수 있도록 기록 초기화
    if (observation.status === 'changed' || name === 'ask_user') noChange.clear()
    if (observation.status === 'noop') {
      noChange.set(key, (noChange.get(key) ?? 0) + 1)
      const result = observation.result
      unchanged.set(
        scope,
        result &&
          typeof result === 'object' &&
          'message' in result &&
          typeof result.message === 'string'
          ? result.message
          : '요청한 작업에서 변경할 내용이 없습니다.',
      )
    }
  }

  options.remember(compactAgentHistory(messages))
  try {
    while (budget.next()) {
      // 일반 대화와 모든 업무에 동일한 후속 판단 기회 부여
      const response: AssistantTurn = initial
        ? { role: 'assistant', content: '', tool_calls: [initial] }
        : await propose(options, messages, !failures.size && !pendingInputs.size && !unchanged.size)
      initial = undefined
      // 진단을 받은 모델이 실행을 종료하면 미해결 실패를 유지하고 동일 문맥의 재추론 방지
      if (!response.tool_calls?.length) return finish(response)
      // 조회의 목적은 모델이 지정하며 업무 영역 선택에는 사용하지 않음
      for (const { function: fn } of response.tool_calls) {
        if (!isObservation(fn.name, fn.arguments)) continue
        if (fn.arguments.purpose === 'explain') readOnly = true
        if (fn.arguments.purpose === 'edit') expectsEdit = true
      }
      const batch = prepareBatch(response.tool_calls, readOnly)
      messages.push({ role: 'assistant', content: response.content, tool_calls: batch })
      pending = [...batch]
      while (pending.length) {
        const stop = await perform(pending[0])
        if (stop) return stop
      }
      options.remember(compactAgentHistory(messages))
    }
    return failureMessage('추론 횟수 한도에 도달했습니다.')
  } catch (cause) {
    /** 최종 설명 생성 실패와 이미 완료한 작업을 구분하여 중복 실행 오인 방지 */
    if (
      !options.signal.aborted &&
      (execution.completed || execution.observed) &&
      cause instanceof Error &&
      cause.message.startsWith('AI 응답이 출력 한도')
    )
      throw new Error(
        `${completionNotice()}최종 답변이 출력 한도에 도달하여 설명을 마치지 못했습니다. 작업 내역을 확인하고 이어서 요청할 수 있습니다.`,
      )
    // 설정 반영이 확인된 경우 후속 추론 실패와 명령 실행 실패를 구분
    if (
      !options.signal.aborted &&
      viewResults.size &&
      execution.completed === viewResults.size &&
      !pending.length &&
      !failures.size &&
      messages.at(-1)?.tool_name === 'execute_app_command'
    )
      throw Error(
        viewSummary() +
          '\n위 설정은 반영됐습니다. AI 후속 답변을 받지 못해 나머지 요청의 완료 여부는 확인할 수 없습니다.',
      )
    if (!options.signal.aborted && (execution.completed || execution.observed))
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
