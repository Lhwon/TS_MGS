/**
 * 파일명: useCloseProtection.ts
 * 설명: 지도와 설계의 저장 상태에 따른 브라우저 이탈 및 데스크톱 종료 승인
 * 작성자: 이희원
 * 작성일자: 2026-12-12
 */
import { computed, onBeforeUnmount, watch, type Ref } from 'vue'
import { useEditor } from '@/features/map-editor/model/editor.ts'
import { useFacilityEditor } from '@/features/facility-editor/model/studio.ts'
import { ask, notify, showError } from '@/shared/lib/feedback.ts'

/**
 * 편집기별 저장 기준을 사용한 종료 요청 처리
 * @param draft 적용 전 모델과 연습 세션의 보존 여부
 * @param saveMap 기존 저장 대화상자의 최종 저장 결과
 */
export const useCloseProtection = (draft: Ref<boolean>, saveMap: () => Promise<boolean>) => {
  const map = useEditor()
  const scene = useFacilityEditor()
  const desktop = window.desktop
  const dirty = computed(() => map.dirty || scene.dirty || draft.value)
  const busy = () => map.fileBusy || scene.busy

  /** 저장 도중 문서 전환 또는 추가 편집이 발생한 경우 종료 중단 */
  const stay = () => {
    notify('편집 내용이 바뀌어 종료하지 않았습니다. 변경사항을 다시 확인해 주세요.', true)
    return false
  }

  /** 실제 저장 결과와 최초 승인한 문서의 일치 여부 검증 */
  const authorize = async () => {
    if (busy()) {
      notify('파일 작업이 끝난 후 다시 종료해 주세요.')
      return false
    }
    if (!dirty.value) return true
    const sameMap = map.captureMapContext()
    const document = scene.document
    const hasDraft = draft.value
    const answer = await ask({
      title: '변경사항 저장',
      message: '저장하지 않은 변경사항이 있습니다.',
      detail: '종료하기 전에 변경사항을 저장하시겠습니까?',
      discard: '저장하지 않고 종료',
      action: '저장 후 종료',
    })
    if (answer === 'cancel') return false
    if (!sameMap() || document !== scene.document || draft.value !== hasDraft || busy())
      return stay()
    if (answer === 'discard') return true
    if (hasDraft) {
      void ask(
        {
          title: '편집 내용 확인',
          message: '모델 변경사항을 적용하거나 연습을 마친 후 다시 종료해 주세요.',
          action: '확인',
        },
        'info',
      )
      return false
    }
    const source = map.document
    const revision = map.mapRevision
    if (map.dirty) {
      if (map.readOnly || source.units === 'px') {
        notify(
          map.readOnly
            ? '읽기 전용 지도는 저장할 수 없습니다.'
            : '도면의 기준 길이를 지정한 후 저장해 주세요.',
          true,
        )
        return false
      }
      if (!(await saveMap())) return false
    }
    if (
      source !== map.document ||
      map.mapRevision !== revision ||
      map.dirty ||
      scene.document !== document ||
      draft.value ||
      busy()
    )
      return stay()
    const guard = map.captureMapContext()
    if (scene.dirty) {
      const result = await scene.save(map.projectToken)
      if (result.status !== 'completed') return false
    }
    return (guard() && !dirty.value && !busy()) || stay()
  }

  // 응답 확인을 먼저 전송해 사용자의 선택 시간과 통신 시간 초과 구분
  const unsubscribe = desktop?.onCloseRequest?.(async (id) => {
    desktop.replyClose?.(id, 'pending')
    let approved = false
    try {
      approved = await authorize()
    } catch (cause) {
      showError(
        '종료 보류',
        cause,
        '저장 결과를 확인할 수 없습니다. 변경사항을 확인한 후 다시 시도해 주세요.',
      )
    } finally {
      desktop.replyClose?.(id, approved ? 'approve' : 'cancel')
    }
  })

  /** 미저장 문서가 있는 웹 브라우저의 기본 이탈 확인 유지 */
  const prevent = (event: BeforeUnloadEvent) => {
    event.preventDefault()
    event.returnValue = ''
  }
  watch(
    dirty,
    (changed, _, cleanup) => {
      if (desktop) desktop.setDirty?.(changed)
      else if (changed) {
        window.addEventListener('beforeunload', prevent)
        cleanup(() => window.removeEventListener('beforeunload', prevent))
      }
    },
    { immediate: true, flush: 'sync' },
  )
  onBeforeUnmount(() => unsubscribe?.())
}
