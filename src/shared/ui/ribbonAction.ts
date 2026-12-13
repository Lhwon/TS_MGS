/**
 * 파일명: ribbonAction.ts
 * 설명: 리본 실행 항목 계약
 * 작성자: hwlee
 * 작성일자: 2026-12-02
 */
export interface RibbonAction {
  visible?: boolean
  disabled?: boolean
  active?: boolean
  label?: string
  run: (event: MouseEvent) => unknown
}
