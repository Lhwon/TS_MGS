/**
 * 파일명: editor.ts
 * 설명: 지도 문서와 선택 및 원본 저장 상태와 편집 이력 관리
 * 작성자: 이희원
 * 작성일자: 2026-11-18
 */

import { defineStore } from 'pinia'
import { useTopologyCommands } from '@/features/map-editor/model/topologyCommands.ts'
import { useObjectCommands } from '@/features/map-editor/model/objectCommands.ts'
import { useBatchCommands } from '@/features/map-editor/model/batchCommands.ts'
import { useMapProject } from '@/features/map-editor/model/project.ts'
import { useMapDocuments } from '@/features/map-editor/model/document.ts'
import { useMapWorkspace } from '@/features/map-editor/model/workspace.ts'
import { useMapSelection } from '@/features/map-editor/model/editorSelection.ts'
import { useMapTransaction } from '@/features/map-editor/model/transaction.ts'
export type { Tool } from '@/features/map-editor/model/workspace.ts'

/**
 * 지도 문서와 선택 및 편집 이력을 제공하는 지도 편집 저장소 생성
 * @returns 지도 문서와 선택 및 편집 명령을 제공하는 상태 저장소
 */
export const useEditor = defineStore('editor', () => {
  // 하나의 Pinia 인스턴스에서 문서, 화면, 선택의 원본 상태를 각각 한 번만 구성
  const project = useMapProject()
  const { document, message } = project.state
  const { state: workspace, resetWorkspace } = useMapWorkspace(
    document,
    project.themeSource,
    message,
  )
  const { state: selection, reconcileSelection } = useMapSelection(document, workspace, message)
  const documents = useMapDocuments(
    project,
    () => {
      resetWorkspace()
      selection.clearSelection()
    },
    reconcileSelection,
  )
  const transaction = useMapTransaction(project, workspace.drawingOptions, reconcileSelection)
  const topology = useTopologyCommands(project.state, workspace, selection, transaction)
  const objects = useObjectCommands(
    project.state,
    workspace,
    selection,
    transaction.applyDocumentChange,
  )
  const batch = useBatchCommands(project.state, transaction, workspace.drawingOptions)

  /** 경로 계획 시작 시 선택과 충돌하는 도구를 해제하고 임시 경로 초기화 */
  const openPathPlan = () => {
    if (workspace.pathPlanOpen.value) return
    selection.clearSelection()
    workspace.tool.value = 'select'
    workspace.portMode.value = false
    workspace.vehiclePreviewMode.value = false
    workspace.pathPlanTargets.value = []
    workspace.pathPlanRoute.value = []
    workspace.pathPlanShown.value = 0
    workspace.pathPlanOpen.value = true
  }

  return {
    ...project.state,
    ...workspace,
    ...selection,
    ...documents,
    ...topology,
    ...objects,
    ...batch,
    commit: transaction.applyDocumentChange,
    applyComputedMap: transaction.applyComputedMap,
    renumberNodeIds: transaction.renumberNodeIds,
    openPathPlan,
  }
})
