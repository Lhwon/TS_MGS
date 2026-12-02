export interface RibbonAction {
  visible?: boolean
  disabled?: boolean
  active?: boolean
  label?: string
  run: (event: MouseEvent) => unknown
}
