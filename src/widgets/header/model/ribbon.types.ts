/**
 * 파일명: ribbon.types.ts
 * 설명: 작업 리본 항목 타입
 * 작성자: hwlee
 * 작성일자: 2026-12-02
 */
import type { RibbonAction } from '@/shared/ui/ribbonAction.ts'

/** 지도와 설계 화면에서 공유하는 지도 파일 작업 */
export interface MapFileActions {
  busy: boolean
  onCreate: () => unknown
  onOpen: () => unknown
  onSave: () => unknown
  onSaveAs: () => unknown
  onFolder: () => unknown
  onHelp: () => unknown
}

export interface RibbonButton<Id extends string = string> {
  id: Id
  label: string
  icon: string
  testId?: string
  class?: string
}

export interface RibbonGroup<Id extends string = string> {
  buttons: readonly RibbonButton<Id>[]
  label?: string
  class?: string
  hint?: string
}

export type RibbonActions<Id extends string> = Readonly<Record<Id, RibbonAction>>

/** 편집 도구와 전체 명령 목록이 공유하는 표시 및 실행 정보 */
export interface RibbonItem extends RibbonAction {
  id: string
  label: string
  icon: string
  caption?: string
  testId?: string
  reason?: string
}

export interface ToolGroup {
  label: string
  buttons: RibbonItem[]
  // 여러 행을 사용하는 그룹의 열별 너비와 인라인 입력 영역
  columnWidths?: number[]
  control?: string
}
