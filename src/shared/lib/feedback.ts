/**
 * 파일명: feedback.ts
 * 설명: 사용자 응답과 작업 결과 알림의 수명 관리
 * 작성자: 이희원
 * 작성일자: 2026-12-12
 */
import { shallowRef } from 'vue'
import { userMessage } from './userMessage.ts'

export { userMessage }

export type Choice = 'apply' | 'discard' | 'cancel'

interface Question {
  title: string
  message: string
  detail?: string
  action: string
  danger?: boolean
  discard?: string
}

type Feedback = Question & {
  kind: 'question' | 'error' | 'info' | 'progress'
  id: number
  finish: (answer: Choice) => void
}

// 동시에 열린 요청의 결과가 다른 작업으로 전달되지 않도록 단일 소유자 유지
let sequence = 0
export const feedback = shallowRef<Feedback>()
export const notice = shallowRef<{ message: string; error: boolean }>()

/**
 * 선택창을 표시하고 이미 진행 중인 작업과 겹치는 요청은 안전하게 취소
 * @param question 표시할 작업과 버튼 정보
 * @param kind 안내 유형
 * @returns 현재 요청에 대한 응답 식별자
 */
export const ask = (question: Question, kind: Feedback['kind'] = 'question'): Promise<Choice> => {
  if (feedback.value) return Promise.resolve('cancel')
  const id = ++sequence
  notice.value = undefined
  return new Promise((resolve) => {
    feedback.value = {
      ...question,
      id,
      kind,
      finish: (answer) => {
        if (feedback.value?.id !== id) return
        feedback.value = undefined
        resolve(answer)
      },
    }
  })
}

/** 실행 승인이 필요한 작업의 명시적인 동의 여부 반환 */
export const confirmAction = async (question: Question) => (await ask(question)) === 'apply'

/** 참조 관계가 있는 항목을 포함한 삭제 확인 */
export const confirmDelete = (target: string, detail?: string) =>
  confirmAction({
    title: '삭제 확인',
    message: target + ' 항목을 삭제하시겠습니까?',
    detail,
    action: '삭제',
    danger: true,
  })

/** 같은 결과를 중복 표시하지 않는 작업 알림 갱신 */
export const notify = (message: string, error = false) => {
  if (message && (notice.value?.message !== message || notice.value.error !== error))
    notice.value = { message, error }
}

/** 현재 단계를 진행할 수 없는 오류 안내 */
export const showError = (title: string, cause: unknown, fallback: string) => {
  const message = userMessage(cause, fallback)
  if (feedback.value) notify(message, true)
  else void ask({ title, message, action: '확인' }, 'error')
}

/** 실제 비동기 작업 구간 동안에만 취소 불가 대기창 유지 */
export const withProgress = async <T>(message: string, run: () => Promise<T>) => {
  const active = () => feedback.value
  if (active()) return run()
  void ask({ title: '저장 중', message, action: '' }, 'progress')
  const current = active()
  try {
    return await run()
  } finally {
    current?.finish('cancel')
  }
}
