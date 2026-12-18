/**
 * 파일명: FacilityScene.ts
 * 설명: 기준 지도와 설비 모델 및 포트 선택과 변환 핸들을 관리하는 렌더러
 * 작성자: 이희원
 * 작성일자: 2026-11-18
 */
import { readSceneResource } from '@/entities/facility/api/sceneResources.ts'
import {
  createMapLabels,
  paintMapLabel,
  MIN_MAP_LABEL_PIXELS,
} from '@/entities/map/lib/createMapLabels.ts'
import { createSpacePan } from '@/shared/lib/input/spacePan.ts'
import * as THREE from 'three'
import { releaseLookup } from '@/entities/facility/lib/rendererLookup.ts'
import { GlbModelCache, validateLoadedFacilityBudget } from '@bem/map3d/glb'
import { createFacilityBatches, placementTransform } from './facilityBatches.ts'
import { createFacilityCamera } from './facilityCamera.ts'
import { createFacilityLighting } from './facilityLighting.ts'
import { createFacilityPicking } from './facilityPicking.ts'
import { FloorReflection, applyFloorReflection } from './floorReflection'

import {
  type FacilityAsset,
  type FacilityDocument,
  type FacilityInstance,
  type Point3,
  carryAttachedInstance,
  facilityCutawayRole,
  resolveFacilityInstance,
  wallLocalPoint,
  wallMountFrame,
  wallWorldPoint,
  facilityScaleLimits,
  wallBody,
  wallDoorLimits,
  canDrawFloorMarking,
  floorMarkingPointCount,
  MAX_FLOOR_POINTS,
  type FloorArea,
  type FloorMarkingDraft,
  type FloorPoint,
} from '@bem/map3d'
import { facilityModelBounds } from '@/entities/facility/facilityDimensions.ts'
import { prepareWallSplit, type WallSplit } from './editableWall.ts'
import { projectWallMounts, shiftWallObject } from '@/entities/facility/model/buildingProjection.ts'
import { surfaceHit, surfacePose } from './surfacePlacement.ts'
import { wallEndPoints } from '@/entities/facility/model/buildingPlacement.ts'
import { createMapTopology } from '@/entities/map/lib/createMapTopology.ts'
import { cropLayoutImage } from '@/entities/map/lib/cropLayoutImage.ts'
import { DEFAULT_LAYERS, type Layers, mgsTheme } from '@/entities/map/model/view.ts'
import { layoutCorners } from '@/entities/map/model/interaction.ts'

import type { MapDocument } from '@/entities/map/model/map.ts'

import { getWallOverlapPass } from '@/widgets/facility-studio/lib/wallOverlapPass.ts'
import { createFloorMarkingMesh, createFloorSurfaces } from '@bem/map3d/floor-surfaces'
import { drawFacilityRulers } from '@/widgets/facility-studio/lib/facilityRulers.ts'

import { buildingPick, type BuildingInput } from './buildingPick.ts'
import { snapMeasureHit } from '@/widgets/facility-studio/lib/measureSnap.ts'
import { createDirectTransform } from '@/widgets/facility-studio/lib/directTransform.ts'
import { createOpeningHandles, type OpeningTarget } from './openingHandles.ts'
import { lightLimit, type Layout } from '@/entities/facility/model/lightLayout.ts'
import { createPlanGuide } from './planGuide.ts'
import { createFloorInteraction } from './floorInteraction.ts'
import { createSelectionOutline } from '@/widgets/facility-studio/lib/selectionOutline.ts'
import {
  defaultTransformSnap,
  roundPosition,
  snapToStep,
  type TransformSnapStep,
} from '@/widgets/facility-studio/lib/transformSnap.ts'

import {
  resizeFacilitySelection,
  selectionResizeTargets,
} from '@/features/facility-editor/model/selectionResize.ts'

type BuildingRole = 'wall' | 'ceiling'

type FacilitySceneTool =
  | 'model'
  | 'select'
  | 'paint'
  | 'place'
  | 'attach'
  | 'measure'
  | 'wall'
  | 'mount'
  | 'floor'
  | 'ceiling'
  | 'lighting'

/** 확정 좌표와 동일한 벽 윤곽 및 모델 배치 미리보기 정보 */
export type WallMountPreview = {
  position: Point3
  rotation: number
  dimensions?: { left: number; sill: number; width: number; height: number }
  wall: { position: Point3; size: Point3; rotation: number }
}
/**
 * 기준 지도와 설비 모델을 합성하는 삼차원 렌더러 생성
 * 포트 기준 배치와 이동 핸들 및 시점 조작을 독립적으로 관리하는 편집 화면 구성
 *
 * @param host 렌더러와 라벨 요소를 부착할 화면 컨테이너
 * @param callbacks 선택과 배치 및 좌표 변경을 외부 상태에 전달하는 이벤트 묶음
 * @returns 모델과 기준 지도를 갱신하고 선택 및 자원을 관리하는 렌더러 공개 함수 묶음
 */
export const createFacilityScene = (
  host: HTMLElement,
  callbacks: {
    error(message: string): void
    select(ids: string[], operation: 'replace' | 'add' | 'toggle'): void
    selectFloor(id: string): void
    preview(instance: FacilityInstance): void
    lightMode(): Layout
    lightPoints: (end?: FloorPoint, origin?: FloorPoint) => FloorPoint[]
    finishLights(): void
    openingTarget(): OpeningTarget | undefined
    changeOpening(opening: OpeningTarget['opening']): void
    finishPlan(): void
    place(x: number, y: number): void
    applyFloor(points: FloorPoint[], area?: FloorArea): void
    placeAtPort(id: string): void
    openingGuide(
      part: FacilityInstance,
      point: Point3,
      normal: Point3,
      free: boolean,
      end?: Point3,
    ): { lines: THREE.Vector3[]; label: string } | undefined
    sketchOpening(id: string, point: Point3, normal: Point3, free: boolean, end?: Point3): void
    attachOpening(
      id: string,
      point: Point3,
      free: boolean,
      commit: boolean,
      start?: Point3,
    ):
      | {
          position: Point3
          rotation: number
          size: Point3
          sill: number
          left: number
          reason: string
        }
      | undefined
    allowSurfaceMount(): boolean
    preferPort(): boolean
    editSolid(id: string): void
    editWall(id: string, split?: WallSplit): void
    copyAt(id: string, position: Point3): boolean
    buildingMode(): boolean
    placeSurface(
      asset: FacilityAsset,
      hostId: string | undefined,
      position: Point3,
      rotation: number,
    ): void
    mountWall(
      id: string,
      point: Point3,
      free: boolean,
      commit: boolean,
      automaticAsset?: FacilityAsset,
    ): WallMountPreview | undefined
    moveSelection(x: number, y: number): boolean
    resizeSelection(anchor: Point3, factor: number): boolean
    doorSwingAssets(ids: string[]): void
    measurePoint(point: Point3): void
    move(
      id: string,
      position: {
        x: number
        y: number
        z: number
      },
      rotation: number,
      scale: { x: number; y: number; z: number },
    ): boolean
  },
) => {
  const viewportHost = host
  const events = callbacks
  const view = createFacilityCamera(host, (distance) => paintFrame(distance))
  const {
    scene,
    renderer,
    camera,
    controls,
    requestRender,
    resizeViewport,
    labels,
    grid,
    minorGrid,
    gridSize,
    gridDivisions,
  } = view
  const editPolarLimit = controls.maxPolarAngle
  const wallOverlap = getWallOverlapPass(renderer)
  const selectionOutline = createSelectionOutline(renderer)
  const lighting = createFacilityLighting(scene, renderer)
  const { reflections, fixtures, siteFloor, light, fill } = lighting
  let siteView: { position: THREE.Vector3; target: THREE.Vector3 } | undefined
  let siteLightingDirty = true
  const floorReflection = new FloorReflection()

  const buildingGuide = new THREE.LineSegments(
    new THREE.BufferGeometry(),
    new THREE.LineBasicMaterial({
      color: 0x718eac,
      transparent: true,
      opacity: 0.62,
      depthWrite: false,
      toneMapped: false,
    }),
  )
  buildingGuide.name = 'facility-building-guide'
  buildingGuide.visible = false
  const selectionBounds = new THREE.Box3()
  // 선택 구조물에 연결된 부착물을 포함하는 일괄 조절 범위
  const groupBounds = new THREE.Box3()
  const groupTransform = new THREE.Matrix4()
  let resizeTargets: ReturnType<typeof selectionResizeTargets>
  const selectionProjections = new Map<string, { bounds: THREE.Box3; transform: THREE.Matrix4 }>()
  let selectionGeometryDirty = false
  const batchOutline = new THREE.LineSegments(
    new THREE.BufferGeometry(),
    new THREE.LineBasicMaterial({
      color: 0x57d4be,
      depthTest: false,
      depthWrite: false,
      transparent: true,
      opacity: 0.85,
    }),
  )
  batchOutline.renderOrder = 10
  batchOutline.visible = false
  batchOutline.frustumCulled = false
  const floorFootprints = new THREE.LineSegments(
    new THREE.BufferGeometry(),
    new THREE.LineBasicMaterial({
      color: 0x57d4be,
      depthWrite: false,
      depthTest: false,
      transparent: true,
      opacity: 0.76,
    }),
  )
  floorFootprints.name = 'facility-selection-footprints'
  floorFootprints.renderOrder = 10
  floorFootprints.visible = false
  floorFootprints.frustumCulled = false
  const marquee = document.createElement('div')
  marquee.className = 'facility-marquee'
  marquee.hidden = true
  let ground = new THREE.Group()
  let updateMapNodeSize: ((pixelsPerUnit: number) => void) | undefined
  const floorSurfaces = createFloorSurfaces(0.001, reflections.texture, () => requestRender())

  const registry = createFacilityBatches({ reflections, fixtures, wallOverlap, floorSurfaces })
  const {
    models,
    instanceBindings,
    instanceBounds,
    placementRoots,
    seeThroughInstances,
    box,
    previewed,
    planDocumentUpdate,
  } = registry
  let paintDraft: FloorMarkingDraft | undefined
  let paintPointer: PointerEvent | undefined
  let paintMesh: ReturnType<typeof createFloorMarkingMesh> | undefined
  let paintPreviewDirty = false
  const floorPositions = new THREE.BufferAttribute(new Float32Array((MAX_FLOOR_POINTS + 1) * 3), 3)
  floorPositions.setUsage(THREE.DynamicDrawUsage)
  const floorOutlineGeometry = new THREE.BufferGeometry().setAttribute('position', floorPositions)
  floorOutlineGeometry.setDrawRange(0, 0)
  const floorOutline = new THREE.Line(
    floorOutlineGeometry,
    new THREE.LineBasicMaterial({ color: 0x25cfbb, depthWrite: false }),
  )
  floorOutline.visible = false
  floorOutline.frustumCulled = false
  const measurement = new THREE.Group()
  measurement.name = 'facility-measurement'
  const measurementPositions = new THREE.BufferAttribute(new Float32Array(6), 3)
  const measurementGeometry = new THREE.BufferGeometry().setAttribute(
    'position',
    measurementPositions,
  )
  measurementGeometry.setDrawRange(0, 0)
  const measurementLine = new THREE.Line(
    measurementGeometry,
    new THREE.LineBasicMaterial({
      color: 0xf3a93b,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
    }),
  )
  const measurementPoints = new THREE.Points(
    measurementLine.geometry,
    new THREE.PointsMaterial({
      color: 0xf3a93b,
      size: 8,
      sizeAttenuation: false,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
    }),
  )
  const edgePositions = new THREE.BufferAttribute(new Float32Array(6), 3)
  const snapEdge = new THREE.Line(
    new THREE.BufferGeometry().setAttribute('position', edgePositions),
    new THREE.LineBasicMaterial({
      color: 0x45e7a1,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
    }),
  )
  snapEdge.name = 'measurement-snap-edge'
  const snapPositions = new THREE.BufferAttribute(new Float32Array(3), 3)
  const snapPoint = new THREE.Points(
    new THREE.BufferGeometry().setAttribute('position', snapPositions),
    new THREE.PointsMaterial({
      color: 0x45e7a1,
      size: 11,
      sizeAttenuation: false,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
    }),
  )
  snapPoint.name = 'measurement-snap-point'
  for (const object of [measurementLine, measurementPoints, snapEdge, snapPoint])
    object.frustumCulled = false
  snapEdge.visible = snapPoint.visible = false
  snapEdge.renderOrder = 13
  snapPoint.renderOrder = 14
  measurement.add(measurementLine, measurementPoints, snapEdge, snapPoint)
  measurementLine.renderOrder = measurementPoints.renderOrder = 12
  measurement.visible = false
  const measurementLabel = document.createElement('output')
  measurementLabel.className = 'facility-measure-label'
  measurementLabel.dataset.testid = 'measure-distance'
  measurementLabel.hidden = true
  const measurementScreenStart = new THREE.Vector3()
  const measurementScreenEnd = new THREE.Vector3()
  const measureFormat = new Intl.NumberFormat('ko-KR', { maximumFractionDigits: 1 })
  let measuredPoints: Point3[] = []
  let measurementPointer: PointerEvent | undefined
  const floorPlan = new THREE.Mesh(
    new THREE.PlaneGeometry(1, 1),
    new THREE.MeshBasicMaterial({
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
      // 지도의 선과 시설보다 먼저 합성하면서 원본 도면의 투명도를 유지
      blending: THREE.CustomBlending,
    }),
  )
  floorPlan.name = 'facility-floor-plan'
  floorPlan.visible = false
  // 바닥 마감 위에서 도면을 읽고 그 위에 격자와 지도 객체 표시
  floorPlan.renderOrder = -155
  let floorPlanImageKey = ''
  let floorPlanGeneration = 0
  let floorPlanVisible: boolean | undefined
  let mapDocument: MapDocument | undefined = undefined
  let portMeshes: THREE.Object3D[] = []

  let visibleLayers: Layers = { ...DEFAULT_LAYERS }
  let mapTheme = mgsTheme()
  let mapLabels: ReturnType<typeof createMapLabels> = []
  const projectedLabel = new THREE.Vector3()
  const viewLabel = new THREE.Vector3()

  const noBuildingRoles = new Map<string, BuildingRole>()
  let buildingRoles = noBuildingRoles
  let outlinedStructures = noBuildingRoles
  let buildingGuideDirty = true
  let equipmentGuides = false
  /** 구조 배치에서 천장과 종속 모델만 윤곽 처리하는 표시 상태 관리 */
  let ceilingGuides = false
  let ceilingStructures = noBuildingRoles

  const labelRay = new THREE.Ray()
  const labelIntersection = new THREE.Vector3()
  const labelFrustum = new THREE.Frustum()
  const labelProjection = new THREE.Matrix4()

  const wallPreview = new THREE.Mesh(
    box,
    new THREE.MeshBasicMaterial({
      color: 0x00a990,
      transparent: true,
      opacity: 0.65,
      depthTest: false,
      depthWrite: false,
    }),
  )
  wallPreview.name = 'facility-wall-preview'
  wallPreview.renderOrder = 9
  wallPreview.visible = false
  // 점 버퍼를 재사용해 마우스를 움직이는 동안 실제 GLB 생성 방지
  const dots = new THREE.BufferAttribute(new Float32Array(lightLimit * 3), 3)
  const layoutPreview = new THREE.Points(
    new THREE.BufferGeometry().setAttribute('position', dots),
    new THREE.PointsMaterial({
      color: wallPreview.material.color,
      size: 9,
      sizeAttenuation: false,
      depthTest: false,
      depthWrite: false,
    }),
  )
  layoutPreview.name = 'light-layout-preview'
  layoutPreview.visible = false
  layoutPreview.frustumCulled = false
  layoutPreview.renderOrder = 12
  const sides = [wallPreview, wallPreview.clone(), wallPreview.clone(), wallPreview.clone()]
  for (const side of sides.slice(1)) side.name = 'wall-return-preview'
  let wallDraft: { start: FloorPoint; thickness: number; rectangle: boolean } | undefined
  let wallPointer: Pick<PointerEvent, 'clientX' | 'clientY' | 'altKey'> | undefined
  // 확정된 직선 벽의 끝면 중심 좌표
  let wallEnds: { id: string; point: Point3; height: number }[] = []
  const mountGhost = new THREE.Group()
  mountGhost.name = 'facility-wall-mount-preview'
  mountGhost.visible = false
  mountGhost.renderOrder = 10
  const mountMaterial = new THREE.MeshBasicMaterial({
    color: 0x00c8b0,
    transparent: true,
    opacity: 0.44,
    depthTest: false,
    depthWrite: false,
  })
  const mountOutline = new THREE.LineSegments(
    new THREE.EdgesGeometry(box),
    new THREE.LineBasicMaterial({
      color: 0x00c8b0,
      depthTest: false,
    }),
  )
  mountOutline.name = 'facility-wall-mount-outline'
  mountOutline.visible = false
  type MountPointer = Pick<PointerEvent, 'clientX' | 'clientY' | 'altKey'>
  let mountPointer: MountPointer | undefined
  let mountAsset: FacilityAsset | undefined
  let mountBounds: THREE.Box3 | undefined
  // 광선이 다른 물체를 지나더라도 시작한 벽면에서만 드래그 치수 계산
  let openingDrag: { id: string; start: Point3; plane: THREE.Plane; pointerId: number } | undefined
  const openingPreview = new THREE.Mesh(box, mountMaterial.clone())
  openingPreview.name = 'facility-opening-preview'
  openingPreview.visible = false
  openingPreview.renderOrder = 10
  const placementLabel = document.createElement('output')
  placementLabel.className = 'facility-measure-label'
  placementLabel.dataset.testid = 'placement-dimensions'
  placementLabel.hidden = true
  const attachments = new Map<string, FacilityInstance[]>()
  const openingModels = new Set<string>()

  /** 선택 조명의 방향과 배광 범위를 고정 버퍼로 표시하는 안내선 구성 */
  const lightGuidePositions = new Float32Array(222)
  const lightGuide = new THREE.LineSegments(
    new THREE.BufferGeometry().setAttribute(
      'position',
      new THREE.BufferAttribute(lightGuidePositions, 3),
    ),
    new THREE.LineBasicMaterial({
      color: 0xffa928,
      depthTest: false,
      depthWrite: false,
      transparent: true,
      opacity: 0.8,
    }),
  )
  lightGuide.name = 'facility-light-direction-guide'
  lightGuide.frustumCulled = false
  lightGuide.visible = false
  lightGuide.renderOrder = 12
  scene.add(lightGuide)

  const glbCache = new GlbModelCache()
  /** 연습 장면 전환 중 원래 설계의 모델 캐시 보존 */
  let retainedAssets: FacilityAsset[] = []
  let documentGeneration = 0
  let closed = false
  let mountGeneration = 0
  let pointerId: number | undefined
  // 현재 캐시의 자산 목록과 별도로 진행 중인 문서 준비 여부 추적
  let pendingAssets = false
  let facilityDocument: FacilityDocument | undefined
  let requestedDocument: FacilityDocument | undefined
  const emptyPorts: MapDocument['ports'] = []
  let drawnPorts = emptyPorts
  let selectedId: string | null = null
  let selectedIds: string[] = []
  let snapStep: TransformSnapStep = defaultTransformSnap
  let placing = false
  let toolMode: FacilitySceneTool = 'select'

  let down = { x: 0, y: 0 }
  let selectionDrag: { id: number; additive: boolean } | undefined
  let moveDrag:
    | {
        id: number
        instances: FacilityInstance[]
        reference: FacilityInstance
        start: THREE.Vector3
        offset?: FloorPoint & { z?: number }
        wallDrag?: ReturnType<typeof createWallDrag>
        copy: boolean
        snapped?: boolean
        pointer?: PointerEvent
      }
    | undefined
  let downWasSpace = false
  const { ray, plane, setPointerRay, firstModelHit, dragBounds, selectInArea } =
    createFacilityPicking(renderer, camera, registry, (id) => outlinedStructures.has(id))
  // 배치 메시와 독립된 작업 윤곽 버퍼 재사용
  const sketchPositions = new THREE.BufferAttribute(new Float32Array(256 * 24), 3)
  const sketchLines = new THREE.LineSegments(
    new THREE.BufferGeometry().setAttribute('position', sketchPositions),
    snapEdge.material,
  )
  sketchLines.frustumCulled = false
  sketchLines.visible = false
  sketchLines.renderOrder = 14
  sketchLines.name = 'building-sketch'
  scene.add(sketchLines)
  /** 드래그 중에는 렌더링을 다시 예약하지 않고 현재 프레임의 안내선만 갱신 */
  const drawSketch = (segments: THREE.Vector3[]) => {
    const count = Math.min(segments.length, sketchPositions.count)
    for (let i = 0; i < count; i++) {
      const { x, y, z } = segments[i]
      sketchPositions.setXYZ(i, x * 0.001, y * 0.001, z * 0.001)
    }
    sketchPositions.needsUpdate = true
    sketchLines.geometry.setDrawRange(0, count)
    sketchLines.visible = count > 0
  }

  let input: BuildingInput | undefined

  /** 미리보기와 확정에 동일한 가시 면 및 화면 공차 적용 */
  const dispatchSketch = (event: PointerEvent, phase: 'down' | 'move' | 'up') => {
    if (!input || requestedDocument !== facilityDocument) return
    camera.updateMatrixWorld()
    setPointerRay(event)
    const pick = buildingPick(
      firstModelHit(),
      ray.ray,
      camera,
      renderer.domElement.getBoundingClientRect(),
      event,
      input.mode(),
    )
    input.point(pick, event, phase)
  }
  /** 입력 필드의 키 이벤트와 분리한 캔버스 전용 단축키 */
  const sketchKey = (event: KeyboardEvent) => {
    if (toolMode === 'model' && !siteView) input?.key(event)
  }

  // 선택 경계와 드래그 경계의 독립 관리
  let floorBoundary: FloorPoint[] = []
  let closeFloorBoundary = false

  /** 확정 경계나 드래그 중인 윤곽선을 바닥 위에 표시 */
  const showFloorBoundary = (points: FloorPoint[] = floorBoundary, closed = closeFloorBoundary) => {
    const outline = closed && points.length ? [...points, points[0]] : points
    outline.forEach((p, i) => floorPositions.setXYZ(i, p.x / 1000, p.y / 1000, 0.02))
    floorPositions.needsUpdate = true
    floorOutline.geometry.setDrawRange(0, outline.length)
    floorOutline.visible = !siteView && outline.length > 1
    requestRender()
  }

  /** 평면 입력 방식과 조작 완료 조건을 공유하는 도구 판별 */
  const isPanel = () =>
    toolMode === 'floor' ||
    toolMode === 'ceiling' ||
    (toolMode === 'lighting' && events.lightMode() === 'grid')
  const planActive = () => toolMode === 'wall' || toolMode === 'lighting' || isPanel()
  const guide = createPlanGuide(host, renderer.domElement, requestRender, (point) => {
    if (!siteView && planActive() && wallDraft && requestedDocument === facilityDocument)
      events.place(point.x, point.y)
  })
  let snapLabel = ''
  let dragBoundsPreview: FloorPoint[] | undefined
  const floorInteraction = createFloorInteraction({
    host,
    canvas: renderer.domElement,
    camera,
    pick: (event) => {
      setPointerRay(event)
      return pickFloorPlacement(true)
    },
    step: () => snapStep,
    canResize: () =>
      toolMode === 'select' &&
      !siteView &&
      !spacePan.active() &&
      requestedDocument === facilityDocument,
    preview: (points) => {
      dragBoundsPreview = points
      if (points) showFloorBoundary(points, true)
      else showFloorBoundary()
    },
    dimensions: (pointer, width, height) => guide.show(pointer, width + ' × ' + height + ' mm'),
    anchor: () => wallDraft?.start,
    commit: events.applyFloor,
  })

  /** 카메라가 바뀌어도 측정선의 화면 중앙에 치수 배지를 배치 */
  const drawMeasurementLabel = () => {
    if (siteView || !measurement.visible || measurementGeometry.drawRange.count !== 2) {
      measurementLabel.hidden = true
      return
    }
    const start = measurementScreenStart
      .fromBufferAttribute(measurementPositions, 0)
      .project(camera)
    const end = measurementScreenEnd.fromBufferAttribute(measurementPositions, 1).project(camera)
    const x = (start.x + end.x) / 2
    const y = (start.y + end.y) / 2
    measurementLabel.hidden =
      !Number.isFinite(x) ||
      !Number.isFinite(y) ||
      Math.abs(x) > 1 ||
      Math.abs(y) > 1 ||
      Math.abs(start.z) > 1 ||
      Math.abs(end.z) > 1
    if (measurementLabel.hidden) return
    measurementLabel.style.left = `${(x + 1) * 50}%`
    measurementLabel.style.top = `${(1 - y) * 50}%`
  }
  /** 현재 투영 기준에 맞춰 장면과 화면 오버레이를 같은 프레임에 표시 */
  const paintFrame = (distance: number) => {
    /** 카메라 중심 거리의 지도 배율을 평면 화면과 동일한 노드 크기 보정에 전달 */
    updateMapNodeSize?.(
      (viewportHost.clientHeight * camera.projectionMatrix.elements[5]) / (2 * distance * 1000),
    )
    if (siteLightingDirty) {
      siteLightingDirty = false
      lighting.fitSiteLighting(siteBounds())
    }

    updateBuildingGuide()
    if (toolMode === 'measure' && !siteView) updateMeasurement()
    updateWallPreview()
    updatePaintPreview()
    placementLabel.hidden = true
    openingPreview.visible = false
    if (toolMode === 'attach') sketchLines.visible = false
    if (toolMode === 'attach' && !mountAsset && !siteView && mountPointer && !spacePan.active())
      projectOpening(mountPointer, false)
    if (mountAsset) updateMountPreview()
    if (moveDrag?.wallDrag && moveDrag.pointer) {
      const event = moveDrag.pointer
      setPointerRay(event)
      const result = moveDrag.wallDrag(event.altKey, event.shiftKey)
      if (result) showPlacement(event, dimensionText(result.dimensions))
    }
    openingHandles.draw()
    if (selectionGeometryDirty) updateSelectionBounds()
    floorFootprints.visible =
      models.visible &&
      !siteView &&
      !!floorFootprints.geometry.getAttribute('position') &&
      floorFootprints.geometry.drawRange.count > 0
    // 최초 광원 전환 시 본 화면에서 그림자 맵을 생성한 다음 프레임에 반사 갱신
    const shadowReady = lighting.shadowReady()
    floorReflection.update(renderer, scene, camera, shadowReady)
    wallOverlap.render(scene, camera)
    if (!shadowReady && lighting.shadowReady()) requestRender()
    const activeSelection =
      selectedId && models.visible && !siteView && !outlinedStructures.has(selectedId)
        ? instanceBindings.get(selectedId)
        : undefined
    selectionOutline.render(activeSelection, camera)
    if (canResizeGroup()) {
      directTransform.draw({ bounds: groupBounds, transform: groupTransform }, true)
    } else {
      directTransform.draw(
        canEditDirectly() && activeSelection && !events.openingTarget()
          ? selectionProjections.get(selectedId!)
          : undefined,
      )
    }
    drawMeasurementLabel()
    floorInteraction.draw()
    if (!siteView) {
      drawLabels()
    }
  }
  /**
   * 기준 지도 도형의 버퍼와 재질을 해제한 뒤 바닥 그룹을 비우는 지도 자원 정리
   */
  const clearGround = () => {
    ground.traverse((object) => {
      const mesh = object as THREE.Mesh
      mesh.geometry?.dispose()
      if (mesh.material)
        for (const material of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
          if (material instanceof THREE.MeshBasicMaterial) material.map?.dispose()
          material.dispose()
        }
      if (object instanceof THREE.InstancedMesh) object.dispose()
    })
    ground.clear()
    updateMapNodeSize = undefined
  }
  /** 잘라낸 원본 도면을 기준 맵의 좌표와 회전 그대로 3D 바닥에 표시 */
  const updateFloorPlan = () => {
    const layout = mapDocument?.layout
    floorPlan.visible = false
    if (!layout) {
      floorPlanGeneration++
      floorPlanImageKey = ''
      floorPlan.material.map?.dispose()
      floorPlan.material.map = null
      return
    }
    const corners = layoutCorners(layout)
    floorPlan.position.set(
      (corners[0].x + corners[2].x) / 2000,
      (corners[0].y + corners[2].y) / 2000,
      -0.002,
    )
    floorPlan.scale.set(layout.width / 1000, layout.height / 1000, 1)
    floorPlan.rotation.z = THREE.MathUtils.degToRad(layout.rotation)
    floorPlan.material.opacity = layout.opacity

    const key = `${layout.id}:${JSON.stringify(layout.crop)}`
    if (key === floorPlanImageKey) {
      floorPlan.visible =
        !siteView && (floorPlanVisible ?? layout.visible) && !!floorPlan.material.map
      return
    }
    floorPlanImageKey = key
    const generation = ++floorPlanGeneration
    floorPlan.material.map?.dispose()
    floorPlan.material.map = null
    const image = new Image()
    image.onload = () => {
      if (floorPlanGeneration !== generation) return
      const texture = new THREE.CanvasTexture(cropLayoutImage(image, layout))
      texture.colorSpace = THREE.SRGBColorSpace
      floorPlan.material.map = texture
      floorPlan.material.needsUpdate = true
      floorPlan.visible = !siteView && (floorPlanVisible ?? !!mapDocument?.layout?.visible)
      requestRender()
    }
    image.src = layout.image
  }
  /**
   * 평면 지도 도형을 동일 좌표의 바닥으로 구성하고 표시 옵션을 적용하는 기준 맵 갱신
   *
   * @param map 기준 노드와 경로 및 포트를 포함하는 지도 문서
   * @param theme 원본 지도 색상과 크기 및 선 두께 설정
   * @param layers 지도 객체별 표시 여부와 라벨 표시 옵션
   */
  const setMap = (map: MapDocument, theme = mgsTheme(), layers: Layers = DEFAULT_LAYERS) => {
    const mapChanged = mapDocument !== map
    const geometryChanged = mapChanged || mapTheme !== theme
    mapDocument = map
    visibleLayers = { ...layers }
    mapTheme = theme
    mapLabels = createMapLabels(map, visibleLayers, theme)
    if (!siteView) scene.background = new THREE.Color(theme.background)
    if (geometryChanged) siteLightingDirty = true
    grid.material.color.set(theme.grid)
    if (geometryChanged) {
      clearGround()
      /** 평면 편집기의 노드 반경과 채움 및 방향 표식 생성 규칙 재사용 */
      const topology = createMapTopology(map, theme, true)
      updateMapNodeSize = topology.updateNodeDisplaySize
      // 평면 도형의 앞뒤 순서는 재질 깊이 대신 렌더 순서로 유지하는 바닥 변환
      ground.scale.set(0.001, 0.001, 0.000001)
      ground.add(...[...topology.group.children])
    }
    for (const object of ground.children) {
      if (['edges', 'arrows'].includes(object.name)) object.visible = layers.edges
      if (['node-borders', 'nodes'].includes(object.name)) object.visible = layers.nodes
      if (object.name === 'ports') object.visible = layers.ports
      if (object.name === 'port-captions') object.visible = layers.ports && !!layers.portCaptions
      if (object.name === 'vehicle-headings')
        object.visible = layers.edges && !!layers.vehicleHeadings
    }
    portMeshes = ground.children.filter(
      (o) => o.visible && (o.userData.portIds || o.userData.portFaces),
    )
    grid.visible = !siteView && layers.grid
    minorGrid.visible = map.units === 'mm'
    updateFloorPlan()
    if (mapChanged && requestedDocument) setDocument(requestedDocument)
    requestRender()
  }
  /**
   * 현재 카메라 투영과 표시 옵션을 사용하여 화면 라벨을 겹쳐 그리는 텍스트 렌더링
   */
  const drawLabels = () => {
    const width = Math.max(1, viewportHost.clientWidth)
    const height = Math.max(1, viewportHost.clientHeight)
    const ctx = labels.getContext('2d')
    if (!ctx) return
    const ratio = renderer.getPixelRatio()
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0)
    ctx.clearRect(0, 0, width, height)
    if (!mapDocument) return
    let occluders: THREE.Box3[] | undefined
    const projection = height / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)))
    for (const label of visibleLayers.labels ? mapLabels : []) {
      viewLabel.set(label.x / 1000, label.y / 1000, 0).applyMatrix4(camera.matrixWorldInverse)
      if (viewLabel.z >= 0) continue
      const size = ((label.size / 1000) * projection) / -viewLabel.z
      if (size < MIN_MAP_LABEL_PIXELS) continue
      const p = projectedLabel.set(label.x / 1000, label.y / 1000, 0.003).project(camera)
      if (p.z < -1 || p.z > 1 || Math.abs(p.x) > 1.2 || Math.abs(p.y) > 1.2) continue
      // 설비의 외곽 상자 뒤에 있는 지도 라벨이 설비 표면에 떠 보이지 않도록 하는 가림 처리
      if (models.visible && instanceBounds.size) {
        if (!occluders) {
          labelProjection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
          labelFrustum.setFromProjectionMatrix(labelProjection)
          occluders = [...instanceBounds]
            .filter(
              ([id, bounds]) =>
                !outlinedStructures.has(id) &&
                !seeThroughInstances.has(id) &&
                labelFrustum.intersectsBox(bounds),
            )
            .map(([, bounds]) => bounds)
        }
        viewLabel.set(label.x / 1000, label.y / 1000, 0.003)
        const distanceSquared = viewLabel.distanceToSquared(camera.position)
        labelRay.origin.copy(camera.position)
        labelRay.direction.copy(viewLabel).sub(camera.position).normalize()
        if (
          occluders.some(
            (bounds) =>
              labelRay.intersectBox(bounds, labelIntersection) &&
              labelIntersection.distanceToSquared(camera.position) < distanceSquared - 1e-6,
          )
        )
          continue
      }
      paintMapLabel(ctx, label, ((p.x + 1) * width) / 2, ((1 - p.y) * height) / 2, size)
    }
    if (visibleLayers.rulers)
      drawFacilityRulers(ctx, camera, width, height, mapTheme, mapDocument.units)
  }

  /** 아직 교체되지 않은 화면과 새 문서, 연습 원본 및 부착 미리보기가 사용하는 모델 보존 */
  const retainModels = () =>
    glbCache.retain([
      ...(facilityDocument?.assets ?? []),
      ...(requestedDocument && requestedDocument !== facilityDocument
        ? requestedDocument.assets
        : []),
      ...retainedAssets,
      ...(mountAsset ? [mountAsset] : []),
    ])
  /** 도구 및 문서 경계에서 선택 범위와 미확정 변환 취소 */
  const cancelInteraction = () => {
    input?.cancelDrag()
    pointerId = undefined
    selectionDrag = undefined
    openingDrag = undefined
    mountPointer = undefined
    marquee.hidden = true
    cancelDirectMove()
    directTransform.cancel()
    floorInteraction.cancel()
  }
  /**
   * 비동기 모델 로딩 뒤 최신 요청에 한해 배치 버퍼와 변환 행렬 반영
   *
   * @param document 배치와 모델 및 바닥을 포함하는 최신 설계 문서
   */
  const setDocument = async (document: FacilityDocument) => {
    if (closed) return
    cancelInteraction()
    requestedDocument = document
    const generation = ++documentGeneration
    const ports = mapDocument?.ports ?? emptyPorts
    let plan: ReturnType<typeof planDocumentUpdate>
    try {
      if (
        document.floors !== facilityDocument?.floors &&
        document.floors?.some(({ texture }) => texture)
      )
        await floorSurfaces.prepareTextures(document.floors, readSceneResource)
      if (generation !== documentGeneration) return
      plan = planDocumentUpdate(document, ports)
      const { changes, sources } = plan
      const loading = changes.filter(
        ({ asset, rebuild }) => rebuild && asset.glb && !sources.has(asset.id),
      )
      if (loading.length) {
        pendingAssets = true
        await Promise.all(
          loading.map(async ({ asset }) => {
            if (asset.glb) sources.set(asset.id, await glbCache.load(asset.glb, readSceneResource))
          }),
        )
        if (generation !== documentGeneration) return
      }
      validateLoadedFacilityBudget(document, sources)
    } catch (error) {
      if (generation !== documentGeneration) return
      // 검증에 실패한 이전 배치가 새 문서의 편집 대상이 되지 않도록 입력과 표시 차단
      models.visible = false
      updateLightingMode()
      batchOutline.visible = false
      events.doorSwingAssets([])
      retainModels()
      requestRender()
      events.error(error instanceof Error ? error.message : String(error))
      return
    }
    if (generation !== documentGeneration) return

    const { sources, changes } = plan
    // 현재 배치된 GLB 중 경첩과 문짝을 확인한 모델 식별자 전달
    events.doorSwingAssets(
      [...sources].filter(([, source]) => source.userData.doorSwing === true).map(([id]) => id),
    )

    const libraryChanged = facilityDocument?.assets !== document.assets
    facilityDocument = document
    wallEnds = changes.flatMap(({ asset, instances }) => {
      if (!wallBody(asset)) return []
      return instances.flatMap((instance) => {
        if (facilityCutawayRole(instance, asset) !== 'wall') return []
        const frame = wallMountFrame(resolveFacilityInstance(instance, ports), asset)
        return frame
          ? wallEndPoints(frame).map((point) => ({ id: instance.id, point, height: frame.height }))
          : []
      })
    })
    models.visible = true
    floorSurfaces.setAreas(document.floors)
    floorSurfaces.setMarkings(document.floorMarkings)
    /** 새 바닥 재질에 저장된 영역별 객체 반사 설정 연결 */
    for (const floor of floorSurfaces.group.children) {
      if (!(floor instanceof THREE.Mesh) || floor.material.userData.floorReflectionBound) continue
      const finish = floor.userData.floorFinish
      if (finish?.reflectionStrength > 0)
        applyFloorReflection(floor.material, finish.reflectionStrength, finish.reflectionBlur)
      floor.material.userData.floorReflectionBound = true
    }
    registry.applyBatches(plan, drawnPorts !== ports, updateMatrices)
    drawnPorts = ports
    setBuildingRoles(document)
    if (libraryChanged || pendingAssets) retainModels()
    pendingAssets = false
    floorSurfaces.setFixtureLighting(fixtures.group)
    siteLightingDirty = true
    updateLightingMode()
    setSelected(selectedIds)
  }

  /** 구조물 역할과 천장 부착 계층을 문서 변경 시 계산하여 표시 전환에 재사용 */
  const setBuildingRoles = (document: FacilityDocument) => {
    const assets = new Map(document.assets.map((asset) => [asset.id, asset]))
    const next = new Map<string, BuildingRole>()
    attachments.clear()
    openingModels.clear()
    for (const instance of document.instances) {
      if (instance.attachedTo) {
        const children = attachments.get(instance.attachedTo) ?? []
        children.push(instance)
        attachments.set(instance.attachedTo, children)
      }
      for (const opening of instance.wallDoors ?? []) {
        if (opening.modelId) openingModels.add(opening.modelId)
      }
      const role = facilityCutawayRole(instance, assets.get(instance.assetId))
      if (role) next.set(instance.id, role)
    }
    const ceilings = new Map([...next].filter(([, role]) => role === 'ceiling'))
    for (const id of ceilings.keys())
      for (const child of attachments.get(id) ?? [])
        if (!ceilings.has(child.id)) ceilings.set(child.id, 'ceiling')
    if (
      next.size === buildingRoles.size &&
      [...next].every(([id, role]) => buildingRoles.get(id) === role) &&
      ceilings.size === ceilingStructures.size &&
      [...ceilings.keys()].every((id) => ceilingStructures.has(id))
    )
      return
    buildingRoles = next
    ceilingStructures = ceilings
    buildingGuideDirty = true
  }

  /** 벽은 중심면, 천장은 아래쪽 둘레를 얇은 선으로 표시 */
  const rebuildBuildingGuide = () => {
    const bounds = new THREE.Box3()
    const partBounds = new THREE.Box3()
    const point = new THREE.Vector3()
    const positions: number[] = []
    for (const [id, role] of buildingRoles) {
      if (!outlinedStructures.has(id)) continue
      const root = placementRoots.get(id)
      if (!root) continue
      bounds.makeEmpty()
      for (const { mesh, local } of instanceBindings.get(id) ?? []) {
        const part = mesh.geometry.boundingBox
        if (part) bounds.union(partBounds.copy(part).applyMatrix4(local))
      }
      if (bounds.isEmpty()) continue
      const { min, max } = bounds
      const centerX = (min.x + max.x) / 2
      const centerY = (min.y + max.y) / 2
      const corners: [number, number, number][] =
        role === 'ceiling'
          ? [
              [min.x, min.y, min.z],
              [max.x, min.y, min.z],
              [max.x, max.y, min.z],
              [min.x, max.y, min.z],
            ]
          : max.x - min.x >= max.y - min.y
            ? [
                [min.x, centerY, min.z],
                [max.x, centerY, min.z],
                [max.x, centerY, max.z],
                [min.x, centerY, max.z],
              ]
            : [
                [centerX, min.y, min.z],
                [centerX, max.y, min.z],
                [centerX, max.y, max.z],
                [centerX, min.y, max.z],
              ]
      for (const index of [0, 1, 1, 2, 2, 3, 3, 0]) {
        const [x, y, z] = corners[index]
        point.set(x, y, z).applyMatrix4(root)
        positions.push(point.x, point.y, point.z)
      }
    }
    buildingGuide.geometry.dispose()
    buildingGuide.geometry = new THREE.BufferGeometry().setAttribute(
      'position',
      new THREE.Float32BufferAttribute(positions, 3),
    )
    buildingGuideDirty = false
  }

  /** 작업 모드에 맞는 구조물만 가려 선택과 렌더링에 같은 가시성 적용 */
  const updateBuildingGuide = () => {
    const enabled = !siteView && models.visible
    const next = !enabled
      ? noBuildingRoles
      : equipmentGuides
        ? buildingRoles
        : ceilingGuides
          ? ceilingStructures
          : noBuildingRoles
    if (next !== outlinedStructures) {
      const before = outlinedStructures
      outlinedStructures = next
      for (const [previous, current] of [
        [before, next],
        [next, before],
      ] as const) {
        for (const id of previous.keys()) {
          if (current.has(id)) continue
          const root = placementRoots.get(id)
          if (root) registry.writePlacement(id, root, outlinedStructures.has(id))
        }
      }
      buildingGuideDirty = true
      selectionGeometryDirty = true
    }
    buildingGuide.visible = next.size > 0
    if (buildingGuide.visible && buildingGuideDirty) rebuildBuildingGuide()
  }

  /** 포트 위치를 합성하고 인스턴스의 렌더링과 경계 및 편집 핸들 위치에 변환 반영 */
  const updateMatrices = (instance: FacilityInstance, partial = true) => {
    instance = resolveFacilityInstance(instance, mapDocument?.ports ?? [])
    const root = placementTransform(instance)
    placementRoots.set(instance.id, root)
    if (buildingRoles.has(instance.id)) buildingGuideDirty = true
    const emitter = registry.batches.get(instance.assetId)?.emitter

    if (emitter) {
      fixtures.update(instance.id, emitter, root, 1, instance.light)
      const source = fixtures.get(instance.id)
      if (source)
        for (const { mesh, index } of instanceBindings.get(instance.id) ?? []) {
          if (!mesh.userData.lens) continue
          mesh.setColorAt(index, source.color.clone().multiplyScalar(source.userData.strength))
          if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true
        }
    }
    if (instance.id === selectedId) updateLightGuide()
    registry.writePlacement(instance.id, root, outlinedStructures.has(instance.id), partial)
    registry.updateInstanceBounds(instance.id, root)
    const projection = selectionProjections.get(instance.id)
    if (projection) {
      projection.transform.copy(root)
      selectionGeometryDirty = true
    }
  }

  /** 모델 축에 맞춘 바닥 투영과 다중 선택 외곽 및 시점 맞춤 경계 갱신 */
  const updateSelectionBounds = () => {
    selectionGeometryDirty = false
    selectionBounds.makeEmpty()
    groupBounds.makeEmpty()
    for (const { id } of resizeTargets?.targets ?? []) {
      const bounds = instanceBounds.get(id)
      if (bounds && !outlinedStructures.has(id)) groupBounds.union(bounds)
    }
    const points: number[] = []
    const footprintPoints: number[] = []
    const point = new THREE.Vector3()
    for (const id of selectedIds) {
      if (outlinedStructures.has(id)) continue
      const bounds = instanceBounds.get(id)
      if (!bounds) continue
      selectionBounds.union(bounds)
      const projection = selectionProjections.get(id)
      if (projection && !projection.bounds.isEmpty()) {
        const { min, max } = projection.bounds
        const corners = [
          [min.x, min.y],
          [max.x, min.y],
          [max.x, max.y],
          [min.x, max.y],
        ] as const
        for (const index of [0, 1, 1, 2, 2, 3, 3, 0]) {
          const [x, y] = corners[index]
          point.set(x, y, 0).applyMatrix4(projection.transform)
          footprintPoints.push(point.x, point.y, 0.004)
        }
      }
      if (selectedIds.length < 2) continue
      const { min, max } = bounds
      const corners = [
        [min.x, min.y, min.z],
        [max.x, min.y, min.z],
        [max.x, max.y, min.z],
        [min.x, max.y, min.z],
        [min.x, min.y, max.z],
        [max.x, min.y, max.z],
        [max.x, max.y, max.z],
        [min.x, max.y, max.z],
      ]
      for (const index of [0, 1, 1, 2, 2, 3, 3, 0, 4, 5, 5, 6, 6, 7, 7, 4, 0, 4, 1, 5, 2, 6, 3, 7])
        points.push(...corners[index])
    }
    batchOutline.visible = !siteView && points.length > 0
    for (const [outline, vertices] of [
      [batchOutline, points],
      [floorFootprints, footprintPoints],
    ] as const) {
      const count = vertices.length / 3
      let position = outline.geometry.getAttribute('position') as THREE.BufferAttribute | undefined
      if (count > (position?.count ?? 0)) {
        outline.geometry.dispose()
        position = new THREE.BufferAttribute(
          new Float32Array(2 ** Math.ceil(Math.log2(count)) * 3),
          3,
        ).setUsage(THREE.DynamicDrawUsage)
        outline.geometry = new THREE.BufferGeometry().setAttribute('position', position)
      }
      if (count && position) {
        position.set(vertices)
        position.needsUpdate = true
      }
      outline.geometry.setDrawRange(0, count)
    }
  }

  /** 모델 치수에 맞춘 편집 범위에 벽 개구부 보존 조건 반영 */
  const scaleLimits = (instance: FacilityInstance) => {
    const asset = facilityDocument?.assets.find((item) => item.id === instance.assetId)
    const limits = facilityScaleLimits(asset?.glb?.size)
    if (!instance.wallDoors?.length) return limits
    const wall = wallBody(asset)
    if (!wall) return limits
    const doors = wallDoorLimits(instance.wallDoors)
    return {
      ...limits,
      minimum: {
        ...limits.minimum,
        x: Math.max(limits.minimum.x, doors.width / wall.size.x),
        z: Math.max(limits.minimum.z, doors.height / wall.size.z),
      },
    }
  }

  /** 선택과 직접 편집이 가능한 도구 상태 확인 */
  const canEditDirectly = () =>
    !!selectedId &&
    !openingModels.has(selectedId) &&
    !outlinedStructures.has(selectedId) &&
    models.visible &&
    !siteView &&
    !spacePan.active() &&
    toolMode === 'select'

  /**
   * 다중 선택 크기 조절 핸들과 기하 미리보기를 표시할 수 있는지 확인
   *
   * @returns 선택 객체와 편집 도구가 현재 화면에서 직접 조작 가능한 상태
   */
  const canResizeGroup = () =>
    !!resizeTargets &&
    !groupBounds.isEmpty() &&
    models.visible &&
    !siteView &&
    !spacePan.active() &&
    toolMode === 'select' &&
    !selectedIds.some((id) => outlinedStructures.has(id))

  /** 저장에 쓰는 상대 변환을 드래그 미리보기에도 적용 */
  const previewPose = (before: FacilityInstance, after: FacilityInstance, skip?: Set<string>) => {
    previewed.add(before.id)
    updateMatrices(after)
    /** 저장 문서를 변경하지 않고 드래그 중인 선택 객체의 속성 표시 동기화 */
    if (before.id === selectedId) events.preview(after)
    for (const child of attachments.get(before.id) ?? []) {
      if (skip?.has(child.id)) continue
      previewed.add(child.id)
      const resolved = resolveFacilityInstance(child, mapDocument?.ports ?? [])
      updateMatrices({ ...carryAttachedInstance(before, after, resolved), portOffset: undefined })
    }
  }

  /**
   * 같은 높이에서 가까운 끝점 중 화면상 거리가 가장 짧은 접합점 조회
   *
   * @param points 벽 또는 포인터의 스냅 기준 좌표
   * @param exclude 편집 중인 벽의 식별자
   * @param accepts 축과 길이 제약을 만족하는 대상점의 검증
   * @param matchHeight 배치 도구에서 끝면의 수직선을 스냅 대상으로 사용할지 여부
   * @returns 스냅 기준점 및 대상 벽의 끝점
   */
  const nearestWallEnd = (
    points: Point3[],
    exclude?: string,
    accepts?: (point: Point3) => boolean,
    matchHeight = false,
  ) => {
    if (!wallEnds.length || !models.visible) return
    const { clientWidth, clientHeight } = renderer.domElement
    const projected = new THREE.Vector3()
    const projectedTop = new THREE.Vector3()
    let nearest: { from: Point3; to: Point3 } | undefined
    let distance = 16

    for (const from of points) {
      const screen = new THREE.Vector3(from.x, from.y, from.z).multiplyScalar(0.001).project(camera)
      for (const { id, point: to, height } of wallEnds) {
        const planDistance = Math.hypot(from.x - to.x, from.y - to.y)
        if (
          id === exclude ||
          outlinedStructures.has(id) ||
          Math.abs(from.z - to.z) > 1 ||
          (!matchHeight && planDistance > 650) ||
          (accepts && !accepts(to))
        )
          continue

        projected.set(to.x, to.y, to.z).multiplyScalar(0.001).project(camera)
        if (projected.z < -1 || projected.z > 1) continue
        let dx = ((screen.x - projected.x) * clientWidth) / 2
        let dy = ((screen.y - projected.y) * clientHeight) / 2
        if (matchHeight) {
          // 기울어진 카메라에서는 벽 끝의 바닥부터 상단까지 포인터를 맞춤
          projectedTop
            .set(to.x, to.y, to.z + height)
            .multiplyScalar(0.001)
            .project(camera)
          const edgeX = ((projectedTop.x - projected.x) * clientWidth) / 2
          const edgeY = ((projectedTop.y - projected.y) * clientHeight) / 2
          const lengthSquared = edgeX ** 2 + edgeY ** 2
          if (lengthSquared > 1 && projectedTop.z >= -1 && projectedTop.z <= 1) {
            const ratio = THREE.MathUtils.clamp((dx * edgeX + dy * edgeY) / lengthSquared, 0, 1)
            dx -= edgeX * ratio
            dy -= edgeY * ratio
          } else if (planDistance > 650) continue
        }
        const pixels = Math.hypot(dx, dy)
        if (pixels >= distance) continue
        distance = pixels
        nearest = { from, to }
      }
    }
    return nearest
  }

  const directTransform = createDirectTransform(host, camera, {
    target: () => {
      if (!canEditDirectly()) return
      const instance = facilityDocument?.instances.find((item) => item.id === selectedId)
      return instance && resolveFacilityInstance(instance, mapDocument?.ports ?? [])
    },
    group: () => {
      if (!canResizeGroup() || !resizeTargets) return
      const { targets, minimum, maximum } = resizeTargets
      return {
        instances: targets.map((instance) => resolveFacilityInstance(instance, drawnPorts)),
        minimum,
        maximum,
      }
    },
    scaleLimits,
    snapStep: () => snapStep,
    snapLength: (instance, pose, positive) => {
      const asset = facilityDocument?.assets.find(({ id }) => id === instance.assetId)
      const original = wallMountFrame(instance, asset)
      const draft = wallMountFrame({ ...instance, ...pose }, asset)
      if (!original || !draft || facilityCutawayRole(instance, asset) !== 'wall') return pose
      const direction = positive ? 1 : -1
      const fixedX = original.center.x - (direction * original.width) / 2
      const previousScale = instance.scale?.x ?? 1
      const baseWidth = original.width / previousScale
      const limits = scaleLimits(instance)

      // 길이 축을 벗어나거나 기존 개구부를 침범하는 대상점 제외
      const target = nearestWallEnd(
        [wallEndPoints(draft)[positive ? 1 : 0]],
        instance.id,
        (point) => {
          const local = wallLocalPoint(instance, point)
          const scale = (direction * (local.x - fixedX)) / baseWidth
          return (
            Math.abs(local.y - original.center.y) <= 1 &&
            scale >= limits.minimum.x &&
            scale <= limits.maximum.x
          )
        },
      )
      if (!target) return pose

      const scale = (direction * (wallLocalPoint(instance, target.to).x - fixedX)) / baseWidth
      return {
        ...pose,
        position: wallWorldPoint(instance, { x: fixedX * (1 - scale / previousScale), y: 0, z: 0 }),
        scale: { ...pose.scale, x: scale },
      }
    },
    update: (instance, pose, commit) => {
      if (commit) {
        if (!events.move(instance.id, pose.position, pose.rotation, pose.scale))
          previewPose(instance, instance)
      } else {
        previewPose(instance, { ...instance, ...pose, portOffset: undefined })
      }
      requestRender()
    },
    restore: (instance) => {
      previewPose(instance, instance)
      requestRender()
    },
    resizeGroup: (group, anchor, factor, commit) => {
      // 확정된 변형은 저장소의 검증과 실행 취소 이력으로 전달
      if (commit && factor !== 1 && events.resizeSelection(anchor, factor)) return

      // 취소와 검증 실패 시 원본 배치로 복원하고 드래그 중에는 동일 계산으로 미리보기
      const instances =
        commit || factor === 1
          ? group.instances
          : resizeFacilitySelection(group.instances, anchor, factor)
      for (const instance of instances) {
        previewed.add(instance.id)
        updateMatrices({ ...instance, portOffset: undefined })
      }
      selectionGeometryDirty = true
      requestRender()
    },
  })
  /**
   * 현재 선택 대상과 강조 표시 또는 이동 핸들을 갱신하는 렌더러 선택 반영
   *
   * @param ids 선택된 설비 식별자 목록
   */
  /** 선택 또는 조명 속성 변경 시 방향과 배광 안내선 버퍼 갱신 */
  const updateLightGuide = () => {
    const fixture = selectedId ? fixtures.get(selectedId) : undefined
    lightGuide.visible = !!fixture && !siteView && models.visible
    if (!fixture || !lightGuide.visible) return
    const origin = fixture.position
    const direction = new THREE.Vector3().fromArray(fixture.userData.fixtureDirection)
    const u = new THREE.Vector3(0, 0, 1).cross(direction)
    if (u.lengthSq() < 0.0001) u.set(1, 0, 0)
    u.normalize()
    const v = direction.clone().cross(u).normalize()
    const tangent = Math.tan(THREE.MathUtils.degToRad(fixture.userData.fixtureAngles.beamAngle / 2))
    const length = Math.min(0.9, 0.8 / tangent)
    const radius = length * tangent
    const center = origin.clone().addScaledVector(direction, length)
    const ring = Array.from({ length: 32 }, (_, index) =>
      center
        .clone()
        .addScaledVector(u, Math.cos((index * Math.PI) / 16) * radius)
        .addScaledVector(v, Math.sin((index * Math.PI) / 16) * radius),
    )
    let at = 0
    /** 장면 보조선 구성 */
    const line = (a: THREE.Vector3, b: THREE.Vector3) => {
      for (const point of [a, b]) {
        lightGuidePositions[at++] = point.x
        lightGuidePositions[at++] = point.y
        lightGuidePositions[at++] = point.z
      }
    }
    line(origin, center)
    for (let i = 0; i < ring.length; i++) {
      line(ring[i], ring[(i + 1) % ring.length])
      if (i % 8 === 0) line(origin, ring[i])
    }
    lightGuide.geometry.setDrawRange(0, at / 3)
    lightGuide.geometry.attributes.position.needsUpdate = true
  }

  /** 선택 표시와 조작 핸들 동기화 */
  const setSelected = (ids: string[]) => {
    if (ids.length !== selectedIds.length || ids.some((id, index) => id !== selectedIds[index])) {
      cancelInteraction()
    }
    selectedIds = ids
    selectedId = ids.length === 1 ? ids[0] : null
    // 변경된 문서와 선택을 기준으로 일괄 조절 대상과 배율 범위 갱신
    resizeTargets =
      facilityDocument &&
      selectionResizeTargets(facilityDocument.instances, facilityDocument.assets, ids)
    updateLightGuide()
    selectionProjections.clear()
    const selectedSet = new Set(ids)
    for (const instance of facilityDocument?.instances ?? []) {
      if (!selectedSet.has(instance.id)) continue
      const bounds = new THREE.Box3()
      const partBounds = new THREE.Box3()
      for (const { mesh, local } of instanceBindings.get(instance.id) ?? []) {
        if (mesh.geometry.boundingBox)
          bounds.union(partBounds.copy(mesh.geometry.boundingBox).applyMatrix4(local))
      }
      const transform = placementTransform(
        resolveFacilityInstance(instance, mapDocument?.ports ?? []),
      )
      selectionProjections.set(instance.id, { bounds, transform })
    }
    selectionGeometryDirty = true
    requestRender()
  }
  /**
   * 현재 도구에 맞춰 커서와 이동 및 회전 핸들의 활성 상태를 바꾸는 조작 모드 전환
   *
   * @param tool 현재 활성화할 선택 또는 배치 및 이동 도구
   */
  const setTool = (tool: FacilitySceneTool) => {
    if (tool !== toolMode) {
      cancelInteraction()
      guide.reset()
      wallPointer = undefined
      floorInteraction.cancel()
    }
    // 입체 편집 중에는 아래쪽 면까지 회전하고 다른 작업에서는 기존 지면 제한 복원
    if (!siteView) {
      controls.maxPolarAngle = tool === 'model' ? Math.PI : editPolarLimit
      if (toolMode === 'model' && tool !== 'model') controls.update()
    }
    toolMode = tool
    if (tool !== 'model') sketchLines.visible = false
    if (tool !== 'measure') {
      measurementPointer = undefined
      measurement.visible = false
    }
    if (!planActive()) wallPointer = undefined
    if (tool !== 'paint') {
      paintPointer = undefined
      paintDraft = undefined
      paintPreviewDirty = true
    }
    if (tool !== 'mount') {
      mountPointer = undefined
      mountGhost.visible = mountOutline.visible = false
    }
    placing = tool === 'paint' || tool === 'place' || planActive()
    renderer.domElement.style.cursor = spacePan.active()
      ? 'grab'
      : (placing ||
            tool === 'model' ||
            tool === 'attach' ||
            tool === 'measure' ||
            tool === 'mount') &&
          !siteView
        ? 'crosshair'
        : 'default'
    requestRender()
  }
  /** 현장 카메라와 조명이 공유하는 실측 좌표 영역 계산 */
  const siteBounds = () => {
    const bounds = new THREE.Box3().setFromObject(ground)
    bounds.union(new THREE.Box3().setFromObject(floorSurfaces.group))
    bounds.union(new THREE.Box3().setFromObject(floorSurfaces.markingsGroup))
    for (const instance of instanceBounds.values()) bounds.union(instance)
    if (bounds.isEmpty()) bounds.set(new THREE.Vector3(-5, -5, 0), new THREE.Vector3(5, 5, 3))
    return bounds
  }

  /** 표시 중인 배치의 광원 모드와 바닥 반사 동기화 */
  const updateLightingMode = () => {
    lighting.updateLightingMode(models.visible)
    floorSurfaces.setEnvironmentEnabled(true)
  }
  /** 편집 시점을 보관하고 눈높이 현장 보기와 편집 화면 사이를 전환 */
  const setSitePreview = (enabled: boolean) => {
    if (enabled === Boolean(siteView)) return
    if (enabled) {
      cancelInteraction()
      siteView = { position: camera.position.clone(), target: controls.target.clone() }
      const bounds = siteBounds()
      const size = bounds.getSize(new THREE.Vector3())
      const center = bounds.getCenter(new THREE.Vector3())
      controls.maxPolarAngle = Math.PI / 2
      camera.position.set(center.x, bounds.min.y + Math.min(size.y * 0.12, 2) - 0.5, 1.6)
      controls.target.copy(camera.position).add(new THREE.Vector3(0, 5, 0))
      scene.background = new THREE.Color(0xc6cbd0)
      light.intensity = 2.4
      light.color.setHex(0xfff1e2)
      siteLightingDirty = true
    } else {
      camera.position.copy(siteView!.position)
      controls.target.copy(siteView!.target)
      siteView = undefined
      controls.maxPolarAngle = editPolarLimit
      scene.background = new THREE.Color(mapTheme.background)
      light.position.set(10, -20, 40)
      light.target.position.set(0, 0, 0)
      light.intensity = 2.5
      light.color.setHex(0xffffff)
    }
    ground.visible = !enabled
    grid.visible = !enabled && visibleLayers.grid
    labels.style.visibility = enabled ? 'hidden' : ''
    floorInteraction.cancel()
    paintPointer = undefined
    paintPreviewDirty = true
    floorOutline.visible = !enabled && floorOutline.geometry.drawRange.count > 1
    measurement.visible = !enabled && toolMode === 'measure'
    if (enabled) measurementPointer = undefined
    siteFloor.visible = enabled
    updateLightingMode()
    updateFloorPlan()
    setSelected(selectedIds)
    setTool(toolMode)
    controls.update()
    requestRender()
  }
  /**
   * 지도와 표시 객체의 범위를 사용 가능한 화면에 맞추는 카메라 맞춤
   */
  const fit = (fromAbove = false) => {
    ground.updateMatrixWorld(true)
    const bounds = new THREE.Box3()
    for (const instance of instanceBounds.values()) bounds.union(instance)
    bounds.union(new THREE.Box3().setFromObject(ground))
    bounds.union(new THREE.Box3().setFromObject(floorSurfaces.group))
    bounds.union(new THREE.Box3().setFromObject(floorSurfaces.markingsGroup))
    if (mapDocument?.layout && (floorPlanVisible ?? mapDocument.layout.visible))
      bounds.union(new THREE.Box3().setFromObject(floorPlan))
    view.frameBounds(bounds, fromAbove)
  }
  /** 선택 설비의 외곽에 맞춰 현재 시점 방향을 유지하는 편집 대상 확대 */
  const focusSelected = () => {
    updateSelectionBounds()
    view.focusBounds(selectionBounds)
  }
  // 연속 벽 종료 더블클릭을 벽 정면 열기로 중복 처리하지 않도록 입력 시점 유지
  let drawingWallOnDown = false
  /**
   * 마우스 버튼과 현재 도구에 맞는 선택 또는 드래그 시작 상태를 기록하는 입력 시작 처리
   *
   * @param e 클릭 또는 드래그 판정에 사용하는 포인터 이벤트
   */
  const pointerDown = (e: PointerEvent) => {
    if (
      !e.isPrimary ||
      (e.button !== 0 && e.button !== 1) ||
      requestedDocument !== facilityDocument
    )
      return
    pointerId = e.pointerId
    renderer.domElement.focus()
    if (e.button === 1) {
      e.preventDefault()
      clearDrawingHover()
      return
    }
    if (siteView) return
    if (toolMode === 'model' && e.button === 0 && !spacePan.active()) {
      renderer.domElement.setPointerCapture(e.pointerId)
      dispatchSketch(e, 'down')
      return
    }
    drawingWallOnDown = toolMode === 'wall'
    downWasSpace = spacePan.active()
    down = { x: e.clientX, y: e.clientY }
    if (toolMode === 'attach' && !downWasSpace) {
      setPointerRay(e)
      const hit = firstModelHit()
      const surface = surfaceHit(hit, ray.ray.direction)
      if (hit && surface && Math.abs(surface.normal.z) < 0.001) {
        openingDrag = {
          pointerId: e.pointerId,
          id: surface.id,
          start: surface.point,
          plane: new THREE.Plane().setFromNormalAndCoplanarPoint(surface.normal, hit.point),
        }
        renderer.domElement.setPointerCapture(e.pointerId)
        e.stopImmediatePropagation()
      }
      return
    }
    if (isPanel() && !downWasSpace) {
      floorInteraction.begin(e)
      return
    }
    if (
      e.button !== 0 ||
      !e.isPrimary ||
      downWasSpace ||
      placing ||
      toolMode === 'measure' ||
      toolMode === 'attach' ||
      toolMode === 'mount' ||
      e.pointerType === 'touch'
    )
      return
    if (
      !e.shiftKey &&
      selectedIds.length &&
      models.visible &&
      !selectedIds.some((id) => outlinedStructures.has(id))
    ) {
      setPointerRay(e)
      const hit = firstModelHit()
      const id = hit?.instanceId === undefined ? undefined : hit.object.userData.ids[hit.instanceId]
      if (hit && id && selectedIds.includes(id) && !openingModels.has(id)) {
        const selectedSet = new Set(selectedIds)
        const instances = (facilityDocument?.instances ?? [])
          .filter((item) => selectedSet.has(item.id) && !openingModels.has(item.id))
          .map((item) => resolveFacilityInstance(item, mapDocument?.ports ?? []))
        const reference = instances.find((item) => item.id === id)
        if (!reference) return
        moveDrag = {
          id: e.pointerId,
          instances,
          reference,
          start: hit.point,
          copy: e.ctrlKey,
          wallDrag: instances.length === 1 ? createWallDrag(reference, hit.point) : undefined,
        }
        renderer.domElement.setPointerCapture(e.pointerId)
        e.stopImmediatePropagation()
        return
      }
    }
    selectionDrag = { id: e.pointerId, additive: e.shiftKey }
    renderer.domElement.setPointerCapture(e.pointerId)
    e.stopImmediatePropagation()
  }

  /**
   * 선택 부착물의 길이 방향과 높이만 이동할 수 있도록 최초 클릭 평면 고정
   * @param instance 현재 선택한 단일 배치
   * @param start 마우스로 잡은 월드 좌표
   * @returns 벽 경계 안의 실제 이동량과 치수
   */
  const createWallDrag = (instance: FacilityInstance, start: THREE.Vector3) => {
    if (!instance.attachedTo || !facilityDocument) return
    const host = facilityDocument.instances.find((item) => item.id === instance.attachedTo)
    const assets = new Map(facilityDocument.assets.map((item) => [item.id, item]))
    const frame =
      host &&
      wallMountFrame(
        resolveFacilityInstance(host, mapDocument?.ports ?? []),
        assets.get(host.assetId),
      )
    if (!frame) return
    const [item] = projectWallMounts(frame, [instance], assets, mapDocument?.ports ?? [])
    if (!item) return
    const angle = THREE.MathUtils.degToRad(frame.instance.rotation)
    const normal = new THREE.Vector3(-Math.sin(angle), Math.cos(angle), 0)
    const movementPlane = new THREE.Plane().setFromNormalAndCoplanarPoint(normal, start)
    const half = (frame.width - item.width) / 2
    const halfHeight = item.height / 2
    if (half < 0 || frame.height < item.height) return
    return (free: boolean, lock: boolean) => {
      const point = ray.ray.intersectPlane(movementPlane, new THREE.Vector3())
      if (!point) return
      const delta = point.sub(start).multiplyScalar(1000)
      const dx = delta.x * normal.y - delta.y * normal.x
      const dz = delta.z
      const axis = lock ? (Math.abs(dx) > Math.abs(dz) ? 'x' : 'z') : undefined
      const snap = (value: number) => (free ? value : snapToStep(value, snapStep))
      const x = axis === 'z' ? item.x : THREE.MathUtils.clamp(snap(item.x + dx), -half, half)
      const y =
        axis === 'x'
          ? item.y
          : THREE.MathUtils.clamp(
              snap(item.y + dz - halfHeight) + halfHeight,
              halfHeight,
              frame.height - halfHeight,
            )
      const position = shiftWallObject(frame.instance, instance.position, {
        x: x - item.x,
        y: y - item.y,
      })
      return {
        offset: {
          x: position.x - instance.position.x,
          y: position.y - instance.position.y,
          z: position.z - instance.position.z,
        },
        dimensions: {
          width: item.width,
          height: item.height,
          left: x + half,
          sill: y - halfHeight,
        },
      }
    }
  }

  /** 드래그 완료 및 캡처 해제에서 화면의 선택 박스를 정리 */
  const clearMarquee = (event: PointerEvent) => {
    if (event.pointerId !== selectionDrag?.id) return
    selectionDrag = undefined
    marquee.hidden = true
  }
  /** 잡은 객체의 기준점에만 스냅을 적용하고 선택 그룹에 같은 이동량 사용 */
  const updateMoveDrag = (event: PointerEvent, free = event.altKey, preview = true) => {
    const drag = moveDrag
    if (!drag || (!drag.offset && Math.hypot(event.clientX - down.x, event.clientY - down.y) < 4))
      return
    setPointerRay(event)
    if (drag.wallDrag) {
      const result = drag.wallDrag(free, event.shiftKey)
      if (!result) return
      drag.pointer = event
      drag.offset = result.offset
      drag.snapped = true
      if (preview) {
        previewPose(drag.reference, {
          ...drag.reference,
          position: offsetPosition(drag.reference, result.offset, true),
          portOffset: undefined,
        })
        requestRender()
      }
      return
    }
    const hit = ray.ray.intersectPlane(
      new THREE.Plane(plane.normal, -drag.start.z),
      new THREE.Vector3(),
    )
    if (!hit) return
    drag.pointer = event
    const { position } = drag.reference
    const x = position.x + (hit.x - drag.start.x) * 1000
    const y = position.y + (hit.y - drag.start.y) * 1000
    drag.offset = {
      x: snapToStep(x, free ? 1 : snapStep) - position.x,
      y: snapToStep(y, free ? 1 : snapStep) - position.y,
    }
    drag.snapped = false
    if (event.shiftKey) {
      if (Math.abs(drag.offset.x) > Math.abs(drag.offset.y)) drag.offset.y = 0
      else drag.offset.x = 0
    }
    if (!event.shiftKey && !free && drag.instances.length === 1) {
      const asset = facilityDocument?.assets.find(({ id }) => id === drag.reference.assetId)
      const wall = wallMountFrame({ ...drag.reference, position: { ...position, x, y } }, asset)
      const match =
        wall && facilityCutawayRole(drag.reference, asset) === 'wall'
          ? nearestWallEnd(wallEndPoints(wall), drag.reference.id)
          : undefined
      if (match) {
        drag.offset = {
          x: x - position.x + match.to.x - match.from.x,
          y: y - position.y + match.to.y - match.from.y,
        }
        drag.snapped = true
      }
    }
    if (!preview) return
    const active = new Set(drag.instances.map(({ id }) => id))
    for (const instance of drag.instances) {
      previewPose(
        instance,
        {
          ...instance,
          position: offsetPosition(instance, drag.offset, drag.snapped),
          portOffset: undefined,
        },
        active,
      )
    }
    requestRender()
  }

  /** 기준 위치에서 이동량 반영 */
  const offsetPosition = (
    instance: FacilityInstance,
    offset: FloorPoint & { z?: number },
    exact = false,
  ): Point3 => {
    const position = {
      x: instance.position.x + offset.x,
      y: instance.position.y + offset.y,
      z: instance.position.z + (offset.z ?? 0),
    }
    return exact ? position : roundPosition(position)
  }

  /** 포인터 위치에 맞춰 드래그와 측정 및 영역 선택의 미리보기 갱신 */
  const pointerMove = (e: PointerEvent) => {
    if (toolMode === 'model' && !siteView && !spacePan.active() && !(e.buttons & 6)) {
      dispatchSketch(e, 'move')
      return
    }
    if (floorInteraction.move(e)) return
    if (e.buttons & 4) return
    if (e.pointerId === moveDrag?.id) {
      updateMoveDrag(e)
      return
    }
    if (toolMode === 'measure' && !siteView) {
      measurementPointer = e.buttons ? undefined : e
      requestRender()
    }
    if (planActive() && !siteView) {
      wallPointer = e.buttons ? undefined : e
      requestRender()
    }
    if (toolMode === 'paint' && paintDraft && !siteView) {
      paintPointer = e.buttons || spacePan.active() ? undefined : e
      paintPreviewDirty = true
      requestRender()
    }
    if ((mountAsset || toolMode === 'attach') && !siteView) {
      mountPointer = e.buttons && !openingDrag ? undefined : e
      requestRender()
    }
    if (
      e.pointerId !== selectionDrag?.id ||
      Math.hypot(e.clientX - down.x, e.clientY - down.y) <= 4
    )
      return
    const { left, top, width, height } = dragBounds(e, down)
    marquee.style.left = `${left}px`
    marquee.style.top = `${top}px`
    marquee.style.width = `${width}px`
    marquee.style.height = `${height}px`
    marquee.hidden = false
  }

  /** 공유 형상으로 부착할 모델을 준비하고 로딩 동안에는 모델 외곽 표시 */
  const setMountAsset = (asset?: FacilityAsset) => {
    if (asset === mountAsset) return
    const generation = ++mountGeneration
    mountAsset = asset
    mountBounds = asset && facilityModelBounds(asset)
    mountGhost.clear()
    mountGhost.visible = mountOutline.visible = false
    retainModels()
    if (!asset) {
      requestRender()
      return
    }
    const bounds = mountBounds
    if (!bounds || bounds.isEmpty()) return
    const center = bounds.getCenter(new THREE.Vector3()).multiplyScalar(0.001)
    const size = bounds.getSize(new THREE.Vector3()).multiplyScalar(0.001)
    const marker = new THREE.Mesh(box, mountMaterial)
    marker.position.copy(center)
    marker.scale.copy(size)
    mountGhost.add(marker)
    if (asset.glb) {
      const dimensions = asset.glb.size
      void glbCache.load(asset.glb, readSceneResource).then(
        (source) => {
          if (generation !== mountGeneration || closed) return
          source.scale.set(dimensions.x / 1000, dimensions.y / 1000, dimensions.z / 1000)
          source.traverse((child) => {
            if (!(child instanceof THREE.Mesh)) return
            child.material = mountMaterial
            child.castShadow = child.receiveShadow = false
          })
          mountGhost.clear()
          mountGhost.add(source)
          requestRender()
        },
        (cause: unknown) => {
          if (!closed && generation === mountGeneration)
            events.error(cause instanceof Error ? cause.message : String(cause))
        },
      )
    }
    requestRender()
  }

  /** 포인터 위치에 실측 치수와 배치 가능 여부 표시 */
  const showPlacement = (event: MountPointer, text: string) => {
    const rect = viewportHost.getBoundingClientRect()
    placementLabel.hidden = false
    placementLabel.textContent = text
    const half = placementLabel.offsetWidth / 2 + 4
    placementLabel.style.left =
      THREE.MathUtils.clamp(event.clientX - rect.left, half, rect.width - half) + 'px'
    placementLabel.style.top =
      Math.max(placementLabel.offsetHeight + 8, event.clientY - rect.top - 8) + 'px'
  }

  /** 개구부 및 부착물의 공통 실측 표시 */
  const dimensionText = ({
    width,
    height,
    left,
    sill,
  }: {
    width: number
    height: number
    left: number
    sill: number
  }) =>
    `${measureFormat.format(width)} × ${measureFormat.format(height)} mm · 왼쪽 ${measureFormat.format(left)} · 하단 ${measureFormat.format(sill)} mm`

  /** 드래그 중에는 시작 평면을 유지하고 클릭에는 기본 치수 사용 */
  const projectOpening = (event: MountPointer, commit: boolean) => {
    setPointerRay(event)
    const drag = openingDrag
    const surface = drag ? undefined : surfaceHit(firstModelHit(), ray.ray.direction)
    const id = drag?.id ?? surface?.id
    const end = drag && ray.ray.intersectPlane(drag.plane, new THREE.Vector3())
    const point = end ? { x: end.x * 1000, y: end.y * 1000, z: end.z * 1000 } : surface?.point
    if (!point || !id) {
      if (commit) events.error('개구부를 만들 벽의 수직면을 선택하세요.')
      return
    }
    const moved = Math.hypot(event.clientX - down.x, event.clientY - down.y) > 4
    const normal = drag?.plane.normal ?? surface?.normal
    const part = facilityDocument?.instances.find((item) => item.id === id)
    if (normal && part?.solid) {
      const start = drag?.start ?? point
      const finish = drag && moved ? point : undefined
      if (commit) events.sketchOpening(id, start, normal, event.altKey, finish)
      else {
        const guide = events.openingGuide(part, start, normal, event.altKey, finish)
        if (guide) {
          drawSketch(guide.lines)
          showPlacement(event, guide.label)
        }
      }
      return
    }
    const preview = events.attachOpening(
      id,
      point,
      event.altKey,
      commit,
      moved ? drag?.start : undefined,
    )
    if (!preview || commit) return
    const { position, rotation, size, sill, left, reason } = preview
    showOpeningPreview(event, position, rotation, size, sill, left, reason)
  }

  /** 그리기와 기존 개구부 변경에 같은 치수 안내 적용 */
  const showOpeningPreview = (
    event: MountPointer,
    position: Point3,
    rotation: number,
    size: Point3,
    sill: number,
    left: number,
    reason?: string,
  ) => {
    openingPreview.visible = true
    openingPreview.position.set(position.x, position.y, position.z).multiplyScalar(0.001)
    openingPreview.rotation.z = THREE.MathUtils.degToRad(rotation)
    openingPreview.scale.set(size.x, size.y, size.z).multiplyScalar(0.001)
    openingPreview.material.color.set(reason ? 0xef5350 : mountMaterial.color)
    showPlacement(event, reason || dimensionText({ width: size.x, height: size.z, sill, left }))
  }

  const openingHandles = createOpeningHandles(host, camera, {
    target: () =>
      canEditDirectly() && requestedDocument === facilityDocument
        ? events.openingTarget()
        : undefined,
    ray: (event) => {
      setPointerRay(event)
      return ray.ray
    },
    render: requestRender,
    snap: (value, free) => snapToStep(value, free ? 1 : snapStep),
    apply: events.changeOpening,
    preview: (frame, opening, event) => {
      const { height, width, offset, sill = 0 } = opening
      const position = wallWorldPoint(frame.instance, {
        ...frame.center,
        x: frame.center.x + offset,
        z: frame.center.z + sill + height / 2,
      })
      const overlap = frame.instance.wallDoors?.some(
        (other) =>
          other.id !== opening.id && Math.abs(other.offset - offset) < (other.width + width) / 2,
      )
      showOpeningPreview(
        event,
        position,
        frame.instance.rotation,
        { x: width, y: frame.depth, z: height },
        sill,
        (frame.width - width) / 2 + offset,
        overlap ? '다른 개구부와 겹칩니다.' : undefined,
      )
    },
  })

  /** 벽을 더블클릭하면 해당 벽의 정면 편집으로 전환 */
  const editHitWall = (event: MouseEvent) => {
    if (
      toolMode === 'lighting' &&
      events.lightMode() === 'path' &&
      event.button === 0 &&
      !siteView
    ) {
      events.finishLights()
      return
    }
    if (drawingWallOnDown && event.button === 0 && !siteView && !spacePan.active()) {
      if (toolMode === 'wall') events.finishPlan()
      return
    }
    if (siteView || toolMode !== 'select' || spacePan.active() || event.button !== 0) return
    setPointerRay(event)
    const hit = firstModelHit()
    const surface = surfaceHit(hit, ray.ray.direction)
    if (!hit || !surface || !facilityDocument) return
    const source = facilityDocument.instances.find((item) => item.id === surface.id)
    const asset = facilityDocument.assets.find((item) => item.id === source?.assetId)
    if (!source || !asset) return
    if (source.solid && events.buildingMode()) return events.editSolid(source.id)
    if (wallBody(asset)) return events.editWall(source.id)
    if (!events.buildingMode() || (!asset.glb && asset.parts.length < 2) || asset.light) return
    const split = prepareWallSplit(source, instanceBindings.get(source.id) ?? [], hit)
    if (split) events.editWall(source.id, split)
    else
      events.error(
        '단색 직육면체로 구성된 독립 모델만 직선 벽으로 분리할 수 있습니다. 일반 표면 배치는 계속 사용할 수 있습니다.',
      )
  }

  /** 카탈로그 클릭과 드롭의 공통 표면 판정 및 배치 처리 */
  const projectSurface = (
    event: MountPointer,
    asset: FacilityAsset,
    commit: boolean,
    ignorePorts = true,
  ) => {
    const explicit = toolMode === 'mount'
    if (siteView || requestedDocument !== facilityDocument) return
    setPointerRay(event)
    if (!explicit && (event.altKey || (!ignorePorts && pickPortId()))) return
    const surface = surfaceHit(firstModelHit(), ray.ray.direction)
    if (!surface) {
      if (explicit && commit) events.error('부착할 벽면을 선택하세요.')
      return
    }
    const { id, point, normal } = surface
    const role = buildingRoles.get(id)
    if (role === 'wall' && Math.abs(normal.z) < 0.001) {
      const placement = events.mountWall(
        id,
        point,
        event.altKey,
        false,
        explicit ? undefined : asset,
      )
      if (placement) {
        if (commit) events.mountWall(id, point, event.altKey, true, explicit ? undefined : asset)
        return placement
      }
      const host = facilityDocument?.instances.find((item) => item.id === id)
      if (wallBody(facilityDocument?.assets.find((item) => item.id === host?.assetId))) {
        if (commit) events.error('벽의 크기와 기존 개구부 간격을 확인하세요.')
        else showPlacement(event, '벽의 크기 또는 개구부 간격 확인')
        return false
      }
    }
    if (explicit && (!events.allowSurfaceMount() || Math.abs(normal.z) > 0.001)) {
      if (commit) events.error('개구부는 편집 가능한 직선 벽에만 배치할 수 있습니다.')
      return false
    }
    const bounds = asset === mountAsset ? mountBounds : facilityModelBounds(asset)
    const pose =
      bounds &&
      surfacePose(surface, bounds, (value) => (event.altKey ? value : snapToStep(value, snapStep)))
    if (!pose) {
      if (commit)
        events.error('수직 또는 수평 면을 선택하세요. Alt로 바닥에 자유 배치할 수 있습니다.')
      return false
    }
    if (commit) events.placeSurface(asset, role ? id : undefined, pose.position, pose.rotation)
    return { ...pose, wall: undefined, dimensions: undefined }
  }

  /** 일반 배치에서 표면이 없을 때만 기존 포트와 바닥 처리로 전달 */
  const placeOnSurface = (event: MountPointer, asset: FacilityAsset, ignorePorts: boolean) =>
    projectSurface(event, asset, true, ignorePorts) !== undefined

  /** 기존 렌더 요청에서 부착 위치와 바닥 미리보기 갱신 */
  const updateMountPreview = () => {
    mountGhost.visible = mountOutline.visible = false
    if (siteView || spacePan.active() || !mountPointer || !mountAsset) return
    const result = projectSurface(mountPointer, mountAsset, false, !events.preferPort())
    if (result === false || (!result && toolMode === 'mount')) return
    const port = !result && !mountPointer.altKey && events.preferPort() ? pickPortId() : undefined
    const floor =
      !result &&
      (mapDocument?.ports.find((item) => item.id === port) ??
        pickFloorPlacement(mountPointer.altKey))
    const position = result ? result.position : floor ? { ...floor, z: 0 } : undefined
    if (!position) return
    mountGhost.visible = true
    mountGhost.position.set(position.x, position.y, position.z).multiplyScalar(0.001)
    mountGhost.rotation.z = THREE.MathUtils.degToRad(result?.rotation ?? 0)
    const wall = result?.wall
    if (wall) {
      mountOutline.visible = true
      mountOutline.position
        .set(wall.position.x, wall.position.y, wall.position.z)
        .multiplyScalar(0.001)
      mountOutline.rotation.z = THREE.MathUtils.degToRad(wall.rotation)
      mountOutline.scale.set(wall.size.x, wall.size.y, wall.size.z).multiplyScalar(0.001)
    }
    showPlacement(
      mountPointer,
      result?.dimensions
        ? dimensionText(result.dimensions)
        : `${result ? '표면' : port ? '포트 ' + port : '바닥'} · X ${measureFormat.format(position.x)} Y ${measureFormat.format(position.y)} Z ${measureFormat.format(position.z)} mm`,
    )
  }

  /** 현재 광선이 닿은 포트 메시에서 원본 지도 포트 식별자 조회 */
  const pickPortId = (): string | undefined => {
    ground.updateMatrixWorld(true)
    const hit = ray.intersectObjects(portMeshes)[0]
    if (hit?.instanceId !== undefined) return hit.object.userData.portIds[hit.instanceId]
    if (hit?.faceIndex != null) return hit.object.userData.portFaces?.[hit.faceIndex]
  }

  /** 광선과 바닥의 교차점에 현재 격자 설정 또는 자유 배치 적용 */
  const pickFloorPlacement = (free: boolean) => {
    const point = ray.ray.intersectPlane(plane, new THREE.Vector3())
    if (!point) return
    const x = point.x * 1000
    const y = point.y * 1000
    return free ? { x, y } : { x: snapToStep(x, snapStep), y: snapToStep(y, snapStep) }
  }

  /** 두 끝점씩 저장된 벽의 중점과 중심선 교차점을 화면 거리 기준으로 탐색 */
  const wallGuidePoint = (point: FloorPoint, start?: FloorPoint, axis?: 'x' | 'y') => {
    if (!models.visible || !wallEnds.length) return
    const candidate = { ...point }
    if (axis && start) candidate[axis] = start[axis]
    const screen = new THREE.Vector3(candidate.x / 1000, candidate.y / 1000, 0).project(camera)
    const projected = new THREE.Vector3()
    let best: Point3 | undefined
    let score = 10
    const width = renderer.domElement.clientWidth
    const height = renderer.domElement.clientHeight
    /** 정렬 축과 시작점 및 시야 범위 검증 */
    const check = (x: number, y: number, label: string, penalty = 0) => {
      if (axis && start && Math.abs(start[axis] - (axis === 'x' ? x : y)) > 0.001) return
      if (start && Math.hypot(start.x - x, start.y - y) < 10) return
      projected.set(x / 1000, y / 1000, 0).project(camera)
      const distance =
        Math.hypot((screen.x - projected.x) * width, (screen.y - projected.y) * height) / 2 +
        penalty
      if (projected.z > 1 || projected.z < -1 || distance >= score) return
      score = distance
      best = { x, y, z: 0 }
      snapLabel = label
    }
    for (let i = 0; i + 1 < wallEnds.length; i += 2) {
      const { id, point: a } = wallEnds[i]
      const b = wallEnds[i + 1].point
      if (outlinedStructures.has(id) || Math.abs(a.z) > 1 || Math.abs(b.z) > 1) continue
      const dx = b.x - a.x
      const dy = b.y - a.y
      if (!dx && !dy) continue
      check(a.x + dx / 2, a.y + dy / 2, '중점')
      const t =
        axis && start
          ? (start[axis] - a[axis]) / (b[axis] - a[axis])
          : ((point.x - a.x) * dx + (point.y - a.y) * dy) / (dx * dx + dy * dy)
      if (t > 0 && t < 1) check(a.x + t * dx, a.y + t * dy, axis ? '교차점' : '벽 중심선', 5)
      if (axis && start)
        for (const end of [a, b])
          check(axis === 'x' ? start.x : end.x, axis === 'y' ? start.y : end.y, '연장선', 3)
    }
    return best
  }

  /** 자유 배치를 제외한 벽 입력에서 주 이동 방향의 축과 격자 적용 */
  const pickWallPoint = (free: boolean) => {
    const point = pickFloorPlacement(true)
    if (!point) return
    snapLabel = ''
    const start = wallDraft?.start
    const axis =
      !free && start && !wallDraft?.rectangle
        ? Math.abs(point.x - start.x) >= Math.abs(point.y - start.y)
          ? 'y'
          : 'x'
        : undefined

    if (!free) {
      const match = nearestWallEnd(
        [{ ...point, z: 0 }],
        undefined,
        (target) =>
          !start ||
          (Math.hypot(target.x - start.x, target.y - start.y) >= 10 &&
            (!axis || Math.abs(target[axis] - start[axis]) < 1e-5)),
        true,
      )
      if (match) {
        snapLabel = '끝점'
        return axis && start ? { ...match.to, [axis]: start[axis] } : match.to
      }
      const guidePoint = wallGuidePoint(point, start, axis)
      if (guidePoint) return guidePoint
      point.x = snapToStep(point.x, snapStep)
      point.y = snapToStep(point.y, snapStep)
    }
    if (axis && start) point[axis] = start[axis]
    return point
  }

  /** 조명 후보 위치를 하나의 버퍼에 그려 배치 수에 따른 렌더링 호출 증가 방지 */
  const showLights = (end: FloorPoint, start?: FloorPoint) => {
    try {
      const points =
        start || wallDraft || events.lightMode() === 'single' || events.lightMode() === 'aim'
          ? events.lightPoints(end, start)
          : [end]
      points.forEach((p, i) => dots.setXYZ(i, p.x / 1000, p.y / 1000, 0.04))
      dots.needsUpdate = true
      layoutPreview.geometry.setDrawRange(0, points.length)
      layoutPreview.visible = true
    } catch (cause) {
      if (wallPointer && cause instanceof Error) guide.show(wallPointer, cause.message)
    }
  }

  /** 시작점과 포인터 사이의 벽 두께와 방향을 임시 바닥 영역으로 표시 */
  const updateWallPreview = () => {
    const draft = wallDraft
    layoutPreview.visible = false
    for (const side of sides) side.visible = false
    if (floorInteraction.active()) {
      if (toolMode === 'lighting' && dragBoundsPreview)
        showLights(dragBoundsPreview[2], dragBoundsPreview[0])
      return
    }
    if (!wallPointer || spacePan.active()) guide.reset()
    if (!planActive() || siteView) return

    let end: FloorPoint | undefined = draft?.start
    let snappedStart: FloorPoint | undefined
    if (wallPointer && !spacePan.active()) {
      camera.updateMatrixWorld()
      setPointerRay(wallPointer)
      const point =
        toolMode !== 'wall'
          ? pickFloorPlacement(wallPointer.altKey)
          : pickWallPoint(wallPointer.altKey)
      if (point)
        end = guide.preview(
          wallPointer,
          draft?.start,
          point,
          !!draft?.rectangle,
          toolMode !== 'wall' ? '' : snapLabel,
        )
      if (point && 'z' in point) snappedStart = point
    }
    if (toolMode === 'lighting' && end && wallPointer) showLights(end)
    const start = draft?.start ?? snappedStart
    if (!start || !end) return

    wallPreview.visible = true
    const dx = end.x - start.x
    const dy = end.y - start.y
    const length = Math.hypot(dx, dy)
    const thickness = draft?.thickness ?? 160
    const width = Number.isFinite(thickness) && thickness > 0 ? thickness : 10
    if (draft?.rectangle) {
      const corners = [start, { x: end.x, y: start.y }, end, { x: start.x, y: end.y }]
      sides.forEach((side, index) => {
        const a = corners[index]
        const b = corners[(index + 1) % 4]
        side.visible = true
        side.position.set((a.x + b.x) / 2000, (a.y + b.y) / 2000, 0.02)
        side.rotation.z = Math.atan2(b.y - a.y, b.x - a.x)
        side.scale.set(Math.hypot(b.y - a.y, b.x - a.x) / 1000, width / 1000, 0.001)
      })
      return
    }
    wallPreview.position.set((start.x + end.x) / 2000, (start.y + end.y) / 2000, 0.02)
    wallPreview.rotation.z = Math.atan2(dy, dx)
    wallPreview.scale.set((length || width) / 1000, width / 1000, 0.001)
  }

  /** 카탈로그 드롭 좌표에서 포트 중심 또는 바닥 배치 위치 확인 */
  const pickCatalogPlacement = (event: MountPointer, floorOnly = false) => {
    setPointerRay(event)
    const portId = floorOnly || event.altKey ? undefined : pickPortId()
    const port = mapDocument?.ports.find((item) => item.id === portId)
    return port ? { x: port.x, y: port.y, portId: port.id } : pickFloorPlacement(event.altKey)
  }

  /** 완료되지 않은 객체 몸체 이동을 취소하고 모델을 원위치에 복원 */
  const cancelDirectMove = (event?: PointerEvent) => {
    const drag = moveDrag
    if (!drag || (event && drag.id !== event.pointerId)) return
    moveDrag = undefined
    if (drag.offset) {
      for (const instance of drag.instances) previewPose(instance, instance)
      requestRender()
    }
  }

  /** Alt 변경 시 포인터 이동을 기다리지 않고 진행 중인 스냅 적용 상태 갱신 */
  const refreshSnapModifier = (event: KeyboardEvent) => {
    if (event.key !== 'Alt' || event.repeat) return
    const free = event.type === 'keydown'
    const transforming = directTransform.refreshSnap(free)
    if (moveDrag?.pointer) updateMoveDrag(moveDrag.pointer, free)
    if (wallPointer) {
      const { clientX, clientY } = wallPointer
      wallPointer = { clientX, clientY, altKey: free }
      requestRender()
    }
    if (mountPointer) {
      mountPointer = { clientX: mountPointer.clientX, clientY: mountPointer.clientY, altKey: free }
      requestRender()
    }
    if (transforming || moveDrag || mountPointer || wallPointer) event.preventDefault()
  }

  /** 객체 바깥쪽 여백에서도 가까운 실루엣이나 노출된 꼭짓점 탐색 */
  const findNearbyMeasureHit = (cursor: THREE.Vector2, viewport: DOMRect, vertexOnly: boolean) => {
    const probe = new THREE.Vector2()
    const horizontal = 16 / viewport.width
    const vertical = 16 / viewport.height
    for (const [dx, dy] of [
      [horizontal, 0],
      [-horizontal, 0],
      [0, vertical],
      [0, -vertical],
    ]) {
      probe.set(cursor.x + dx, cursor.y + dy)
      ray.setFromCamera(probe, camera)
      const hit = firstModelHit()
      if (!hit) continue
      const snapped = snapMeasureHit(hit, camera, viewport, cursor, vertexOnly)
      if (snapped) return snapped
    }
  }

  /** 커서 미리보기와 최종 클릭에서 동일한 표면과 가장자리를 선택 */
  const pickMeasurement = (event: PointerEvent) => {
    const viewport = renderer.domElement.getBoundingClientRect()
    const cursor = new THREE.Vector2(
      ((event.clientX - viewport.left) / viewport.width) * 2 - 1,
      1 - ((event.clientY - viewport.top) / viewport.height) * 2,
    )
    if (Math.abs(cursor.x) > 1 || Math.abs(cursor.y) > 1) return
    camera.updateMatrixWorld()
    ray.setFromCamera(cursor, camera)
    const hit = firstModelHit()
    const fallback = hit?.point ?? ray.ray.intersectPlane(plane, new THREE.Vector3())
    const snap = hit
      ? snapMeasureHit(hit, camera, viewport, cursor, event.shiftKey)
      : findNearbyMeasureHit(cursor, viewport, event.shiftKey)
    const point = snap?.point ?? fallback
    if (!point) return
    return {
      point: { x: point.x * 1000, y: point.y * 1000, z: point.z * 1000 },
      snap,
    }
  }

  /** 확정 점과 현재 포인터를 잇는 선 및 직선거리와 방향각 갱신 */
  const updateMeasurement = () => {
    const hovered =
      measurementPointer && !spacePan.active() ? pickMeasurement(measurementPointer) : undefined
    const snap = hovered?.snap
    snapPoint.visible = !!snap
    snapEdge.visible = !!snap?.edge
    if (snap) {
      snapPositions.setXYZ(0, snap.point.x, snap.point.y, snap.point.z)
      snapPositions.needsUpdate = true
      if (snap.edge) {
        for (const [i, vertex] of snap.edge.entries())
          edgePositions.setXYZ(i, vertex.x, vertex.y, vertex.z)
        edgePositions.needsUpdate = true
      }
    }

    const [start, confirmed] = measuredPoints
    const end = confirmed ?? hovered?.point
    const count = !start ? 0 : end ? 2 : 1
    if (start) measurementPositions.setXYZ(0, start.x / 1000, start.y / 1000, start.z / 1000)
    if (start && end) measurementPositions.setXYZ(1, end.x / 1000, end.y / 1000, end.z / 1000)
    measurementPositions.needsUpdate = true
    measurementGeometry.setDrawRange(0, count)
    measurement.visible = count > 0 || !!snap

    if (!start || !end) return
    const dx = end.x - start.x
    const dy = end.y - start.y
    const dz = end.z - start.z
    const horizontal = Math.hypot(dx, dy)
    const heading =
      ((Math.round(THREE.MathUtils.radToDeg(Math.atan2(dy, dx)) * 10) + 3600) % 3600) / 10
    const slope = THREE.MathUtils.radToDeg(Math.atan2(dz, horizontal))
    const headingText = horizontal >= 0.05 ? `${measureFormat.format(heading)}°` : '—'
    const slopeText = `${measureFormat.format(Math.abs(slope) < 0.05 ? 0 : slope)}°`
    const live = confirmed ? 'polite' : 'off'
    if (measurementLabel.getAttribute('aria-live') !== live)
      measurementLabel.setAttribute('aria-live', live)
    const label = `${measureFormat.format(Math.hypot(horizontal, dz))} mm · 수평 ${headingText} · 수직 ${slopeText}`
    if (measurementLabel.textContent !== label) measurementLabel.textContent = label
  }

  /** 도형 미리보기 자원 정리 */
  const clearPaintPreview = () => {
    paintMesh?.removeFromParent()
    paintMesh?.geometry.dispose()
    paintMesh?.material.dispose()
    paintMesh = undefined
  }

  /** 다음 포인터 위치를 포함한 도형 미리보기 갱신 */
  const updatePaintPreview = () => {
    if (!paintPreviewDirty) return
    paintPreviewDirty = false
    clearPaintPreview()
    if (!paintDraft?.points.length || siteView || toolMode !== 'paint') return
    const points = [...paintDraft.points]
    if (paintPointer) {
      setPointerRay(paintPointer)
      const point = pickFloorPlacement(paintPointer.altKey)
      const last = points.at(-1)!
      if (
        point &&
        (point.x !== last.x || point.y !== last.y) &&
        points.length < floorMarkingPointCount[paintDraft.shape]
      )
        points.push(point)
    }
    const candidate = { ...paintDraft, points }
    if (!canDrawFloorMarking(candidate)) return
    paintMesh = createFloorMarkingMesh(candidate, 0.001)
    paintMesh.name = 'facility-floor-marking-preview'
    paintMesh.renderOrder = -153
    scene.add(paintMesh)
  }

  /** 커서가 캔버스를 벗어나면 가장자리 강조와 미확정 선 제거 */
  const clearMeasurementHover = () => {
    if (!measurementPointer) return
    measurementPointer = undefined
    requestRender()
  }
  /** 포인터가 캔버스를 벗어나면 도구별 임시 끝점 제거 */
  const clearDrawingHover = () => {
    clearMeasurementHover()
    if (paintPointer) {
      paintPointer = undefined
      paintPreviewDirty = true
      requestRender()
    }
    if (!wallPointer && !mountPointer) return
    wallPointer = undefined
    mountPointer = undefined
    requestRender()
  }
  /**
   * 드래그 상태와 이동량을 확인하여 화면 이동 또는 클릭과 영역 선택을 확정하는 입력 종료 처리
   *
   * @param e 클릭 또는 드래그 판정에 사용하는 포인터 이벤트
   */
  const pointerUp = (e: PointerEvent) => {
    if (e.pointerId !== pointerId) return
    pointerId = undefined
    if (toolMode === 'model') {
      if (e.button === 0 && !siteView && !spacePan.active()) dispatchSketch(e, 'up')
      else input?.cancelDrag()
      return
    }
    if (toolMode === 'attach' && !downWasSpace && e.button === 0 && !siteView) {
      if (
        openingDrag?.pointerId === e.pointerId ||
        Math.hypot(e.clientX - down.x, e.clientY - down.y) <= 4
      )
        projectOpening(e, true)
      openingDrag = undefined
      mountPointer = undefined
      requestRender()
      return
    }
    if (floorInteraction.finish(e)) return
    if (e.pointerId === moveDrag?.id) {
      const drag = moveDrag
      updateMoveDrag(e, e.altKey, false)
      moveDrag = undefined
      const { instances, reference, offset } = drag
      if (!offset) {
        if (instances.length > 1) events.select([reference.id], 'replace')
        return
      }
      const moved = offset.x !== 0 || offset.y !== 0 || !!offset.z
      if (moved && (drag.copy || e.ctrlKey)) {
        for (const instance of instances) previewPose(instance, instance)
        if (instances.length === 1)
          events.copyAt(reference.id, offsetPosition(reference, offset, drag.snapped))
        else events.error('여러 객체 복사는 Ctrl+C와 Ctrl+V를 사용하세요.')
        requestRender()
        return
      }
      const changed =
        moved &&
        (instances.length > 1
          ? events.moveSelection(offset.x, offset.y)
          : events.move(
              reference.id,
              offsetPosition(reference, offset, drag.snapped),
              reference.rotation,
              reference.scale ?? { x: 1, y: 1, z: 1 },
            ))
      if (!changed) for (const instance of instances) previewPose(instance, instance)
      requestRender()
      return
    }
    const drag = e.pointerId === selectionDrag?.id ? selectionDrag : undefined
    clearMarquee(e)
    if (siteView) return
    const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y) > 4
    if (drag && moved && !spacePan.active() && !placing) {
      events.select(selectInArea(dragBounds(e, down)), drag.additive ? 'add' : 'replace')
      return
    }
    if (e.button !== 0 || downWasSpace || spacePan.active() || moved) return
    if (toolMode === 'measure') {
      measurementPointer = e
      const picked = pickMeasurement(e)
      if (picked) events.measurePoint(picked.point)
      return
    }
    if (mountAsset && (toolMode === 'mount' || toolMode === 'place')) {
      const floorOnly = !events.preferPort()
      if (placeOnSurface(e, mountAsset, floorOnly) || toolMode === 'mount') return

      const target = pickCatalogPlacement(e, floorOnly)
      if (target && 'portId' in target) events.placeAtPort(target.portId)
      else if (target) events.place(target.x, target.y)
      return
    }
    setPointerRay(e)
    if (placing) {
      const raw = toolMode === 'wall' ? pickWallPoint(e.altKey) : pickFloorPlacement(e.altKey)
      const point = raw && planActive() ? guide.end(raw) : raw
      if (point && planActive()) wallPointer = e
      if (point) events.place(point.x, point.y)
      return
    }
    const hit = firstModelHit()
    const id = hit?.instanceId === undefined ? undefined : hit.object.userData.ids[hit.instanceId]
    if (!id && !drag?.additive) {
      const floor = ray
        .intersectObjects(floorSurfaces.group.children)
        .reduce<THREE.Object3D | undefined>(
          (front, hit) =>
            !front || front.renderOrder < hit.object.renderOrder ? hit.object : front,
          undefined,
        )
      if (typeof floor?.userData.floorId === 'string') {
        events.selectFloor(floor.userData.floorId)
        return
      }
    }
    events.select(id ? [id] : [], drag?.additive ? 'toggle' : 'replace')
  }
  /**
   * 이벤트와 관찰자 및 렌더링 버퍼를 해제하고 생성한 화면 요소를 제거하는 렌더러 자원 정리
   */
  const dispose = () => {
    if (closed) return
    closed = true
    releaseLookup(renderer, scene)
    mountGeneration++
    mountAsset = undefined
    mountGhost.clear()
    mountMaterial.dispose()
    mountOutline.geometry.dispose()
    mountOutline.material.dispose()
    renderer.domElement.removeEventListener('keydown', sketchKey)
    sketchLines.geometry.dispose()
    scene.remove(sketchLines)
    input = undefined
    spacePan.dispose()
    registry.dispose()
    wallOverlap.dispose()
    selectionOutline.dispose()
    lightGuide.geometry.dispose()
    lightGuide.material.dispose()
    documentGeneration++
    glbCache.dispose()

    window.removeEventListener('keydown', refreshSnapModifier)
    window.removeEventListener('keyup', refreshSnapModifier)

    renderer.domElement.removeEventListener('dblclick', editHitWall)
    renderer.domElement.removeEventListener('pointercancel', cancelInteraction)
    renderer.domElement.removeEventListener('pointerdown', pointerDown, true)
    renderer.domElement.removeEventListener('pointermove', pointerMove, true)
    renderer.domElement.removeEventListener('pointerleave', clearDrawingHover)
    renderer.domElement.removeEventListener('pointerup', pointerUp)
    renderer.domElement.removeEventListener('pointercancel', clearMarquee)
    renderer.domElement.removeEventListener('pointercancel', cancelDirectMove)
    renderer.domElement.removeEventListener('pointercancel', floorInteraction.cancel)
    renderer.domElement.removeEventListener('lostpointercapture', clearMarquee)
    renderer.domElement.removeEventListener('lostpointercapture', cancelDirectMove)
    renderer.domElement.removeEventListener('lostpointercapture', floorInteraction.cancel)
    directTransform.dispose()
    marquee.remove()
    floorInteraction.dispose()
    buildingGuide.geometry.dispose()
    buildingGuide.material.dispose()
    batchOutline.geometry.dispose()
    batchOutline.material.dispose()
    floorFootprints.geometry.dispose()
    floorFootprints.material.dispose()

    clearGround()
    floorSurfaces.dispose()
    clearPaintPreview()
    floorReflection.dispose()
    lighting.dispose()
    floorOutline.geometry.dispose()
    floorOutline.material.dispose()
    layoutPreview.geometry.dispose()
    layoutPreview.material.dispose()
    wallPreview.material.dispose()
    measurementLine.geometry.dispose()
    measurementLine.material.dispose()
    measurementPoints.material.dispose()
    snapEdge.geometry.dispose()
    snapEdge.material.dispose()
    snapPoint.geometry.dispose()
    snapPoint.material.dispose()
    openingHandles.dispose()
    guide.dispose()
    measurementLabel.remove()
    placementLabel.remove()
    openingPreview.material.dispose()

    floorPlanGeneration++
    floorPlan.geometry.dispose()
    floorPlan.material.map?.dispose()
    floorPlan.material.dispose()
    view.dispose()
  }

  host.append(marquee)
  host.append(measurementLabel, placementLabel)
  scene.add(openingPreview)

  const spacePan = createSpacePan((pressed) => {
    controls.mouseButtons.LEFT = pressed ? THREE.MOUSE.PAN : null
    renderer.domElement.style.cursor = pressed
      ? 'grab'
      : (placing ||
            toolMode === 'model' ||
            toolMode === 'attach' ||
            toolMode === 'measure' ||
            toolMode === 'mount') &&
          !siteView
        ? 'crosshair'
        : 'default'
    if (pressed) clearDrawingHover()
    if (pressed) {
      cancelDirectMove()
      directTransform.cancel()
      floorInteraction.cancel()
    }
    requestRender()
  })

  light.position.set(10, -20, 40)
  scene.add(
    models,
    fixtures.group,
    buildingGuide,
    batchOutline,
    floorFootprints,
    ground,
    siteFloor,
    floorSurfaces.group,
    floorSurfaces.markingsGroup,
    floorOutline,
    ...sides,
    layoutPreview,
    mountGhost,
    mountOutline,
    measurement,
    floorPlan,
    grid,
    fill,
    light,
    light.target,
  )
  renderer.domElement.addEventListener('keydown', sketchKey)
  renderer.domElement.addEventListener('dblclick', editHitWall)
  renderer.domElement.addEventListener('pointercancel', cancelInteraction)
  renderer.domElement.addEventListener('pointerdown', pointerDown, true)
  renderer.domElement.addEventListener('pointermove', pointerMove, true)
  renderer.domElement.addEventListener('pointerleave', clearDrawingHover)
  renderer.domElement.addEventListener('pointerup', pointerUp)
  renderer.domElement.addEventListener('pointercancel', clearMarquee)
  renderer.domElement.addEventListener('pointercancel', cancelDirectMove)
  renderer.domElement.addEventListener('pointercancel', floorInteraction.cancel)
  renderer.domElement.addEventListener('lostpointercapture', clearMarquee)
  renderer.domElement.addEventListener('lostpointercapture', cancelDirectMove)
  renderer.domElement.addEventListener('lostpointercapture', floorInteraction.cancel)

  window.addEventListener('keydown', refreshSnapModifier)
  window.addEventListener('keyup', refreshSnapModifier)
  resizeViewport()
  return {
    setMap: setMap,
    /** 단일 부품의 렌더링 메시에서 직선 벽 전환 가능 여부 판정 */
    solidWall: (part: FacilityInstance) => {
      const bindings = instanceBindings.get(part.id)
      if (!part.solid || bindings?.length !== 1 || requestedDocument !== facilityDocument) return
      const [{ mesh, index }] = bindings
      return prepareWallSplit(part, bindings, { object: mesh, instanceId: index })
    },
    setBuildingInput: (handler: BuildingInput) => {
      input = handler
    },
    /** 가이드 선분만 갱신하고 확정 전에는 설비 문서 유지 */
    showSketch: (segments: THREE.Vector3[]) => {
      drawSketch(segments)
      requestRender()
    },
    /** 선택 지점을 유지한 채 작업면의 법선 방향으로 시점 이동 */
    faceView: (point: THREE.Vector3, normal: THREE.Vector3) => {
      const distance = camera.position.distanceTo(controls.target)
      controls.target.copy(point).multiplyScalar(0.001)
      camera.position.copy(controls.target).addScaledVector(normal, distance)
      controls.update()
      requestRender()
    },
    setMountAsset,
    refreshMountPreview: requestRender,
    /** 카탈로그 모델을 끌어올 때도 클릭 배치와 같은 벽 후보 사용 */
    moveMountPointer: (event?: MountPointer) => {
      mountPointer = event
      requestRender()
    },
    placeOnSurface,
    commitWallMount: (event: MountPointer) => mountAsset && projectSurface(event, mountAsset, true),
    setPaintDraft: (draft?: FloorMarkingDraft) => {
      paintDraft = draft
      paintPreviewDirty = true
      requestRender()
    },
    /** 지정 중이거나 목록에서 선택한 바닥 경계를 지도 위에 표시 */
    setFloorOutline: (points: FloorPoint[], closed = false, area?: FloorArea) => {
      floorBoundary = points
      closeFloorBoundary = closed
      floorInteraction.setArea(area)
      showFloorBoundary()
    },
    /** 3D 편집 화면에서 도면 배경의 표시 상태를 독립적으로 설정 */
    setFloorPlanVisible: (visible?: boolean) => {
      floorPlanVisible = visible
      updateFloorPlan()
      requestRender()
    },
    /** 현재 벽 그리기의 시작점과 미리보기 두께 갱신 */
    setWallDraft: (start: FloorPoint | undefined, thickness: number, rectangle = false) => {
      if (start !== wallDraft?.start) guide.reset()
      wallDraft = start ? { start, thickness, rectangle } : undefined
      if (!start) wallPointer = undefined
      requestRender()
    },
    lightOrigin: (id: string) => {
      const p = fixtures.get(id)?.position
      if (p) return { x: p.x * 1000, y: p.y * 1000, z: p.z * 1000 }
    },
    setShadows: (value: boolean) => {
      lighting.setShadows(value, models.visible)
      requestRender()
    },
    refreshHandles: requestRender,
    setDocument: setDocument,
    /** 줄자 시작점과 끝점 및 직선거리를 화면에 표시 */
    setMeasurement: (points: Point3[]) => {
      measuredPoints = points
      requestRender()
    },
    setSitePreview,
    setEquipmentGuides: (enabled: boolean) => {
      equipmentGuides = enabled
      requestRender()
    },
    /** 천장에 가려진 구조물의 선택을 지원하고 모델과 광원 자원 재생성 방지 */
    setCeilingGuides: (enabled: boolean) => {
      ceilingGuides = enabled
      requestRender()
    },
    /** 배치 기준 간격과 보조 격자를 같은 밀리미터 단위로 변경 */
    setSnapStep: (step: TransformSnapStep) => {
      snapStep = step
      minorGrid.material.uniforms.stepMeters.value = step / 1000
      minorGrid.material.uniforms.cellsPerMajor.value = ((gridSize / gridDivisions) * 1000) / step
      requestRender()
    },
    pickCatalogPlacement,
    cancelDirectMove: cancelInteraction,
    setSelected: setSelected,
    setTool: setTool,
    fit: fit,
    focusSelected,
    /** 장면 전환 동안 유지할 모델 원본의 캐시 참조 설정 */
    retainAssets: (assets: FacilityAsset[]) => {
      retainedAssets = assets
      retainModels()
    },
    /** 연습 시작 전 카메라와 회전 중심의 독립 스냅샷 반환 */
    captureView: () => ({
      position: camera.position.clone(),
      target: controls.target.clone(),
      zoom: camera.zoom,
    }),
    /** 장면을 재생성하지 않고 연습 이전 카메라 위치 복원 */
    restoreView: (view: { position: THREE.Vector3; target: THREE.Vector3; zoom: number }) => {
      camera.position.copy(view.position)
      controls.target.copy(view.target)
      camera.zoom = view.zoom
      camera.updateProjectionMatrix()
      controls.update()
      requestRender()
    },
    dispose: dispose,
  }
}
