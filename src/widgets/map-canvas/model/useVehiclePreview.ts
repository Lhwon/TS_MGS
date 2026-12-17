/**
 * 파일명: useVehiclePreview.ts
 * 설명: 경로 방향에 맞춘 임시 차량 외곽과 치수 파일 처리
 * 작성자: 이희원
 * 작성일자: 2026-12-12
 */
import { userMessage } from '@/shared/lib/feedback.ts'
import { computed, onBeforeUnmount, ref, watch, type Ref } from 'vue'
import { vehicleContour } from '@/features/map-editor/model/contourFiles.ts'
import { vehicleHeading } from '@/features/map-editor/model/operations.ts'
import { planningEdges } from '@/entities/map/model/legacyWriter.ts'
import type { MapNode } from '@/entities/map/index.ts'
import type { Scene } from './useMapViewport.ts'
import type { MapPicking } from './useMapPicking.ts'
import type { useEditor } from '@/features/map-editor/model/editor.ts'
import { parseSettings, vehicleSections } from '@/features/map-editor/model/projectIni.ts'
import { DEFAULT_AES_VEHICLE, readAesVehicle } from '@/features/map-editor/model/aes.ts'

/** 저장 문서와 분리한 미리보기 목록 및 차량 규격 관리 */
export const useVehiclePreview = (
  editor: ReturnType<typeof useEditor>,
  scene: Ref<Scene | undefined>,
  { nodesById }: MapPicking,
  closeMenu: () => void,
) => {
  const vehicleDegrees = Array.from({ length: 8 }, (_, index) => index * 45)
  const vehicleConfig = ref<HTMLInputElement>()
  const vehicleDimensions = ref<typeof DEFAULT_AES_VEHICLE & { contour?: number[][] }>(
    DEFAULT_AES_VEHICLE,
  )
  const vehicleCount = ref(0)
  const vehicleName = ref('')

  /** 미리보기 치수와 우클릭 제목을 같은 차량 설정에서 갱신 */
  const setVehicle = (settings?: string) => {
    const data = settings ? parseSettings('agv', settings) : undefined
    const section = vehicleSections[0]
    const outline = data?.[section + '.poly_vhl']
    const size = settings ? readAesVehicle(settings) : DEFAULT_AES_VEHICLE
    let contour: number[][] | undefined
    if (outline) {
      try {
        contour = vehicleContour(outline)
        if (contour.length < 3) throw Error('차량 외곽선의 좌표가 부족합니다.')
      } catch {
        contour = undefined
        editor.message = '차량 외곽선을 읽을 수 없어 설정된 치수로 표시합니다.'
      }
    }
    vehicleDimensions.value = { ...size, contour }
    vehicleName.value = (data?.[section + '.name'] ?? '').replaceAll('_', ' ')
  }
  const links = computed(() => planningEdges(editor.visibleDocument))
  let timer: ReturnType<typeof setInterval> | undefined

  /** 저장 경로와 같은 방향으로 제어값을 선택하고 수동 각도의 역주행 보정 예외 적용 */
  const placements = (node: MapNode, inspection: boolean) => {
    const result: { node: MapNode; heading: number }[] = []
    for (const { target, edge, reverse } of links.value.get(node.id) ?? []) {
      const next = nodesById.value.get(target)
      if (!next) continue
      const control = edge.controls?.[reverse ? 'backward' : 'forward']
      const heading = vehicleHeading(node, next, control, inspection)
      result.push({ node, heading })
      if (inspection) result.push({ node: next, heading })
    }
    return result
  }

  /** 실제 렌더링을 요청할 수 있는 경우에만 배치 수 갱신 */
  const draw = (node: MapNode, degree: number, limit?: number) => {
    if (!scene.value) return
    scene.value.addVehiclePreview(node.x, node.y, degree, vehicleDimensions.value, limit)
    if (!limit || vehicleCount.value < limit) vehicleCount.value++
  }

  /** 노드의 출발 경로별 차량 각도 또는 지정 각도로 차량 외곽을 배치 */
  const placeVehicle = (nodeId: number | null, degree?: number) => {
    if (nodeId === null) return
    const node = nodesById.value.get(nodeId)
    if (!node || editor.document.units !== 'mm') return
    try {
      const heading = degree ?? placements(node, false)[0]?.heading
      if (heading === undefined)
        throw Error('차량 방향을 결정할 출발 경로가 없습니다. 각도를 지정하세요.')
      draw(node, heading)
      closeMenu()
    } catch (cause) {
      editor.message = userMessage(cause, '차량 각도를 확인하세요.')
    }
  }

  /** 원본 AGV 설정 파일을 읽어 이후 배치할 차량의 규격을 적용 */
  const loadVehicleConfig = async (event: Event) => {
    const input = event.currentTarget
    if (!(input instanceof HTMLInputElement)) return
    const current = editor.captureMapContext()
    const file = input.files?.[0]
    input.value = ''
    if (!file) return
    try {
      const text = await file.text()
      if (!current()) return
      setVehicle(text)
      editor.message = `${file.name} 차량 치수 적용 완료`
    } catch (cause) {
      if (!current()) return
      editor.message = userMessage(
        cause,
        '차량 미리보기를 표시할 수 없습니다. 차량 설정을 확인해 주세요.',
      )
    }
  }
  /** 지도에 누적된 차량 외곽을 모두 지우는 미리보기 정리 */
  const clearVehicles = () => {
    clearInterval(timer)
    vehicleCount.value = 0
    scene.value?.clearVehiclePreviews()
    closeMenu()
  }

  /** 선택 노드의 전체 출발 방향 또는 주행 검사 양 끝점을 원본 순서로 표시 */
  const placeSelected = (ids: number[], inspection = false) => {
    try {
      if (editor.document.units !== 'mm') return
      const frame = ids.flatMap((id) => {
        const node = nodesById.value.get(id)
        return node ? placements(node, inspection) : []
      })
      if (!frame.length) throw Error('선택한 노드에 표시할 출발 경로가 없습니다.')
      if (!inspection) {
        for (const point of frame) draw(point.node, point.heading)
        closeMenu()
        return
      }
      clearVehicles()
      let i = 0
      timer = setInterval(() => {
        const point = frame[i++]
        // MGS 기본 차량 슬롯 수에 맞춘 검사 전용 순환 표시
        draw(point.node, point.heading, 100)
        if (i === frame.length) clearInterval(timer)
      }, 50)
    } catch (cause) {
      editor.message = userMessage(cause, '선택 노드의 차량 각도를 확인하세요.')
    }
  }

  // 수동 차량 배치와 독립적으로 시험 경로를 그리며 축척 미확정 도면에는 경로선만 표시
  watch([scene, () => editor.pathPlanRoute, vehicleDimensions], ([view, route, dimensions]) => {
    if (!view) return
    view.setPathPlanPreview(
      route,
      editor.document.units === 'mm' ? dimensions : undefined,
      editor.pathPlanShown,
    )
  })
  watch(
    () => editor.pathPlanShown,
    (count) => scene.value?.showPathPlanVehicles(count),
  )

  watch(
    () => editor.vehicleInspection,
    (ids) => {
      if (ids.length) placeSelected(ids, true)
    },
  )
  watch(
    () => editor.vehicleIni,
    (settings) => {
      try {
        setVehicle(settings)
      } catch (cause) {
        setVehicle()
        editor.message = userMessage(cause, '차량 규격을 확인하세요.')
      }
    },
    { immediate: true },
  )
  onBeforeUnmount(() => clearInterval(timer))

  return {
    vehicleDegrees,
    vehicleConfig,
    vehicleCount,
    vehicleName,
    placeVehicle,
    placeSelected,
    loadVehicleConfig,
    clearVehicles,
  }
}
