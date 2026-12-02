import type { RibbonAction } from '@/shared/ui/ribbonAction.ts'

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
