/**
 * 파일명: editorTools.ts
 * 설명: 지도 편집 도구 구성
 * 작성자: hwlee
 * 작성일자: 2026-12-02
 */
import type { useEditor, Tool } from '@/features/map-editor/model/editor.ts'

type MapEditor = ReturnType<typeof useEditor>

/** 리본과 단축키가 공유하는 경로 생성 옵션 전환 */
export const toggleCurveOption = (
  editor: MapEditor,
  key: 'force' | 'reverse' | 'autoSelect' | 'dynamicRadius',
) => {
  editor.curveOptions[key] = !editor.curveOptions[key]
}

/** 포인터 도구 전환 시 배타적인 편집 상태 정리 */
export const selectMapTool = (editor: MapEditor, tool: Tool) => {
  if (editor.editBlockReason && (tool === 'add' || tool === 'connect')) return
  editor.portMode = false
  editor.vehiclePreviewMode = false
  editor.shapeTool = null
  editor.tool = tool
}

/** 차량 배치 모드와 상호 배타적인 포트 편집 모드 전환 */
export const togglePortMode = (editor: MapEditor) => {
  const next = !editor.portMode
  selectMapTool(editor, 'select')
  editor.portMode = next
}

/** 필요한 작업 탭을 지정하고 공통 편집창을 여는 메뉴 전환 */
export const openMapOperation = (editor: MapEditor, tab: string) => {
  editor.operationTab = tab
  editor.operationsOpen = true
}
