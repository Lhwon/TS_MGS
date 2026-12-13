/**
 * 파일명: drawingWalls.ts
 * 설명: 도면 외곽의 축척과 개방 구간 확인 및 건물 편집 연결
 * 작성자: 이희원
 * 작성일자: 2026-12-13
 */

import { nextTick } from 'vue'
import { mapGeometryKey } from '@bem/map3d'
import { executeAppCommand, getAppCommandContracts } from '@/shared/lib/input/commands.ts'
import { useEditor } from '@/features/map-editor/model/editor.ts'
import { useFacilityEditor } from '@/features/facility-editor/model/studio.ts'
import { placeDrawingWalls } from '@/features/facility-editor/model/buildingEditing.ts'
import { extractDrawingWalls } from '@/features/drawing-import/model/drawing.ts'
import type { DrawingAttachment } from '@/features/drawing-import/model/types.ts'
import { projectWalls, type WallTrace } from '@/features/drawing-import/model/wallTrace.ts'
import {
  type AgentField,
  type AgentQuestion,
  type AgentAnswer,
} from '@/features/ai-assistant/model/questions.ts'

/** 원본 좌표에 후보와 단절 번호를 표시한 확인용 이미지 반환 */
const preview = (drawing: DrawingAttachment, trace: WallTrace) => {
  const { analysisWidth: w, analysisHeight: h } = drawing
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d')
  if (!ctx) throw Error('도면 미리보기를 준비할 수 없습니다.')
  const image = ctx.createImageData(w, h)
  image.data.set(drawing.pixels)
  ctx.putImageData(image, 0, 0)
  ctx.translate(w / 2, h / 2)
  ctx.rotate(trace.angle)
  ctx.translate(-w / 2, -h / 2)
  const unit = Math.max(1, Math.max(w, h) / 700)
  ctx.lineWidth = unit * 2
  ctx.strokeStyle = '#008445'
  for (const { start, end } of trace.walls) {
    ctx.beginPath()
    ctx.moveTo(start.x, start.y)
    ctx.lineTo(end.x, end.y)
    ctx.stroke()
  }
  ctx.strokeStyle = '#bd2437'
  ctx.fillStyle = '#bd2437'
  ctx.font = 'bold ' + Math.round(9 * unit) + 'px sans-serif'
  ctx.textAlign = 'center'
  trace.gaps.forEach(({ start, end }, i) => {
    ctx.beginPath()
    ctx.moveTo(start.x, start.y)
    ctx.lineTo(end.x, end.y)
    ctx.stroke()
    const x =
      (start.x + end.x) / 2 + (start.x === end.x ? (start.x === trace.left ? 10 : -10) : 0) * unit
    const y =
      (start.y + end.y) / 2 + (start.y === end.y ? (start.y === trace.top ? 12 : -6) : 3) * unit
    ctx.save()
    ctx.strokeStyle = 'white'
    ctx.strokeText(String(i + 1), x, y)
    ctx.fillText(String(i + 1), x, y)
    ctx.restore()
  })
  return canvas.toDataURL('image/jpeg', 0.88)
}

/** 사용자 요청 또는 현재 지도에서 확인한 수치만 기본값으로 사용 */
const dimension = (id: string, label: string, value: unknown, min = 1): AgentField => ({
  required: true,
  options: [],
  units: [],
  id,
  label,
  type: 'number',
  unit: 'mm',
  min,
  max: 100000000,
  defaultValue:
    typeof value === 'number' && Number.isFinite(value) && value >= min && value <= 100000000
      ? value
      : undefined,
})

/**
 * 외곽 중심선의 기준점과 벽 치수를 확인한 후 현재 지도에 일괄 배치
 * @param drawing 선택된 도면
 * @param args 작업 계획에서 확인한 치수 제안
 * @param task 현재 대화의 질문 및 중단 제어
 * @returns 실제 배치한 벽체와 개방 구간 요약
 */
export const createWallDraft = async (
  drawing: DrawingAttachment,
  args: Record<string, unknown>,
  task: {
    ask: (question: AgentQuestion, signal: AbortSignal) => Promise<AgentAnswer>
    signal: AbortSignal
    current: () => boolean
    internal: (value: boolean) => void
  },
) => {
  const editor = useEditor()
  const studio = useFacilityEditor()
  const map = editor.document
  const scene = studio.document
  const valid = editor.captureMapContext()
  /** 사용자 확인 도중 변경된 지도와 첨부 및 읽기 전용 상태 재검사 */
  const check = () => {
    task.signal.throwIfAborted()
    editor.requireEditable()
    if (!valid() || !task.current() || studio.document !== scene || studio.busy)
      throw Error('도면 또는 편집 상태가 변경되어 벽체를 추가하지 않았습니다.')
    if (map.units !== 'mm') throw Error('밀리미터 단위 지도에서 벽을 생성할 수 있습니다.')
  }
  check()
  const trace = await extractDrawingWalls(drawing, task.signal)
  check()
  const { left, right, bottom, top, angle } = trace
  const { analysisWidth: w, analysisHeight: h } = drawing
  const ref = map.drawing?.id === drawing.id ? map.drawing : undefined
  const frame = ref?.frame
  const scale = ref?.scaleMmPerPixel
  const rotation = ((frame?.rotation ?? 0) * Math.PI) / 180
  const x =
    (((left - w / 2) * Math.cos(angle) - (bottom - h / 2) * Math.sin(angle) + w / 2) *
      drawing.width) /
    w
  const y =
    ((h / 2 - (left - w / 2) * Math.sin(angle) - (bottom - h / 2) * Math.cos(angle)) *
      drawing.height) /
    h
  const width = scale ? Math.round(((right - left) * drawing.width * scale) / w) : undefined
  const originX = scale
    ? Math.round((frame?.x ?? 0) + (x * Math.cos(rotation) - y * Math.sin(rotation)) * scale)
    : 0
  const originY = scale
    ? Math.round((frame?.y ?? 0) + (x * Math.sin(rotation) + y * Math.cos(rotation)) * scale)
    : 0
  const options = trace.gaps.map(({ start, end }, i) => ({
    id: String(i + 1),
    label: `${i + 1} · ${start.x === end.x ? (start.x === left ? '좌측' : '우측') : start.y === top ? '상단' : '하단'}`,
  }))
  const question: AgentQuestion = {
    id: crypto.randomUUID(),
    choices: [],
    preview: preview(drawing, trace),
    question: '녹색 외곽과 벽 치수(mm)를 확인해 주세요.',
    reason:
      `외곽 중심선의 좌하단이 기준점입니다. 세로를 비우면 가로의 ${(((bottom - top) * 100) / (right - left)).toFixed(1)}%로 추정합니다. 선 폭 ${trace.lineWidth}px은 실제 두께와 다를 수 있습니다.` +
      (options.length
        ? ` 빨간 단절 후보 ${options.length}곳 중 선택한 번호만 벽 전체 높이로 비웁니다.`
        : ''),
    fields: [
      dimension('widthMm', '외곽 가로', args.widthMm ?? width, 10),
      {
        ...dimension('depthMm', '외곽 세로', args.depthMm, 10),
        required: false,
        placeholder: '자동 추정',
      },
      dimension('heightMm', '벽 높이', args.heightMm),
      dimension('thicknessMm', '벽 두께', args.thicknessMm),
      dimension('originX', '기준 X', originX, -100000000),
      dimension('originY', '기준 Y', originY, -100000000),
    ],
    allowSkip: true,
    skipLabel: '취소',
    submitLabel: '벽체 적용',
  }
  if (options.length)
    question.fields.push({
      id: 'openings',
      type: 'multiselect',
      label: '비울 구간',
      required: false,
      options,
      units: [],
    })
  const answer = await task.ask(question, task.signal)
  if (answer.status === 'skipped')
    return { status: 'cancelled', message: '벽체 배치를 취소했습니다.' }
  check()
  const { widthMm, heightMm, thicknessMm, originX: ox, originY: oy, openings } = answer.values
  if (
    typeof widthMm !== 'number' ||
    typeof heightMm !== 'number' ||
    typeof thicknessMm !== 'number' ||
    typeof ox !== 'number' ||
    typeof oy !== 'number'
  )
    throw Error('확인 카드의 수치가 필요합니다. 벽체를 추가하지 않았습니다.')
  const gaps = Array.isArray(openings) ? openings : []
  const depth = typeof answer.values.depthMm === 'number' ? answer.values.depthMm : undefined
  const span = depth ?? Math.round((widthMm * (bottom - top)) / (right - left))
  const segments = projectWalls(
    trace,
    widthMm,
    { x: ox, y: oy },
    gaps,
    depth,
    scale ? rotation - angle : 0,
  )
  if (thicknessMm >= Math.min(widthMm, span)) throw Error('벽 두께가 외곽 크기보다 작아야 합니다.')
  if (!getAppCommandContracts().some((c) => c.id === 'scene.building-view')) {
    await executeAppCommand('workspace.mode', { mode: 'facility' })
    // 비동기 Studio가 명령을 등록할 때까지 대기하며 취소와 문서 교체 감시
    const deadline = performance.now() + 5000
    while (!getAppCommandContracts().some((command) => command.id === 'scene.building-view')) {
      check()
      if (performance.now() > deadline)
        throw Error('3D 편집 화면을 준비하지 못했습니다. 다시 시도해 주세요.')
      await new Promise<void>((resolve) => {
        setTimeout(resolve, 40)
      })
    }
    check()
  }
  await executeAppCommand('scene.building-view', { view: 'structure' })
  await nextTick()
  check()
  if (!getAppCommandContracts().some((c) => c.id === 'scene.wall-create' && c.available))
    throw Error('건물 잠금과 편집 가능 여부를 확인하세요.')
  let placed
  task.internal(true)
  try {
    placed = placeDrawingWalls(
      studio,
      segments,
      { height: heightMm, thickness: thicknessMm },
      { name: editor.sourceName, geometryKey: mapGeometryKey(map.nodes) },
    )
    studio.selectedIds = placed.map((item) => item.id)
  } finally {
    task.internal(false)
  }
  // 카메라 조작 실패가 이미 완료한 데이터 변경을 실패로 바꾸지 않도록 별도 안내
  const focused = nextTick()
    .then(async () => {
      if (task.signal.aborted || !task.current()) return false
      await executeAppCommand('scene.focus-selection')
      return true
    })
    .catch(() => false)
  const view = (await focused) ? '' : ' 선택 객체 보기로 전체 벽을 확인하세요.'
  return {
    status: 'completed',
    message: `외벽 ${placed.length}개를 배치했습니다. 가로 ${widthMm} mm, ${depth ? '' : '추정 '}세로 ${span} mm, 높이 ${heightMm} mm, 두께 ${thicknessMm} mm입니다. ${gaps.length}개 구간을 비웠습니다. 한 번에 실행 취소할 수 있습니다.${view}`,
  }
}
