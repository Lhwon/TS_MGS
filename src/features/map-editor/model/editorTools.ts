import type { useEditor } from '@/features/map-editor/model/editor.ts'

type MapEditor = ReturnType<typeof useEditor>

/** 리본과 단축키가 공유하는 경로 생성 옵션 전환 */
export const toggleCurveOption = (
  editor: MapEditor,
  key: 'force' | 'reverse' | 'autoSelect' | 'dynamicRadius',
) => {
  editor.curveOptions[key] = !editor.curveOptions[key]
}

/** 차량 배치 모드와 상호 배타적인 포트 편집 모드 전환 */
export const togglePortMode = (editor: MapEditor) => {
  editor.portMode = !editor.portMode
  editor.vehiclePreviewMode = false
}

/** 필요한 작업 탭을 지정하고 공통 편집창을 여는 메뉴 전환 */
export const openMapOperation = (editor: MapEditor, tab: string) => {
  editor.operationTab = tab
  editor.operationsOpen = true
}
