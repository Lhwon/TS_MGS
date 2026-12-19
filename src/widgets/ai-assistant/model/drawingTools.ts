/**
 * 파일명: drawingTools.ts
 * 설명: 에이전트가 선택한 도면 편집을 기존 지도 기능으로 실행하는 도구
 * 작성자: 이희원
 * 작성일자: 2026-11-16
 */
import { commandRejected } from '@/shared/lib/input/commands.ts'
import { policyFor, toolInputError } from '@/shared/lib/agent/toolContracts.ts'
import type { Ref } from 'vue'
import { useEditor } from '@/features/map-editor/model/editor.ts'
import type { AssistantThink } from '@/shared/desktop/assistant.d.ts'
import { useFacilityEditor } from '@/features/facility-editor/model/studio.ts'
import {
  assistantContext,
  readDrawingOptions,
  validateProposal,
  inspectMap,
} from '@/features/ai-assistant/model/proposal.ts'
import { analyzeDrawing } from '@/features/ai-assistant/model/transport.ts'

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

type Options = {
  model?: string
  drawingRequest?: string
  think?: AssistantThink
  reuseTrace?: boolean
  internal: (value: boolean) => void
  generated: () => void
  progress: (message: string) => void
  findings: Ref<DrawingFinding[]>
  settings: { tiles: number; radius: number; vehicleWidth: number; clearance: number }
}

/** 비동기 분석 결과를 적용할 원본 문서와 도면 분석기 고정 */
const captureDrawing = (
  args: Record<string, unknown>,
  request: AbortController,
  drawing: DrawingAttachment | undefined,
  options: Options,
) => {
  const editor = useEditor()
  const facility = useFacilityEditor()
  const map = editor.document
  const scene = facility.document
  const isCurrent = editor.captureMapContext()
  /** 선택 모델로만 원본 도면 해석 */
  const inspect: typeof analyzeDrawing = (image, signal, task) =>
    analyzeDrawing(
      image,
      signal,
      task,
      options.model,
      undefined,
      options.drawingRequest,
      options.think,
    )

  return { editor, facility, map, scene, isCurrent, inspect, args, request, drawing, options }
}
type Session = ReturnType<typeof captureDrawing>

/** 명령에 명시한 노드만 참조 범위에 포함해 편집 계약 검증 */
const prepareOperation = (name: string, session: Session) => {
  const { args, editor, map, scene, facility } = session
  const context = assistantContext(
    map,
    scene,
    editor.selectedNodeIds,
    editor.selectedPortId,
    facility.selectedAssetId,
  )
  const nodeIds = args.nodeIds
  if (Array.isArray(nodeIds))
    context.nodes = map.nodes
      .filter((node) => nodeIds.includes(node.id))
      .map(({ id, x, y, name }) => ({ id, x, y, name }))

  const plan = validateProposal(
    {
      message: '작업 수행',
      nodeIds: [],
      portIds: [],
      dx: 0,
      dy: 0,
      rotation: 0,
      assetId: '',
      ...args,
      action: name,
    },
    context,
  )

  return { ...session, plan, mapContext: context }
}
type Operation = ReturnType<typeof prepareOperation>

/** 설계 경유점과 통행 방향에 따른 새 주행망 구성 */
const designRoute = async ({ drawing, options, args, request, isCurrent, editor }: Session) => {
  if (!drawing) throw new Error('맵을 설계할 도면을 첨부하세요.')
  const {
    map: draft,
    rounded,
    dimensionAxes,
  } = planDrawingRoute(drawing, {
    vehicleWidthMm: options.settings.vehicleWidth,
    clearanceMm: options.settings.clearance,
    ...args,
  })
  const findings = validateDrawingMap(
    draft,
    drawing,
    Number(args.vehicleWidthMm ?? options.settings.vehicleWidth),
    Number(args.clearanceMm ?? options.settings.clearance),
  )

  if (request.signal.aborted || !isCurrent())
    throw commandRejected('지도 변경으로 작업을 중단했습니다.')
  options.internal(true)
  try {
    editor.importGeneratedMap(draft)
  } finally {
    options.internal(false)
  }
  options.findings.value = findings
  options.generated()
  const bidirectional = draft.edges.filter((edge) => edge.direction === 1).length
  return {
    applied: true,
    saved: false,
    nodes: draft.nodes.length,
    edges: draft.edges.length,
    directions: { oneWay: draft.edges.length - bidirectional, bothWays: bidirectional },
    ports: draft.ports.length,
    rounded,
    units: draft.units,
    dimensionAxes,
    basis: 'planning',
    findingCount: options.findings.value.length,
    findings: options.findings.value.slice(0, 5),
    message: '지도에 초안을 반영했습니다. 파일 저장은 Map Save에서 실행하세요.',
  }
}

/** 도면 축척 및 분석 결과를 검증하고 주행망 적용 */
const traceMap = async ({
  drawing,
  plan,
  args,
  map,
  options,
  editor,
  request,
  inspect,
  isCurrent,
  mapContext,
}: Operation) => {
  if (!drawing) throw new Error('맵을 생성할 도면 이미지를 첨부하세요.')
  const color = plan.drawingColor
  // 방향 기호와 선을 구분하고 실제 도면에서 확인 가능한 색만 근거로 제공
  const marker =
    color &&
    (drawing.vision?.directionMarkerColors?.includes(color) ||
      (color === 'vision' && drawing.vision?.routeMarkers?.length))
  if (!color || marker || (color !== 'vision' && !drawing.colors[color]))
    throw toolInputError({
      field: 'drawingColor',
      code: marker ? 'direction_marker' : 'unobserved',
      actualType: typeof color,
      expected: {
        type: 'string',
        observed: Object.keys(drawing.colors).filter((key) => Reflect.get(drawing.colors, key)),
      },
      reason: marker
        ? '방향 표식은 중심선 추적에 사용할 수 없습니다. 경유점과 구간별 방향을 지정해 주행 맵을 설계하세요.'
        : '선택한 경로 색상을 도면에서 찾을 수 없습니다. 도면을 조회하여 실제 주행선인지 확인하세요.',
    })

  // 단일 축척으로 두 치수를 동시에 만족하는지 편집 전에 검증
  const trace = readDrawingOptions(args)
  const sameDrawing = map.drawing?.id === drawing.id
  let scale = sameDrawing ? (map.drawing?.scaleMmPerPixel ?? null) : null
  if (trace.widthMm !== undefined || trace.heightMm !== undefined) {
    scale =
      trace.widthMm !== undefined
        ? trace.widthMm / drawing.width
        : Number(trace.heightMm) / drawing.height
    if (!Number.isFinite(scale) || scale <= 0 || scale > 100000)
      throw toolInputError({
        field: trace.widthMm !== undefined ? 'widthMm' : 'heightMm',
        code: 'scale',
        actualType: 'number',
        expected: {
          type: 'number',
          exclusiveMinimum: 0,
          maximum: 100000 * (trace.widthMm !== undefined ? drawing.width : drawing.height),
        },
        reason: '도면 가로와 세로 치수를 확인해 주세요.',
      })
    // 허용 오차 범위는 관측한 가로 세로 비율에서 계산하며 사용자 치수의 자동 교체 금지
    const height = drawing.height * scale
    if (trace.heightMm !== undefined && Math.abs(height - trace.heightMm) > 0.5)
      throw toolInputError({
        field: 'heightMm',
        actualType: 'number',
        code: 'aspect_ratio',
        expected: { type: 'number', minimum: height - 0.5, maximum: height + 0.5, unit: 'mm' },
        reason: `원본 도면(${drawing.width} × ${drawing.height} px)과 입력 치수의 비율이 다릅니다. 가로 기준 세로는 ${Math.round(drawing.height * scale).toLocaleString('ko-KR')} mm입니다. 도면 전체 치수를 확인해 주세요.`,
      })
  }

  /** 편집기에 실제 반영한 도면의 검증 결과와 객체 수 반환 */
  const finish = (details = '') => {
    options.generated()
    const current = editor.document
    options.findings.value = validateDrawingMap(
      current,
      drawing,
      options.settings.vehicleWidth,
      options.settings.clearance,
    )

    const factor = current.drawing?.scaleMmPerPixel
    const size = factor
      ? `도면 전체 ${Math.round(drawing.width * factor).toLocaleString('ko-KR')} × ${Math.round(drawing.height * factor).toLocaleString('ko-KR')} mm`
      : '실제 비율 미확정 초안'
    const ports = !trace.ports
      ? ''
      : current.ports.length
        ? '\n경로 끝점에 임시 포트를 연결했습니다. 실제 입출고 위치를 확인해 주세요.'
        : '\n연결 경로가 하나인 끝점이 없어 포트를 만들지 못했습니다. 연결할 노드를 지정해 주세요.'
    const result = `도면 경로 생성 완료 · 노드 ${current.nodes.length}개 · 경로 ${current.edges.length}개 · 포트 ${current.ports.length}개 · ${size}${details}${ports}`
    options.progress(result)
    editor.message = `도면 맵 생성 완료 · 노드 ${current.nodes.length}개 · ${current.units} 좌표`
    return {
      message: result,
      saved: false,
      routeColor: current.drawing?.routeColor,
      units: current.units,
      findingCount: options.findings.value.length,
      findings: options.findings.value.slice(0, 5),
    }
  }

  // 같은 대화에서 방금 만든 초안은 중심선을 다시 추출하지 않고 변경분만 단일 이력으로 반영
  if (
    sameDrawing &&
    (trace.ports || trace.widthMm !== undefined || trace.heightMm !== undefined) &&
    !args.includeObjects &&
    !args.curves &&
    (!plan.region || plan.region === 'all')
  ) {
    if (!options.reuseTrace)
      throw commandRejected(
        '기존 문서가 변경되어 덮어쓰지 않았습니다. 현재 지도를 다시 확인하세요.',
      )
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
          options.progress(message)
        },
        options.settings.tiles,
      )

      detected = result.objects

      warnings.push(...result.warnings)
    } catch (cause) {
      request.signal.throwIfAborted()
      // 필수 사용자 확인이 끝나기 전 부분 인식 결과의 지도 적용 방지
      if (cause instanceof Error && 'question' in cause) throw cause
      warnings.push(`설비 인식 실패 · ${cause instanceof Error ? cause.message : String(cause)}`)
    }
  }

  options.progress('도면의 통로 중심선과 교차점을 구성하고 있습니다.')

  const graph =
    color === 'vision'
      ? visionDrawingGraph(drawing)
      : await extractDrawingGraph(drawing, color, request.signal, (message) => {
          options.progress(message)
        })

  if (request.signal.aborted || !isCurrent())
    throw commandRejected('지도 변경으로 작업을 중단했습니다.')
  if (!graph.edges.length) throw new Error('도면에서 연결된 주행선을 찾지 못했습니다.')

  let generated = buildDrawingMap(drawing, graph, scale)
  if (map.layout?.id === drawing.id) generated = alignDrawingToLayout(generated, map.layout)
  generated.drawing!.routeColor = color
  if (trace.ports) addTerminalPorts(generated)

  if (args.includeObjects === true && detected.length && (!plan.region || plan.region === 'all'))
    generated = applyDrawingObjects(generated, detected)

  let rounded = 0

  if (args.curves === true && (!plan.region || plan.region === 'all')) {
    const result = roundDrawingPaths(generated, plan.curveRadiusMm ?? options.settings.radius)
    generated = result.map
    rounded = result.rounded
  }

  generated.drawing!.analysisWarnings = warnings.map((item) => item.slice(0, 300))
  generated.drawing!.vehicleWidthMm = options.settings.vehicleWidth
  generated.drawing!.clearanceMm = options.settings.clearance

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

      const selectedNodes = map.nodes.filter((node) => mapContext.selectedNodeIds.includes(node.id))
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

/** 생성된 도면의 인식 보완과 경로 편집 및 검사 결과 갱신 */
const refineMap = async ({
  map,
  drawing,
  plan,
  args,
  editor,
  inspect,
  request,
  isCurrent,
  options,
}: Operation) => {
  if (!map.drawing) throw new Error('도면 맵을 먼저 생성하세요.')

  const preview = plan.action === 'round_drawing_paths' && args.preview === true
  if (editor.readOnly && plan.action !== 'validate_drawing' && !preview)
    throw commandRejected('읽기 전용 맵은 수정할 수 없습니다.')

  let next = map
  let report = ''
  let curves: { nodeId: number; radius: number; limit: number }[] | undefined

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
        options.progress(message)
      },
      options.settings.tiles,
    )

    next = applyDrawingObjects(map, result.objects)
    report = `설비·포트·문자 ${result.objects.length}개 인식 완료${result.warnings.length ? '\n' + result.warnings.join('\n') : ''}`
  } else if (plan.action === 'round_drawing_paths') {
    if (args.preview !== undefined && typeof args.preview !== 'boolean')
      throw new Error('미리보기 요청을 확인하세요.')
    if (args.nodeIds !== undefined || args.region !== undefined)
      throw new Error('개별 코너는 corners로 지정하세요.')
    const targets = new Map<number, number>()
    if (args.corners !== undefined) {
      if (
        !Array.isArray(args.corners) ||
        !args.corners.length ||
        args.corners.length > 200 ||
        args.curveRadiusMm !== undefined
      )
        throw new Error('전체 반경과 코너별 반경 중 하나만 지정하세요.')
      for (const corner of args.corners) {
        if (
          !Number.isSafeInteger(corner?.nodeId) ||
          !Number.isSafeInteger(corner?.radiusMm) ||
          targets.has(corner.nodeId)
        )
          throw new Error('코너별 노드 번호와 반경을 확인하세요.')
        targets.set(corner.nodeId, corner.radiusMm)
      }
    } else if (args.curveRadiusMm === undefined && !preview)
      throw new Error('개별 코너 또는 전체 반경을 명시하세요.')
    const result = roundDrawingPaths(
      map,
      plan.curveRadiusMm ?? 0,
      targets.size ? targets : undefined,
    )
    curves = result.applied.slice(0, 100)
    if (preview)
      return {
        preview: true,
        units: map.units,
        curves,
        count: result.rounded,
        truncated: result.rounded > curves.length,
      }
    if (!result.rounded) return { status: 'noop', message: '적용 가능한 코너가 없습니다.' }
    next = result.map
    report = `모서리 ${result.rounded}개를 접선 곡선으로 변경했습니다.`
  } else if (plan.action === 'edit_drawing_objects') {
    const portId = args.portId
    if (
      args.autoConnect !== undefined &&
      (typeof args.autoConnect !== 'boolean' || plan.operation !== 'accept' || portId !== undefined)
    )
      throw new Error('기존 포트 연결과 새 포트 자동 연결을 구분하세요.')
    if (
      portId !== undefined &&
      (plan.operation !== 'accept' ||
        plan.objectIds?.length !== 1 ||
        typeof portId !== 'string' ||
        !map.ports.some((port) => port.id === portId))
    )
      throw new Error('설비 하나를 승인할 때 연결할 기존 포트 ID를 지정하세요.')
    next = patchDrawingObjects(map, plan.objectIds ?? [], (object, sourceDrawing) => {
      if (typeof portId === 'string') {
        if (object.kind === 'obstacle' || object.kind === 'text')
          throw new Error('연결할 설비나 포트를 확인하세요.')
        return { status: 'accepted', portId }
      }
      // 승인 외의 편집으로 새 포트가 생기거나 기존 경로가 분할되는 상황 차단
      const kind = plan.operation === 'classify' ? plan.objectKind : object.kind
      const accepted =
        plan.operation === 'accept' || (object.status === 'accepted' && plan.operation !== 'reject')
      if (
        accepted &&
        kind !== 'obstacle' &&
        kind !== 'text' &&
        !map.ports.some((port) => port.id === object.portId) &&
        args.autoConnect !== true
      )
        throw new Error(
          '연결할 portId를 지정하세요. 최근접 경로에 새 포트를 만들려면 승인 시 autoConnect를 명시하세요.',
        )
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
    throw commandRejected('지도 변경으로 작업을 중단했습니다.')

  if (next !== map) {
    options.internal(true)
    try {
      editor.applyComputedMap(next)
    } finally {
      options.internal(false)
    }
  }
  const width = plan.vehicleWidthMm ?? options.settings.vehicleWidth
  const clearance = plan.clearanceMm ?? options.settings.clearance
  options.findings.value = validateDrawingMap(editor.document, drawing, width, clearance)
  if (plan.action === 'validate_drawing')
    report = `차량 폭 ${width}mm · 한쪽 여유 ${clearance}mm 기준 검토 ${options.findings.value.length}건\n${
      options.findings.value
        .slice(0, 30)
        .map((item) => `${item.target} · ${item.message}`)
        .join('\n') || '검사 범위에서 검토 항목이 없습니다.'
    }\n전체 결과는 도면 분석 패널에서 확인하세요.`
  options.progress(report)
  return {
    message: report,
    curves,
    findingCount: options.findings.value.length,
    findings: options.findings.value.slice(0, 10),
  }
}

/** 확정한 두 지점 사이 거리로 지도와 배경 축척 보정 */
const calibrate = async ({ map, plan, options, editor }: Operation) => {
  if (!plan.referenceDistanceMm) throw new Error('보정 기준 거리가 필요합니다.')
  const calibrated = calibrateDrawingMap(map, plan.nodeIds, plan.referenceDistanceMm)
  options.internal(true)
  try {
    editor.applyComputedMap(calibrated)
  } finally {
    options.internal(false)
  }
  options.generated()
  const message = '기준 거리를 반영해 도면 맵과 배경을 mm 좌표로 보정했습니다.'
  options.progress(message)
  return { message }
}

/** 명시된 경로 또는 선택 영역 안의 통행 방향 변경 */
const setDirection = async ({ plan, editor, args, map, options }: Operation) => {
  // 명시한 식별자가 비었거나 구역과 충돌하면 전체 범위로 확장하지 않고 거부
  if (plan.direction == null) throw new Error('통행 방향이 필요합니다.')
  const region = plan.region ?? 'selection'
  const selection = new Set(plan.nodeIds.length ? plan.nodeIds : editor.selectedNodeIds)
  const explicit = args.edgeIds
  if (
    explicit !== undefined &&
    (!Array.isArray(explicit) ||
      !explicit.length ||
      explicit.length > 200 ||
      explicit.some((id) => typeof id !== 'string' || !id.trim()) ||
      new Set(explicit).size !== explicit.length ||
      args.region !== undefined ||
      args.nodeIds !== undefined)
  )
    throw new Error('변경할 경로 ID만 중복 없이 지정하세요.')
  if (args.nodeIds !== undefined && (!plan.nodeIds.length || region !== 'selection'))
    throw new Error('노드 목록과 구역을 동시에 지정할 수 없습니다.')
  if (!explicit && !plan.nodeIds.length && args.region == null)
    throw new Error('경로 ID, 노드 목록 또는 적용 구역을 지정하세요.')

  const selected = editor.selectedEdge
  const exact = explicit
    ? new Set<string>(explicit)
    : region === 'selection' && !plan.nodeIds.length && selected
      ? new Set([selected.id])
      : undefined
  if (!exact && region === 'selection' && !selection.size)
    throw new Error('방향을 변경할 노드를 선택하세요.')
  const nodes = new Map(map.nodes.map((node) => [node.id, node]))
  const targets = new Set(
    map.edges
      .filter((edge) =>
        exact
          ? exact.has(edge.id)
          : region === 'selection'
            ? selection.has(edge.from) && selection.has(edge.to)
            : inDrawingRegion(map, region, {
                x: (nodes.get(edge.from)!.x + nodes.get(edge.to)!.x) / 2,
                y: (nodes.get(edge.from)!.y + nodes.get(edge.to)!.y) / 2,
              }),
      )
      .map((edge) => edge.id),
  )
  if (exact && targets.size !== exact.size) throw new Error('존재하지 않는 경로 ID가 있습니다.')
  if (!targets.size) throw new Error('해당 구역에 변경할 경로가 없습니다.')
  const changed = map.edges
    .filter((edge) => targets.has(edge.id) && edge.direction !== plan.direction)
    .map((edge) => edge.id)
  if (!changed.length) return { status: 'noop', message: '선택한 경로가 이미 요청한 방향입니다.' }
  options.internal(true)
  try {
    editor.setPathDirections(targets, plan.direction)
  } finally {
    options.internal(false)
  }
  const message = `${changed.length}개 경로를 ${plan.direction === 1 ? '양방향' : '기존 연결 방향의 단방향'}으로 변경했습니다.`
  options.progress(message)
  return {
    message,
    changedCount: changed.length,
    edgeIds: changed.slice(0, 200),
    truncated: changed.length > 200,
  }
}

/** 지도와 장면의 연결 참조 조회 */
const inspectConnections = async ({ map, scene, options }: Operation) => {
  const inspection = inspectMap(map, scene)
  const report =
    `연결 참조 · 미연결 노드 · 동일 좌표 · 3D 포트 참조 점검 결과 ${inspection.count}건\n` +
    (inspection.findings.join('\n') || '해당 검사 항목에서 확인할 사항이 없습니다.') +
    (inspection.count > 30 ? '\n처음 30건까지 표시합니다.' : '')
  options.progress(report)
  return { message: report }
}

/** 도면 설계에는 경유점 계약을 사용하고 기존 문서 가공에는 제안 검증 적용 */
const validated =
  (operation: (input: Operation) => Promise<unknown>) => (session: Session, name: string) =>
    operation(prepareOperation(name, session))

// 외부 명령 이름은 실행 레지스트리에서만 부여
export const drawingActions = {
  design: designRoute,
  trace: validated(traceMap),
  refine: validated(refineMap),
  calibrate: validated(calibrate),
  direction: validated(setDirection),
  inspect: validated(inspectConnections),
}

/** 도면 분석 전 취소 신호와 실행 중 문서 일치 여부 확인 */
export const bindDrawingAction =
  (action: (session: Session, name: string) => Promise<unknown>) =>
  async ({
    request,
    options,
    name,
    args,
    isCurrent,
  }: {
    request: AbortController
    options: Options & { drawing: () => Promise<DrawingAttachment> }
    name: string
    args: Record<string, unknown>
    isCurrent: () => boolean
  }) => {
    // 실제 원본이 필요한 연산에 한해 로딩
    const drawing = policyFor(name)?.singleImage ? await options.drawing() : undefined
    request.signal.throwIfAborted()
    if (!isCurrent()) throw commandRejected('지도 변경으로 도면 처리를 중단했습니다.')

    // 작업 도중 전역 도면 설정 변경이 해당 실행에 섞이지 않도록 복사
    const settings = { ...options.settings }
    if ([4, 12, 32].includes(Number(args.tiles))) settings.tiles = Number(args.tiles)
    return action(captureDrawing(args, request, drawing, { ...options, settings }), name)
  }
