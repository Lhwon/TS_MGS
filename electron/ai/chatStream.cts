/**
 * 파일명: chatStream.cts
 * 설명: 분할된 Ollama 응답 수집과 종료 상태 및 도구 호출 검증
 * 작성자: 이희원
 * 작성일자: 2026-12-12
 */
import type { AssistantToolCall } from '../../src/shared/desktop/assistant.d.ts' with {
  'resolution-mode': 'import',
}

/** 응답 완료 전에는 표시용 본문만 전달하고 도구는 마지막에 반환
 * @param response 추론 서버의 줄 단위 JSON 응답
 * @param onText 현재 요청의 표시용 텍스트 전달
 * @returns 종료 확인 후 합친 응답
 * @throws 스트림 중단 및 메시지 형식이나 크기 오류
 */
export const readChatStream = async (response: Response, onText: (value: string) => void) => {
  if (!response.body) throw Error('AI 응답을 읽을 수 없습니다.')
  const reader = response.body.getReader()
  const decoder = new TextDecoder('utf-8', { fatal: true })
  const calls: AssistantToolCall[] = []
  let remaining = ''
  let content = ''
  let size = 0
  let reason: string | undefined
  const metrics: Record<string, number> = {}
  let done = false
  // UTF-8 문자와 JSON 행이 각각 나뉘어 수신되는 경우 처리
  try {
    while (!done) {
      const packet = await reader.read()
      size += packet.value?.byteLength ?? 0
      if (size > 4_000_000) throw Error('AI 응답 범위를 초과했습니다.')
      remaining += decoder.decode(packet.value, { stream: !packet.done })
      const rows = remaining.split('\n')
      remaining = packet.done ? '' : (rows.pop() ?? '')
      for (const row of rows) {
        if (!row.trim()) continue
        const value = JSON.parse(row)
        if (done || value?.error || typeof value?.done !== 'boolean' || !value.message)
          throw Error('AI 스트림 응답 형식이 올바르지 않습니다.')
        const { content: part = '', tool_calls: tools = [] } = value.message
        if (
          typeof part !== 'string' ||
          !Array.isArray(tools) ||
          calls.length + tools.length > 8 ||
          content.length + part.length > 30000
        )
          throw Error('AI 스트림의 본문 또는 도구 범위를 확인하세요.')
        calls.push(...tools)
        content += part
        if (part && !calls.length) onText(part)
        done = value.done
        reason = value.done_reason
        // 스트리밍 마지막 패킷에서 서버가 실제로 제공한 통계만 보존
        if (done)
          for (const key of [
            'prompt_eval_count',
            'eval_count',
            'total_duration',
            'load_duration',
            'prompt_eval_duration',
            'eval_duration',
          ]) {
            if (typeof value[key] === 'number') metrics[key] = value[key]
          }
      }
      if (packet.done && !done) throw Error('AI 응답 연결이 완료 전에 중단되었습니다.')
    }
    return { ...metrics, done, done_reason: reason, message: { content, tool_calls: calls } }
  } finally {
    await reader.cancel().catch(() => {})
    reader.releaseLock()
  }
}
