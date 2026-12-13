/**
 * 파일명: useAssistantQuestions.ts
 * 설명: 사용자 확인 카드와 취소 구독 및 답변 검증
 * 작성자: 이희원
 * 작성일자: 2026-12-12
 */
import { userMessage } from '@/shared/lib/feedback.ts'
import {
  validateAgentAnswer,
  type AgentAnswer,
  type AgentQuestion,
} from '@/features/ai-assistant/model/questions.ts'
import type { Conversation } from '@/features/ai-assistant/model/useConversation.ts'
import type { useAssistantDrawing } from './useAssistantDrawing.ts'
/**
 * 사용자 확인 질문에 제출한 답변을 대화 기록에 표시하기 위한 문자열로 변환
 * 건너뛰기와 자유 입력 및 선택형 답변을 우선 처리하고 다중 입력 필드는 이름과 값 및 단위를 조합
 *
 * @param question 입력 가능한 항목과 선택지를 정의한 원본 질문
 * @param answer 검증을 거친 실제 사용자 응답
 * @returns 질문 카드와 대화 메시지에 표시할 응답 요약
 */
const answerSummary = (question: AgentQuestion, answer: AgentAnswer) => {
  // 건너뛴 질문은 질문에 정의된 건너뛰기 표시 문구 사용
  if (answer.status === 'skipped') return question.skipLabel

  // 자유 입력된 답변은 입력 문자열을 그대로 사용
  if (answer.text) return answer.text

  // 선택형 응답은 내부 선택지 식별자를 사용자 표시 이름으로 변환
  if (answer.choice)
    return question.choices.find((choice) => choice.id === answer.choice)?.label ?? answer.choice

  // 입력값이 전달된 필드만 대상으로 이름과 값 및 단위 조합
  return question.fields
    .filter((field) => answer.values[field.id] !== undefined)
    .map((field) => {
      // 필드의 원본 값과 사용자에게 표시할 값 조회
      const value = answer.values[field.id]
      // 다중 선택은 각 선택지 식별자를 이름으로 변환한 뒤 하나의 문자열로 결합
      const selected = Array.isArray(value)
        ? value
            .map((id) => field.options.find((option) => option.id === id)?.label ?? id)
            .join(', ')
        : // 단일 선택과 불리언 및 일반 값은 해당 유형에 맞는 표시 문구로 변환
          (field.options.find((option) => option.id === value)?.label ??
          (typeof value === 'boolean' ? (value ? '예' : '아니요') : String(value)))
      // 필드명과 변환된 값에 선택적인 단위 정보를 붙여 응답 요약 생성
      return `${field.label}: ${selected}${answer.units[field.id] ? ' ' + answer.units[field.id] : ''}`
    })
    .join(' · ')
}

/** 질문과 답변 사이의 비동기 대기를 현재 요청에 연결
 * @param conversation 답변을 기록할 대화
 * @param drawing 답변과 함께 제출된 첨부
 * @returns 질문 대기와 답변 처리 함수
 */
export const useAssistantQuestions = (
  conversation: Conversation,
  drawing: ReturnType<typeof useAssistantDrawing>,
) => {
  const { messages, phase, awaiting, error, addMessage } = conversation
  const { attaching, consumeAttachments, applyDrawingAttachment } = drawing
  // 사용자 질문의 비동기 응답을 이어가기 위한 Promise 처리 함수와 이벤트 정리 정보
  let pendingAnswer:
    | {
        // 현재 응답 대기 중인 질문 고유 식별자
        questionId: string
        // 검증된 사용자 답변으로 대기 중인 Promise를 완료하는 함수
        resolve: (answer: AgentAnswer) => void
        // 오류 또는 취소로 대기 중인 Promise를 종료하는 함수
        reject: (cause: Error) => void
        // 등록했던 중단 이벤트를 제거하는 정리 함수
        cleanup: () => void
        // 사용자 답변 제출 이후 새 AI 응답을 생성하는 후속 처리 함수
        continued: () => void
      }
    | undefined
  /**
   * 에이전트의 확인 질문을 현재 응답 메시지에 등록하고 사용자 답변이 들어올 때까지 비동기 대기
   * 질문 등록과 작업 상태 전환 및 중단 신호에 따른 Promise 정리를 함께 처리
   *
   * @param question 에이전트가 사용자에게 확인할 질문 정의
   * @param signal 추론 취소 여부를 전달하는 중단 신호
   * @param messageId 질문 카드를 추가할 AI 응답 메시지 식별자
   * @param continued 답변 제출 후 새로운 AI 응답 영역을 생성하는 콜백
   * @returns 사용자 답변이 제출되면 완료되고 작업을 취소하면 거부되는 Promise
   */
  const waitForAnswer = (
    question: AgentQuestion,
    signal: AbortSignal,
    messageId: string,
    continued: () => void,
  ): Promise<AgentAnswer> =>
    new Promise((resolve, reject) => {
      // 이미 취소된 작업이면 질문을 생성하기 전에 중단 오류 발생
      signal.throwIfAborted()

      // 질문을 표시할 현재 응답 메시지 조회
      const message = messages.value.find((message) => message.id === messageId)

      // 질문을 연결할 수 없는 경우 비동기 대기 요청 종료
      if (!message) {
        reject(new Error('질문을 표시할 대화를 찾지 못했습니다.'))
        return
      }

      // 기존 질문 기록이 없는 응답에는 배열을 초기화하여 질문 추가
      message.questions ??= []

      // 사용자 답변 대기 상태로 질문 카드 기록 추가
      message.questions.push({
        question,
        state: 'waiting',
        summary: '',
      })

      // 방금 생성한 질문 기록과 최근 실행 도구 기록 참조
      const record = message.questions.at(-1)
      if (!record) throw Error('질문을 등록하지 못했습니다.')
      const task = message.tasks?.at(-1)

      // 최근 도구의 실행 상태를 사용자 답변 대기 상태로 변경
      if (task) task.state = 'waiting'

      // 추론 진행 상태를 해제하고 사용자에게 질문 사유 또는 기본 안내 표시
      message.state = undefined
      message.content = question.reason ?? '작업을 이어가기 위해 확인할 내용이 있습니다.'

      // 대화 실행 단계를 질문 대기로 전환하고 현재 질문 정보 저장
      phase.value = 'waiting'
      awaiting.value = { messageId, question }

      /**
       * 추론 중단 신호 수신 시 질문 카드를 취소 상태로 변경
       * 현재 질문의 대기 참조와 중단 이벤트를 정리하고 Promise를 AbortError로 종료
       */
      const abort = () => {
        // 화면에 표시 중인 질문 카드의 상태를 취소로 변경
        record.state = 'cancelled'

        // 현재 대기 질문과 중단 대상이 동일할 때만 전역 질문 참조 초기화
        if (pendingAnswer?.questionId === question.id) {
          pendingAnswer = undefined
          awaiting.value = undefined
        }

        // 더 이상 필요하지 않은 중단 이벤트 리스너 제거
        signal.removeEventListener('abort', abort)

        // 사용자 확인 대기를 취소 오류로 종료하여 에이전트 실행에 전달
        reject(new DOMException('사용자 확인 작업을 중단했습니다.', 'AbortError'))
      }

      // 답변 처리 함수에서 접근할 수 있도록 현재 질문의 Promise와 정리 콜백 저장
      pendingAnswer = {
        questionId: question.id,
        resolve,
        reject,
        cleanup: () => signal.removeEventListener('abort', abort),
        continued,
      }

      // 중단 이벤트를 한 번만 처리하도록 리스너 등록
      signal.addEventListener('abort', abort, { once: true })
    })

  /**
   * 대기 질문에 입력한 사용자 답변의 유효성을 검증하고 에이전트 실행에 전달
   * 질문 기록과 대화 상태를 갱신하고 첨부를 사용자 메시지에 연결한 뒤 이어지는 추론 실행
   *
   * @param id 사용자가 응답한 질문 식별자
   * @param answer 질문 카드 또는 채팅 입력란에서 구성한 응답 데이터
   */
  const answerQuestion = (id: string, answer: AgentAnswer) => {
    // 현재 화면의 대기 질문 정보와 Promise 처리 정보 참조
    const waiting = awaiting.value
    const pending = pendingAnswer
    // 현재 대기 중인 질문과 일치하지 않거나 이미 처리된 답변은 무시
    if (!waiting || !pending || waiting.question.id !== id || pending.questionId !== id) return

    // 첨부 이미지 준비가 완료되기 전에는 답변 전송을 차단하여 자료 누락 방지
    if (attaching.value) {
      error.value = '첨부 파일을 준비하고 있습니다. 잠시 후 답변을 보내 주세요.'
      return
    }

    try {
      // 질문 정의에 따라 전달된 답변의 필수 입력 및 형식 검증
      const checked = validateAgentAnswer(waiting.question, answer)

      // 응답 메시지 내에서 실제로 갱신할 질문 카드 기록 조회
      const record = messages.value
        .find((message) => message.id === waiting.messageId)
        ?.questions?.find((item) => item.question.id === id)

      // 검증된 답변을 사용자 화면의 요약 문구로 변환
      const summary = answerSummary(waiting.question, checked)

      // 질문 기록이 존재할 때 건너뛰기 또는 답변 완료 상태와 요약 반영
      if (record) {
        record.state = checked.status === 'skipped' ? 'skipped' : 'answered'
        record.summary = summary
      }

      // 답변 완료로 더 이상 필요 없는 중단 이벤트 정리
      pending.cleanup()

      // 대기 중인 질문과 Promise 참조를 해제하고 실행 단계를 추론 진행으로 복원
      pendingAnswer = undefined
      awaiting.value = undefined
      phase.value = 'running'

      // 성공적으로 답변을 제출한 경우 이전 오류 초기화
      error.value = ''

      // 사용자 답변 내용을 새로운 메시지로 추가하고 대기 첨부 연결
      const answerId = addMessage('user', summary)
      const [photo] = consumeAttachments(answerId)
      if (photo?.drawing) applyDrawingAttachment(photo.drawing)

      // 후속 AI 응답 메시지를 준비한 뒤 원래 질문 Promise를 완료하여 도구 실행 재개
      pending.continued()
      pending.resolve(checked)
    } catch (cause) {
      // 답변 검증 또는 처리 실패 원인을 표시하여 재입력 가능 상태 유지
      error.value = userMessage(cause, '응답을 처리할 수 없습니다. 선택한 항목을 확인해 주세요.')
    }
  }

  return { waitForAnswer, answerQuestion }
}
