/**
 * 파일명: useAssistantLog.ts
 * 설명: 임시 에이전트 콘솔의 요청별 로그 보관과 실행 중 구독 관리
 * 작성자: 이희원
 * 작성일자: 2026-12-17
 */
import { ref, shallowReactive, watch, type Ref } from 'vue'
import { logText, subscribeLog, type LogWriter } from '@/features/ai-assistant/model/diagnostics.ts'

type LogEntry = { id: number; time: string; source: string; message: string }
type Outcome = '응답 종료' | '취소' | '오류'

// 장시간 작업에서도 진단 메모리 상한 유지
const limit = 1000

/** 요청 실행 동안 브라우저 콘솔과 처리되지 않은 오류를 관찰하고 종료 시 복원 */
const captureConsole = (write: LogWriter) => {
  const error = (e: ErrorEvent) => write('오류', e.message)
  const rejected = (e: PromiseRejectionEvent) => write('오류', logText(e.reason))
  window.addEventListener('error', error)
  window.addEventListener('unhandledrejection', rejected)
  const restore = (['debug', 'info', 'log', 'warn', 'error'] as const).map((level) => {
    const original = console[level]
    const relay = (...args: unknown[]) => {
      original.apply(console, args)
      write('console.' + level, args.slice(0, 10).map(logText).join(' '))
    }
    Reflect.set(console, level, relay)
    return () => {
      if (console[level] === relay) Reflect.set(console, level, original)
    }
  })
  return () => {
    window.removeEventListener('error', error)
    window.removeEventListener('unhandledrejection', rejected)
    for (const stop of restore) stop()
  }
}

/**
 * 패널 표시 여부와 독립적으로 현재 대화의 진단만 메모리에 보관
 * @param phase 사용자 답변 대기 상태
 * @param output 지도 및 설비 상태 메시지 조회
 * @returns 요청 수명주기 및 콘솔용 상태
 */
export const useAssistantLog = (phase: Ref<string>, output: () => [string, string]) => {
  // 원본 응답 및 문서 참조 없이 현재 대화의 표시 데이터만 유지
  const entries = shallowReactive<LogEntry[]>([])
  const started = ref(0)
  const dropped = ref(0)
  // 재전송 중에도 이전 요청의 구독과 종료 시점 구분
  let sequence = 0
  let turn = 0
  let active: AbortSignal | undefined
  let release: (() => void) | undefined

  /** 메시지 수신 시각과 문자열만 보관해 편집 문서 참조 방지 */
  const write: LogWriter = (source, message, details) => {
    const time = new Date().toTimeString().slice(0, 8)
    const extra = details === undefined ? '' : ' ' + logText(details)
    entries.push({ id: ++sequence, time, source, message: logText(message) + extra })
    if (entries.length > limit) {
      entries.shift()
      dropped.value++
    }
  }

  /** 이미 교체된 요청의 지연 종료가 새 구독에 영향을 주지 않도록 신호 검증 */
  const finish = (signal: AbortSignal, outcome: Outcome, message: string) => {
    if (active !== signal) return
    release?.()
    release = undefined
    active = undefined
    const seconds = ((performance.now() - started.value) / 1000).toFixed(2)
    started.value = 0
    write(outcome, '#' + turn + ' · ' + seconds + '초 · ' + message)
  }

  /** 새 요청의 수신 채널과 편집기 상태 감시 연결 */
  const begin = (signal: AbortSignal, summary: string) => {
    if (active) finish(active, '취소', '이전 요청 교체')
    active = signal
    started.value = performance.now()
    turn++
    write('시작', '#' + turn + ' · ' + summary)
    const unsubscribe = subscribeLog(signal, write)
    const stopConsole = captureConsole(write)
    const stopOutput = watch(
      output,
      ([map, scene], [beforeMap, beforeScene]) => {
        if (map && map !== beforeMap) write('지도', map)
        if (scene && scene !== beforeScene) write('설비', scene)
      },
      { flush: 'sync' },
    )
    release = () => {
      unsubscribe()
      stopConsole()
      stopOutput()
    }
  }

  /** 로그만 지우고 현재 작업과 구독 유지 */
  const clear = () => {
    entries.splice(0)
    dropped.value = 0
  }

  watch(
    phase,
    (next, previous) => {
      if (!active) return
      if (next === 'waiting') write('대기', '사용자 답변 대기')
      if (previous === 'waiting' && next === 'running') write('재개', '사용자 답변 접수')
    },
    { flush: 'sync' },
  )

  return { entries, started, dropped, begin, finish, write, clear }
}
