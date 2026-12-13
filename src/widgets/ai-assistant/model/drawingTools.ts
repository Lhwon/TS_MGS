/**
 * 파일명: drawingTools.ts
 * 설명: 에이전트가 선택한 도면 편집을 기존 지도 기능으로 실행하는 도구
 * 작성자: 이희원
 * 작성일자: 2026-11-16
 */
import type { Ref } from 'vue'
import { useEditor } from '@/features/map-editor/model/editor.ts'
import { useFacilityEditor } from '@/features/facility-editor/model/studio.ts'
import {
  assistantContext,
  validateProposal,
  inspectMap,
} from '@/features/ai-assistant/model/proposal.ts'
import { analyzeDrawing } from '@/features/ai-assistant/model/transport.ts'
import type { DrawingRequest } from '@/features/ai-assistant/model/turnRouting.ts'
import {
  addTerminalPorts,
  scaleDrawingMap,
  extractDrawingGraph,
  buildDrawingMap,
  calibrateDrawingMap,
  mergeDrawingRegion,
  inDrawingRegion,
} from '@/features/drawing-import/model/drawing.ts'
import { alignDrawingToLayout } from '@/features/drawing-import/model/layout.ts'
import {
  recognizeDrawing,
  visionDrawingGraph,
} from '@/features/drawing-import/model/recognition.ts'
import {
  applyDrawingObjects,
  drawingObjectBounds,
  drawingObjectPixelBox,
  patchDrawingObjects,
  roundDrawingPaths,
  validateDrawingMap,
  type DrawingFinding,
} from '@/features/drawing-import/model/enrichment.ts'
import { planDrawingRoute } from '@/features/drawing-import/model/routePlan.ts'
import { type DrawingAttachment } from '@/features/drawing-import/model/types.ts'
import type { DrawingObject } from '@/entities/map/model/map.ts'
/** 기능의 실제 수행 결과를 다음 추론으로 반환하는 도면 편집 */
export const executeDrawingTool = async (
  name: string,
  args: Record<string, unknown>,
  request: AbortController,
  drawing: DrawingAttachment | undefined,
  options: {
    model?: string
    trace?: DrawingRequest
    internal: (value: boolean) => void
    generated: () => void
    progress: (message: string) => void
    findings: Ref<DrawingFinding[]>
    settings: { tiles: number; radius: number; vehicleWidth: number; clearance: number }
  },
) => {
  const editor = useEditor()
  const facility = useFacilityEditor()
  const map = editor.document
  const scene = facility.document
  const isCurrent = editor.captureMapContext()
  /** 선택 모델로만 원본 도면 해석 */
  const inspect: typeof analyzeDrawing = (image, signal, task) =>
    analyzeDrawing(image, signal, task, options.model)
  if (name === 'plan_drawing_route') {
    if (!drawing) throw new Error('맵을 설계할 도면을 첨부하세요.')
    const { map: draft, rounded, dimensionAxes } = planDrawingRoute(drawing, args)
    if (request.signal.aborted || !isCurrent())
      throw new Error('지도 변경으로 작업을 중단했습니다.')
    options.internal(true)
    try {
      editor.importGeneratedMap(draft)
    } finally {
      options.internal(false)
    }
    options.findings.value = []
    options.generated()
    return {
      applied: true,
      saved: false,
      nodes: draft.nodes.length,
      ports: draft.ports.length,
      rounded,
      units: draft.units,
      dimensionAxes,
      message: '지도에 초안을 반영했습니다. 파일 저장은 Map Save에서 실행하세요.',
    }
  }
  const context = assistantContext(
    map,
    scene,
    editor.selectedNodeIds,
    editor.selectedPortId,
    facility.selectedAssetId,
  )
  if (Array.isArray(args.nodeIds))
    context.nodes = map.nodes
      .filter((node) => args.nodeIds && (args.nodeIds as number[]).includes(node.id))
      .map(({ id, x, y, name }) => ({ id, x, y, name }))
  const mapContext = context
  const plan = validateProposal(
    {
      action: name,
      message: '작업 수행',
      nodeIds: [],
      portIds: [],
      dx: 0,
      dy: 0,
      rotation: 0,
      assetId: '',
      ...args,
    },
    context,
  )
  const drawingSettings = { value: options.settings }
  let lastMessage = ''
  const replyId = ''
  /** 수행 상태와 실제 결과를 기록하는 도구 관찰 */
  const updateMessage = (_id: string, message: string, _state?: string) => {
    lastMessage = message
    options.progress(message)
  }
  if (plan.action === 'generate_drawing_map') {
    if (!drawing) throw new Error('맵을 생성할 도면 이미지를 첨부하세요.')
    const color = plan.drawingColor
    if (!color || (color !== 'vision' && !drawing.colors[color]))
      throw new Error('선택한 경로 색상을 도면에서 찾을 수 없습니다.')

    // 단일 축척으로 두 치수를 동시에 만족하는지 편집 전에 검증
    const trace = options.trace
    const sameDrawing = map.drawing?.id === drawing.id
    let scale = sameDrawing ? (map.drawing?.scaleMmPerPixel ?? null) : null
    if (trace?.widthMm !== undefined && trace.heightMm !== undefined) {
      scale = trace.widthMm / drawing.width
      if (!Number.isFinite(scale) || scale <= 0 || scale > 100000 || trace.heightMm <= 0)
        throw new Error('도면 가로와 세로 치수를 확인해 주세요.')
      if (Math.abs(drawing.height * scale - trace.heightMm) > 0.5)
        throw new Error(
          `원본 도면(${drawing.width} × ${drawing.height} px)과 입력 치수의 비율이 다릅니다. 가로 기준 세로는 ${Math.round(drawing.height * scale).toLocaleString('ko-KR')} mm입니다. 도면 전체 치수를 확인해 주세요.`,
        )
    }

    /** 편집기에 실제 반영한 도면의 검증 결과와 객체 수 반환 */
    const finish = (details = '') => {
      options.generated()
      const current = editor.document
      options.findings.value = validateDrawingMap(
        current,
        drawing,
        drawingSettings.value.vehicleWidth,
        drawingSettings.value.clearance,
      )

      const factor = current.drawing?.scaleMmPerPixel
      const size = factor
        ? `도면 전체 ${Math.round(drawing.width * factor).toLocaleString('ko-KR')} × ${Math.round(drawing.height * factor).toLocaleString('ko-KR')} mm`
        : '실제 비율 미확정 초안'
      const ports = !trace?.ports
        ? ''
        : current.ports.length
          ? '\n경로 끝점에 임시 포트를 연결했습니다. 실제 입출고 위치를 확인해 주세요.'
          : '\n연결 경로가 하나인 끝점이 없어 포트를 만들지 못했습니다. 연결할 노드를 지정해 주세요.'
      const result = `도면 경로 생성 완료 · 노드 ${current.nodes.length}개 · 경로 ${current.edges.length}개 · 포트 ${current.ports.length}개 · ${size}${details}${ports}`
      updateMessage(replyId, result, 'applied')
      editor.message = `도면 맵 생성 완료 · 노드 ${current.nodes.length}개 · ${current.units} 좌표`
      return {
        message: lastMessage,
        saved: false,
        routeColor: current.drawing?.routeColor,
        units: current.units,
        findingCount: options.findings.value.length,
        findings: options.findings.value.slice(0, 5),
      }
    }

    // 같은 대화에서 방금 만든 초안은 중심선을 다시 추출하지 않고 변경분만 단일 이력으로 반영
    if (trace && sameDrawing) {
      if (map.drawing?.routeColor !== color)
        throw new Error('기존 초안과 선택한 경로 색상이 달라 변경하지 않았습니다.')
      const newScale = scale !== map.drawing?.scaleMmPerPixel ? scale : null
      const addPorts = trace.ports && !map.ports.length
      if (newScale === null && !addPorts)
        return {
          status: 'noop',
          message: `기존 도면 유지 · 노드 ${map.nodes.length}개 · 경로 ${map.edges.length}개 · 포트 ${map.ports.length}개`,
        }
      const updated = newScale === null ? structuredClone(map) : scaleDrawingMap(map, newScale)
      if (addPorts) addTerminalPorts(updated)
      request.signal.throwIfAborted()
      if (newScale !== null || updated.ports.length !== map.ports.length) {
        options.internal(true)
        try {
          editor.applyComputedMap(updated)
        } finally {
          options.internal(false)
        }
      }
      return finish()
    }

    let detected = drawing.detections ?? []

    const warnings: string[] = []

    if (args.includeObjects === true || color === 'vision') {
      try {
        const result = await recognizeDrawing(
          drawing,
          inspect,
          request.signal,
          (message) => {
            updateMessage(replyId, message, 'loading')
          },
          drawingSettings.value.tiles,
        )

        detected = result.objects

        warnings.push(...result.warnings)
      } catch (cause) {
        if (request.signal.aborted) throw new Error('작업 취소')
        warnings.push(`설비 인식 실패 · ${cause instanceof Error ? cause.message : String(cause)}`)
      }
    }

    updateMessage(replyId, '도면의 통로 중심선과 교차점을 구성하고 있습니다.', 'loading')

    const graph =
      color === 'vision'
        ? visionDrawingGraph(drawing)
        : await extractDrawingGraph(drawing, color, request.signal, (message) => {
            updateMessage(replyId, message, 'loading')
          })

    if (request.signal.aborted || !isCurrent())
      throw new Error('지도 변경으로 작업을 중단했습니다.')
    if (!graph.edges.length) throw new Error('도면에서 연결된 주행선을 찾지 못했습니다.')

    let generated = buildDrawingMap(drawing, graph, scale)
    if (map.layout?.id === drawing.id) generated = alignDrawingToLayout(generated, map.layout)
    generated.drawing!.routeColor = color
    if (trace?.ports) addTerminalPorts(generated)

    if (args.includeObjects === true && detected.length && (!plan.region || plan.region === 'all'))
      generated = applyDrawingObjects(generated, detected)

    let rounded = 0

    if (args.curves === true && (!plan.region || plan.region === 'all')) {
      const result = roundDrawingPaths(
        generated,
        plan.curveRadiusMm || drawingSettings.value.radius,
      )
      generated = result.map
      rounded = result.rounded
    }

    generated.drawing!.analysisWarnings = warnings.map((item) => item.slice(0, 300))
    generated.drawing!.vehicleWidthMm = drawingSettings.value.vehicleWidth
    generated.drawing!.clearanceMm = drawingSettings.value.clearance

    const region = plan.region ?? 'all'
    options.internal(true)

    try {
      if (region === 'all') {
        editor.importGeneratedMap(generated)
      } else {
        let merged = mergeDrawingRegion(
          map,
          generated,
          region,
          region === 'selection' ? mapContext.selectedNodeIds : undefined,
        )

        const selectedNodes = map.nodes.filter((node) =>
          mapContext.selectedNodeIds.includes(node.id),
        )
        const left = Math.min(...selectedNodes.map((node) => node.x))
        const right = Math.max(...selectedNodes.map((node) => node.x))
        const bottom = Math.min(...selectedNodes.map((node) => node.y))
        const top = Math.max(...selectedNodes.map((node) => node.y))
        /** 선택 경계와 명명한 구역을 일치시키는 인식 객체 병합 범위 */
        const inside = (object: DrawingObject) => {
          const point = drawingObjectBounds(map, object)
          return region === 'selection'
            ? point.x >= left && point.x <= right && point.y >= bottom && point.y <= top
            : inDrawingRegion(map, region, point)
        }
        const combined = new Map(
          (map.drawing?.objects ?? [])
            .filter((object) => !inside(object))
            .map((object) => [object.id, object]),
        )
        for (const object of detected.filter(inside)) combined.set(object.id, object)
        merged = applyDrawingObjects(merged, [...combined.values()])
        editor.applyComputedMap(merged)
      }
    } finally {
      options.internal(false)
    }

    return finish(
      ` · 인식 ${detected.length}개 · 곡선 ${rounded}곳${warnings.length ? '\n' + warnings.join('\n') : ''}`,
    )
  }

  if (
    [
      'recognize_drawing',
      'round_drawing_paths',
      'validate_drawing',
      'edit_drawing_objects',
    ].includes(plan.action)
  ) {
    if (!map.drawing) throw new Error('도면 맵을 먼저 생성하세요.')

    if (editor.readOnly && plan.action !== 'validate_drawing')
      throw new Error('읽기 전용 맵은 수정할 수 없습니다.')

    let next = map
    let report = ''

    if (plan.action === 'recognize_drawing') {
      if (!drawing) throw new Error('분석할 도면을 첨부하세요.')

      drawing.objectsAnalyzed = false
      drawing.tileResults = undefined
      drawing.detections = structuredClone(map.drawing.objects ?? [])

      const result = await recognizeDrawing(
        drawing,
        inspect,
        request.signal,
        (message) => {
          updateMessage(replyId, message, 'loading')
        },
        drawingSettings.value.tiles,
      )

      next = applyDrawingObjects(map, result.objects)
      report = `설비·포트·문자 ${result.objects.length}개 인식 완료${result.warnings.length ? '\n' + result.warnings.join('\n') : ''}`
    } else if (plan.action === 'round_drawing_paths') {
      const result = roundDrawingPaths(map, plan.curveRadiusMm || drawingSettings.value.radius)

      next = result.map
      report = `모서리 ${result.rounded}개를 접선 곡선으로 변경했습니다. 공간이 부족한 반경은 구간 길이에 맞춰 줄였습니다.`
    } else if (plan.action === 'edit_drawing_objects') {
      next = patchDrawingObjects(map, plan.objectIds ?? [], (object, sourceDrawing) => {
        if (plan.operation === 'move' || plan.operation === 'resize') {
          const bounds = drawingObjectBounds(map, object)
          return drawingObjectPixelBox(sourceDrawing, {
            x: bounds.x + (plan.operation === 'move' ? plan.dx : 0),
            y: bounds.y + (plan.operation === 'move' ? plan.dy : 0),
            width: plan.operation === 'resize' ? plan.width || bounds.width : bounds.width,
            height: plan.operation === 'resize' ? plan.height || bounds.height : bounds.height,
          })
        }
        if (plan.operation === 'rename') return { label: plan.label! }
        if (plan.operation === 'rotate') return { rotation: plan.rotation }
        if (plan.operation === 'classify') return { kind: plan.objectKind as DrawingObject['kind'] }
        if (plan.operation === 'height') return { heightMm: plan.heightMm }
        return { status: plan.operation === 'accept' ? 'accepted' : 'rejected' }
      })
      if (drawing) drawing.detections = structuredClone(next.drawing!.objects ?? [])
      report = `${plan.objectIds?.join(', ')} 객체 수정 완료`
    }

    if (request.signal.aborted || !isCurrent())
      throw new Error('지도 변경으로 작업을 중단했습니다.')

    if (next !== map) {
      options.internal(true)
      try {
        editor.applyComputedMap(next)
      } finally {
        options.internal(false)
      }
    }
    const width = plan.vehicleWidthMm || drawingSettings.value.vehicleWidth
    const clearance = plan.clearanceMm || drawingSettings.value.clearance
    options.findings.value = validateDrawingMap(editor.document, drawing, width, clearance)
    if (plan.action === 'validate_drawing')
      report = `차량 폭 ${width}mm · 한쪽 여유 ${clearance}mm 기준 검토 ${options.findings.value.length}건\n${
        options.findings.value
          .slice(0, 30)
          .map((item) => `${item.target} · ${item.message}`)
          .join('\n') || '검사 범위에서 검토 항목이 없습니다.'
      }\n전체 결과는 도면 분석 패널에서 확인하세요.`
    updateMessage(replyId, report, 'applied')
    return { message: lastMessage }
  }
  if (plan.action === 'calibrate_drawing') {
    const calibrated = calibrateDrawingMap(map, plan.nodeIds, plan.referenceDistanceMm!)
    options.internal(true)
    try {
      editor.applyComputedMap(calibrated)
    } finally {
      options.internal(false)
    }
    options.generated()
    updateMessage(replyId, '기준 거리를 반영해 도면 맵과 배경을 mm 좌표로 보정했습니다.', 'applied')
    return { message: lastMessage }
  }
  if (plan.action === 'set_path_direction') {
    const selection = new Set(plan.nodeIds.length ? plan.nodeIds : mapContext.selectedNodeIds)
    const region = plan.region ?? 'all'
    if (region === 'selection' && !selection.size)
      throw new Error('방향을 변경할 노드를 선택하세요.')
    const nodes = new Map(map.nodes.map((node) => [node.id, node]))
    const targets = new Set(
      map.edges
        .filter((edge) =>
          region === 'selection'
            ? selection.has(edge.from) && selection.has(edge.to)
            : inDrawingRegion(map, region, {
                x: (nodes.get(edge.from)!.x + nodes.get(edge.to)!.x) / 2,
                y: (nodes.get(edge.from)!.y + nodes.get(edge.to)!.y) / 2,
              }),
        )
        .map((edge) => edge.id),
    )
    if (!targets.size) throw new Error('해당 구역에 변경할 경로가 없습니다.')
    options.internal(true)
    try {
      editor.setPathDirections(targets, plan.direction!)
    } finally {
      options.internal(false)
    }
    updateMessage(
      replyId,
      `${targets.size}개 경로를 ${plan.direction === 1 ? '양방향' : '기존 연결 방향의 단방향'}으로 변경했습니다.`,
      'applied',
    )
    return { message: lastMessage }
  }
  if (plan.action === 'inspect_map') {
    const inspection = inspectMap(map, scene)
    const report =
      `연결 참조 · 미연결 노드 · 동일 좌표 · 3D 포트 참조 점검 결과 ${inspection.count}건\n` +
      (inspection.findings.join('\n') || '해당 검사 항목에서 확인할 사항이 없습니다.') +
      (inspection.count > 30 ? '\n처음 30건까지 표시합니다.' : '')
    updateMessage(replyId, report)
    return { message: lastMessage }
  }

  throw new Error(`지원하지 않는 도면 도구 ${name}`)
}
