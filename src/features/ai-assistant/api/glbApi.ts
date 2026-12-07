/**
 * 파일명: glbApi.ts
 * 설명: 데스크톱 모델링 요청과 작업 상태 및 중단 신호 연동
 * 작성자: 이희원
 * 작성일자: 2026-12-07
 */
import type { GlbStep, GlbTurn } from '@/features/ai-assistant/model/glbTypes.ts'

/** 한 요청의 상태 알림과 취소 구독을 실행 종료 시점까지 연결 */
export const requestGlbTurn = async (
  input: Omit<GlbTurn, 'id'>,
  signal: AbortSignal,
  progress: (step: GlbStep) => void
) => {
  const desktop = window.desktop

  if (!desktop?.glbTurn) throw new Error('GLB 모델 생성은 TS_MGS 데스크톱에서 사용할 수 있습니다.')
  signal.throwIfAborted()

  const id = crypto.randomUUID()
  const cancel = () => desktop.cancelAi?.(id)

  const unsubscribe = desktop.onGlbProgress?.((event) => {
    if (event.id === id && !signal.aborted) progress(event.state)
  })

  signal.addEventListener('abort', cancel, { once: true })
  
  try {
    return await desktop.glbTurn({ ...input, id })
  } catch (cause) {
    throw new Error(glbError(cause))
  } finally {
    unsubscribe?.()
    signal.removeEventListener('abort', cancel)
  }
}

/** IPC 예외의 접두어를 제거해 실제 원인 표시 */
export const glbError = (cause: unknown) =>
  (cause instanceof Error ? cause.message : String(cause)).replace(
    /^Error invoking remote method '[^']+':\s*(?:Error:\s*)?/,
    '',
  )
