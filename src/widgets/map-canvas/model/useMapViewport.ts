import { onBeforeUnmount, onMounted, shallowRef, watch, type Ref } from 'vue'
import type { useEditor } from '@/features/map-editor/model/editor.ts'
import type { Layers } from '@/entities/map/model/view.ts'
import { createMapScene } from '@/widgets/map-canvas/lib/MapScene.ts'

type Scene = ReturnType<typeof createMapScene>

interface MapViewportState {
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
  host,
  editor,
  layers,
  events,
  showDrawing,
  pathPoints,
  onDocumentChange,
  reportError,
}: MapViewportState) => {
  const scene = shallowRef<Scene>()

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
      view.setSelectedPort(editor.selectedPortId)
      view.setTool(editor.tool)
      view.fit()
    } catch (cause) {
      scene.value?.dispose()
      scene.value = undefined
      reportError(
        'Three.js 초기화 실패: ' + (cause instanceof Error ? cause.message : String(cause)),
      )
    }
  })

  watch(
    () => editor.selectedIds,
    (ids) => scene.value?.setAreaSelection(ids),
  )
  watch(
    () => [editor.visibleDocument, editor.theme] as const,
    ([map, theme], [previous]) => {
      if (map !== previous) onDocumentChange()
      scene.value?.setDocument(map, theme)
      if (!editor.canUndo && !editor.canRedo && map !== previous) scene.value?.fit()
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
    () => [editor.tool, editor.readOnly] as const,
    ([tool]) => scene.value?.setTool(tool),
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
