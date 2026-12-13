/**
 * 파일명: capabilities.cts
 * 설명: 추론 서버가 보고한 기능과 확인되지 않은 모델 정보 구분
 * 작성자: 이희원
 * 작성일자: 2026-12-12
 */

/** 모델 이름에 의존하지 않는 기능 판정
 * @param info 서버의 모델 상세 응답
 * @returns 확인된 기능과 문맥 크기, 명시되지 않은 기능은 undefined
 */
export const describeModel = (info: {
  capabilities?: string[]
  model_info?: Record<string, string | number>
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
    architecture: metadata['general.architecture'],
    context:
      typeof length === 'number' && Number.isSafeInteger(length) && length > 0 ? length : undefined,
    structured: flags?.has('structured_output') ? true : undefined,
    streaming: flags?.has('streaming') ? true : undefined,
  }
}
