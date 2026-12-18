/**
 * 파일명: diagnostics.ts
 * 설명: 임시 콘솔의 요청별 구독과 도구 진단 데이터 정리
 * 작성자: 이희원
 * 작성일자: 2026-12-17
 */
export type LogWriter = (source: string, message: string, details?: unknown) => void

// 동일 요청에서 발생한 추론과 도구 알림만 수집하고 완료된 요청의 구독 해제
const sinks = new WeakMap<AbortSignal, LogWriter>()

/** 실행 신호와 콘솔 연결 및 해제 함수 반환 */
export const subscribeLog = (signal: AbortSignal, writer: LogWriter) => {
  sinks.set(signal, (source, message, details) => {
    if (!signal.aborted && sinks.has(signal)) writer(source, message, details)
  })
  return () => sinks.delete(signal)
}

/** 취소되거나 이미 끝난 요청의 지연 이벤트 제외 */
export const logFor = (signal: AbortSignal) => (signal.aborted ? undefined : sinks.get(signal))

/** 데스크톱의 개별 호출 식별자와 현재 에이전트 요청 연결 */
export const listenToBackend = (signal: AbortSignal, id: string) => {
  if (!logFor(signal)) return
  return window.desktop?.onAiDiagnostic?.((event) => {
    if (event.id === id) logFor(signal)?.('서버', event.message)
  })
}

// 첨부 원문과 인증 정보 및 중첩된 대용량 응답의 노출 방지
const sensitive =
  /password|secret|authorization|cookie|api[_-]?key|token$|base64|image|vision|^data$|^bytes$|thinking|^prompt$|^history$|^context$/i
/** 일반 문자열에 포함된 인증값과 긴 바이너리 본문 제외 */
const redact = (text: string) =>
  text
    .replace(/data:[^,\s]+;base64,[A-Za-z0-9+/=]+/gi, '[첨부 생략]')
    .replace(/\bBearer\s+\S+/gi, '[인증 생략]')
    .replace(
      /(password|authorization|secret|cookie|api[_-]?key|token)["']?\s*[:=]\s*["']?[^\s,"'}]+/gi,
      '$1=[숨김]',
    )
    .replace(/[A-Za-z0-9+/]{160,}={0,2}/g, '[바이너리 생략]')

/** 객체를 보관하지 않고 실행 시점의 제한된 요약 문자열 반환 */
export const logText = (value: unknown) => {
  try {
    if (value instanceof Error) value = value.message
    if (typeof value === 'string')
      return redact(value.slice(0, 2048)) + (value.length > 2048 ? ' …' : '')
    let remaining = 80
    const seen = new WeakSet<object>()

    /** 순환 참조와 접근자 실행을 피하고 일반 데이터 필드만 복사 */
    const snapshot = (item: unknown): unknown => {
      remaining--
      if (typeof item === 'string')
        return redact(item.slice(0, 256)) + (item.length > 256 ? ' …' : '')
      if (typeof item === 'bigint') return String(item)
      if (!item || typeof item !== 'object') return item
      if (ArrayBuffer.isView(item) || item instanceof ArrayBuffer) return '[바이너리 생략]'
      if (seen.has(item)) return '[중복 참조]'
      seen.add(item)
      if (Array.isArray(item)) {
        const list: unknown[] = []
        for (let i = 0; i < Math.min(item.length, 10) && remaining > 0; i++)
          list.push(snapshot(Object.getOwnPropertyDescriptor(item, i)?.value))
        if (list.length < item.length) list.push('… 총 ' + item.length + '개')
        return list
      }

      const fields: Record<string, unknown> = Object.create(null)
      for (const key in item) {
        if (remaining <= 0) {
          fields['…'] = '나머지 생략'
          break
        }
        const field = Object.getOwnPropertyDescriptor(item, key)
        if (!field || !('value' in field) || key === 'toJSON') continue
        fields[redact(key.slice(0, 128))] = snapshot(
          sensitive.test(key) && typeof field.value !== 'number' ? '[생략]' : field.value,
        )
      }
      return fields
    }
    const text = JSON.stringify(snapshot(value))
    return text?.length > 2048 ? text.slice(0, 2048) + ' …' : (text ?? '')
  } catch {
    return '[표시할 수 없는 데이터]'
  }
}
