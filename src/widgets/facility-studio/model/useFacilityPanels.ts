/**
 * 파일명: useFacilityPanels.ts
 * 설명: 설비 패널 크기와 표시 상태 관리
 * 작성자: hwlee
 * 작성일자: 2026-12-02
 */
import { workspaceWidths } from '@/shared/theme/workspace.ts'
import { reactive, ref, watch } from 'vue'

/** 작업 패널과 탐색 목록의 크기 제한 정의 */
const sizeLimits = {
  context: { initial: workspaceWidths.left, min: 180, max: 360, sign: 1 },
  inspector: { initial: workspaceWidths.right, min: 260, max: 500, sign: -1 },
  explorer: { initial: 212, min: 80, max: 640, sign: 1 },
} as const

type PanelSize = keyof typeof sizeLimits

const panelStorageKey = 'mgs-facility-panels'
/** 작업 패널 크기와 열림 상태의 영속화 및 입력 처리 */
export const useFacilityPanels = (isPractice: () => boolean) => {
  const panelPreferences = reactive({
    context: Number(sizeLimits.context.initial),
    inspector: Number(sizeLimits.inspector.initial),
    explorer: Number(sizeLimits.explorer.initial),
    contextOpen: true,
    inspectorOpen: true,
  })

  const panelLayout = ref<HTMLElement>()
  let panelDrag:
    { key: PanelSize; pointer: number; origin: number; size: number; next: number } | undefined

  /** 사용자가 지정한 크기를 패널별 허용 범위로 제한 */
  const limitPanelSize = (key: PanelSize, value: number) =>
    Math.round(Math.min(sizeLimits[key].max, Math.max(sizeLimits[key].min, value)))

  try {
    const saved = JSON.parse(localStorage.getItem(panelStorageKey) ?? 'null')

    if (saved) {
      for (const key of ['context', 'inspector', 'explorer'] as const) {
        if (Number.isFinite(saved[key])) panelPreferences[key] = limitPanelSize(key, saved[key])
      }
      if (typeof saved.contextOpen === 'boolean') panelPreferences.contextOpen = saved.contextOpen
      if (typeof saved.inspectorOpen === 'boolean')
        panelPreferences.inspectorOpen = saved.inspectorOpen
    }
  } catch {
    // 사용자 설정을 읽지 못한 경우 기본 크기 적용
  }

  // 패널 크기와 열림 상태를 로컬 저장소에 반영
  watch(
    () => ({ ...panelPreferences }),
    (value) => {
      try {
        if (!isPractice()) localStorage.setItem(panelStorageKey, JSON.stringify(value))
      } catch {
        // 저장 공간을 사용할 수 없는 경우 현재 화면 설정 유지
      }
    },
  )

  /** 포인터 캡처를 사용해 현재 화면의 실제 패널 크기에서 조절 시작 */
  const startPanelResize = (key: PanelSize, event: PointerEvent) => {
    if (event.button !== 0 || panelDrag) return

    const handle = event.currentTarget as HTMLElement
    const bounds = (
      key === 'explorer' ? handle.previousElementSibling : handle.parentElement
    )?.getBoundingClientRect()

    if (!bounds) return

    const size = key === 'explorer' ? bounds.height : bounds.width

    panelDrag = {
      key,
      pointer: event.pointerId,
      origin: key === 'explorer' ? event.clientY : event.clientX,
      size,
      next: size,
    }
    handle.setPointerCapture(event.pointerId)
  }

  /** 드래그 중에는 레이아웃 변수만 갱신하여 뷰포트의 기존 크기 관찰 재사용 */
  const movePanelResize = (event: PointerEvent) => {
    if (!panelDrag || panelDrag.pointer !== event.pointerId) return

    const { key, size, origin } = panelDrag
    const position = key === 'explorer' ? event.clientY : event.clientX
    const next = limitPanelSize(key, size + (position - origin) * sizeLimits[key].sign)

    if (next === panelDrag.next) return

    panelDrag.next = next
    panelLayout.value?.style.setProperty(`--panel-${key}`, `${next}px`)
  }

  /** 포인터 조절 결과를 확정하고 사용자 설정에 반영 */
  const finishPanelResize = (event: PointerEvent) => {
    if (!panelDrag || panelDrag.pointer !== event.pointerId) return

    if (panelDrag.next !== panelDrag.size) panelPreferences[panelDrag.key] = panelDrag.next

    panelLayout.value?.style.setProperty(
      `--panel-${panelDrag.key}`,
      `${panelPreferences[panelDrag.key]}px`,
    )
    panelDrag = undefined
  }

  /** 방향키와 처음 및 끝 키를 사용하는 패널 크기 조절 처리 */
  const resizePanelByKey = (key: PanelSize, event: KeyboardEvent) => {
    const { min, max, sign } = sizeLimits[key]
    const previous = key === 'explorer' ? 'ArrowUp' : 'ArrowLeft'
    const next = key === 'explorer' ? 'ArrowDown' : 'ArrowRight'

    if (event.key === 'Home') {
      panelPreferences[key] = min
    } else if (event.key === 'End') {
      panelPreferences[key] = max
    } else if (event.key === previous || event.key === next) {
      panelPreferences[key] = limitPanelSize(
        key,
        panelPreferences[key] + (event.key === next ? 16 : -16) * sign,
      )
    } else {
      return
    }

    event.preventDefault()
    event.stopPropagation()
  }

  return {
    sizeLimits,
    panelPreferences,
    panelLayout,
    startPanelResize,
    movePanelResize,
    finishPanelResize,
    resizePanelByKey,
  }
}
