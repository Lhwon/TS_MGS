/**
 * 파일명: commands.ts
 * 설명: 화면 기능의 실행 계약과 가용 상태를 사용자 인터페이스 및 에이전트에 공통 제공
 * 작성자: hwlee
 * 작성일자: 2026-11-26
 */

/** 화면 기능의 입력값 검증과 도구 안내에 공유하는 매개변수 규격 정의 */
export interface CommandParameter {
  type: 'string' | 'number' | 'boolean' | 'array'
  description?: string
  // 명령 실행 전 입력 근거를 확인할 실측 단위
  unit?: 'mm'
  enum?: readonly (string | number | boolean)[]
  minimum?: number
  maximum?: number
  items?: CommandParameter
  maxItems?: number
}

// 비동기 준비 이후 실제 문서 반영 구간만 요청 소유로 보호
export type CommandMutation = <T>(apply: () => T) => T

/** 기존 화면 동작과 실행 결과의 의미를 연결하는 기능 계약 정의 */
export interface AppCommand {
  id: string
  label: string
  category: string
  description: string
  effect: 'view' | 'edit' | 'dialog' | 'interactive'
  available?: boolean
  unavailableReason?: string
  parameters?: Record<string, CommandParameter>
  required?: readonly string[]
  resolves?: readonly string[]
  // 실행 취소와 다시 실행처럼 이력 위치가 다음 명령의 입력인 경우에만 허용
  repeatable?: boolean
  run: (args: Record<string, unknown>, commit: CommandMutation) => unknown | Promise<unknown>
}

// 다른 작업 화면에서는 실행 권한을 제외한 정적 규격만 유지
export type CommandDefinition = Omit<AppCommand, 'run' | 'available' | 'unavailableReason'>

type ParameterValue<P extends CommandParameter> = P extends { enum: readonly (infer Value)[] }
  ? Value
  : P extends { type: 'string' }
    ? string
    : P extends { type: 'number' }
      ? number
      : P extends { type: 'boolean' }
        ? boolean
        : P extends { type: 'array'; items: infer Item extends CommandParameter }
          ? ParameterValue<Item>[]
          : unknown

type CommandInputs<
  Schema extends Record<string, CommandParameter>,
  Required extends keyof Schema,
> = { [Key in Required]: ParameterValue<Schema[Key]> } & {
  [Key in Exclude<keyof Schema, Required>]?: ParameterValue<Schema[Key]>
}

/** 입력 규격과 필수 항목에서 실행 함수의 입력 타입 추론 */
export const defineAppCommand = <
  const Schema extends Record<string, CommandParameter>,
  const Required extends readonly (keyof Schema & string)[] = [],
  Result = unknown,
>(
  definition: Omit<AppCommand, 'parameters' | 'required' | 'run'> & {
    parameters: Schema
    required?: Required
    run: (
      args: CommandInputs<NoInfer<Schema>, NoInfer<Required>[number]>,
      commit: CommandMutation,
    ) => Result
  },
): AppCommand & { run: (args: Record<string, unknown>) => Result } => ({
  ...definition,
  required: definition.required && [...definition.required],
  // 실행 진입점에서 규격과 필수 입력값을 검증한 인자 전달
  run: (args, commit: CommandMutation = (apply) => apply()) =>
    definition.run(args as CommandInputs<Schema, Required[number]>, commit),
})

/** 화면이 소유한 기능 공급자만 보관하여 별도 문서 상태 생성 방지 */
const sources = new Map<symbol, () => AppCommand[]>()

const library = new Map<string, CommandDefinition>()

/** 화면 수명과 함께 실제 기능을 등록하고 해당 소유자의 해제 함수 반환 */
export const registerAppCommands = (
  provide: () => AppCommand[],
  catalog: readonly CommandDefinition[] = [],
) => {
  // 초기 진입 이전에도 탐색 가능한 작업 화면별 명세 보관
  for (const definition of catalog) library.set(definition.id, definition)
  const owner = Symbol()
  sources.set(owner, provide)
  return () => {
    // 등록 해제 뒤 UI 콜백이나 현재 문서 참조가 남지 않도록 순수 명세만 보관
    for (const {
      run: _run,
      available: _available,
      unavailableReason: _reason,
      ...spec
    } of provide())
      library.set(spec.id, spec)
    sources.delete(owner)
    if (!sources.size) library.clear()
  }
}

/** 활성 화면의 기능만 수집하고 식별자 충돌을 명시적으로 검증 */
const currentCommands = () => {
  const commands = [...sources.values()].flatMap((provide) => provide())
  if (new Set(commands.map((command) => command.id)).size !== commands.length)
    throw new Error('중복된 화면 기능 식별자가 있습니다.')
  return commands
}

/** 실행 함수를 노출하지 않고 기능의 매개변수와 상태만 반환 */
const describe = ({
  run: _run,
  ...command
}: Omit<AppCommand, 'run'> & Partial<Pick<AppCommand, 'run'>>) => ({
  ...command,
  available: command.available !== false,
  unavailableReason: command.available === false ? command.unavailableReason : undefined,
  parameters: {
    type: 'object',
    properties: command.parameters ?? {},
    required: command.required ?? [],
    additionalProperties: false,
  },
})

/** 활성 화면의 입력 규격을 추론용 도구 계약으로 일괄 반환 */
export const getAppCommandContracts = () => currentCommands().map(describe)

/** 페이지 조회 또는 정확한 기능 식별자로 현재 지원 기능과 입력 규격 반환 */
export const listAppCommands = (
  options: {
    scope?: string
    id?: string
    query?: string
    category?: string
    offset?: number
    limit?: number
  } = {},
) => {
  for (const key of ['id', 'query', 'category'] as const)
    if (options[key] !== undefined && typeof options[key] !== 'string')
      throw new Error(`${key} 검색 입력을 확인하세요.`)
  const all = options.scope === 'all'
  const active = currentCommands()
  const commands: (Omit<AppCommand, 'run'> & Partial<Pick<AppCommand, 'run'>>)[] = [...active]
  if (all) {
    const ids = new Set(active.map((command) => command.id))
    for (const spec of library.values()) {
      if (!ids.has(spec.id))
        commands.push({
          ...spec,
          available: false,
          unavailableReason: 'workspace.mode로 해당 편집 화면 전환 후 재조회 필요',
        })
    }
  }
  if (options.id) {
    const command = commands.find((item) => item.id === options.id)
    if (command) return { command: describe(command) }
    const related = commands.filter((item) =>
      item.id.toLowerCase().includes(options.id!.toLowerCase()),
    )
    if (related.length === 1)
      return {
        requestedId: options.id,
        command: describe(related[0]),
        note: '실행 시 command의 정확한 id 사용 필요',
      }
  }
  const query = (options.query || options.id || '').toLowerCase()
  const category = (options.category ?? '').toLowerCase()
  /** 명령의 소속 분류 판정 */
  const inCategory = (command: CommandDefinition) =>
    !category ||
    command.category.toLowerCase() === category ||
    command.category.toLowerCase().startsWith(category + '/') ||
    command.category.toLowerCase().endsWith('/' + category)
  const matchedCategory = commands.filter(inCategory)
  const categorized = matchedCategory.length || !category ? matchedCategory : commands
  const terms = query.trim().split(/\s+/).filter(Boolean)
  const filtered = categorized
    .map((command) => {
      const haystack =
        `${command.id} ${command.label} ${command.description} ${command.category} ${Object.keys(command.parameters ?? {}).join(' ')}`.toLowerCase()
      return { command, score: terms.filter((term) => haystack.includes(term)).length }
    })
    .filter(({ score }) => !terms.length || score > 0)
    .sort((left, right) => right.score - left.score)
    .map(({ command }) => command)
  const offset = Number.isFinite(options.offset) ? Math.max(0, Math.trunc(options.offset!)) : 0
  const limit = Number.isFinite(options.limit)
    ? Math.max(1, Math.min(30, Math.trunc(options.limit!)))
    : 15
  const modeSwitch = commands.find((item) => item.id === 'workspace.mode')
  return {
    scope: all ? '전체 화면 명세 검색' : '현재 화면에 등록된 기능만 조회',
    ...(modeSwitch ? { modeSwitch: describe(modeSwitch) } : {}),
    note: '검색 결과가 없으면 기능 미지원으로 판단하지 말고 작업 화면 전환 후 다시 조회 필요. 모델이나 객체 이름은 get_map_context로 조회하고 기능 식별자와 구분 필요',
    ...(filtered.length === 0
      ? { availableCommands: commands.slice(0, 60).map(({ id, label }) => ({ id, label })) }
      : {}),
    ...(filtered.length === 0 && category && categorized.length
      ? { suggestions: categorized.slice(0, 5).map(describe) }
      : {}),
    ...(category && !matchedCategory.length
      ? { categoryFallback: '해당 분류가 없어 현재 화면 전체에서 검색한 결과' }
      : {}),
    total: filtered.length,
    offset,
    categories: [...new Set(commands.map((item) => item.category))],
    commands: filtered.slice(offset, offset + limit).map((command) => {
      if (filtered.length === 1) return describe(command)
      const { parameters: _parameters, required: _required, ...summary } = describe(command)
      return summary
    }),
    hasMore: offset + limit < filtered.length,
  }
}

/** 등록된 기능의 인수 제약과 실제 실패 원인을 호출자에게 전달 */
const inputError = (
  field: string,
  expected: CommandParameter | undefined,
  value: unknown,
  reason: string,
) =>
  Object.assign(Error(reason), {
    issue: {
      field: 'arguments.' + field,
      code: value === undefined ? 'required' : expected ? 'invalid' : 'unknown',
      expected: expected ?? { allowed: false },
      actualType: Array.isArray(value) ? 'array' : typeof value,
      reason,
    },
  })

/** 허용한 매개변수의 형식과 범위만 통과시키는 실행 경계 검증 */
const validateParameter = (value: unknown, parameter: CommandParameter, name: string): void => {
  if (parameter.type === 'array') {
    if (!Array.isArray(value) || value.length > (parameter.maxItems ?? 200))
      throw inputError(name, parameter, value, `${name} 목록을 확인하세요.`)
    if (parameter.items)
      for (const [index, item] of value.entries())
        validateParameter(item, parameter.items, name + '[' + index + ']')
    return
  }
  if (typeof value !== parameter.type)
    throw inputError(name, parameter, value, `${name} 입력값 형식은 ${parameter.type}입니다.`)
  if (parameter.enum && !parameter.enum.includes(value as string | number | boolean))
    throw inputError(
      name,
      parameter,
      value,
      `${name} 입력값은 ${parameter.enum.join(', ')} 중에서 선택하세요.`,
    )
  if (
    typeof value === 'number' &&
    (!Number.isFinite(value) ||
      (parameter.minimum !== undefined && value < parameter.minimum) ||
      (parameter.maximum !== undefined && value > parameter.maximum))
  )
    throw inputError(name, parameter, value, `${name} 범위를 확인하세요.`)
  if (typeof value === 'string' && value.length > 4000)
    throw inputError(name, parameter, value, `${name} 입력 길이를 확인하세요.`)
}

/** 실행 조건 미충족을 실행 중 오류와 구분하는 공통 거부 사유 반환 */
export const commandRejected = (message: string) =>
  Object.assign(new Error(message), { code: 'COMMAND_REJECTED' as const })

/** 조회 시점 이후의 가용 상태와 입력을 다시 검증하여 기존 화면 기능 실행 */
export const executeAppCommand = async (
  id: string,
  args: Record<string, unknown> = {},
  commit: CommandMutation = (apply) => apply(),
) => {
  const previous = currentCommands()
  const command = previous.find((item) => item.id === id)
  if (!command)
    throw Object.assign(
      commandRejected('현재 화면에서 사용할 수 없는 기능입니다. 기능 목록을 다시 조회하세요.'),
      { missingCommand: true },
    )
  let result: unknown
  try {
    if (command.available === false)
      throw commandRejected(command.unavailableReason || '현재 상태에서 사용할 수 없는 기능입니다.')
    if (!args || typeof args !== 'object' || Array.isArray(args))
      throw new Error('기능 입력값을 확인하세요.')
    for (const required of command.required ?? [])
      if (args[required] === undefined)
        throw inputError(
          required,
          command.parameters?.[required],
          undefined,
          `${required} 입력이 필요합니다.`,
        )
    for (const [key, value] of Object.entries(args)) {
      const parameter = command.parameters?.[key]
      if (!parameter || !Object.hasOwn(command.parameters ?? {}, key))
        throw inputError(key, undefined, value, `허용되지 않은 기능 입력입니다: ${key}`)
      validateParameter(value, parameter, key)
    }
    result = await command.run(args, commit)
  } catch (cause) {
    if (cause instanceof Error) Object.assign(cause, { command: describe(command) })
    throw cause
  }
  const next = currentCommands()
  const changed =
    previous.map((item) => item.id).join('|') !== next.map((item) => item.id).join('|')
  const reported =
    result && typeof result === 'object' && 'commandStatus' in result
      ? result.commandStatus
      : undefined
  const status =
    reported === 'completed' ||
    reported === 'cancelled' ||
    reported === 'awaiting_user' ||
    reported === 'noop'
      ? reported
      : command.effect === 'dialog' || command.effect === 'interactive'
        ? 'awaiting_user'
        : 'completed'
  return {
    id,
    label: command.label,
    effect: command.effect,
    resolvedCommands: command.resolves ?? [],
    ...(command.repeatable ? { repeatable: true } : {}),
    status,
    result,
    ...(changed ? { availableCommands: next.map(({ id, label }) => ({ id, label })) } : {}),
    ...(status === 'awaiting_user'
      ? { note: '입력 화면 또는 조작 도구 활성화이며 편집 완료가 아님. 추가 입력과 결과 확인 필요' }
      : {}),
  }
}
