/**
 * 파일명: glbApi.ts
 * 설명: 데스크톱 모델링 요청과 작업 상태 및 중단 신호 연동
 * 작성자: 이희원
 * 작성일자: 2026-12-07
 */
import { turnId } from '../model/task.ts'
import { listenToBackend } from '../model/diagnostics.ts'
import { userMessage } from '@/shared/lib/userMessage.ts'
import type { GlbStep, GlbTurn } from '@/features/ai-assistant/model/glbTypes.ts'

/** 한 요청의 상태 알림과 취소 구독을 실행 종료 시점까지 연결 */
export const requestGlbTurn = async (
  input: Omit<GlbTurn, 'id'>,
  signal: AbortSignal,
  progress: (step: GlbStep) => void,
) => {
  const desktop = window.desktop

  if (!desktop?.glbTurn) throw new Error('GLB 모델 생성은 TS_MGS 데스크톱에서 사용할 수 있습니다.')
  signal.throwIfAborted()

  const id = crypto.randomUUID()
  /** 진행 중인 요청 취소 */
  const cancel = () => desktop.cancelAi?.(id)

  const stopLog = listenToBackend(signal, id)
  const unsubscribe = desktop.onGlbProgress?.((event) => {
    if (event.id === id && !signal.aborted) progress(event.state)
  })

  signal.addEventListener('abort', cancel, { once: true })

  try {
    const result = await desktop.glbTurn({ ...input, id, turnId: turnId(signal) })
    signal.throwIfAborted()
    // IPC의 오류 직렬화 과정에서 질문이나 강제 중단 정보 유실 방지
    if (result && 'status' in result) {
      if (result.status === 'ask_user')
        throw Object.assign(Error('모델링에 필요한 사용자 확인 대기'), {
          question: result.question,
        })
      throw Object.assign(Error(result.message), { code: result.code })
    }
    if (result) {
      const { width, depth, height } = result.dimensions
      if (
        !result.id ||
        !/^[^/\\]+\.glb$/i.test(result.fileName) ||
        !Array.isArray(result.warnings) ||
        ![
          width,
          depth,
          height,
          result.bytes,
          result.objects,
          result.vertices,
          result.polygons,
        ].every((value) => Number.isFinite(value) && value > 0)
      )
        throw new Error('모델의 치수 또는 메시 정보를 확인할 수 없습니다.')
    }
    return result
  } catch (cause) {
    signal.throwIfAborted()
    if (cause instanceof Error && ('question' in cause || 'code' in cause)) throw cause
    throw new Error(glbError(cause))
  } finally {
    stopLog?.()
    unsubscribe?.()
    signal.removeEventListener('abort', cancel)
  }
}

/** 모델 처리 오류의 사용자 안내 반환 */
export const glbError = (cause: unknown) =>
  userMessage(cause, '모델을 처리할 수 없습니다. Blender 설정과 모델 파일을 확인해 주세요.')
