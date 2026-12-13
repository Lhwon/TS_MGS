/**
 * 파일명: measurements.cts
 * 설명: 명령의 필수 실측 인수와 사용자 입력 및 도면 측정 근거 대조
 * 작성자: 이희원
 * 작성일자: 2026-12-13
 */
import type {
  AssistantHistory,
  AssistantToolCall,
} from '../../src/shared/desktop/assistant.d.ts' with {
  'resolution-mode': 'import',
}

const factors: Record<string, number> = {
  mm: 1,
  cm: 10,
  m: 1000,
  밀리미터: 1,
  센티미터: 10,
  미터: 1000,
}

/** 명시된 길이와 단위 없는 수치의 밀리미터 환산 */
export const measurements = (text: string) =>
  Array.from(
    text.matchAll(
      /(-?\d+(?:,\d{3})*(?:\.\d+)?)(?:\s*(mm|cm|m|밀리미터|센티미터|미터)(?![a-z0-9²³]))?/gi,
    ),
    ([literal, amount, unit]) => ({
      literal,
      unit,
      mm: Number(
        (Number(amount.replaceAll(',', '')) * (factors[unit?.toLowerCase()] ?? 1)).toFixed(6),
      ),
    }),
  ).filter(({ mm }) => Number.isFinite(mm))

// 도면의 평면 치수와 수직 높이 구분
const wallLabels = {
  widthMm: /가로|너비|폭|width/gi,
  depthMm: /세로|깊이|depth/gi,
  heightMm: /높이|층고|height/gi,
  thicknessMm: /두께|thickness/gi,
}

/**
 * 명시된 항목과 단위를 우선하고 모델의 중복 배정 및 근거 없는 치수 배제
 * @param prompt 최신 사용자 지시
 * @param proposed 작업 계획에서 제안한 밀리미터 값
 * @returns 확인 카드에 미리 채울 수 있는 치수
 */
export const wallMeasurements = (
  prompt: string,
  proposed: Partial<Record<keyof typeof wallLabels, number>>,
) => {
  const measures = measurements(prompt).filter((item) => item.unit && item.mm > 0)
  const assigned = new Map<string, number>()
  const ambiguous = new Set<string>()
  for (const [key, label] of Object.entries(wallLabels)) {
    for (const match of prompt.matchAll(label)) {
      const rest = prompt
        .slice(match.index + match[0].length)
        .replace(/^\s*(?:은|는|을|를|이|가)?\s*[:=]?\s*/, '')
      const value = measures.findLast(
        (item) =>
          rest.startsWith(item.literal) && !/[a-z0-9]/i.test(rest[item.literal.length] ?? ''),
      )
      if (!value) continue
      if (assigned.has(key) && assigned.get(key) !== value.mm) ambiguous.add(key)
      assigned.set(key, value.mm)
    }
  }
  for (const [key, value] of Object.entries(proposed)) {
    if (assigned.has(key) || !measures.some((item) => item.mm === value)) continue
    if (
      [...assigned.values()].includes(value) ||
      Object.values(proposed).filter((v) => v === value).length > 1
    )
      continue
    assigned.set(key, value)
  }
  for (const key of ambiguous) assigned.delete(key)
  return Object.fromEntries(assigned)
}

// 좌표 성분을 별도 길이로 채택하지 않도록 수치 쌍 구분
const coordinate = /[([]\s*-?\d+(?:\.\d+)?(?:\s*,\s*-?\d+(?:\.\d+)?){1,2}\s*[)\]]/g

/** 현재 지시와 해당 지시에 대한 응답에서 확인한 길이만 수집 */
const observedLengths = (history: AssistantHistory[]) => {
  const current = history.slice(history.findLastIndex((item) => item.role === 'user'))
  const prompt = (current[0]?.content ?? '').replace(coordinate, ' ')
  const lengths = new Set(measurements(prompt).map((item) => item.mm))
  const confirmed = new Map<string, number>()
  for (const item of current) {
    if (item.role !== 'tool' || !['ask_user', 'inspect_drawing'].includes(item.tool_name ?? ''))
      continue
    try {
      const { ok, result } = JSON.parse(item.content)
      if (!ok) continue
      if (item.tool_name === 'inspect_drawing') {
        for (const ref of result?.references ?? []) if (Number.isFinite(ref.mm)) lengths.add(ref.mm)
        continue
      }
      const answer = result?.answer
      if (answer?.status !== 'answered') continue
      for (const [key, value] of Object.entries(answer.values ?? {})) {
        if (typeof value !== 'number' && typeof value !== 'string') continue
        const values = measurements(
          String(value).replace(coordinate, ' ') + (answer.units?.[key] ?? ''),
        )
        for (const length of values) lengths.add(length.mm)
        if (typeof value === 'number' && values.length === 1 && answer.units?.[key])
          confirmed.set(key, values[0].mm)
      }
      if (typeof answer.text === 'string')
        for (const length of measurements(answer.text.replace(coordinate, ' ')))
          lengths.add(length.mm)
    } catch {
      // 축약된 도구 결과에서 수치를 추정하지 않도록 제외
    }
  }
  return { lengths, confirmed }
}

/**
 * 단위가 선언된 필수 인수에 근거가 없으면 변경 전에 누락된 치수만 확인
 * @param context 현재 화면의 명령 계약
 * @param history 사용자 요청 및 확인된 도구 결과
 * @param calls 실제 명령 식별자로 변환된 도구 호출
 * @returns 추가 입력이 필요한 첫 명령의 질문 또는 기존 요청
 */
export const checkMeasurements = (
  context: string,
  history: AssistantHistory[],
  calls: AssistantToolCall[],
): AssistantToolCall[] => {
  if (
    !calls.some((call) =>
      ['execute_app_command', 'generate_drawing_map'].includes(call.function.name),
    ) ||
    calls.some((call) => call.function.name === 'ask_user')
  )
    return calls
  let commands
  try {
    commands = JSON.parse(context)?.capabilities?.commands
  } catch {
    commands = []
  }

  const { lengths, confirmed } = observedLengths(history)
  for (const { function: fn } of calls) {
    // 전체 도면 크기는 명시한 인수만 확인하고 없는 축척을 먼저 요구하지 않음
    const trace = fn.name === 'generate_drawing_map'
    if (!trace && fn.name !== 'execute_app_command') continue
    const contract = trace
      ? {
          required: ['widthMm', 'heightMm'].filter((key) => fn.arguments[key] !== undefined),
          properties: {
            widthMm: { type: 'number', unit: 'mm', description: '도면 전체 가로' },
            heightMm: { type: 'number', unit: 'mm', description: '도면 전체 세로' },
          },
        }
      : (Array.isArray(commands) ? commands : []).find(
          (cmd) => cmd?.id === fn.arguments.id && cmd.available !== false,
        )?.parameters
    if (!Array.isArray(contract?.required)) continue
    const args = trace ? fn.arguments : fn.arguments.arguments
    const fields = []
    for (const id of contract.required) {
      const param = contract.properties?.[id]
      if (param?.type !== 'number' || param.unit !== 'mm') continue
      const value: unknown = args && typeof args === 'object' ? Reflect.get(args, id) : undefined
      if (
        typeof value === 'number' &&
        (confirmed.has(id) ? confirmed.get(id) === value : lengths.has(value))
      )
        continue
      fields.push({
        id,
        label: param.description ?? id,
        type: 'number',
        unit: 'mm',
        units: ['mm', 'cm', 'm'],
      })
    }
    if (fields.length)
      return [
        {
          type: 'function',
          function: {
            name: 'ask_user',
            arguments: {
              question: fields.map((field) => field.label).join(', ') + ' 값을 확인해 주세요.',
              fields,
            },
          },
        },
      ]
  }
  return calls
}
