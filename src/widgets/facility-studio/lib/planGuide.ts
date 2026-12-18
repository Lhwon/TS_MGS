/**
 * 파일명: planGuide.ts
 * 설명: 평면 작도의 실시간 치수와 키보드 입력 관리
 * 작성자: 이희원
 * 작성일자: 2026-12-17
 */
import type { FloorPoint } from '@bem/map3d'

type Pointer = Pick<PointerEvent, 'clientX' | 'clientY'>
type Draft = { start: FloorPoint; end: FloorPoint; rectangle: boolean }

/**
 * 길이 또는 가로,세로 입력을 마우스가 가리키는 방향으로 투영
 * @param draft 정렬된 시작점과 끝점
 * @param input 밀리미터 단위 치수
 * @returns 유효한 치수의 끝점
 */
const resolvePoint = ({ start, end, rectangle }: Draft, input: string) => {
  if (!input) return end
  const values = input.split(',').map(Number)
  if (values.length !== (rectangle ? 2 : 1) || values.some((n) => !Number.isFinite(n) || n <= 0))
    return
  const dx = end.x - start.x
  const dy = end.y - start.y
  if (rectangle)
    return {
      x: start.x + (dx < 0 ? -1 : 1) * values[0],
      y: start.y + (dy < 0 ? -1 : 1) * values[1],
    }
  const length = Math.hypot(dx, dy)
  if (!length) return
  return { x: start.x + (dx / length) * values[0], y: start.y + (dy / length) * values[0] }
}

/**
 * 활성 캔버스에만 숫자 입력을 연결하고 도구 변경 시 미확정 치수 해제
 * @param host 작도 화면
 * @param canvas 입력을 받는 렌더러
 * @param render 포인터 이동 없이 미리보기 갱신
 * @param commit 검증한 끝점의 편집 명령
 */
export const createPlanGuide = (
  host: HTMLElement,
  canvas: HTMLCanvasElement,
  render: () => void,
  commit: (point: FloorPoint) => void,
) => {
  const label = document.createElement('output')
  label.className = 'facility-measure-label'
  label.dataset.testid = 'plan-dimensions'
  label.hidden = true
  host.append(label)
  let draft: Draft | undefined
  let input = ''

  /** 작도 위치와 치수 안내 표시 */
  const show = (pointer: Pointer, text: string) => {
    const rect = host.getBoundingClientRect()
    label.hidden = false
    if (label.textContent !== text) label.textContent = text
    const half = Math.min(rect.width / 2, label.offsetWidth / 2 + 4)
    label.style.left =
      Math.max(half, Math.min(rect.width - half, pointer.clientX - rect.left)) + 'px'
    label.style.top = Math.max(36, pointer.clientY - rect.top - 10) + 'px'
  }
  /** 확정 전 수치와 화면 위치의 동기화 */
  const preview = (
    pointer: Pointer,
    start: FloorPoint | undefined,
    end: FloorPoint,
    rectangle: boolean,
    snap: string,
  ) => {
    draft = start ? { start, end, rectangle } : undefined
    const point = draft ? resolvePoint(draft, input) : end
    const { x, y } = point ?? end
    const dx = x - (start?.x ?? x)
    const dy = y - (start?.y ?? y)
    const size = rectangle
      ? Math.abs(dx).toFixed(0) + ' × ' + Math.abs(dy).toFixed(0) + ' mm'
      : Math.hypot(dx, dy).toFixed(0) +
        ' mm · ' +
        (((Math.atan2(dy, dx) * 180) / Math.PI + 360) % 360).toFixed(1) +
        '°'
    const text = input
      ? input + ' · ' + (point ? 'Enter 확정' : rectangle ? '가로,세로 입력' : '길이와 방향 확인')
      : [snap, start ? size : '', 'X ' + Math.round(x) + '  Y ' + Math.round(y)]
          .filter(Boolean)
          .join(' · ')
    show(pointer, text)
    return point ?? end
  }
  /** 지우기와 확정에 사용하는 임시 입력 초기화 */
  const reset = () => {
    if (!label.hidden) label.hidden = true
    draft = undefined
    input = ''
  }
  /** 편집 폼이나 앱 단축키와 충돌하지 않도록 작도 중인 캔버스에서만 처리 */
  const keydown = (event: KeyboardEvent) => {
    if (!draft || event.ctrlKey || event.metaKey || event.isComposing) return
    if (event.key === 'Enter' && input) {
      const point = resolvePoint(draft, input)
      if (point) {
        input = ''
        commit(point)
      }
    } else if (event.key === 'Backspace') input = input.slice(0, -1)
    else if (/^[0-9.,]$/.test(event.key)) {
      const next = input + event.key
      if (
        next.length <= 24 &&
        /^\d*\.?\d*(,\d*\.?\d*)?$/.test(next) &&
        (draft.rectangle || !next.includes(','))
      )
        input = next
    } else return
    event.preventDefault()
    event.stopPropagation()
    render()
  }
  canvas.addEventListener('keydown', keydown)
  return {
    preview,
    show,
    reset,
    end: (point: FloorPoint) =>
      draft && input ? resolvePoint({ ...draft, end: point }, input) : point,
    dispose: () => {
      canvas.removeEventListener('keydown', keydown)
      label.remove()
    },
  }
}
