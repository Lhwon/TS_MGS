/**
 * 파일명: useMapViewport.ts
 * 설명: 지도 뷰포트 표시 및 좌표 연동
 * 작성자: hwlee
 * 작성일자: 2026-12-02
 */
import { userMessage } from '@/shared/lib/feedback.ts'
import { onBeforeUnmount, onMounted, shallowRef, watch, type Ref } from 'vue'
import type { useEditor } from '@/features/map-editor/model/editor.ts'
import type { Layers } from '@/entities/map/model/view.ts'
import { createMapScene } from '@/widgets/map-canvas/lib/MapScene.ts'

export type Scene = ReturnType<typeof createMapScene>

interface MapViewportState {
  scene?: Ref<Scene | undefined>
  host: Ref<HTMLElement | undefined>
  editor: ReturnType<typeof useEditor>
  layers: () => Layers
  events: Parameters<typeof createMapScene>[1]
  showDrawing: Readonly<Ref<boolean>>
  pathPoints: () => Parameters<Scene['setPathPlanPreview']>[0]
  onDocumentChange: () => void
  reportError: (message: string) => void
}

/** 지도 편집 상태의 렌더러 동기화와 입력 및 GPU 자원 수명 관리 */
export const useMapViewport = ({
  scene = shallowRef<Scene>(),
  host,
  editor,
  layers,
  events,
  showDrawing,
  pathPoints,
  onDocumentChange,
  reportError,
}: MapViewportState) => {
  onMounted(() => {
    if (!host.value) return
    try {
      const view = createMapScene(host.value, events)
      scene.value = view
      view.setRenderPaused(editor.renderPaused)
      view.setDocument(editor.visibleDocument, editor.theme)
      view.setLayers(layers())
      view.setCrosshair(editor.showCrosshair)
      view.setPortDisplayType(editor.portDisplayType)
      view.setViewRotation(editor.viewTurns)
      view.setSelected(editor.selectedId)
      view.setAreaSelection(editor.selectedEdge ? [] : editor.selectedIds)
      view.setReviewNodes(editor.exceptionNodes, editor.boundaryNodes)
      view.setSelectedPort(editor.selectedPortId)
      view.setSelectedEdge(editor.selectedEdge?.id)
      view.setTool(editor.tool)
      view.fit()
    } catch (cause) {
      scene.value?.dispose()
      scene.value = undefined
      reportError(
        userMessage(cause, '지도 화면을 시작할 수 없습니다. 그래픽 가속 설정을 확인해 주세요.'),
      )
    }
  })

  watch(
    () => editor.selectedEdge?.id,
    (id) => scene.value?.setSelectedEdge(id),
  )
  watch(
    () => (editor.selectedEdge ? [] : editor.selectedIds),
    (ids) => scene.value?.setAreaSelection(ids),
  )
  watch(
    () => [editor.exceptionNodes, editor.boundaryNodes] as const,
    ([ids, boundaries]) => scene.value?.setReviewNodes(ids, boundaries),
  )
  watch(
    () => [editor.visibleDocument, editor.theme, editor.focusBounds] as const,
    ([map, theme, bounds], [previous, , oldBounds]) => {
      // 커서 주변만 일시 표시하는 동안에는 카메라와 편집 상태 유지
      const changed = map !== previous && bounds === oldBounds
      if (changed) {
        editor.exceptionNodes = []
        editor.boundaryNodes = []
        onDocumentChange()
      }
      scene.value?.setDocument(map, theme)
      if (bounds !== oldBounds)
        scene.value?.setReviewNodes(editor.exceptionNodes, editor.boundaryNodes)
      if (!editor.canUndo && !editor.canRedo && changed) scene.value?.fit()
    },
  )
  watch(
    () => editor.selectedId,
    (id) => scene.value?.setSelected(id),
  )
  watch(
    () => editor.selectedPortId,
    (id) => scene.value?.setSelectedPort(id),
  )
  watch(
    () => editor.tool,
    (tool) => scene.value?.setTool(tool),
  )
  watch(layers, (value) => scene.value?.setLayers(value), { deep: true })
  watch(showDrawing, (visible) => scene.value?.setDrawingVisible(visible))
  watch(pathPoints, (value) => scene.value?.setPathPlanPreview(value))
  watch(
    () => editor.viewTurns,
    (turns) => scene.value?.setViewRotation(turns),
  )
  watch(
    () => editor.showCrosshair,
    (visible) => scene.value?.setCrosshair(visible),
  )
  watch(
    () => editor.portDisplayType,
    (type) => scene.value?.setPortDisplayType(type),
  )
  watch(
    () => editor.renderPaused,
    (paused) => scene.value?.setRenderPaused(paused),
  )

  /** 현재 영역에 맞게 시점 초기화 */
  const resetViewport = (resetOverlays: () => void) => {
    scene.value?.cancelInteraction()
    scene.value?.setDocument(editor.visibleDocument, editor.theme)
    resetOverlays()
    scene.value?.fit()
  }

  onBeforeUnmount(() => {
    scene.value?.dispose()
    scene.value = undefined
  })

  return { scene, resetViewport }
}
