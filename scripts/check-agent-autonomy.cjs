/**
 * 파일명: check-agent-autonomy.cjs
 * 설명: 에이전트의 명시적 설계 인수와 현장별 관찰 경계 회귀 검사
 * 작성자: 이희원
 * 작성일자: 2026-12-13
 */
const assert = require('node:assert/strict')
const { loadSource } = require('./load-source.cjs')
const { planDrawingRoute } = loadSource('src/features/drawing-import/model/routePlan.ts')
const drawing = {
  name: 'probe.png',
  id: 'a'.repeat(64),
  width: 1200,
  height: 600,
  analysisWidth: 1200,
  analysisHeight: 600,
  image:
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jR1sAAAAASUVORK5CYII=',
}

// 빈 웹 문서의 조회 가능 범위와 활성 데스크톱 프로젝트 구분
const { appToolsForRequest } = require('../dist-electron/assistant-tools.cjs')
const availableTools = (capabilities, state = {}) =>
  appToolsForRequest(JSON.stringify({ capabilities, ...state }), [
    { role: 'tool', tool_name: 'inspect_drawing' },
  ]).tools.map((tool) => tool.function)
const empty = availableTools({ mapDetails: false, mapProfile: false, mapVersions: false })
assert.ok(!empty.some(({ name }) => name === 'get_map_context' || name === 'inspect_map_profile'))
assert.ok(empty.some(({ name }) => name === 'ask_user'))
const current = availableTools({ mapDetails: true, mapProfile: true, mapVersions: false })
assert.ok(current.some(({ name }) => name === 'get_map_context'))
assert.deepEqual(
  current.find(({ name }) => name === 'inspect_map_profile').parameters.properties,
  {},
)
// 첨부 이미지만 있을 때 적용 대상이 없는 후속 가공 도구 제외
const offered = (state) => availableTools({}, state).map((tool) => tool.name)
const blank = offered({ drawing: null, layout: null })
assert.ok(blank.includes('generate_drawing_map'))
for (const name of [
  'recognize_drawing',
  'validate_drawing',
  'round_drawing_paths',
  'edit_drawing_objects',
  'calibrate_drawing',
]) {
  assert.ok(!blank.includes(name), name)
  assert.ok(offered({ drawing: { objects: 2 } }).includes(name), name)
}
assert.ok(offered({ drawing: null, layout: { width: 100 } }).includes('calibrate_drawing'))

const desktop = availableTools({ mapVersions: true })
assert.ok(
  desktop.find(({ name }) => name === 'inspect_map_profile').parameters.properties.versionOffset,
)

// 축척이 없는 초안에서 입력 경유점과 정차점 보존
const request = {
  waypoints: [
    { x: 100, y: 500 },
    { x: 900, y: 500 },
  ],
}
const { map } = planDrawingRoute(drawing, request)
assert.equal(map.ports.length, 0)
assert.equal(map.nodes.length, 2)

// 편집기 연결과 원본 계획 레코드의 반대 방향을 구분하고 커브 저장 후 경로 재검사
const { shortestMapPath } = loadSource('src/features/map-editor/model/operations.ts')
const { serializeLegacy } = loadSource('src/entities/map/model/legacyWriter.ts')
const { previewLegacy } = loadSource('src/entities/map/model/legacy.ts')
assert.deepEqual(shortestMapPath(map, 2, 1).nodes, [2, 1])
assert.throws(() => shortestMapPath(map, 1, 2))
assert.deepEqual(shortestMapPath(map, 1, 2, [], 'planning').nodes, [1, 2])
assert.throws(() => shortestMapPath(map, 2, 1, [], 'planning'))
const measuredTurn = {
  references: [{ axis: 'x', start: 0, end: 1000, mm: 12000 }],
  waypoints: [
    { x: 100, y: 100 },
    { x: 500, y: 100 },
    { x: 500, y: 900 },
    { x: 900, y: 900 },
  ],
  turns: [{ routeIndex: 1, radiusMm: 700 }],
  direction: 0,
}
const turned = planDrawingRoute(drawing, measuredTurn)
assert.equal(turned.rounded, 1)
const nativeCurve = serializeLegacy(turned.map)
const loadedCurve = previewLegacy(nativeCurve.content, 'turn.jmapx', nativeCurve.groups)
assert.equal(
  loadedCurve.edges.some((edge) => edge.radius === 700),
  true,
)
const lastNode = turned.map.nodes.at(-1).id
assert.equal(shortestMapPath(loadedCurve, 1, lastNode, [], 'planning').nodes.at(-1), lastNode)
assert.throws(() => shortestMapPath(loadedCurve, lastNode, 1, [], 'planning'))
assert.throws(() => planDrawingRoute(drawing, { ...measuredTurn, references: [] }))
assert.throws(() =>
  planDrawingRoute(drawing, { ...measuredTurn, turns: [{ routeIndex: 1, radiusMm: 9000 }] }),
)

const { drawingClearance } = loadSource('src/features/drawing-import/model/enrichment.ts')
const configured = planDrawingRoute(drawing, { ...request, vehicleWidthMm: 720, clearanceMm: 0 })
assert.deepEqual(drawingClearance(configured.map), { vehicleWidth: 720, clearance: 0 })

const port = { id: 'DOCK-A', routeIndex: 1, width: 36, height: 22, floor: 2 }
const planned = planDrawingRoute(drawing, { ...request, ports: [port] })
assert.deepEqual(
  planned.map.ports.map(({ id, nodeId, width, height, floor }) => [
    id,
    nodeId,
    width,
    height,
    floor,
  ]),
  [['DOCK-A', 2, 36, 22, 2]],
)
assert.throws(() => planDrawingRoute(drawing, { ...request, ports: [port, port] }))
assert.throws(() => planDrawingRoute(drawing, { ...request, spacingMm: 500 }))
const { readDrawingOptions } = loadSource('src/features/ai-assistant/model/proposal.ts')
assert.deepEqual(readDrawingOptions({ heightMm: 500, terminalPorts: true }), {
  widthMm: undefined,
  heightMm: 500,
  ports: true,
})
assert.throws(() => readDrawingOptions({ terminalPorts: 'false' }))
assert.throws(() => readDrawingOptions({ widthMm: -1 }))

const { mapProfile, reviewMap } = loadSource('src/entities/map/model/mapProfile.ts')
const saved = {
  ...map,
  units: 'mm',
  edges: map.edges.map((edge) => ({ ...edge, radius: -1, curveAngle: -1 })),
}
const profile = mapProfile(saved)
assert.equal(profile.straightSpacing.median, 960)
assert.equal(reviewMap(saved, map, profile).spacingDelta, null)
const split = { ...saved, edges: [] }
const review = reviewMap(saved, split, profile)
assert.equal(review.check.disconnected, true)
assert.equal(review.delta.edges, -1)
assert.deepEqual(
  review.targets.isolatedNodes,
  saved.nodes.map((node) => node.id),
)
assert.equal(review.targets.componentAnchors.length, 2)
assert.equal(review.topologyDelta.components, 1)
assert.equal('targets' in profile, false)
assert.equal(review.current.topology.isolated, 2)
assert.equal(mapProfile(planned.map).portOffset.median, 0)
assert.equal(JSON.stringify(profile).includes(drawing.name), false)

// 좌우 반전과 파일명 변경이 거리 및 연결 정보에 영향을 주는지 확인
const reflected = planDrawingRoute(
  { ...drawing, name: 'renamed.png' },
  {
    waypoints: request.waypoints.map(({ x, y }) => ({ x: 1000 - x, y })),
  },
).map
assert.deepEqual(mapProfile(reflected), mapProfile(map))
const damaged = {
  ...saved,
  edges: [...saved.edges, { ...saved.edges[0], to: 404 }],
  ports: [{ ...planned.map.ports[0], nodeId: 404 }],
}
assert.equal(reviewMap(saved, damaged).check.invalidReferences, 2)
assert.deepEqual(reviewMap(saved, damaged).targets.brokenPorts, [damaged.ports[0].id])
assert.deepEqual(reviewMap(saved, damaged).targets.brokenEdges, [damaged.edges.at(-1).id])

// 같은 연결의 반대 방향 경로는 새 분기로 계산하지 않음
const { measureNetwork } = loadSource('src/entities/map/model/mapProfile.ts')
const ring = measureNetwork(
  new Map([
    [1, [2, 2, 3]],
    [2, [1, 1, 3]],
    [3, [1, 2]],
  ]),
)
assert.equal(ring.endpoints, 0)
assert.equal(ring.junctions, 0)
assert.equal(ring.components, 1)

// 대화 범위 외 수정과 암묵적인 마지막 결과 선택 방지
const {
  selectDraft,
  meshEditSchema,
  applyMeshPlan,
} = require('../dist-electron/ai/glb/mesh-edit.cjs')
const { prepareReliefPath } = require('../dist-electron/ai/glb/specification.cjs')
const drafts = ['alpha', 'beta', 'gamma'].map((id) => ({ info: { id } }))
assert.throws(() => selectDraft(undefined, drafts))
assert.throws(() => selectDraft('outside', drafts))
assert.equal(selectDraft('beta', drafts), drafts[1])

// 파일명과 실제 관찰 시점의 충돌 시 비교 방향 확정 보류
const { referenceViews } = require('../dist-electron/ai/glb/geometry.cjs')
const observed = { views: [{ index: 0, view: 'rear' }] }
assert.equal(referenceViews([{ name: 'front.png' }], observed)[0].view, undefined)
assert.equal(referenceViews([{ name: 'sideways.png' }], observed)[0].view, 'rear')

// 사진 근거가 없는 가공과 시점이 맞지 않는 원본 순번은 제안 대상에서 제외
const { modelingEngine, selectModelingFamily } = require('../dist-electron/ai/glb/modeling.cjs')

// 복잡도만으로 곡면 공법을 강제하지 않고 실제 부품 구성에 따른 분류 확인
const initial = { complexity: 'complex' }
assert.equal(
  selectModelingFamily(initial, undefined, { parts: [{ construction: 'box' }] }, []),
  'rectilinear',
)
assert.equal(
  selectModelingFamily(initial, undefined, { parts: [{ construction: 'sweep' }] }, []),
  'curved',
)

const loftSchema = (sources) =>
  modelingEngine('curved', sources).schema.properties.objects.items.anyOf.find(({ properties }) =>
    properties.type.enum.includes('photoLoft'),
  )
const projection = {
  index: 2,
  view: 'front',
  viewSource: 'vision',
  profile: {
    usable: true,
    points: [
      [0, 0],
      [1, 0],
      [0, 1],
    ],
  },
}
assert.equal(loftSchema([]), undefined)
assert.equal(loftSchema([{ ...projection, view: 'rear' }]), undefined)
assert.deepEqual(loftSchema([projection]).properties.photoIndex.enum, [2])

// 제어점 누락 시 임의 곡선 생성 금지 및 복합 연산의 원자성 확인
const line = [
  [0.1, 0.35],
  [0.29, 0.88],
  [0.64, 0.11],
  [0.94, 0.61],
]
assert.throws(() => prepareReliefPath({ pathShape: 'sCurve' }))
assert.throws(() =>
  prepareReliefPath({
    pathShape: 'sCurve',
    line: [
      [0, 0],
      [0.2, 0.2],
      [0.7, 0.7],
      [1, 1],
    ],
  }),
)
assert.deepEqual(prepareReliefPath({ pathShape: 'sCurve', line }).line, line)

const original = {
  schemaVersion: 1,
  name: 'test',
  description: 'test',
  unit: 'meter',
  coordinateSystem: 'Z_UP',
  assumptions: [],
  materials: [],
  expectedDimensions: {},
  objects: [{ id: 'sheet', type: 'box', dimensions: [1, 1, 0.1] }],
}
const schema = meshEditSchema('mixedMesh', ['sheet'])
const edge = {
  objectId: 'sheet',
  operation: {
    type: 'edgeBevel',
    id: 'rim',
    style: 'fillet',
    axis: 'X',
    sides: ['min', 'max'],
    radius: 0.003,
    segments: 4,
  },
}
const face = {
  objectId: 'sheet',
  operation: {
    type: 'surfaceForm',
    id: 'line',
    face: 'positiveZ',
    kind: 'ridge',
    widthMeters: 0.02,
    amount: 0.005,
    pathShape: 'sCurve',
    line,
  },
}
/** 실제 설계 명세 수정기에서 복합 가공 실행 */
const machine = (edits) => applyMeshPlan(original, schema, { edits }, [], 'mixedMesh')
assert.throws(() => machine([edge]))
assert.throws(() => machine([edge, { ...face, objectId: 'absent' }]))
const machined = machine([edge, face]).spec
assert.equal(machined.objects[0].modifiers.length, 2)
const conflicting = { ...face, operation: { ...face.operation, id: edge.operation.id } }
assert.throws(
  () =>
    applyMeshPlan(
      machined,
      meshEditSchema('surfaceForm', ['sheet']),
      { edits: [conflicting] },
      [],
      'surfaceForm',
    ),
  /다른 종류/,
)
assert.equal(machined.objects[0].modifiers[0].type, 'edgeBevel')
assert.equal(original.objects[0].modifiers, undefined)

// 외형만 수정하는 경우 재질 변경을 허용하고 형상 편집과 삭제는 거부
const {
  scopedRevisionSchema,
  identifyPlan,
  assertRemovalIntent,
} = require('../dist-electron/ai/glb/design-rules.cjs')

// 전체 요청 인용만으로 개별 형상을 확정하지 않도록 독립 분석 결과 대조
const quote = '폭과 깊이가 서로 다른 판을 구성'
const plan = {
  parts: [
    {
      id: 'member',
      intent: quote,
      construction: 'box',
      operations: [],
      features: [{ id: 'edge', kind: 'rounding', source: 'observed', quote }],
    },
  ],
}
assert.equal(identifyPlan(plan, undefined, quote).parts[0].features[0].source, 'estimated')
assert.equal(
  identifyPlan(plan, undefined, quote, ['rounding']).parts[0].features[0].source,
  'observed',
)

const appearance = scopedRevisionSchema(false, false, ['sheet']).properties
assert.ok(appearance.materials.maxItems > 0)
assert.deepEqual(Object.keys(appearance.objects.items.properties).sort(), ['id', 'materialId'])
assert.throws(() => assertRemovalIntent({ removeMaterials: ['paint'] }, original, false))
assert.equal(scopedRevisionSchema(false, true).properties.materials.maxItems, 0)

// 실측이 없는 도면 초안은 허용하고 근거 없는 척도 변경만 보류
const { checkMeasurements } = require('../dist-electron/ai/measurements.cjs')
const trace = {
  function: { name: 'generate_drawing_map', arguments: { drawingColor: 'cyan', widthMm: 123400 } },
}
assert.equal(checkMeasurements('{}', [{ role: 'user', content: '가로 123.4m' }], [trace])[0], trace)
assert.equal(
  checkMeasurements('{}', [{ role: 'user', content: '이미지에서 통로만 추적' }], [trace])[0]
    .validation.fields[0],
  'widthMm',
)
console.log('도면 인수, 현장 통계, 대상 식별 및 복합 가공 회귀 검사 통과')
