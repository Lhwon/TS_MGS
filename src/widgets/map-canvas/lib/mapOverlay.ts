/**
 * 파일명: mapOverlay.ts
 * 설명: 지도 눈금과 선택 강조 및 텍스트 투영
 * 작성자: 이희원
 * 작성일자: 2026-12-12
 */
import * as THREE from 'three'
import {
  paintMapLabel,
  MIN_MAP_LABEL_PIXELS,
  type createMapLabels,
} from '@/entities/map/lib/createMapLabels.ts'
import { viewStep, type mgsTheme, type Layers } from '@/entities/map/model/view.ts'
import type { MapCurve } from '@/entities/map/model/curve.ts'
import type { MapPoint } from '@/entities/map/model/interaction.ts'
import type { MapDocument, MapNode, MapEdge } from '@/entities/map/model/map.ts'
import { toScreen } from './coordinates.ts'

// 십자선 표시 여부와 독립적인 다음 노드의 작도 치수
export interface PlacementMeasurement {
  start: MapPoint
  point: MapPoint
  heading: number
  turn: number
  degree: number
  radius?: number
  distance: number
  units: MapDocument['units']
}

/**
 * 지도 편집 화면에만 표시할 거리, 회전각, 끝점 좌표 레이블 관리
 * @param host 지도 포인터와 같은 화면 영역
 * @param camera 지도 회전과 배율이 반영된 카메라
 * @returns 치수 레이블의 갱신 및 해제 함수
 */
export const createPlacementReadout = (host: HTMLElement, camera: THREE.OrthographicCamera) => {
  const root = document.createElement('div')
  root.className = 'map-placement-readout'
  root.hidden = true

  /** 포인터 이동 시 재사용할 치수 레이블 생성 */
  const label = (name: string) => {
    const span = document.createElement('span')
    span.className = `placement-${name}`
    root.append(span)
    return span
  }

  const distance = label('distance')
  const angle = label('angle')
  const position = label('point')
  const projected = new THREE.Vector3()
  const integer = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 })
  host.append(root)

  /**
   * 텍스트 변경이 없을 때 DOM 교체를 생략하고 화면 좌표만 갱신
   * @param element 표시할 레이블
   * @param text 작도 치수 문자열
   * @param x 가로 중심 좌표
   * @param y 레이블 상단 좌표
   */
  const place = (element: HTMLElement, text: string, x: number, y: number) => {
    if (element.textContent !== text) element.textContent = text
    element.style.setProperty('--anchor-x', `${Math.round(x)}px`)
    element.style.top = `${Math.round(y)}px`
  }

  /**
   * 지도 기준의 각도를 보존하고 시작점과 끝점만 화면 좌표로 투영
   * @param data 현재 작도 치수 또는 표시 해제
   * @param width 캔버스의 논리 폭
   * @param height 캔버스의 논리 높이
   */
  const update = (data: PlacementMeasurement | undefined, width: number, height: number) => {
    if (!data) {
      if (!root.hidden) root.hidden = true
      return
    }

    const { start, point, heading, turn, degree, radius, units } = data
    const from = toScreen(projected.set(start.x, start.y, 0).project(camera), width, height)
    const to = toScreen(projected.set(point.x, point.y, 0).project(camera), width, height)
    const direction = `${degree.toFixed(1)}°`
    const rotation = `${heading.toFixed(1)}° ${turn < 0 ? '-' : '+'} ${Math.abs(turn).toFixed(1)}° → ${direction}`
    const length = `${radius ? 'R ' : ''}${integer.format(radius ?? data.distance)} ${units}`
    const coordinates = `(${integer.format(point.x)}, ${integer.format(point.y)}) ${direction}`

    // 짧은 구간과 화면 가장자리에서 수치가 겹치지 않도록 가까운 행을 분리
    const row = 26
    const short = Math.hypot(to.x - from.x, to.y - from.y) < 5 * row
    const occupied: number[] = short ? [from.y - row / 2, to.y - row / 2] : []
    /** 눈금과 기존 레이블을 피하는 가장 가까운 행 반환 */
    const line = (preferred: number) => {
      const top = Math.max(22, Math.min(preferred, height - row))
      const free = (y: number) =>
        y >= 22 && y <= height - row && occupied.every((other) => Math.abs(other - y) >= row)
      // 화면 끝에서도 빈 행이 있으면 중심에 가까운 순서로 선택
      for (let offset = 0; offset < height; offset += row) {
        const y = free(top - offset) ? top - offset : top + offset
        if (!free(y)) continue
        occupied.push(y)
        return y
      }
      return top
    }

    root.hidden = false
    root.style.setProperty('--max-x', `${width - 5}px`)
    // 아래쪽 노드 이름과 나침반을 가리지 않도록 위쪽 공간부터 사용
    place(position, coordinates, to.x, line(to.y < 64 ? to.y + 20 : to.y - 40))
    place(distance, length, (from.x + to.x) / 2, line((from.y + to.y) / 2 - 12))
    place(angle, rotation, from.x, line(from.y < 90 ? from.y + 20 : from.y - 44))
  }

  /** 지도 폐기 시 편집용 레이블 제거 */
  const dispose = () => root.remove()
  return { update, dispose }
}

interface OverlayFrame {
  labelCanvas: HTMLCanvasElement
  camera: THREE.OrthographicCamera
  viewportWidth: number
  viewportHeight: number
  viewTurns: number
  mapTheme: ReturnType<typeof mgsTheme>
  visibleLayers: Layers
  mapLabels: ReturnType<typeof createMapLabels>
  selectedNodes: readonly MapNode[]
  reviewNodes: readonly MapNode[]
  boundaryLines: ReadonlyMap<number, number>
  curvePreview?: MapCurve
  edgeOverlay?: { from: MapNode; to: MapNode; direction: MapEdge['direction'] }
  screenToWorld: (x: number, y: number) => THREE.Vector3
  getScale: () => number
}
/**
 * 현재 투영으로 눈금, 직접 선택 경로, 선택 노드와 지도 텍스트 합성
 * @param frame 렌더링 시점의 읽기 전용 표시 데이터
 */
export const paintOverlay = (frame: OverlayFrame) => {
  const {
    labelCanvas,
    camera,
    viewportWidth,
    viewportHeight,
    viewTurns,
    mapTheme,
    visibleLayers,
    mapLabels,
    selectedNodes,
    reviewNodes,
    boundaryLines,
    edgeOverlay,
    screenToWorld,
    getScale,
  } = frame
  const projected = new THREE.Vector3()
  /**
   * 단일 경로의 진행 방향과 양방향 제어 여부를 화면 좌표로 표시
   * @param ctx 화면 크기에 맞춘 라벨 캔버스
   */
  const drawSelectedEdge = (ctx: CanvasRenderingContext2D) => {
    if (!edgeOverlay) return
    const { from, to, direction } = edgeOverlay
    projected.set(from.x, from.y, 0).project(camera)
    const { x, y } = toScreen(projected, viewportWidth, viewportHeight)
    projected.set(to.x, to.y, 0).project(camera)
    const end = toScreen(projected, viewportWidth, viewportHeight)
    const dx = end.x - x
    const dy = end.y - y
    const half = Math.hypot(dx, dy) / 2
    ctx.save()
    ctx.translate(x + dx / 2, y + dy / 2)
    ctx.rotate(Math.atan2(dy, dx))
    ctx.strokeStyle = '#ffcc00'
    ctx.lineWidth = 3
    ctx.beginPath()
    ctx.moveTo(-half, 0)
    ctx.lineTo(half, 0)
    if (half > 12) {
      for (const sign of direction === 1 ? [1, -1] : [1]) {
        ctx.moveTo(-sign * 3, -6)
        ctx.lineTo(sign * 5, 0)
        ctx.lineTo(-sign * 3, 6)
      }
    }
    ctx.stroke()
    ctx.restore()
  }

  /**
   * 현재 화면의 지도 좌표 범위에 맞춰 가로와 세로 눈금을 그리는 축척 표시
   *
   * @param ctx 라벨과 눈금 표시를 위한 캔버스 드로잉 컨텍스트
   */
  const drawRulers = (ctx: CanvasRenderingContext2D) => {
    ctx.save()
    ctx.fillStyle = `#${mapTheme.background.toString(16).padStart(6, '0')}`
    ctx.fillRect(0, 0, viewportWidth, 18)
    ctx.fillRect(0, 0, 20, viewportHeight)
    ctx.font = '9px Pretendard, monospace'
    ctx.strokeStyle = `#${mapTheme.grid.toString(16).padStart(6, '0')}`
    ctx.fillStyle = `#${mapTheme.font.toString(16).padStart(6, '0')}`
    ctx.lineWidth = 1
    /**
     * 표시 범위 안의 유효한 눈금값을 순회하며 화면 위치를 전달하는 눈금 생성
     *
     * @param start 영역 선택 또는 눈금의 시작 위치
     * @param end 영역 선택 또는 눈금의 종료 위치
     * @param pixels 눈금 계산에 사용하는 화면 픽셀 길이
     * @param draw 눈금 위치와 값을 실제 화면에 그리는 콜백
     */
    const ticks = (
      start: number,
      end: number,
      pixels: number,
      draw: (pixel: number, value: number) => void,
    ) => {
      const distance = Math.abs(end - start)
      if (distance < 0.001) return
      const step = viewStep(distance, pixels, 100)
      const min = Math.min(start, end)
      const max = Math.max(start, end)
      for (let value = Math.ceil(min / step) * step; value <= max; value += step)
        draw(((value - start) / (end - start)) * pixels, value)
    }
    const horizontalAxis = viewTurns % 2 ? 'y' : 'x'
    const verticalAxis = viewTurns % 2 ? 'x' : 'y'
    ticks(
      screenToWorld(0, 0)[horizontalAxis],
      screenToWorld(viewportWidth, 0)[horizontalAxis],
      viewportWidth,
      (pixel, value) => {
        if (pixel < 40) return
        ctx.beginPath()
        ctx.moveTo(pixel, 13)
        ctx.lineTo(pixel, 18)
        ctx.stroke()
        ctx.textAlign = 'center'
        ctx.fillText(Math.round(value).toLocaleString('en-US'), pixel, 10)
      },
    )
    ticks(
      screenToWorld(0, 0)[verticalAxis],
      screenToWorld(0, viewportHeight)[verticalAxis],
      viewportHeight,
      (pixel, value) => {
        if (pixel < 35) return
        ctx.beginPath()
        ctx.moveTo(15, pixel)
        ctx.lineTo(20, pixel)
        ctx.stroke()
        ctx.save()
        ctx.translate(9, pixel)
        ctx.rotate(-Math.PI / 2)
        ctx.textAlign = 'center'
        ctx.fillText(Math.round(value).toLocaleString('en-US'), 0, 0)
        ctx.restore()
      },
    )
    ctx.restore()
  }
  const ctx = labelCanvas.getContext('2d')
  if (!ctx) return
  const ratio = labelCanvas.width / viewportWidth
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0)
  ctx.clearRect(0, 0, viewportWidth, viewportHeight)
  if (visibleLayers.rulers) drawRulers(ctx)
  if (visibleLayers.edges) drawSelectedEdge(ctx)
  if (visibleLayers.nodes && selectedNodes.length) {
    ctx.strokeStyle = '#ffcc00'
    ctx.lineWidth = 2
    for (const node of selectedNodes) {
      const p = projected.set(node.x, node.y, 5).project(camera)
      const { x, y } = toScreen(p, viewportWidth, viewportHeight)
      ctx.strokeRect(x - 7, y - 7, 14, 14)
    }
  }
  // 원본의 임시 검사 레이어처럼 라벨 및 선택 사각형과 독립적으로 표시
  if (reviewNodes.length) {
    ctx.save()
    ctx.strokeStyle = boundaryLines.size
      ? '#' + mapTheme.font.toString(16).padStart(6, '0')
      : 'green'
    ctx.fillStyle = ctx.strokeStyle
    ctx.font = 'bold 12px sans-serif'
    ctx.textAlign = 'center'
    ctx.lineWidth = 3
    for (const node of reviewNodes) {
      const point = projected.set(node.x, node.y, 5).project(camera)
      const { x, y } = toScreen(point, viewportWidth, viewportHeight)
      ctx.beginPath()
      ctx.arc(x, y, 7.5, 0, Math.PI * 2)
      ctx.stroke()
      const lines = boundaryLines.get(node.id)
      if (lines !== undefined) ctx.fillText(String(lines), x, y + 20)
    }
    ctx.restore()
  }
  const scale = getScale() / 10
  if (visibleLayers.labels) {
    for (const label of mapLabels) {
      const size = label.size * scale
      if (size < MIN_MAP_LABEL_PIXELS) continue
      const p = projected.set(label.x, label.y, 200).project(camera)
      const { x, y } = toScreen(p, viewportWidth, viewportHeight)
      if (
        p.z < -1 ||
        p.z > 1 ||
        x < -300 ||
        y < -300 ||
        x > viewportWidth + 300 ||
        y > viewportHeight + 300
      )
        continue
      paintMapLabel(ctx, label, x, y, size)
    }
  }

  // 분할각과 무관하게 실제 중심과 회전 방향을 사용하고 모든 배율에서 점선 간격 유지
  const curve = frame.curvePreview
  if (!curve) return
  const start = curve.points[0]
  const end = curve.points.at(-1)
  if (!start || !end) return
  /** 지도 회전과 화면 Y축 반전이 반영된 작도점 위치 반환 */
  const project = ({ x, y }: MapPoint) =>
    toScreen(projected.set(x, y, 0).project(camera), viewportWidth, viewportHeight)
  const centre = project(curve.center)
  const first = project(start)
  const last = project(end)
  const begin = Math.atan2(first.y - centre.y, first.x - centre.x)
  const sweep = THREE.MathUtils.degToRad(curve.angle) * (curve.drivingType === 2 ? -1 : 1)
  const radius = Math.hypot(first.x - centre.x, first.y - centre.y)

  ctx.save()
  ctx.beginPath()
  ctx.arc(centre.x, centre.y, radius, begin, begin + sweep, sweep < 0)
  const dash = Math.min(8, Math.max(2, (radius * Math.abs(sweep)) / 10))
  ctx.setLineDash([dash, dash * 0.65])
  ctx.lineWidth = 2.5
  ctx.strokeStyle = '#ff9900'
  ctx.stroke()
  ctx.beginPath()
  ctx.arc(last.x, last.y, 4, 0, Math.PI * 2)
  ctx.fillStyle = ctx.strokeStyle
  ctx.fill()
  ctx.restore()
}
