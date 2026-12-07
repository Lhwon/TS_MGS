import { onBeforeUnmount, onMounted, watch, type ShallowRef, type Ref } from 'vue'
import { createFacilityScene } from '@/widgets/facility-studio/lib/FacilityScene.ts'

type Scene = ReturnType<typeof createFacilityScene>
type MapInput = Parameters<Scene['setMap']>

interface ViewportState {
  host: Ref<HTMLElement | undefined>
  map: () => MapInput
  baseMap: () => MapInput
  document: () => Parameters<Scene['setDocument']>[0]
  selected: () => Parameters<Scene['setSelected']>[0]
  sceneTool: Ref<Parameters<Scene['setTool']>[0]>
  activeTool: Ref<string>
  equipmentGuides: Ref<boolean>
  ceilingGuides: Ref<boolean>
  measurement: Ref<Parameters<Scene['setMeasurement']>[0]>
  snapStep: Ref<Parameters<Scene['setSnapStep']>[0]>
  wallDraft: () => Parameters<Scene['setWallDraft']>
  floorOutline: () => Parameters<Scene['setFloorOutline']>
  paintDraft: () => Parameters<Scene['setPaintDraft']>[0]
  floorPlanVisible: Ref<boolean | undefined>
  mountAsset: () => Parameters<Scene['setMountAsset']>[0]
  mountKind: Ref<string>
  callbacks: Parameters<typeof createFacilityScene>[1]
  reportError: (message: string) => void
}

/** 설계와 지도 상태의 변경을 렌더러로 전달하고 화면 수명과 GPU 자원 정리 연동 */
export const useFacilityViewport = (state: ViewportState, scene: ShallowRef<Scene | undefined>) => {
  const report = (cause: unknown) =>
    state.reportError(cause instanceof Error ? cause.message : String(cause))

  const resetViewport = () => {
    const view = scene.value
    if (!view) return
    view.setMap(...state.baseMap())
    void view.setDocument(state.document()).catch(report)
    view.fit()
  }

  onMounted(() => {
    if (!state.host.value) return
    try {
      const view = createFacilityScene(state.host.value, state.callbacks)
      scene.value = view
      view.setMap(...state.baseMap())
      void view.setDocument(state.document()).catch(report)
      view.setSelected(state.selected())
      view.setTool(state.sceneTool.value)
      view.setEquipmentGuides(state.equipmentGuides.value)
      view.setCeilingGuides(state.ceilingGuides.value)
      view.setSnapStep(state.snapStep.value)
      view.fit()
    } catch (cause) {
      scene.value?.dispose()
      scene.value = undefined
      state.reportError(
        '3D 초기화 실패: ' + (cause instanceof Error ? cause.message : String(cause)),
      )
    }
  })

  watch(state.document, (value) => void scene.value?.setDocument(value).catch(report))
  watch(state.selected, (value) => {
    try {
      scene.value?.setSelected(value)
    } catch (cause) {
      report(cause)
    }
  })
  watch(
    () => {
      // 문서와 테마 참조 및 화면 표시 플래그만 관찰해 전체 도면 순회 생략
      const [map, theme, layers] = state.map()
      return [map, theme, layers && { ...layers }] satisfies MapInput
    },
    (value) => {
      try {
        scene.value?.setMap(...value)
      } catch (cause) {
        report(cause)
      }
    },
  )
  watch(state.activeTool, () => scene.value?.setTool(state.sceneTool.value))
  watch(state.mountAsset, (value) => scene.value?.setMountAsset(value))
  watch(state.mountKind, () => scene.value?.refreshMountPreview())
  watch(state.equipmentGuides, (value) => scene.value?.setEquipmentGuides(value))
  watch(state.ceilingGuides, (value) => scene.value?.setCeilingGuides(value))
  watch(state.measurement, (value) => scene.value?.setMeasurement(value))
  watch(state.snapStep, (value) => scene.value?.setSnapStep(value))
  watch(state.wallDraft, (value) => scene.value?.setWallDraft(...value))
  watch(state.floorOutline, (value) => scene.value?.setFloorOutline(...value))
  watch(state.paintDraft, (value) => scene.value?.setPaintDraft(value))
  watch(state.floorPlanVisible, (value) => scene.value?.setFloorPlanVisible(value))

  onBeforeUnmount(() => {
    scene.value?.dispose()
    scene.value = undefined
  })

  return { scene, resetViewport }
}
