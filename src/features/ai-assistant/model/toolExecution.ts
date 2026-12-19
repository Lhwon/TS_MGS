/**
 * 파일명: toolExecution.ts
 * 설명: 도구별 관찰 상태 정규화와 확인 응답 및 실행 이력 관리
 * 작성자: 이희원
 * 작성일자: 2026-12-18
 */
import {
  parseAgentQuestion,
  validateAgentAnswer,
  type AgentQuestion,
  type AgentAnswer,
} from '@/features/ai-assistant/model/questions.ts'

import type { AssistantToolCall, ToolStatus } from '@/shared/desktop/assistant.d.ts'
import {
  policyFor,
  isObservation,
  requireTool,
  registeredTool,
} from '@/shared/lib/agent/toolContracts.ts'

export interface ExecutionOptions {
  signal: AbortSignal
  execute: (call: AssistantToolCall) => Promise<unknown>
  ask: (question: AgentQuestion, signal: AbortSignal) => Promise<AgentAnswer>
  step: (
    name: string,
    state: 'running' | 'waiting' | 'done' | 'error' | 'cancelled',
    message?: string,
  ) => void
}

type Result = Record<string, unknown>
/** 배열형 조회 응답과 단일 작업 결과 구분 */
const isResult = (value: unknown): value is Result =>
  !!value && typeof value === 'object' && !Array.isArray(value)
type Observation =
  | { ok: true; status: ToolStatus; result: unknown }
  | {
      ok: false
      status: 'failed'
      error: string
      category: 'rejected' | 'tool_error' | 'internal_error' | 'missing_command'
      recoverable: boolean
      issue?: Record<string, unknown>
      question?: string
      userInputCanFix?: boolean
      command?: unknown
      contract?: unknown
      deferred?: boolean
      note?: string
    }

export type FailedObservation = Extract<Observation, { ok: false }>

/** 모델의 성공 표현과 구분하여 실행기가 보고한 상태 해석 */
const classify = (call: AssistantToolCall, outcome: Result): ToolStatus => {
  const { name, arguments: args } = call.function
  if (outcome.status === 'cancelled') return 'cancelled'
  if (
    outcome.ok === false ||
    ['error', 'rejected', 'COMMAND_REJECTED', 'failed'].includes(String(outcome.status))
  ) {
    const reason = outcome.message ?? outcome.error
    throw Object.assign(
      Error(typeof reason === 'string' ? reason : '업무 명령을 실행하지 못했습니다.'),
      {
        code:
          outcome.code ??
          (outcome.status === 'error' || outcome.status === 'failed'
            ? 'TOOL_ERROR'
            : 'COMMAND_REJECTED'),
        issue: outcome.issue,
      },
    )
  }
  if (outcome.status === 'awaiting_user' || outcome.status === 'noop') return outcome.status
  if (
    outcome.preview === true ||
    outcome.replayed === true ||
    name === 'ask_user' ||
    isObservation(name, args)
  )
    return 'observed'
  if (outcome.documentChanged === true) return 'changed'
  if (
    outcome.documentChanged === false &&
    (policyFor(name)?.effect === 'edit' || outcome.effect === 'edit')
  )
    return 'noop'
  return 'completed'
}

/** 입력값과 단위가 검증된 응답만 작업에 전달 */
const confirmInput = async (options: ExecutionOptions, args: Result) => {
  // 질문 카드의 의미 검증 메시지를 유지하고 잘못된 중첩 입력의 계약도 전달
  const question = parseAgentQuestion(args)
  const answer = validateAgentAnswer(question, await options.ask(question, options.signal))
  options.signal.throwIfAborted()
  return {
    question: question.question,
    fields: question.fields.map(({ id, label, unit }) => ({ id, label, unit })),
    answer,
    status: 'observed',
    note: '사용자 응답입니다. 현재 문맥을 다시 확인하고 이 답변을 반영해 작업을 계속하세요.',
  }
}

/**
 * 도구, 화면 명령 및 질문 계약의 실패 항목 복원
 * @param call 원본 호출
 * @param cause 실행기에서 전달한 검증 예외
 * @param discover 미등록 화면 기능 재조회 가능 여부
 * @returns 수정에 필요한 계약과 실패 원인
 */
const failureDetail = (call: AssistantToolCall, cause: unknown, discover: boolean) => {
  if (cause instanceof Error && 'issue' in cause && isResult(cause.issue)) return cause.issue
  const { name, arguments: args } = call.function
  if (discover) {
    // 화면 명령 ID 자리에 도구명이 들어와도 실행기를 임의로 전환하지 않고 등록 여부만 안내
    const tool = typeof args.id === 'string' && registeredTool(args.id)
    return {
      field: 'id',
      code: 'missing_command',
      actualType: typeof args.id,
      expected: { type: 'string', source: 'get_app_commands' },
      ...(tool && { directTool: tool.name }),
      reason: tool
        ? '이 이름은 화면 명령 ID가 아닙니다. directTool을 독립 도구로 호출하고 원래 인수를 해당 명세와 대조하세요.'
        : '현재 등록된 화면 명령 ID를 다시 조회하세요.',
    }
  }
  if (name === 'ask_user') {
    // 상세 질문 검사에서 거부한 원본 인수를 공통 등록 계약과 대조
    try {
      requireTool(name, args)
    } catch (error) {
      if (error instanceof Error && 'issue' in error && isResult(error.issue)) return error.issue
    }
  }
  return undefined
}

/** 명령별 진행 상태와 완료 증거를 다른 요청과 격리 */
export const createExecution = (options: ExecutionOptions) => {
  const pendingInputs = new Map<string, string>()
  const viewResults = new Map<string, string>()
  // 편집 이력과 문서 변경 후 무효화할 조회 결과를 분리
  const committed = new Set<string>()
  const reads = new Map<string, number>()
  const answered = new Set<string>()
  /** 실제 실행 전에 중복 원인을 파악하여 재호출 차단 */
  const duplicate = (key: string) => {
    if (committed.has(key)) return '이미 처리한 작업의 중복 실행을 차단했습니다.'
    if (answered.has(key)) return '이미 답변한 질문이 반복되어 중단했습니다.'
    if ((reads.get(key) ?? 0) >= 2) return '같은 명령을 반복 조회하여 중단했습니다.'
    return undefined
  }
  let completed = 0
  let discoveryRetried = false
  let observed = 0

  /** 사용자 입력 대기를 해소한 명령만 제거하고 실제 화면 변경을 보관 */
  const record = (call: AssistantToolCall, key: string, outcome: Result, status: ToolStatus) => {
    const name = call.function.name
    if (status === 'cancelled') {
      options.step(name, 'cancelled', '사용자 요청으로 작업 취소')
      return
    }
    if (status === 'awaiting_user') {
      pendingInputs.set(String(outcome.id), String(outcome.label))
      options.step(name, 'waiting', '추가 입력 또는 화면 조작 필요')
      return
    }
    if (status === 'noop') {
      options.step(name, 'done', '변경할 내용 없음')
      return
    }
    if (status === 'observed') {
      // 추가 입력이 도착하면 조회 조건만 갱신하고 이미 응답한 질문은 유지
      if (name === 'ask_user') {
        answered.add(key)
        reads.clear()
      } else {
        reads.set(key, (reads.get(key) ?? 0) + 1)
        observed++
      }
      options.step(
        name,
        'done',
        outcome.preview
          ? '미리보기 · 문서 변경 없음'
          : outcome.replayed
            ? '기존 생성 결과 재사용'
            : undefined,
      )
      return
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

    if (outcome.id) pendingInputs.delete(String(outcome.id))
    if (call.function.arguments.operation !== 'delete')
      for (const id of policyFor(name)?.resolves ?? []) pendingInputs.delete(id)
    // 실행된 작업에 의해 변경된 상태는 후속 요청에서 재조회 허용
    reads.clear()
    completed++
    // 실제 이력 이동 이후에는 같은 편집을 다시 수행할 수 있지만 화면 조회는 중복 방지 근거를 유지
    if (policyFor(name)?.repeatable || outcome.repeatable === true) committed.clear()
    else if (outcome.effect !== 'view') committed.add(key)
    options.step(name, 'done')
  }

  /** 실행 오류와 거부 및 명령 재조회 가능 여부를 구조화 */
  const execute = async (
    call: AssistantToolCall,
    key: string,
    canDiscover: boolean,
  ): Promise<Observation> => {
    const name = call.function.name
    options.signal.throwIfAborted()
    options.step(name, 'running')
    try {
      // 명세 검증 실패는 실제 명령에 진입하기 전 관찰 결과로 반환
      if (call.validation)
        throw Object.assign(
          Error(call.validation.message + ' (' + call.validation.fields.join(', ') + ')'),
          {
            issue: call.validation.issue ?? {
              field: call.validation.fields[0],
              fields: call.validation.fields,
              code: 'unconfirmed',
              expected: { type: 'number', unit: 'mm', source: 'confirmed' },
              reason: call.validation.message,
            },
          },
        )
      const result =
        name === 'ask_user'
          ? await confirmInput(options, call.function.arguments)
          : await options.execute(call)
      options.signal.throwIfAborted()
      // 대량 조회 응답은 복사하지 않고 결과 상태만 판독
      const outcome: Result = isResult(result) ? result : {}
      const status = classify(call, outcome)
      record(call, key, outcome, status)
      return { ok: true, status, result }
    } catch (cause) {
      options.signal.throwIfAborted()
      const error = cause instanceof Error ? cause.message : String(cause)
      const rejected =
        cause instanceof Error && 'code' in cause && cause.code === 'COMMAND_REJECTED'
      const internal = cause instanceof TypeError || cause instanceof ReferenceError
      const discover =
        canDiscover &&
        !discoveryRetried &&
        rejected &&
        'missingCommand' in cause &&
        cause.missingCommand === true &&
        name === 'execute_app_command'
      if (discover) discoveryRetried = true
      // 실행 금지와 문서 무결성 위반은 인수를 변경해도 재시도 불가
      const code = cause instanceof Error && 'code' in cause ? cause.code : undefined
      const terminal =
        (rejected && !discover) ||
        ['DOCUMENT_CHANGED', 'PERMISSION_DENIED', 'BUDGET_EXCEEDED', 'CANCELLED'].includes(
          String(code),
        ) ||
        (cause instanceof Error && ['AbortError', 'TimeoutError'].includes(cause.name))
      const issue = failureDetail(call, cause, discover)
      const recoverable = !terminal && !internal
      // 구조화 추론의 추가 입력 제안은 공통 질문 실행기를 거치도록 보존
      const question =
        recoverable &&
        cause instanceof Error &&
        'question' in cause &&
        typeof cause.question === 'string'
          ? cause.question
          : undefined
      options.step(name, question ? 'waiting' : 'error', error)
      return {
        ok: false,
        status: 'failed',
        error,
        recoverable,
        ...(issue && { issue }),
        ...(question && { question }),
        ...(recoverable && {
          note: '인수를 계약에 맞게 고치거나 도구로 근거를 조회하세요. 사용자만 아는 필수 정보는 ask_user로 확인한 뒤 실패한 작업을 이어가세요.',
        }),
        ...(cause instanceof Error && 'command' in cause ? { command: cause.command } : {}),
        ...(!issue && cause instanceof Error && 'contract' in cause
          ? { contract: cause.contract }
          : {}),
        category: discover
          ? 'missing_command'
          : rejected
            ? 'rejected'
            : internal
              ? 'internal_error'
              : 'tool_error',
        ...(internal
          ? {
              userInputCanFix: false,
              note: '앱 내부 실행 오류입니다. 사용자 입력 부족으로 설명하거나 입력 질문으로 우회하지 마세요.',
            }
          : {}),
      }
    }
  }
  return {
    execute,
    duplicate,
    pendingInputs,
    viewResults,
    get completed() {
      return completed
    },
    get observed() {
      return observed
    },
  }
}

/** 편집 실행 전에 단독 작업과 질문의 배타성 검증 */
export const prepareBatch = (calls: AssistantToolCall[], answering: boolean) => {
  const question = calls.find((call) => call?.function?.name === 'ask_user')
  for (const call of calls) {
    const fn = call?.function
    if (
      !fn ||
      typeof fn.name !== 'string' ||
      !fn.arguments ||
      typeof fn.arguments !== 'object' ||
      Array.isArray(fn.arguments)
    )
      throw Error('도구 요청 인수를 확인할 수 없습니다.')
    if (answering && fn.name !== 'ask_user' && !isObservation(fn.name, fn.arguments))
      throw Error('설명 요청에서는 변경 도구를 실행할 수 없습니다.')
  }
  if (!question) return calls
  // 조회와 질문을 함께 제안한 경우 관찰 결과를 먼저 모델에 전달하여 중복 질문 방지
  const reads = calls.filter(({ function: fn }) => isObservation(fn.name, fn.arguments))
  return reads.length ? reads : [question]
}

/** 모델에 반환할 관찰 크기 제한 및 실패 분류 보존 */
export const observationMessage = (name: string, observation: Observation) => {
  const serialized = JSON.stringify(observation)
  return {
    role: 'tool' as const,
    tool_name: name,
    content:
      serialized.length > 16000
        ? JSON.stringify({
            ok: observation.ok,
            status: observation.status,
            ...(observation.ok === false
              ? {
                  error: String(observation.error ?? '').slice(0, 1000),
                  category: observation.category,
                  issue: observation.issue,
                  recoverable: observation.recoverable,
                  userInputCanFix: observation.userInputCanFix,
                }
              : {}),
            truncated: true,
            preview: serialized.slice(0, 14000),
            note: 'Use paginated get_map_context for full data.',
          })
        : serialized,
  }
}
