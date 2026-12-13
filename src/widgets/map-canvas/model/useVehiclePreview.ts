/**
 * 파일명: useVehiclePreview.ts
 * 설명: 경로 방향에 맞춘 임시 차량 외곽과 치수 파일 처리
 * 작성자: 이희원
 * 작성일자: 2026-12-12
 */
import { userMessage } from '@/shared/lib/feedback.ts'
import { computed, onBeforeUnmount, ref, watch, type Ref } from 'vue'
import { planningEdges } from '@/entities/map/model/legacyWriter.ts'
import type { MapNode } from '@/entities/map/index.ts'
import type { Scene } from './useMapViewport.ts'
import type { MapPicking } from './useMapPicking.ts'
import type { useEditor } from '@/features/map-editor/model/editor.ts'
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
  const vehicleDimensions = ref(DEFAULT_AES_VEHICLE)
  const vehicleCount = ref(0)
  const links = computed(() => planningEdges(editor.visibleDocument))
  let timer: ReturnType<typeof setInterval> | undefined

  /** 저장 경로와 같은 방향으로 제어값을 선택하고 수동 각도의 역주행 보정 예외 적용 */
  const placements = (node: MapNode, inspection: boolean) => {
    const result: { node: MapNode; heading: number }[] = []
    for (const { target, edge, reverse } of links.value.get(node.id) ?? []) {
      const next = nodesById.value.get(target)
      if (!next) continue
      const control = edge.controls?.[reverse ? 'backward' : 'forward']
      const degree = control?.vehicleDegree
      const angle =
        degree !== undefined && degree >= 0
          ? degree / 1000
          : (Math.atan2(next.y - node.y, next.x - node.x) * 180) / Math.PI
      const flip = control?.reverse === 1 && !(inspection && control.manualDegree === 1)
      const heading = (angle + (flip ? 180 : 360)) % 360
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
        vehicleDimensions.value = settings ? readAesVehicle(settings) : DEFAULT_AES_VEHICLE
      } catch (cause) {
        vehicleDimensions.value = DEFAULT_AES_VEHICLE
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
    placeVehicle,
    placeSelected,
    loadVehicleConfig,
    clearVehicles,
  }
}
