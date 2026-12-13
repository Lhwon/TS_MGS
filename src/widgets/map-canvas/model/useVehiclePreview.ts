/**
 * 파일명: useVehiclePreview.ts
 * 설명: 경로 방향에 맞춘 임시 차량 외곽과 치수 파일 처리
 * 작성자: 이희원
 * 작성일자: 2026-12-12
 */
import { userMessage } from '@/shared/lib/feedback.ts'
import { ref, type Ref } from 'vue'
import type { Scene } from './useMapViewport.ts'
import type { MapPicking } from './useMapPicking.ts'
import type { useEditor } from '@/features/map-editor/model/editor.ts'
import { DEFAULT_AES_VEHICLE, readAesVehicle } from '@/features/map-editor/model/aes.ts'

/** 저장 문서와 분리한 미리보기 목록 및 차량 규격 관리 */
export const useVehiclePreview = (
  editor: ReturnType<typeof useEditor>,
  scene: Ref<Scene | undefined>,
  { nodesById, routes }: MapPicking,
  closeMenu: () => void,
) => {
  const vehicleDegrees = Array.from({ length: 8 }, (_, index) => index * 45)
  const vehicleConfig = ref<HTMLInputElement>()
  const vehicleDimensions = ref(DEFAULT_AES_VEHICLE)
  const vehicleCount = ref(0)
  /** 노드의 출발 경로별 차량 각도 또는 지정 각도로 차량 외곽을 배치 */
  const placeVehicle = (nodeId: number | null, degree?: number) => {
    if (nodeId === null) return
    const node = nodesById.value.get(nodeId)
    if (!node || editor.document.units !== 'mm') return
    const route = routes.value.find(
      ({ edge, from, to }) => from.id === nodeId || (to.id === nodeId && edge.direction === 1),
    )
    let heading = degree
    if (heading === undefined) {
      if (!route) {
        editor.message = '차량 방향을 결정할 출발 경로가 없습니다. 각도를 지정하세요.'
        return
      }
      const forward = route.from.id === nodeId
      const destination = forward ? route.to : route.from
      const control = forward ? route.edge.controls?.forward : route.edge.controls?.backward
      heading =
        control?.vehicleDegree !== undefined && control.vehicleDegree >= 0
          ? control.vehicleDegree / 1000 - (control.reverse === 1 ? 180 : 0)
          : (Math.atan2(destination.y - node.y, destination.x - node.x) * 180) / Math.PI
    }
    scene.value?.addVehiclePreview(node.x, node.y, heading, vehicleDimensions.value)
    vehicleCount.value++
    closeMenu()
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
      vehicleDimensions.value = readAesVehicle(text)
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
    vehicleCount.value = 0
    scene.value?.clearVehiclePreviews()
    closeMenu()
  }

  return {
    vehicleDegrees,
    vehicleConfig,
    vehicleCount,
    placeVehicle,
    loadVehicleConfig,
    clearVehicles,
  }
}
