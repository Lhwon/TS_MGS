/**
 * 파일명: capabilities.cts
 * 설명: 추론 서버가 보고한 기능과 확인되지 않은 모델 정보 구분
 * 작성자: 이희원
 * 작성일자: 2026-12-12
 */

import type { AssistantThink } from '../../src/shared/desktop/assistant.d.ts' with {
  'resolution-mode': 'import',
}

export type OllamaThink = AssistantThink | 'xhigh' | boolean

/**
 * 모델이 제공하는 값으로 공통 추론 수준별 대응 관계 구성
 * @param value Ollama의 모델 상세 응답에 포함된 추론 설정
 * @returns 지원 수준의 실제 실행값
 */
const readThinkingLevels = (value: unknown): Record<AssistantThink, OllamaThink | undefined> => {
  const values =
    value && typeof value === 'object' && 'values' in value && Array.isArray(value.values)
      ? value.values
      : []

  return {
    low: values.includes('low') ? 'low' : undefined,
    medium: values.includes('medium') ? 'medium' : undefined,
    high: values.includes('high') ? 'high' : values.includes('xhigh') ? 'xhigh' : undefined,
  }
}

/** 모델 이름에 의존하지 않는 기능 판정
 * @param info 서버의 모델 상세 응답
 * @returns 확인된 기능과 문맥 크기, 명시되지 않은 기능은 undefined
 */
export const describeModel = (info: {
  capabilities?: string[]
  model_info?: Record<string, string | number>
  thinking?: unknown
}) => {
  const flags =
    Array.isArray(info?.capabilities) && info.capabilities.every((item) => typeof item === 'string')
      ? new Set(info.capabilities)
      : undefined
  const metadata = info?.model_info ?? {}
  const length = Object.entries(metadata).find(([key]) => key.endsWith('.context_length'))?.[1]

  return {
    text: flags?.has('completion'),
    vision: flags?.has('vision'),
    tools: flags?.has('tools'),
    thinking: flags?.has('thinking'),
    thinkingLevels: readThinkingLevels(info?.thinking),
    embedding: flags?.has('embedding'),
    // 불리언 방식에서는 모델이 명시한 실제 기본값 보존
    defaultThinking:
      info.thinking &&
      typeof info.thinking === 'object' &&
      'default' in info.thinking &&
      typeof info.thinking.default === 'boolean' &&
      'values' in info.thinking &&
      Array.isArray(info.thinking.values) &&
      info.thinking.values.includes(info.thinking.default)
        ? info.thinking.default
        : undefined,
    context:
      typeof length === 'number' && Number.isSafeInteger(length) && length > 0 ? length : undefined,
    structured: flags?.has('structured_output') ? true : undefined,
    streaming: flags?.has('streaming') ? true : undefined,
  }
}

/**
 * 실제 실행 모델의 지원 범위에 맞춰 채팅과 이미지 분석에 적용할 설정 확정
 * @param model 선택 모델의 현재 기능 응답
 * @param requested 사용자가 선택한 공통 추론 수준
 * @returns Ollama에 전달할 추론 설정
 * @throws 현재 모델이 요청한 설정을 제공하지 않는 경우 실행 거부
 */
export const resolveAssistantThink = (
  model: ReturnType<typeof describeModel>,
  requested: unknown,
): OllamaThink | undefined => {
  const levels = model.thinkingLevels

  if (requested === undefined) {
    // 단계형 앱 기본 선택과 불리언 모델의 서버 설정 구분
    return levels.medium ?? levels.low ?? levels.high ?? model.defaultThinking
  }

  if (requested === 'low' || requested === 'medium' || requested === 'high') {
    const supported = levels[requested]

    if (supported !== undefined) return supported
  }

  throw new Error('현재 모델에서 사용할 수 있는 추론 수준을 다시 선택해 주세요.')
}

/** 구조화 응답에서 추론 토큰으로 인한 출력 잘림을 줄일 제한 범위 확보 */
export const structuredOutputTokens = (
  base: number,
  context: number,
  think: OllamaThink | undefined,
) =>
  think === undefined || think === false || think === 'low'
    ? base
    : Math.max(base, Math.min(4096, Math.floor(context / 2)))
