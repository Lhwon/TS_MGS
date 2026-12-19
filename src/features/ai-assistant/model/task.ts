/**
 * 파일명: task.ts
 * 설명: 요청별 식별자와 추론 및 도구 실행 예산 관리
 * 작성자: 이희원
 * 작성일자: 2026-12-18
 */
// 동일한 취소 범위에서만 모델 정보와 추론 예산 공유
const turns = new WeakMap<AbortSignal, string>()

/** 독립 IPC 호출을 하나의 대화 작업에 연결하는 식별자 반환 */
export const turnId = (signal: AbortSignal) => {
  // 도구마다 취소 식별자는 달라도 실행 중인 대화 범위는 유지
  const existing = turns.get(signal)
  if (existing) return existing

  // 종료된 신호의 식별자는 참조 해제 시 함께 정리
  const id = crypto.randomUUID()
  turns.set(signal, id)
  return id
}

/** 사용자 응답 대기 시간을 제외한 모델 호출 및 실행 예산 관리 */
export const createTaskBudget = (signal: AbortSignal) => {
  // 추론 횟수와 실제 도구 실행 횟수 독립 관리
  const maxRounds = 24
  let rounds = maxRounds
  let remaining = 32

  return {
    /** 새 추론 진입 전 요청 유효성 확인 */
    next: () => {
      signal.throwIfAborted()
      return rounds-- > 0
    },
    /** 단일 요청에서 허용하는 도구 실행 수 확인 */
    available: () => remaining > 0,
    /** 완료 또는 실패한 시도도 자원 사용에 포함 */
    consume: () => {
      remaining--
    },
    /** 진단용 현재 추론 순서 반환 */
    round: () => maxRounds - rounds,
  }
}
