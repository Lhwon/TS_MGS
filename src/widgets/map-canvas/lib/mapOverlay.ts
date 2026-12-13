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
import type { MapNode, MapEdge } from '@/entities/map/model/map.ts'
import { toScreen } from './coordinates.ts'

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
  if (!visibleLayers.labels) return
  const scale = getScale() / 10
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
