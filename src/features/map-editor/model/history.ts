/**
 * 파일명: history.ts
 * 설명: 지도 스냅샷의 원자적 교체와 실행 이력 관리
 * 작성자: 이희원
 * 작성일자: 2026-12-12
 */

import { computed, shallowRef } from 'vue'
import { commandRejected } from '@/shared/lib/input/commands.ts'

interface Timeline<T> {
  past: T[]
  current: T
  future: T[]
}

// 이전 문서 보관 한도
const historyLimit = 50

/**
 * 검증이 끝난 문서와 이력 배열을 하나의 얕은 참조로 교체
 * @param initial 편집을 시작하는 스냅샷
 * @returns 현재 스냅샷 조회와 이력 전환 명령
 */
export const useMapHistory = <T>(initial: T) => {
  const timeline = shallowRef<Timeline<T>>({ past: [], current: initial, future: [] })
  const current = computed(() => timeline.value.current)
  const hasPast = computed(() => timeline.value.past.length > 0)
  const hasFuture = computed(() => timeline.value.future.length > 0)
  let applying = false

  /** 외부 편집 콜백이 같은 문서에 부분 결과를 먼저 반영하는 상황 방지 */
  const assertIdle = () => {
    if (applying) throw commandRejected('편집 처리 중 다른 문서 변경을 실행할 수 없습니다.')
  }

  /**
   * 다음 이력 구성이 성공한 경우에만 상태 갱신
   * @param prepare 원본을 유지한 채 변경 후보를 반환하는 동기 처리
   * @returns 실제 반영 여부
   */
  const change = (prepare: (before: Timeline<T>) => Timeline<T> | undefined) => {
    assertIdle()
    applying = true
    try {
      const next = prepare(timeline.value)
      if (!next) return false
      timeline.value = next
      return true
    } finally {
      applying = false
    }
  }

  /**
   * 무변경일 때 다시 실행 목록을 보존하는 단일 편집 기록
   * @param prepare 검증된 다음 문서 또는 무변경 시 undefined 반환
   * @returns 실제 이력 추가 여부
   */
  const commit = (prepare: (current: T) => T | undefined) =>
    change(({ past, current }) => {
      const next = prepare(current)
      if (next === undefined) return
      return { past: [...past.slice(1 - historyLimit), current], current: next, future: [] }
    })

  /** 새로 연 문서의 이력 초기화 */
  const reset = (next: T) => change(() => ({ past: [], current: next, future: [] }))

  /** 실행 취소 시 현재 문서를 다시 실행 목록으로 이동 */
  const undo = () =>
    change(({ past, current, future }) => {
      const previous = past.at(-1)
      if (previous !== undefined)
        return { past: past.slice(0, -1), current: previous, future: [...future, current] }
    })

  /** 다시 실행 시 다음 문서를 현재 문서로 복원 */
  const redo = () =>
    change(({ past, current, future }) => {
      const next = future.at(-1)
      if (next !== undefined)
        return { past: [...past, current], current: next, future: future.slice(0, -1) }
    })

  return { current, hasPast, hasFuture, assertIdle, commit, reset, undo, redo }
}
