/**
 * 파일명: requests.cts
 * 설명: 지도 제안 및 도면 분석의 동시 실행 제한과 취소 관리
 * 작성자: 이희원
 * 작성일자: 2026-12-11
 */
const requests = new Map<string, AbortController>()
/** 중복 작업 및 동시 실행 한도 검증 */
const checkCapacity = (id: string) => {
  if (requests.has(id)) throw new Error('이미 처리 중인 AI 요청입니다.')
  if (requests.size >= 2)
    throw new Error('AI가 다른 요청을 처리 중입니다. 잠시 후 다시 시도해 주세요.')
}
/** 취소 신호 연결과 완료 시 요청 제거 */
export const runRequest = async <T,>(
  id: string,
  signal: AbortSignal | undefined,
  execute: (signal: AbortSignal) => Promise<T>,
) => {
  checkCapacity(id)
  const controller = new AbortController()
  requests.set(id, controller)
  try {
    return await execute(signal ? AbortSignal.any([signal, controller.signal]) : controller.signal)
  } finally {
    requests.delete(id)
  }
}
/** 요청 식별자별 작업 중단 */
export const cancelAi = (id: string) => requests.get(id)?.abort()
/** 데스크톱 종료 시 남은 지도 및 도면 요청 중단 */
export const cancelAll = () => {
  for (const controller of requests.values()) controller.abort()
}
