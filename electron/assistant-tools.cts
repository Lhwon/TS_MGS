/**
 * 파일명: assistant-tools.cts
 * 설명: 대화 중 필요한 기능만 선택할 수 있는 지도 에이전트 도구 계약
 * 작성자: 이희원
 * 작성일자: 2026-11-18
 */
import type { AssistantHistory } from '../src/shared/desktop/assistant.d.ts' with {
  'resolution-mode': 'import',
}
import { tools, tool, policyFor } from './toolContracts.js'
export { routeColors } from './toolContracts.js'
/**
/** 화면이 제공한 제한된 입력 규격만 정식 도구 매개변수로 변환 */
const commandParameter = (value: unknown, depth = 0): Record<string, unknown> | undefined => {
  if (!value || typeof value !== 'object' || !('type' in value) || typeof value.type !== 'string')
    return
  const input: Record<string, unknown> = { ...value }

  if (!value || depth > 3 || !['string', 'number', 'boolean', 'array'].includes(value.type)) return
  const result: Record<string, unknown> = { type: value.type }
  if (typeof input.description === 'string') result.description = input.description.slice(0, 500)
  if (
    Array.isArray(input.enum) &&
    input.enum.length <= 100 &&
    input.enum.every((item) => ['string', 'number', 'boolean'].includes(typeof item))
  )
    result.enum = input.enum
  for (const key of ['minimum', 'maximum', 'maxItems'])
    if (Number.isFinite(input[key])) result[key] = input[key]
  if (value.type === 'array') {
    result.items = commandParameter(input.items, depth + 1)
    if (!result.items) return
  }
  return result
}

/** 실제 조회한 화면 기능을 현재 추론의 정식 도구로 제공하고 공통 실행 식별자 연결 */
const appToolsForRequest = (context: string, messages: AssistantHistory[]) => {
  const commands = new Map<
    string,
    {
      id: string
      label: string
      description: string
      properties: Record<string, unknown>
      required: string[]
    }
  >()
  /** 처리 대상 등록 */
  const add = (source: unknown) => {
    if (!source || typeof source !== 'object') return
    const command: Record<string, unknown> = { ...source }
    const parameters = command.parameters
    if (typeof command.id !== 'string' || !parameters || typeof parameters !== 'object') return
    const schema: Record<string, unknown> = { ...parameters }
    if (!schema.properties || typeof schema.properties !== 'object') return
    if (
      !command ||
      !/^[\w.-]{1,100}$/.test(command.id) ||
      command.available === false ||
      schema.type !== 'object' ||
      !schema.properties ||
      typeof command.label !== 'string' ||
      typeof command.description !== 'string'
    )
      return
    const entries = Object.entries(schema.properties)
    if (entries.length > 32) return
    const properties: Record<string, unknown> = {}
    for (const [key, value] of entries) {
      if (!/^[a-zA-Z][\w]{0,60}$/.test(key)) return
      const parameter = commandParameter(value)
      if (!parameter) return
      properties[key] = parameter
    }
    const required = schema.required ?? []
    if (
      !Array.isArray(required) ||
      required.some((key) => typeof key !== 'string' || !Object.hasOwn(properties, key))
    )
      return
    commands.delete(command.id)
    commands.set(command.id, {
      id: command.id,
      label: command.label,
      description: command.description,
      properties,
      required,
    })
  }
  /** 검증에 필요한 현재 데이터 조회 */
  const read = (input: unknown) => {
    if (!input || typeof input !== 'object') return
    const value: Record<string, unknown> = { ...input }
    add(value.command)
    add(value.modeSwitch)
    for (const command of [
      ...(Array.isArray(value.commands) ? value.commands : []),
      ...(Array.isArray(value.suggestions) ? value.suggestions : []),
    ])
      add(command)
  }
  // 지난 화면에서 얻은 계약은 현재 등록된 기능의 우선순위 결정에만 사용
  let hasCurrentRegistry = false

  // 현재 문서의 입력 후보와 모델이 요청한 도구만 상세 규격으로 확장
  const expanded = new Set<string>()
  let available = tools
  try {
    const state = JSON.parse(context)
    const caps = state.capabilities
    const evidence = {
      attachment: Boolean(state.attachment),
      models: Number.isSafeInteger(state.equipment?.models) && state.equipment.models > 0,
      drafts: Array.isArray(state.task?.drafts) && state.task.drafts.length > 0,
    }
    // 실제로 없는 파일과 지원하지 않는 버전 조회만 제외
    available = tools.flatMap((entry) => {
      const name = entry.function.name
      const key = policyFor(name)?.context
      if (key && evidence[key]) expanded.add(name)
      if (
        state.drawing === null &&
        (policyFor(name)?.requiresMap || (name === 'calibrate_drawing' && state.layout === null))
      )
        return []
      if (name === 'get_map_context' && caps?.mapDetails === false) return []
      if (name === 'inspect_map_profile') {
        if (caps?.mapProfile === false) return []
        if (caps?.mapVersions === false)
          return [tool(name, 'Inspect current map statistics. Archived versions are unavailable.')]
      }
      if (
        state.task?.canGenerateAsset === false &&
        ['generate_asset', 'register_asset'].includes(name)
      )
        return []
      return [entry]
    })
    // 현재 화면에서 실행 가능한 명령만 단축 호출로 제공
    const current = caps
    read(current)
    hasCurrentRegistry =
      Array.isArray(current?.commands) && current.discovery === 'get_app_commands'
  } catch {
    // 명령 목록이 없으면 표준 도구로 탐색
  }
  for (const message of messages) {
    if (
      message.role !== 'tool' ||
      !['get_app_commands', 'execute_app_command'].includes(message.tool_name ?? '')
    )
      continue
    try {
      const value = JSON.parse(message.content)
      if (hasCurrentRegistry) {
        const id = value?.result?.command?.id
        const current = commands.get(id)
        if (current) {
          commands.delete(id)
          commands.set(id, current)
        }
      } else {
        read(value)
        read(value.result)
      }
    } catch {
      /* 축약한 조회는 재탐색 필요 */
    }
  }
  const bindings = new Map<string, string>()
  const discovered = []
  // 직접 조회했거나 실행을 시도한 명령은 인수 오류를 수정할 수 있도록 활성 규격을 다시 제공
  const selected = new Set<string>()
  for (const message of messages.slice(messages.findLastIndex((item) => item.role === 'user'))) {
    for (const call of message.tool_calls ?? []) {
      const args = call.function.arguments
      if (
        ['get_app_commands', 'execute_app_command'].includes(call.function.name) &&
        typeof args.id === 'string'
      )
        selected.add(args.id)
    }
  }
  const candidates = [...commands.values()]
    .filter((command) => commands.size <= 8 || selected.has(command.id))
    .slice(-8)
  // 구분자 정규화 결과가 같은 두 명령은 별칭으로 노출하지 않고 정식 ID로만 실행
  const names = candidates.map(({ id }) => 'app_' + id.replace(/[.-]/g, '_'))
  for (const [index, command] of candidates.entries()) {
    const name = names[index]
    if (name.length > 64 || commands.has(name) || names.indexOf(name) !== names.lastIndexOf(name))
      continue
    bindings.set(name, command.id)
    discovered.push(
      tool(
        name,
        command.label + '. ' + command.description.slice(0, 800),
        command.properties,
        command.required,
      ),
    )
  }
  // 모델이 명령 인수에서 하이픈을 유지한 경우에도 이번에 제공한 도구에 한해 원래 ID로 환산
  const commandIds = new Map(bindings)
  for (const id of bindings.values()) {
    const alias = 'app_' + id.replaceAll('.', '_')
    if (!commands.has(alias)) commandIds.set(alias, id)
  }
  // 이전 호출에서 확인한 계약은 현재 대화 요청 범위 안에서만 유지
  for (const message of messages.slice(messages.findLastIndex((item) => item.role === 'user'))) {
    for (const call of message.tool_calls ?? []) {
      expanded.add(call.function.name)
      const names = call.function.arguments.names
      if (call.function.name === 'get_tool_contracts' && Array.isArray(names))
        for (const name of names.slice(0, 6)) if (typeof name === 'string') expanded.add(name)
    }
  }
  const index = available.map((entry) => entry.function.name)
  // 동적 입력 개체에 전체 JSON 스키마를 반복 전송하지 않고 유효한 필드명과 필수 여부만 안내
  const signatures = [...commands.values()]
    .filter((command) => Object.keys(command.properties).length)
    .map(
      (command) =>
        command.id +
        '(' +
        Object.keys(command.properties)
          .map((key) => key + (command.required.includes(key) ? '' : '?'))
          .join(',') +
        ')',
    )
    .join(' ')
    .slice(0, 1800)
  const active = available
    .filter((entry) => policyFor(entry.function.name)?.direct || expanded.has(entry.function.name))
    .map((entry) => {
      const fn = entry.function
      if (fn.name === 'execute_app_command' && signatures) {
        const params = fn.parameters
        return tool(
          fn.name,
          fn.description,
          {
            ...params.properties,
            arguments: {
              type: 'object',
              additionalProperties: true,
              description:
                'Use these exact argument keys. ? means optional. For other commands discover id first. ' +
                signatures,
            },
          },
          params.required,
        )
      }
      if (fn.name !== 'get_tool_contracts') return entry
      return tool(fn.name, 'Enable detailed tools by name for the next call.', {
        ...fn.parameters.properties,
        names: { type: 'array', maxItems: 6, items: { type: 'string', enum: index } },
      })
    })
  return {
    tools: [...available, ...discovered],
    active: [...active, ...discovered],
    bindings,
    commandIds,
  }
}

export { tools, appToolsForRequest }
