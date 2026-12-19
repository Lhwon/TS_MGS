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

const dimensions = {
  ...wallLabels,
  spacingMm: /간격|spacing/gi,
  lengthMm: /길이|length/gi,
  radiusMm: /반경|반지름|radius/gi,
  distanceMm: /거리|distance/gi,
}

/** 단위가 명시된 수치만 의미 축에 귀속하고 서로 다른 값이 충돌한 축은 제외 */
const labeledValues = (prompt: string) => {
  const measures = measurements(prompt).filter((item) => item.unit && item.mm > 0)
  const assigned = new Map<string, number>()
  const ambiguous = new Set<string>()
  for (const [key, label] of Object.entries(dimensions)) {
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
  for (const key of ambiguous) assigned.delete(key)
  return Object.fromEntries(assigned)
}

// 좌표 성분을 별도 길이로 채택하지 않도록 수치 쌍 구분
const coordinate = /[([]\s*-?\d+(?:\.\d+)?(?:\s*,\s*-?\d+(?:\.\d+)?){1,2}\s*[)\]]/g

/** 현재 지시와 해당 지시에 대한 응답에서 확인한 길이만 수집 */
const observedLengths = (history: AssistantHistory[]) => {
  const current = history.slice(history.findLastIndex((item) => item.role === 'user'))
  const prompt = (current[0]?.content ?? '').replace(coordinate, ' ')

  // 도면 내 두 점 사이 관측치는 전체 폭 또는 높이와 독립적으로 보관
  const observed = new Map<string, number>()
  const stated = new Map(Object.entries(labeledValues(prompt)))
  const confirmed = new Map<string, number>()
  for (const item of current) {
    if (item.role !== 'tool' || !['ask_user', 'inspect_drawing'].includes(item.tool_name ?? ''))
      continue
    try {
      const { ok, result } = JSON.parse(item.content)
      if (!ok) continue
      if (item.tool_name === 'inspect_drawing') {
        for (const [index, ref] of (result?.references ?? []).entries()) {
          if (Number.isFinite(ref.mm)) observed.set(String(ref.id ?? index), ref.mm)
        }
        continue
      }
      const answer = result?.answer
      if (answer?.status !== 'answered') continue
      for (const [key, value] of Object.entries(answer.values ?? {})) {
        if (typeof value !== 'number' && typeof value !== 'string') continue
        const values = measurements(
          String(value).replace(coordinate, ' ') + (answer.units?.[key] ?? ''),
        )

        // 확인창의 필드 식별자와 단위를 함께 보존
        if (values.length === 1 && values[0].unit) confirmed.set(key, values[0].mm)
      }
      if (typeof answer.text === 'string') {
        for (const [key, mm] of Object.entries(labeledValues(answer.text.replace(coordinate, ' '))))
          stated.set(key, mm)
      }
    } catch {
      // 축약된 도구 결과에서 수치를 추정하지 않도록 제외
    }
  }

  return { observed, stated, confirmed }
}

/** 도면의 세로는 평면 세로축으로 해석하고 장면의 높이와 구별 */
const dimensionKey = (id: string, trace: boolean) =>
  trace && id === 'heightMm' ? 'depthMm' : id.endsWith('Mm') ? id : id + 'Mm'

/**
 * 단위가 선언된 필수 인수에 근거가 없으면 변경 전에 누락된 치수만 확인
 * @param context 현재 화면의 명령 계약
 * @param history 사용자 요청 및 확인된 도구 결과
 * @param calls 실제 명령 식별자로 변환된 도구 호출
 * @returns 원본 호출과 확인되지 않은 치수 목록
 */
export const checkMeasurements = (
  context: string,
  history: AssistantHistory[],
  calls: AssistantToolCall[],
): AssistantToolCall[] => {
  if (
    !calls.some((call) =>
      ['execute_app_command', 'generate_drawing_map', 'trace_drawing_walls'].includes(
        call.function.name,
      ),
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

  const { stated, confirmed, observed } = observedLengths(history)
  const checked = [...calls]
  for (const [index, { function: fn, validation }] of calls.entries()) {
    if (validation) continue
    // 전체 도면 크기는 명시한 인수만 확인하고 없는 축척을 먼저 요구하지 않음
    if (fn.name === 'trace_drawing_walls') {
      // 검토 화면의 실측 초깃값은 사용자 원문과 확인 답변에서만 가져옴
      fn.arguments = Object.fromEntries(
        Object.keys(wallLabels).flatMap((key) => {
          const value = confirmed.get(key) ?? stated.get(key)
          return value === undefined ? [] : [[key, value]]
        }),
      )
      continue
    }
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
    const fields: { id: string; label: string }[] = []
    // 도면에서 관찰한 기준 거리를 다른 항목의 치수로 제시한 경우 별도 안내
    let referenceConflict = false
    for (const id of contract.required) {
      const param = contract.properties?.[id]
      if (param?.type !== 'number' || param.unit !== 'mm') continue
      const value: unknown = args && typeof args === 'object' ? Reflect.get(args, id) : undefined
      // 형식이 틀린 값은 실측 누락으로 오인하지 않고 도구 스키마에서 먼저 진단
      if (value !== undefined && (typeof value !== 'number' || !Number.isFinite(value))) continue
      if (
        typeof value === 'number' &&
        (confirmed.has(id)
          ? confirmed.get(id) === value
          : stated.get(dimensionKey(id, trace)) === value)
      )
        continue
      if (typeof value === 'number' && [...observed.values()].includes(value))
        referenceConflict = true
      fields.push({
        id,
        label: param.description ?? id,
      })
    }
    // 호출을 질문으로 대체하지 않고 검증 근거를 모델에 반환
    if (fields.length) {
      checked[index] = {
        ...calls[index],
        validation: {
          fields: fields.map((field) => field.id),
          message:
            (referenceConflict ? '기준점 간 거리와 전체 치수를 구분하세요. ' : '') +
            fields.map((field) => field.label).join(', ') +
            ' 항목의 명시된 값 또는 확인된 단위가 필요합니다.',
        },
      }
    }
  }
  return checked.some((item, i) => item !== calls[i]) ? checked : calls
}
