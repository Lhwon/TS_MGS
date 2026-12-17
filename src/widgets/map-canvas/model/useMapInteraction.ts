/**
 * 파일명: useMapInteraction.ts
 * 설명: 도구 우선순위에 따른 지도 클릭과 영역 선택 및 취소 처리
 * 작성자: 이희원
 * 작성일자: 2026-12-12
 */

import { ref, watch, onMounted, onBeforeUnmount, type Ref } from 'vue'
import type { useEditor } from '@/features/map-editor/model/editor.ts'
import type { Layers } from '@/entities/map/model/view.ts'
import type { Scene } from './useMapViewport.ts'
import type { MapPicking } from './useMapPicking.ts'
import type { MapDrafts } from './useMapDrafts.ts'
import type { MapContextMenu } from './useMapContextMenu.ts'
interface Interaction {
  editor: ReturnType<typeof useEditor>
  scene: Ref<Scene | undefined>
  layers: () => Layers
  picking: MapPicking
  drafts: MapDrafts
  context: MapContextMenu
}
/** 활성 도구별 입력을 한 가지 편집 명령으로 전달하고 취소 시 미리보기 해제 */
export const useMapInteraction = ({
  editor,
  scene,
  layers,
  picking,
  drafts,
  context,
}: Interaction) => {
  const { draft, attempt, repeat, addPointerNode, clearPointerPreview } = drafts
  const { closeMenu, shapeMove, contextData } = context
  const { pickPort, pickPortGroup, nearestRoute } = picking
  const measureStart = ref<{ x: number; y: number }>()
  /**
   * 대기 중인 도형 이동을 먼저 처리하고 활성 도구에 따라 지도 클릭을 선택이나 편집으로 전달
   *
   * @param nodeId 포인터 아래 노드 식별자
   * @param worldX 클릭한 지도 가로 좌표
   * @param worldY 클릭한 지도 세로 좌표
   */
  const handleMapClick = (nodeId: number | null, worldX: number, worldY: number) =>
    attempt(() => {
      closeMenu()
      if (context.portEditor.value?.pick(nodeId, pickPort(worldX, worldY), worldX, worldY)) return
      if (editor.nodeEditorOpen) {
        const pick = editor.nodeCoordinatePick
        if (pick && pick.nodeId === editor.selectedId && !editor.editBlockReason)
          pick.point = { x: Math.trunc(worldX), y: Math.trunc(worldY) }
        return
      }
      if (editor.pathPlanOpen) {
        // 도착점 변경은 우클릭에서만 처리하고 좌클릭은 새 출발점으로 재설정
        if (nodeId !== null) editor.pathPlanTargets = [nodeId]
        return
      }
      if (editor.vehiclePreviewMode) {
        if (nodeId !== null) editor.selectedId = nodeId
        return
      }
      const pendingShapeMove = shapeMove.value
      if (pendingShapeMove) {
        if (!pendingShapeMove.isCurrent()) {
          shapeMove.value = undefined
          throw new Error('지도가 변경되어 도형 이동을 취소했습니다.')
        }
        const dx = Math.round(worldX - pendingShapeMove.x)
        const dy = Math.round(worldY - pendingShapeMove.y)
        if (!dx && !dy) {
          shapeMove.value = undefined
          editor.message = '변경할 내용이 없습니다.'
          return
        }
        if (editor.editBlockReason) throw new Error(editor.editBlockReason)
        const changed = editor.commit((map) => {
          const shape = map.shapes?.find((item) => item.id === pendingShapeMove.id)
          if (!shape) throw new Error('이동할 도형이 없습니다.')
          shape.x1 += dx
          shape.x2 += dx
          shape.centerX += dx
          shape.y1 += dy
          shape.y2 += dy
          shape.centerY += dy
        })
        shapeMove.value = undefined
        if (changed) editor.message = `도형 ${pendingShapeMove.id} 이동 완료`
        return
      }
      if (editor.shapeTool !== null) return
      if (editor.portMode) {
        editor.clearSelection()
        editor.selectedPortId =
          pickPortGroup(worldX, worldY)?.portIds[0] ?? pickPort(worldX, worldY)
        return
      }
      if (draft.open) {
        const node = nodeId === null ? undefined : picking.nodesById.value.get(nodeId)
        drafts.pickDraftPoint({ x: worldX, y: worldY }, node)
        return
      }
      if (editor.tool === 'measure') {
        const start = measureStart.value
        editor.message = start
          ? '거리 ' +
            Math.hypot(worldX - start.x, worldY - start.y).toFixed(2) +
            ' ' +
            editor.document.units
          : '끝점을 선택하세요.'
        measureStart.value = start ? undefined : { x: worldX, y: worldY }
        return
      }
      if (editor.editBlockReason && (editor.tool === 'add' || editor.tool === 'connect')) {
        editor.message = editor.editBlockReason
        return
      }
      if (editor.tool === 'add') {
        addPointerNode(worldX, worldY)
        return
      }
      if (editor.tool === 'connect' && nodeId !== null) {
        editor.connectNode(nodeId)
        return
      }
      if (nodeId !== null) {
        if (editor.tool === 'select') editor.clearSelection()
        editor.selectedId = nodeId
      } else if (editor.tool === 'select' && layers().edges) {
        const route = nearestRoute(
          { x: worldX, y: worldY },
          60 / (scene.value?.getScale() ?? 1),
          true,
        )
        if (route) editor.selectEdge(route.edgeId)
        // 선택 불가 곡선점 클릭 시 기존 노드 선택 유지
        else if (editor.selectedEdge) editor.clearSelection()
      }
    })
  /** 활성 도형 도구와 포트 모드에 따라 드래그 영역을 도형 생성 또는 노드 선택으로 처리 */
  const handleMapAreaDrag = (
    start: { x: number; y: number },
    end: { x: number; y: number },
    adding: boolean,
    client?: { x: number; y: number },
  ) =>
    attempt(() => {
      if (context.portEditor.value) {
        context.portEditor.value.drop(pickPort(start.x, start.y), client)
        return
      }
      if (
        editor.nodeEditorOpen ||
        editor.pathPlanOpen ||
        editor.vehiclePreviewMode ||
        draft.open ||
        shapeMove.value
      )
        return
      if (editor.shapeTool !== null) editor.addShape(start, end)
      else if (layers().nodes && !editor.portMode) editor.selectArea(start, end, adding)
    })

  /** 문서 또는 도구 교체 이전에 시작한 조작 폐기 */
  const cancel = () => {
    closeMenu()
    contextData.value = undefined
    draft.open = false
    repeat.value = undefined
    measureStart.value = undefined
    shapeMove.value = undefined
    clearPointerPreview()
    scene.value?.cancelInteraction()
  }
  /** 진행 중인 지도 입력 취소 */
  const escape = (event: KeyboardEvent) => {
    if (event.key !== 'Escape') return
    if (context.portEditor.value) context.portEditor.value.close()
    else cancel()
  }
  watch(
    () => [
      editor.projectToken,
      editor.mapRevision,
      editor.tool,
      editor.portMode,
      editor.shapeTool,
      editor.readOnly,
      editor.pathPlanOpen,
      editor.vehiclePreviewMode,
    ],
    () => {
      context.portTarget.value = undefined
      cancel()
    },
  )
  onMounted(() => window.addEventListener('keydown', escape))
  onBeforeUnmount(() => window.removeEventListener('keydown', escape))
  return { handleMapClick, handleMapAreaDrag, cancel }
}
