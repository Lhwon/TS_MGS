/**
 * 파일명: MapScene.ts
 * 설명: 평면 지도 도형과 원본 입력 동작 및 선택 강조를 관리하는 렌더러
 * 작성자: 이희원
 * 작성일자: 2026-11-18
 */
import { createMapLabels } from '@/entities/map/lib/createMapLabels.ts'
import * as THREE from 'three'
import type { MapDocument } from '@/entities/map/model/map.ts'
import { createMapTopology } from '@/entities/map/lib/createMapTopology.ts'
import {
  DEFAULT_LAYERS,
  type Layers,
  type PortDisplayType,
  mapDraftSymbolScale,
  mgsTheme,
  viewStep,
  PORT_DISPLAY_STYLES,
} from '@/entities/map/model/view.ts'
import { mapDrawingBackdrop, mgsFit, layoutCorners } from '@/entities/map/model/interaction.ts'
import type { MapNodePlacement } from '@/entities/map/model/pathEditing.ts'
import { cropLayoutImage } from '@/entities/map/lib/cropLayoutImage.ts'

import { bindMapInput, type MapEvents } from './mapInput.ts'
import { toNdc } from './coordinates.ts'
import { paintOverlay } from './mapOverlay.ts'
import { releaseTopology } from './mapResources.ts'
/**
 * 노드와 경로 및 포트를 표시하는 지도 렌더러 생성
 * 화면 좌표 변환과 원본 마우스 조작 및 자원 해제를 캡슐화하는 편집 화면 관리
 *
 * @param host 렌더러와 라벨 요소를 부착할 화면 컨테이너
 * @param callbacks 선택과 배치 및 좌표 변경을 외부 상태에 전달하는 이벤트 묶음
 * @returns 문서와 시점 및 입력을 제어하고 자원을 해제하는 렌더러 공개 함수 묶음
 */
export const createMapScene = (host: HTMLElement, callbacks: MapEvents) => {
  const viewportHost = host
  const events = callbacks
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false })
  const scene = new THREE.Scene()
  const camera = new THREE.OrthographicCamera(-5000, 5000, 4000, -4000, 0.1, 100000)
  let grid: THREE.LineSegments
  const topologyGroup = new THREE.Group()
  let nodeMesh: THREE.InstancedMesh | null = null
  let nodeBorders: THREE.InstancedMesh | null = null
  let updateTopologyNodeSize: ((pixelsPerUnit: number) => void) | undefined
  let portMesh: THREE.Mesh | null = null
  let basePortColors: Float32Array | undefined
  let portDisplayType: PortDisplayType = ''
  let viewTurns = 0
  let selectedPortId: string | null = null
  const portOutline = new THREE.LineLoop(
    new THREE.BufferGeometry().setAttribute(
      'position',
      new THREE.Float32BufferAttribute([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0], 3),
    ),
    new THREE.LineBasicMaterial({ color: 0xff9900, depthTest: false, depthWrite: false }),
  )
  const highlightMesh = new THREE.Mesh(
    new THREE.RingGeometry(120, 150, 32),
    new THREE.MeshBasicMaterial({
      color: 0xff0000,
      side: THREE.DoubleSide,
      depthTest: false,
      depthWrite: false,
    }),
  )
  const curvePreview = new THREE.Line(
    new THREE.BufferGeometry(),
    new THREE.LineDashedMaterial({
      color: 0xff9900,
      dashSize: 100,
      gapSize: 60,
      depthTest: false,
      depthWrite: false,
    }),
  )
  curvePreview.visible = false
  curvePreview.renderOrder = 20
  // 포인터 이동마다 자석 안내선과 노드 표시의 GPU 버퍼 재사용
  const guidePositions = new THREE.BufferAttribute(new Float32Array(12), 3)
  guidePositions.setUsage(THREE.DynamicDrawUsage)
  const nodePlacementGuides = new THREE.LineSegments(
    new THREE.BufferGeometry().setAttribute('position', guidePositions),
    new THREE.LineBasicMaterial({ color: 0xff9900, depthTest: false, depthWrite: false }),
  )
  const nodePlacementPoint = new THREE.Points(
    new THREE.BufferGeometry().setAttribute(
      'position',
      new THREE.Float32BufferAttribute([0, 0, 0], 3),
    ),
    new THREE.PointsMaterial({
      color: 0xff9900,
      size: 7,
      sizeAttenuation: false,
      depthTest: false,
      depthWrite: false,
    }),
  )
  nodePlacementGuides.visible = false
  nodePlacementGuides.frustumCulled = false
  nodePlacementGuides.renderOrder = 21
  nodePlacementPoint.visible = false
  nodePlacementPoint.renderOrder = 22
  const vehiclePreviews = new THREE.Group()
  const vehicleOutline = new THREE.LineBasicMaterial({
    color: 0xff9900,
    depthTest: false,
    depthWrite: false,
  })
  /** 지도 이력과 별도로 차량 외곽과 전진 방향 화살표를 배치하는 미리보기 */
  const addVehiclePreview = (
    x: number,
    y: number,
    degree: number,
    dimensions: { width: number; height: number; leftWidth: number; topHeight: number },
    limit?: number,
  ) => {
    // 주행 검사의 순환 표시 한도에 도달하면 가장 오래된 외곽의 GPU 버퍼 해제
    if (limit && vehiclePreviews.children.length >= limit) {
      const oldest = vehiclePreviews.children[0]
      vehiclePreviews.remove(oldest)
      if (oldest instanceof THREE.Line) oldest.geometry.dispose()
    }
    const { width, height, leftWidth, topHeight } = dimensions
    const right = width - leftWidth
    const top = height - topHeight
    const arrow = Math.min(width, height) / 5
    const points = [
      [-leftWidth, -topHeight],
      [right, -topHeight],
      [right, top],
      [-leftWidth, top],
      [-leftWidth, -topHeight],
      [0, 0],
      [right, 0],
      [right - arrow, arrow],
      [right, 0],
      [right - arrow, -arrow],
    ].map(([px, py]) => new THREE.Vector3(px, py, 0))
    const outline = new THREE.Line(new THREE.BufferGeometry().setFromPoints(points), vehicleOutline)
    outline.position.set(x, y, 0)
    outline.rotation.z = (degree * Math.PI) / 180
    outline.renderOrder = 20
    vehiclePreviews.add(outline)
    requestRender()
  }
  /** 배치한 차량 미리보기와 지도 그래픽 자원을 정리 */
  const clearVehiclePreviews = () => {
    for (const preview of vehiclePreviews.children) (preview as THREE.Line).geometry.dispose()
    vehiclePreviews.clear()
    requestRender()
  }
  /**
   * 원본 커브 설계점을 로컬 좌표로 바꾸어 실제 맵 위에 표시하는 점선 미리보기
   * @param points 계산한 커브 좌표 또는 미리보기 해제용 빈 목록
   */
  const setCurvePreview = (points: { x: number; y: number }[] = []) => {
    if (points.length < 2 && !curvePreview.visible) return
    curvePreview.visible = points.length > 1
    curvePreview.geometry.dispose()
    const origin = points[0] ?? { x: 0, y: 0 }
    curvePreview.position.set(origin.x, origin.y, 0)
    curvePreview.geometry = new THREE.BufferGeometry().setFromPoints(
      points.map((point) => new THREE.Vector3(point.x - origin.x, point.y - origin.y, 0)),
    )
    curvePreview.computeLineDistances()
    requestRender()
  }

  /**
   * 정렬된 배치점과 기준 노드를 잇는 수평 및 수직 안내선 갱신
   * @param placement 보정된 배치점과 축별 기준점 또는 표시 해제
   */
  const setNodePlacementPreview = (placement?: MapNodePlacement) => {
    if (!placement) {
      if (!nodePlacementPoint.visible) return
      nodePlacementPoint.visible = false
      nodePlacementGuides.visible = false
      requestRender()
      return
    }

    const { point, guides } = placement
    nodePlacementPoint.position.set(point.x, point.y, 0)
    nodePlacementPoint.visible = true
    nodePlacementGuides.position.copy(nodePlacementPoint.position)
    let vertices = 0
    for (const anchor of [guides.x, guides.y]) {
      if (!anchor || (point.x === anchor.x && point.y === anchor.y)) continue
      guidePositions.setXYZ(vertices, 0, 0, 0)
      guidePositions.setXYZ(vertices + 1, anchor.x - point.x, anchor.y - point.y, 0)
      vertices += 2
    }
    nodePlacementGuides.visible = vertices > 0
    nodePlacementGuides.geometry.setDrawRange(0, vertices)
    guidePositions.needsUpdate = true
    requestRender()
  }
  const pathPlanPreview = new THREE.Line(
    new THREE.BufferGeometry(),
    new THREE.LineBasicMaterial({ color: 0xffa600, depthTest: false, depthWrite: false }),
  )
  pathPlanPreview.renderOrder = 21
  pathPlanPreview.visible = false

  /**
   * 지도에 저장하지 않는 경로 시험 결과를 화면의 계획 경로에 표시
   * @param points 표시할 순서대로 연결된 지도 좌표
   */
  const setPathPlanPreview = (points: { x: number; y: number }[]) => {
    const origin = points[0]
    pathPlanPreview.visible = points.length > 1
    pathPlanPreview.geometry.dispose()
    pathPlanPreview.geometry = new THREE.BufferGeometry()
    if (origin) {
      pathPlanPreview.position.set(origin.x, origin.y, 0)
      pathPlanPreview.geometry.setFromPoints(
        points.map(({ x, y }) => new THREE.Vector3(x - origin.x, y - origin.y, 0)),
      )
    }
    requestRender()
  }

  const drawingPlane = new THREE.Mesh(
    new THREE.PlaneGeometry(1, 1),
    new THREE.MeshBasicMaterial({ depthTest: false, depthWrite: false, toneMapped: false }),
  )
  drawingPlane.renderOrder = -180
  drawingPlane.visible = false
  let drawingImageKey = ''
  let drawingVisible = true
  let previewOpacity: number | undefined
  let activeDrawing: ReturnType<typeof mapDrawingBackdrop>
  let disposed = false
  let pendingImage: HTMLImageElement | undefined

  /** 교체한 도면의 비동기 콜백과 기존 GPU 텍스처 해제 */
  const releaseDrawing = () => {
    if (pendingImage) {
      pendingImage.onload = null
      pendingImage.onerror = null
      pendingImage = undefined
    }
    drawingPlane.material.map?.dispose()
    drawingPlane.material.map = null
    drawingPlane.visible = false
    drawingImageKey = ''
  }

  /** 첨부 도면을 동일한 월드 좌표에 표시하는 배경 갱신 */
  const updateDrawing = () => {
    const drawing = mapDrawingBackdrop(mapDocument ?? undefined)
    if (activeDrawing?.id !== drawing?.id || activeDrawing?.opacity !== drawing?.opacity) {
      previewOpacity = undefined
      drawingVisible = true
    }
    activeDrawing = drawing
    if (!drawing) {
      releaseDrawing()
      return
    }
    drawingPlane.scale.set(drawing.width, drawing.height, 1)
    const corners = layoutCorners(drawing)
    drawingPlane.position.set(
      (corners[0].x + corners[2].x) / 2,
      (corners[0].y + corners[2].y) / 2,
      -1,
    )
    drawingPlane.rotation.z = (drawing.rotation * Math.PI) / 180
    drawingPlane.material.opacity = previewOpacity ?? drawing.opacity
    drawingPlane.material.transparent = drawingPlane.material.opacity < 1
    const imageKey = `${drawing.id}:${mapTheme.dark}:${JSON.stringify(drawing.crop)}`
    if (drawingImageKey === imageKey) {
      drawingPlane.visible =
        drawingVisible && !!activeDrawing?.visible && !!drawingPlane.material.map
      return
    }
    releaseDrawing()
    drawingImageKey = imageKey
    const image = new Image()
    pendingImage = image
    image.onerror = () => {
      if (pendingImage !== image) return
      releaseDrawing()
      requestRender()
      viewportHost.dispatchEvent(
        new CustomEvent('scene-error', {
          detail: '배경 도면을 읽지 못했습니다. 원본 이미지를 확인하세요.',
        }),
      )
    }
    image.onload = () => {
      if (disposed || pendingImage !== image) return
      pendingImage = undefined
      const clipped = cropLayoutImage(image, drawing)
      let source: HTMLImageElement | HTMLCanvasElement = clipped
      if (mapTheme.dark) {
        const canvas = document.createElement('canvas')
        canvas.width = clipped.width
        canvas.height = clipped.height
        const context = canvas.getContext('2d')
        if (!context) return
        context.drawImage(clipped, 0, 0)
        const pixels = context.getImageData(0, 0, canvas.width, canvas.height)
        const background = new THREE.Color(mapTheme.background).getHex()
        const channels = [background >> 16, (background >> 8) & 255, background & 255]
        for (let i = 0; i < pixels.data.length; i += 4) {
          const r = pixels.data[i]
          const g = pixels.data[i + 1]
          const b = pixels.data[i + 2]
          if (Math.max(r, g, b) - Math.min(r, g, b) < 35) {
            const ink = 1 - (r + g + b) / (3 * 255)
            for (let c = 0; c < 3; c++)
              pixels.data[i + c] = Math.round(channels[c] + ink * (210 - channels[c]))
          } else
            for (let c = 0; c < 3; c++) pixels.data[i + c] = Math.round(pixels.data[i + c] * 0.72)
        }
        context.putImageData(pixels, 0, 0)
        source = canvas
      }
      const texture = new THREE.Texture(source)
      texture.colorSpace = THREE.SRGBColorSpace
      texture.needsUpdate = true
      drawingPlane.material.map = texture
      drawingPlane.material.needsUpdate = true
      drawingPlane.visible = drawingVisible && !!activeDrawing?.visible
      requestRender()
    }
    image.src = drawing.image
  }
  /** 원본 도면 배경의 표시 여부 전환 */
  const setDrawingVisible = (visible: boolean) => {
    drawingVisible = visible
    drawingPlane.visible = visible && !!activeDrawing?.visible && !!drawingPlane.material.map
    requestRender()
  }
  /** 지도 저장값을 유지하며 도면 표시 또는 불투명도 한 단계 변경 */
  const previewDrawing = (step: -1 | 0 | 1) => {
    if (!activeDrawing) return '배경 도면을 먼저 불러오세요.'
    if (!step) {
      setDrawingVisible(!drawingVisible)
      return drawingPlane.visible ? '배경 도면 표시' : '배경 도면 숨김'
    }
    const percent = Math.min(
      100,
      Math.max(10, Math.round(drawingPlane.material.opacity * 100) + 10 * step),
    )
    previewOpacity = percent / 100
    drawingPlane.material.opacity = previewOpacity
    drawingPlane.material.transparent = percent < 100
    drawingPlane.material.needsUpdate = true
    requestRender()
    return '도면 표시 농도 ' + percent + '%'
  }
  const labelCanvas = document.createElement('canvas')
  let observer: ResizeObserver
  let mapDocument: MapDocument | null = null
  let mapTheme = mgsTheme()
  let mapLabels: ReturnType<typeof createMapLabels> = []
  let selectedId: number | null = null
  let selectedNodes: MapDocument['nodes'] = []
  let reviewNodes: MapDocument['nodes'] = []
  let boundaryLines = new Map<number, number>()
  let selectedNodeIds: number[] = []
  let selectedEdgeId: string | undefined
  let visibleLayers: Layers = { ...DEFAULT_LAYERS }
  let animationFrame = 0
  // 화면 맞춤 직후 패널 재배치에 따른 한 프레임 내 크기 변경 추적
  let fitFrame = 0
  let pendingFit: boolean | undefined

  let renderPaused = false
  let viewportWidth = 1
  let viewportHeight = 1
  const pointer = new THREE.Vector2()
  const plane = new THREE.Plane(new THREE.Vector3(0, 0, 1), 0)
  const raycaster = new THREE.Raycaster()
  /**
   * 그래픽 컨텍스트 중단을 감지하여 작업 저장 안내를 전달하는 렌더링 오류 처리
   *
   * @param event 브라우저 또는 데스크톱에서 전달한 입력 이벤트
   */
  const contextLost = (event: Event) => {
    event.preventDefault()
    viewportHost.dispatchEvent(
      new CustomEvent('scene-error', {
        detail: 'GPU 컨텍스트가 중단되었습니다. 작업을 저장한 후 앱을 다시 열어주세요.',
      }),
    )
  }
  /**
   * 컨테이너 크기에 맞게 렌더러와 카메라 투영 범위를 갱신하는 화면 크기 반영
   */
  const resizeViewport = () => {
    if (disposed) return
    const scale = getScale()
    viewportWidth = Math.max(1, viewportHost.clientWidth)
    viewportHeight = Math.max(1, viewportHost.clientHeight)
    const aspect = viewportWidth / viewportHeight
    camera.left = -4000 * aspect
    camera.right = 4000 * aspect
    camera.top = 4000
    camera.bottom = -4000
    if (pendingFit !== undefined) applyFit(pendingFit)
    else setScale(scale)
    const ratio = Math.min(window.devicePixelRatio || 1, 2)
    if (renderer.getPixelRatio() !== ratio) renderer.setPixelRatio(ratio)
    renderer.setSize(viewportWidth, viewportHeight)
    const width = Math.round(viewportWidth * ratio)
    const height = Math.round(viewportHeight * ratio)
    if (labelCanvas.width !== width) labelCanvas.width = width
    if (labelCanvas.height !== height) labelCanvas.height = height
    labelCanvas.style.width = `${viewportWidth}px`
    labelCanvas.style.height = `${viewportHeight}px`
    requestRender()
  }
  /**
   * 원본 포트 종류의 색상으로 해당 개별 포트와 포트 그룹을 강조
   * @param type 선택한 포트 유형 또는 강조를 해제할 빈 문자열
   */
  const setPortDisplayType = (type: PortDisplayType) => {
    portDisplayType = type
    if (!portMesh || !mapDocument || !basePortColors) return
    const colors = portMesh.geometry.getAttribute('color')
    const positions = portMesh.geometry.getAttribute('position')
    colors.array.set(basePortColors)
    if (type) {
      const style = PORT_DISPLAY_STYLES[type]
      const matching = new Set(
        mapDocument.ports
          .filter((port) => Number(port.settings?.[style.field]) === 1)
          .map((port) => port.id),
      )
      for (const group of mapDocument.portGroups ?? []) {
        if (group.portIds[0] && group.portIds.some((id) => matching.has(id)))
          matching.add(group.portIds[0])
      }
      const outline = new THREE.Color(0xff0000)
      const fill = new THREE.Color(style.fill)
      const faces = portMesh.userData.portFaces as string[]
      faces.forEach((id, index) => {
        if (!matching.has(id)) return
        const vertex = index * 3
        const color = positions.getZ(vertex) === 94 ? outline : fill
        for (let point = vertex; point < vertex + 3; point++)
          colors.setXYZ(point, color.r, color.g, color.b)
      })
    }
    colors.needsUpdate = true
    requestRender()
  }

  /**
   * 문서나 선택이 바뀐 시점에만 양 끝점 조회
   * @param id 현재 문서에서 선택한 경로 식별자
   * @returns 선택 경로의 화면 투영에 필요한 기준점과 방향
   */
  const resolveEdge = (id?: string) => {
    if (!mapDocument || id === undefined) return
    const edge = mapDocument.edges.find((item) => item.id === id)
    if (!edge) return
    const from = mapDocument.nodes.find((node) => node.id === edge.from)
    const to = mapDocument.nodes.find((node) => node.id === edge.to)
    if (from && to) return { from, to, direction: edge.direction }
  }

  // 이동과 확대 중 프레임마다 전체 경로를 재탐색하지 않도록 투영 기준 보관
  let edgeOverlay: ReturnType<typeof resolveEdge>

  /**
   * 경로 선택 변경 시 기존 토폴로지를 유지하고 오버레이만 갱신
   * @param id 선택된 경로 식별자 또는 해제 시 생략
   */
  const setSelectedEdge = (id?: string) => {
    selectedEdgeId = id
    edgeOverlay = resolveEdge(id)
    requestRender()
  }

  /**
   * 현재 문서의 도형을 구성하고 선택 및 표시 상태를 재적용하는 렌더링 문서 교체
   *
   * @param map 기준 노드와 경로 및 포트를 포함하는 지도 문서
   */
  const setDocument = (map: MapDocument, theme = mapTheme) => {
    if (mapDocument === map && mapTheme === theme) return
    if (mapTheme.projectGrid !== theme.projectGrid) {
      const config = theme.projectGrid
      const vertices: number[] = []
      if (config) {
        const left = config.x - config.width / 2
        const bottom = config.y - config.height / 2
        const right = left + config.width * config.columns
        const top = bottom + config.height * config.rows
        for (let i = 0; i <= config.columns; i++) {
          const x = left + config.width * i
          vertices.push(x, bottom, -10, x, top, -10)
        }
        for (let i = 0; i <= config.rows; i++) {
          const y = bottom + config.height * i
          vertices.push(left, y, -10, right, y, -10)
        }
      }
      grid.geometry.dispose()
      grid.geometry = new THREE.BufferGeometry().setAttribute(
        'position',
        new THREE.Float32BufferAttribute(config ? vertices : positions, 3),
      )
      grid.scale.set(1, 1, 1)
      grid.position.set(0, 0, 0)
    }
    mapTheme = theme
    cancelInteraction()
    mapDocument = map
    updateDrawing()
    scene.background = new THREE.Color(mapTheme.background)
    ;(grid.material as THREE.LineBasicMaterial).color
      .set(mapTheme.grid)
      .lerp(new THREE.Color(mapTheme.background), 0.5)
    clearTopology()
    const topology = createMapTopology(map, mapTheme, true)
    topologyGroup.add(...[...topology.group.children])
    nodeMesh = topology.nodeMesh
    nodeBorders =
      (topologyGroup.getObjectByName('node-borders') as THREE.InstancedMesh | undefined) ?? null
    updateTopologyNodeSize = topology.updateNodeDisplaySize
    updateNodeDisplaySize()
    portMesh = topology.portMesh
    basePortColors = new Float32Array(portMesh.geometry.getAttribute('color').array)
    if (portDisplayType) setPortDisplayType(portDisplayType)
    setLayers(visibleLayers)
    setSelectedEdge(selectedEdgeId)
    setAreaSelection(selectedNodeIds)
  }
  /**
   * 지도 테마를 교체하고 기존 문서를 다시 구성하는 색상 및 표시 설정 적용
   *
   * @param theme 원본 지도 색상과 크기 및 선 두께 설정
   */
  const setTheme = (theme: ReturnType<typeof mgsTheme>) => {
    if (mapDocument) setDocument(mapDocument, theme)
    else mapTheme = theme
  }
  /**
   * 지도 객체별 가시성을 변경하고 선택 강조를 다시 적용하는 표시 레이어 반영
   *
   * @param layers 지도 객체별 표시 여부와 라벨 표시 옵션
   */
  const setLayers = (layers: Layers) => {
    visibleLayers = { ...layers }
    mapLabels = mapDocument ? createMapLabels(mapDocument, visibleLayers, mapTheme, true) : []
    grid.visible = layers.grid
    if (nodeMesh) nodeMesh.visible = layers.nodes
    if (portMesh) portMesh.visible = layers.ports
    const captions = topologyGroup.getObjectByName('port-captions')
    if (captions) captions.visible = layers.ports && !!layers.portCaptions
    if (nodeBorders) nodeBorders.visible = layers.nodes
    const edges = topologyGroup.getObjectByName('edges')
    if (edges) edges.visible = layers.edges
    const arrows = topologyGroup.getObjectByName('arrows')
    if (arrows) arrows.visible = layers.edges
    const headings = topologyGroup.getObjectByName('vehicle-headings')
    if (headings) headings.visible = layers.edges && !!layers.vehicleHeadings
    setSelected(selectedId)
    setSelectedPort(selectedPortId)
  }
  /**
   * 현재 선택 대상과 강조 표시 또는 이동 핸들을 갱신하는 렌더러 선택 반영
   *
   * @param id 조회하거나 편집할 대상의 고유 식별자
   */
  const setSelected = (id: number | null) => {
    selectedId = id
    const node = mapDocument?.nodes.find((item) => item.id === id)
    highlightMesh.visible = !!node && visibleLayers.nodes
    if (node) highlightMesh.position.set(node.x, node.y, 15)
    requestRender()
  }
  /** 그룹에 속한 포트는 화면에 나타난 그룹 외곽으로 강조하는 선택 표시 */
  const setSelectedPort = (id: string | null) => {
    selectedPortId = id
    const target =
      id === null
        ? undefined
        : (mapDocument?.portGroups?.find((group) => group.portIds.includes(id)) ??
          mapDocument?.ports.find((port) => port.id === id))
    portOutline.visible = !!target && visibleLayers.ports
    if (target) {
      portOutline.position.set(target.x, target.y, 98)
      portOutline.scale.set((target.width ?? 420) + 30, (target.height ?? 260) + 30, 1)
    }
    requestRender()
  }
  /**
   * 현재 표시 범위에 속한 노드 객체 반환
   *
   * @param ids 중복 여부를 확인할 식별자 목록
   */
  const nodesForIds = (ids: number[]) => {
    const unique = new Set(ids)
    return unique.size ? (mapDocument?.nodes.filter((node) => unique.has(node.id)) ?? []) : []
  }

  /** 원본 임시 레이어를 공유하는 선점 제외 및 분기점 표시 캐시 갱신 */
  const setReviewNodes = (ids: number[], boundaries: { id: number; lines: number }[]) => {
    boundaryLines = new Map(boundaries.map((row) => [row.id, row.lines]))
    reviewNodes = nodesForIds(boundaries.length ? [...boundaryLines.keys()] : ids)
    requestRender()
  }

  /** 다중 선택 표시 갱신 */
  const setAreaSelection = (ids: number[]) => {
    selectedNodeIds = ids
    selectedNodes = nodesForIds(ids)
    requestRender()
  }
  /**
   * 지도와 표시 객체의 범위를 사용 가능한 화면에 맞추는 카메라 맞춤
   *
   * @param alternate 원본의 여백 없는 맞춤 규칙의 적용 여부
   */
  /**
   * 저장 좌표와 화면 중심을 유지하며 카메라를 사분 회전
   * @param turns 시계 방향으로 적용할 직각 회전 횟수
   */
  const setViewRotation = (turns: number) => {
    viewTurns = turns
    camera.rotation.set(0, 0, (turns * Math.PI) / 2)
    requestRender()
  }

  /** 회전 및 여백을 반영한 화면 맞춤 계산 */
  const applyFit = (alternate: boolean) => {
    if (!mapDocument) return
    const view = mgsFit(
      mapDocument,
      viewTurns % 2 ? viewportHeight : viewportWidth,
      viewTurns % 2 ? viewportWidth : viewportHeight,
      alternate ? 0 : 150,
      alternate ? -180 : 0,
    )
    camera.up.set(0, 1, 0)
    camera.far = 20000
    camera.position.set(view.x, view.y, 10000)
    setViewRotation(viewTurns)
    setScale(view.scale)
    requestRender()
  }

  /** 수동 이동과 확대가 이전 화면 맞춤보다 우선하도록 예약 해제 */
  const finishFit = () => {
    if (fitFrame) cancelAnimationFrame(fitFrame)
    fitFrame = 0
    pendingFit = undefined
  }

  /** 같은 프레임의 ResizeObserver 처리까지 맞춤 의도를 유지한 뒤 기존 배율 보존 */
  const fit = (alternate = false) => {
    if (disposed || !mapDocument) return
    finishFit()
    pendingFit = alternate
    applyFit(alternate)
    fitFrame = requestAnimationFrame(() => {
      fitFrame = requestAnimationFrame(finishFit)
    })
  }
  /**
   * 지정 노드 위치를 화면 중심으로 옮기는 선택 대상 시점 이동
   *
   * @param id 조회하거나 편집할 대상의 고유 식별자
   */
  const focus = (id: number) => {
    finishFit()
    const node = mapDocument?.nodes.find((item) => item.id === id)
    if (!node) return
    const middle = screenToWorld(viewportWidth / 2, viewportHeight / 2)
    camera.position.x += node.x - middle.x
    camera.position.y += node.y - middle.y
    requestRender()
  }
  /**
   * 현재 화면 중심을 유지하면서 지정 비율만큼 확대 또는 축소하는 배율 변경
   *
   * @param factor 현재 배율에 적용할 확대 또는 축소 배수
   */
  const zoomBy = (factor: number) => {
    finishFit()
    const before = screenToWorld(viewportWidth / 2, viewportHeight / 2)
    setScale(getScale() * factor)
    const after = screenToWorld(viewportWidth / 2, viewportHeight / 2)
    camera.position.x += before.x - after.x
    camera.position.y += before.y - after.y
    requestRender()
  }
  /**
   * 현재 직교 카메라 범위에서 원본 지도 화면 배율을 계산하는 배율 조회
   * @returns 현재 직교 카메라의 지도 표시 배율
   */
  const getScale = () => {
    return (camera.zoom * viewportHeight) / 800
  }
  /** 축소해도 원형 노드와 선택 표시가 화면에서 사라지지 않도록 공용 도형 크기 보정 */
  const updateNodeDisplaySize = () => {
    const pixelsPerUnit = getScale() / 10
    updateTopologyNodeSize?.(pixelsPerUnit)
    highlightMesh.scale.setScalar(
      Math.max(mapDraftSymbolScale(mapDocument ?? undefined), 8 / (150 * pixelsPerUnit)),
    )
  }
  /**
   * 원본 지도 배율 범위를 적용하고 카메라 및 확대 표시를 갱신하는 배율 반영
   *
   * @param value 현재 처리 단계에서 검증하거나 반영할 입력 값
   */
  const setScale = (value: number) => {
    camera.zoom =
      (Math.max(0.01, Math.min(mapDocument?.units === 'px' ? 40 : 5, value)) * 800) / viewportHeight
    camera.updateProjectionMatrix()
    updateNodeDisplaySize()
    events.zoom(getScale())
  }
  /**
   * 뷰포트 픽셀 위치의 광선과 지도 평면의 교점을 계산하는 지도 좌표 변환
   *
   * @param x 지도 또는 모델 기준 가로 좌표
   * @param y 지도 또는 모델 기준 세로 좌표
   * @returns 입력 위치와 지도 평면이 만나는 지도 좌표
   */
  const screenToWorld = (x: number, y: number) => {
    camera.updateMatrixWorld()
    const ndc = toNdc(x, y, viewportWidth, viewportHeight)
    raycaster.setFromCamera(pointer.set(ndc.x, ndc.y), camera)
    return raycaster.ray.intersectPlane(plane, new THREE.Vector3()) ?? new THREE.Vector3()
  }
  /**
   * 중복 프레임 예약을 합치고 도형과 라벨을 함께 그리는 화면 갱신 예약
   */
  const requestRender = () => {
    if (disposed || animationFrame || renderPaused) return
    animationFrame = requestAnimationFrame(() => {
      animationFrame = 0
      if (renderPaused) return
      const centre = screenToWorld(viewportWidth / 2, viewportHeight / 2)
      const left = screenToWorld(0, viewportHeight / 2)
      const right = screenToWorld(viewportWidth, viewportHeight / 2)
      const scale = viewStep(left.distanceTo(right), viewportWidth) / 500
      if (!mapTheme.projectGrid) {
        grid.scale.set(scale, scale, 1)
        grid.position.set(
          Math.round(centre.x / (500 * scale)) * 500 * scale,
          Math.round(centre.y / (500 * scale)) * 500 * scale,
          0,
        )
      }
      renderer.render(scene, camera)
      drawLabels()
    })
  }

  /** 렌더러의 현재 투영과 선택 표시 캐시 전달 */
  const drawLabels = () =>
    paintOverlay({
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
    })
  /**
   * 기존 노드와 포트 및 경로의 도형과 재질을 해제하는 토폴로지 자원 정리
   */
  const clearTopology = () => {
    releaseTopology(topologyGroup)
    basePortColors = undefined
    nodeMesh = null
    nodeBorders = null
    updateTopologyNodeSize = undefined
    portMesh = null
  }
  /**
   * 이벤트와 관찰자 및 렌더링 버퍼를 해제하고 생성한 화면 요소를 제거하는 렌더러 자원 정리
   */
  const dispose = () => {
    if (disposed) return
    disposed = true
    drawingPlane.geometry.dispose()
    releaseDrawing()
    drawingPlane.material.dispose()
    curvePreview.geometry.dispose()
    curvePreview.material.dispose()
    nodePlacementGuides.geometry.dispose()
    nodePlacementGuides.material.dispose()
    nodePlacementPoint.geometry.dispose()
    nodePlacementPoint.material.dispose()
    pathPlanPreview.geometry.dispose()
    pathPlanPreview.material.dispose()
    clearVehiclePreviews()
    vehicleOutline.dispose()

    finishFit()
    input.dispose()
    cancelAnimationFrame(animationFrame)
    observer.disconnect()
    window.removeEventListener('resize', resizeViewport)
    const canvas = renderer.domElement
    canvas.removeEventListener('webglcontextlost', contextLost)
    clearTopology()
    grid.geometry.dispose()
    ;(grid.material as THREE.Material).dispose()
    highlightMesh.geometry.dispose()
    highlightMesh.material.dispose()
    portOutline.geometry.dispose()
    portOutline.material.dispose()
    scene.clear()
    renderer.dispose()
    canvas.remove()
    labelCanvas.remove()
  }
  scene.background = new THREE.Color('#0d151e')
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
  renderer.domElement.setAttribute(
    'aria-label',
    '지도 편집 영역: 왼쪽 클릭 노드 선택, 왼쪽 드래그 영역 선택·해제, 스페이스와 왼쪽 드래그 또는 휠 버튼 드래그 화면 이동, 오른쪽 클릭 편집 메뉴, 더블클릭 위치 확대',
  )
  renderer.domElement.tabIndex = 0
  labelCanvas.className = 'map-labels'

  host.append(renderer.domElement, labelCanvas)
  camera.position.set(0, 0, 10000)
  camera.lookAt(0, 0, 0)
  const positions: number[] = []
  for (let n = -50000; n <= 50000; n += 500)
    positions.push(n, -50000, -10, n, 50000, -10, -50000, n, -10, 50000, n, -10)
  grid = new THREE.LineSegments(
    new THREE.BufferGeometry().setAttribute(
      'position',
      new THREE.Float32BufferAttribute(positions, 3),
    ),
    new THREE.LineBasicMaterial({
      color: 0x24313d,
      depthWrite: false,
    }),
  )
  grid.renderOrder = -200
  highlightMesh.renderOrder = 10
  highlightMesh.visible = false
  portOutline.visible = false
  portOutline.renderOrder = 11
  scene.add(
    grid,
    topologyGroup,
    highlightMesh,
    portOutline,
    curvePreview,
    nodePlacementGuides,
    nodePlacementPoint,
    pathPlanPreview,
    drawingPlane,
    vehiclePreviews,
  )
  const canvas = renderer.domElement

  const input = bindMapInput({
    host,
    canvas,
    camera,
    events,
    onNavigate: finishFit,
    screenToWorld,
    getScale,
    setScale,
    requestRender,
    bounds: () => ({ viewportWidth, viewportHeight }),
    documentData: () => (visibleLayers.nodes ? mapDocument : undefined),
  })
  const { setTool, setCrosshair, cancelInteraction } = input
  canvas.addEventListener('webglcontextlost', contextLost)
  observer = new ResizeObserver(() => resizeViewport())
  observer.observe(host)
  window.addEventListener('resize', resizeViewport)
  resizeViewport()
  /**
   * 현재 도형과 라벨을 하나의 이미지로 합성하는 지도 화면 캡처
   * @returns 현재 지도 화면의 PNG 데이터 주소
   */
  const capture = () => {
    renderer.render(scene, camera)
    drawLabels()
    const output = document.createElement('canvas')
    output.width = renderer.domElement.width
    output.height = renderer.domElement.height
    const context = output.getContext('2d')
    if (!context) throw new Error('지도 캡처 화면을 만들 수 없습니다.')
    context.drawImage(renderer.domElement, 0, 0)
    context.drawImage(labelCanvas, 0, 0, output.width, output.height)
    return output.toDataURL('image/png')
  }
  return {
    capture,
    addVehiclePreview,
    clearVehiclePreviews,
    /** 문서와 편집 상태를 유지하며 화면 갱신만 중단하거나 재개하는 렌더링 전환 */
    setRenderPaused: (paused: boolean) => {
      renderPaused = paused
      if (!paused) requestRender()
    },
    setCurvePreview,
    setNodePlacementPreview,
    setPathPlanPreview,
    setCrosshair,
    setPortDisplayType,
    setViewRotation,
    setDrawingVisible,
    previewDrawing,
    setDocument,
    setTheme,
    setLayers,
    getScale,
    setTool,
    setSelected,
    setSelectedPort,
    setSelectedEdge,
    setAreaSelection,
    setReviewNodes,
    fit,
    focus,
    zoomBy,
    cancelInteraction,
    dispose,
  }
}
