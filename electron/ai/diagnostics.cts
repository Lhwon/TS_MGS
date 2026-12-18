/**
 * 파일명: diagnostics.cts
 * 설명: 임시 AI 콘솔의 동시 요청별 서버 진단 전달과 민감한 본문 제외
 * 작성자: 이희원
 * 작성일자: 2026-12-17
 */
import { AsyncLocalStorage } from 'node:async_hooks'
import { subscribe } from 'node:diagnostics_channel'

// 후속 추론과 외부 프로세스에도 최초 요청의 전송 대상 유지
const context = new AsyncLocalStorage<(message: string) => void>()

/** 진단 수신 창이 닫혀도 업무 요청의 결과와 예외 유지 */
export const report = (message: string) => {
  try {
    context.getStore()?.(message.slice(0, 2048))
  } catch {
    // 종료된 진단 채널의 전송 오류 격리
  }
}

// Node 콘솔의 원래 출력은 유지하고 같은 비동기 호출에서 발생한 진단만 전달
for (const level of ['debug', 'info', 'log', 'warn', 'error']) {
  subscribe('console.' + level, (args) => {
    if (!context.getStore() || !Array.isArray(args)) return
    // 임의 객체의 getter 호출 및 모델 명세 전체 전송 방지
    const summary = args.slice(0, 10).map((item: unknown) => {
      if (item && (typeof item === 'object' || typeof item === 'function')) {
        try {
          return item instanceof Error && typeof item.message === 'string'
            ? item.message.slice(0, 1024)
            : '[객체 생략]'
        } catch {
          return '[접근 불가]'
        }
      }
      return String(item).slice(0, 1024)
    })
    report('console.' + level + ' · ' + summary.join(' '))
  })
}

/**
 * 작업 중에만 요청 전용 진단 채널 연결
 * @param send 해당 창 또는 HTTP 응답 전용 전송 함수
 * @param work 기존 비동기 업무 처리
 * @returns 원래 처리 결과
 */
export const withDiagnostics = <T,>(send: (message: string) => void, work: () => T) =>
  context.run(send, work)

/** 원문과 이미지 및 인증 정보를 제외한 추론 설정과 실측 시간 전달 */
export const observeRequest = (path: string, body: string | undefined, timeout: number) => {
  const start = performance.now()
  if (!context.getStore()) return
  let config = ''
  try {
    const { model, think, stream, options, tools, messages, format } = JSON.parse(body || '{}')
    config = JSON.stringify({
      model,
      think,
      stream,
      format: format ? 'structured' : undefined,
      messages: messages?.length,
      tools: tools?.length,
      num_ctx: options?.num_ctx,
      num_predict: options?.num_predict,
    })
  } catch {
    // 진단 입력 해석 실패와 실제 요청 검증 분리
  }
  report('→ ' + path + ' · 제한 ' + timeout / 1000 + '초 ' + config)
  return (state: string, data?: unknown) => {
    let detail = ''
    if (path === '/api/chat' && data && typeof data === 'object') {
      const metrics = [
        'done_reason',
        'prompt_eval_count',
        'eval_count',
        'total_duration',
        'load_duration',
        'prompt_eval_duration',
        'eval_duration',
      ]
      const parts: string[] = []
      for (const key of metrics) {
        const value: unknown = Reflect.get(data, key)
        if (key === 'done_reason' && typeof value === 'string') parts.push('종료 ' + value)
        if (typeof value === 'number') {
          if (key === 'prompt_eval_count') parts.push('입력 ' + value + ' 토큰')
          else if (key === 'eval_count') parts.push('출력 ' + value + ' 토큰')
          else parts.push(key.replace('_duration', '') + ' ' + Math.round(value / 1e6) + 'ms')
        }
      }
      if (parts.length) detail = ' · ' + parts.join(' · ')
    }
    report(
      '← ' + path + ' · ' + state + ' · ' + Math.round(performance.now() - start) + 'ms' + detail,
    )
  }
}
