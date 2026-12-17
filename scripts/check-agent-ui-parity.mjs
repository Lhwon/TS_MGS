/**
 * 파일명: check-agent-ui-parity.mjs
 * 설명: 동일 초기 문서에서 수동 편집과 AI 도구의 지도 및 설비 결과 비교
 * 작성자: 이희원
 * 작성일자: 2026-11-23
 */
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { createServer } from 'vite'

const require = createRequire(import.meta.url)
const { chromium } = require('./playwright.cjs')
const root = path.resolve(import.meta.dirname, '..')
const cacheDir = await mkdtemp(path.join(tmpdir(), 'ts-mgs-agent-parity-'))
const server = await createServer({
  root,
  cacheDir,
  server: { host: '127.0.0.1', port: 0, watch: null, hmr: false },
  optimizeDeps: { include: ['three/examples/jsm/environments/RoomEnvironment.js'] },
})
let browser
try {
  await server.listen()
  browser = await chromium.launch({
    headless: true,
    channel: 'msedge',
    args: ['--enable-unsafe-swiftshader'],
  })
  const page = await browser.newPage({ viewport: { width: 1550, height: 1000 } })
  const pageErrors = []
  page.on('pageerror', (error) => pageErrors.push(error.message))
  await page.goto(server.resolvedUrls.local[0], { waitUntil: 'networkidle' })
  await page.getByTestId('undo').waitFor()
  await page.evaluate(async () => {
    const { useEditor } = await import('/src/features/map-editor/index.ts')
    const { useFacilityEditor } = await import('/src/features/facility-editor/index.ts')
    const { emptyDocument, serializeLegacy, previewLegacy } =
      await import('/src/entities/map/index.ts')
    const { emptyFacilityDocument, exportFacilityFiles, importFacilityFiles } =
      await import('/src/entities/facility/index.ts')
    const { executeAgentTool, agentContext } =
      await import('/src/widgets/ai-assistant/model/tools.ts')
    const editor = useEditor()
    const facility = useFacilityEditor()
    const map = emptyDocument()
    map.nodes = [{ id: 1, name: 'N1', x: 0, y: 0, direction: 0 }]
    map.ports = [{ id: 'P1', name: 'P1', nodeId: 1, x: 100, y: 200, width: 400, height: 500 }]
    const scene = emptyFacilityDocument()
    scene.assets = [
      {
        id: 'model',
        name: 'Block',
        kind: 'equipment',
        parts: [
          {
            id: 'part',
            name: 'Body',
            shape: 'box',
            color: '#8296ad',
            rotation: 0,
            position: { x: 0, y: 0, z: 400 },
            size: { x: 800, y: 800, z: 800 },
          },
        ],
      },
    ]
    scene.instances = [
      {
        id: 'instance',
        assetId: 'model',
        name: 'Block 1',
        portId: 'P1',
        position: { x: 110, y: 220, z: 0 },
        portOffset: { x: 10, y: 20, z: 0 },
        rotation: 30,
        scale: { x: 1, y: 1, z: 1 },
      },
    ]
    /** 도구 호출 시나리오 구성 */
    const call = (name, args) =>
      executeAgentTool({ function: { name, arguments: args } }, new AbortController(), {
        context: () => agentContext(),
        drawing: async () => {
          throw new Error('Unexpected drawing input')
        },
        internal: () => {},
        generated: () => {},
        focus: () => {},
        progress: () => {},
        findings: { value: [] },
        settings: { tiles: 4, radius: 0, vehicleWidth: 900, clearance: 150 },
      })
    window.agentParity = {
      editor,
      facility,
      call,
      resetMap: () => editor.load(JSON.stringify(map), 'parity.tsmgs.json'),
      resetFacility: () => {
        facility.load(JSON.stringify(scene), 'parity.map3d.json')
        facility.selectedId = 'instance'
      },
      roundTripMap: () => previewLegacy(serializeLegacy(editor.document).content, 'parity.jmapx'),
      roundTripFacility: () => {
        const { layout, library } = exportFacilityFiles(facility.document)
        return importFacilityFiles(JSON.stringify(layout), JSON.stringify(library))
      },
    }
  })
  /** 도구 호출 시나리오 구성 */
  const call = (name, args) =>
    page.evaluate(([tool, parameters]) => window.agentParity.call(tool, parameters), [name, args])
  /** 지도 편집 후 상태 조회 */
  const readMap = () => page.evaluate(() => window.agentParity.editor.document)
  /** 설비 편집 후 상태 조회 */
  const readFacility = () => page.evaluate(() => window.agentParity.facility.document)

  // 선분 순서에 따른 분기 소실과 검토 후보의 문서 반영 여부 검증
  const drawingCases = await page.evaluate(async () => {
    const { visionDrawingGraph, buildDrawingMap, applyDrawingObjects } =
      await import('/src/features/drawing-import/index.ts')
    const { editor } = window.agentParity
    const drawing = {
      id: 'junction',
      name: 'junction.png',
      image: document.createElement('canvas').toDataURL(),
      width: 1000,
      height: 1000,
      analysisWidth: 1000,
      analysisHeight: 1000,
    }
    const main = {
      confidence: 1,
      points: [
        { x: 100, y: 500 },
        { x: 900, y: 500 },
      ],
    }
    const branch = {
      confidence: 1,
      points: [
        { x: 500, y: 100 },
        { x: 500, y: 500 },
      ],
    }
    const graphs = [
      [main, branch],
      [branch, main],
    ].map((routes) => visionDrawingGraph({ ...drawing, routes }))
    const map = buildDrawingMap(drawing, graphs[0], 10)
    const object = {
      id: 'A',
      kind: 'equipment',
      status: 'review',
      label: 'A',
      x: 200,
      y: 300,
      width: 60,
      height: 60,
      rotation: 0,
      confidence: 0.42,
      heightMm: 900,
    }
    const pending = applyDrawingObjects(map, [object])
    window.agentParity.importCandidate = (status, heightMm) =>
      editor.importGeneratedMap(applyDrawingObjects(map, [{ ...object, status, heightMm }]))
    editor.importGeneratedMap(map)
    return {
      edges: graphs.map((g) => g.edges.length),
      pending: [pending.nodes.length, pending.edges.length, pending.ports.length],
    }
  })
  // 개별 반경을 지정한 경우 다른 코너와 원본 문서를 보호하고 실제 반경 확인
  const cornerResults = await page.evaluate(async () => {
    const { buildDrawingMap, roundDrawingPaths } =
      await import('/src/features/drawing-import/index.ts')
    const drawing = {
      id: 'turns',
      name: 'turns.png',
      image: document.createElement('canvas').toDataURL(),
      width: 1000,
      height: 1000,
      analysisWidth: 1000,
      analysisHeight: 1000,
    }
    const initial = buildDrawingMap(
      drawing,
      {
        points: [
          { x: 0, y: 0 },
          { x: 500, y: 0 },
          { x: 500, y: 500 },
          { x: 1000, y: 500 },
        ],
        edges: [
          [0, 1],
          [1, 2],
          [2, 3],
        ],
        color: 'green',
      },
      10,
    )
    const first = roundDrawingPaths(initial, 0, new Map([[2, 700]]))
    const second = roundDrawingPaths(first.map, 0, new Map([[3, 900]]))
    let rejected = false
    try {
      roundDrawingPaths(initial, 0, new Map([[2, 4000]]))
    } catch {
      rejected = true
    }
    return {
      first: first.rounded,
      second: second.rounded,
      radii: [...new Set(second.map.edges.map((e) => e.radius).filter(Boolean))].sort(),
      rejected,
    }
  })
  assert.deepEqual(cornerResults, { first: 1, second: 1, radii: [700, 900], rejected: true })
  const beforeDirection = await readMap()
  const edge = beforeDirection.edges[0]
  await call('set_path_direction', { direction: 0, nodeIds: [edge.from, edge.to] })
  const directions = (await readMap()).edges.map((item) => item.direction)
  console.log({ drawingCases, directions })
  assert.deepEqual(drawingCases.edges, [3, 3])
  assert.deepEqual(drawingCases.pending, [4, 3, 0])
  assert.deepEqual(directions, [0, 1, 1])
  await page.evaluate(() => window.agentParity.editor.undo())
  assert.deepEqual(await readMap(), beforeDirection)
  for (const scope of [
    {},
    { region: 'all', nodeIds: [1, 2] },
    { edgeIds: ['missing'] },
    { nodeIds: [] },
  ]) {
    await assert.rejects(call('set_path_direction', { direction: 0, ...scope }))
    assert.deepEqual(await readMap(), beforeDirection)
  }
  await call('set_path_direction', { direction: 0, edgeIds: [edge.id] })
  assert.deepEqual(
    (await readMap()).edges.map((item) => item.direction),
    [0, 1, 1],
  )
  assert.equal(
    (await call('set_path_direction', { direction: 0, edgeIds: [edge.id] })).status,
    'noop',
  )
  await page.evaluate(() => window.agentParity.editor.undo())
  assert.deepEqual(await readMap(), beforeDirection)

  // 명시한 경로만 분할하고 잘못된 범위로 전체 경로가 바뀌지 않는지 확인
  await assert.rejects(call('subdivide_paths', { spacingMm: 1000, scope: 'unknown' }))
  await assert.rejects(
    call('subdivide_paths', { spacingMm: 1000, scope: 'edges', edgeIds: ['missing'] }),
  )
  assert.deepEqual(await readMap(), beforeDirection)
  await call('subdivide_paths', { spacingMm: 1000, scope: 'edges', edgeIds: [edge.id] })
  const spaced = await readMap()
  assert.ok(spaced.nodes.length > beforeDirection.nodes.length)
  assert.deepEqual(spaced.edges.slice(-2), beforeDirection.edges.slice(-2))
  await page.evaluate(() => window.agentParity.editor.undo())
  assert.deepEqual(await readMap(), beforeDirection)

  // 공통 명령으로 작도 옵션을 활성화한 뒤 동일한 좌표와 연결 대상으로 비교
  for (const [option, key, x, y] of [
    ['BT_x_magnet', 'xMagnet', 120, 2000],
    ['BT_y_magnet', 'yMagnet', 2000, 120],
    ['BT_right_angle', 'rightAngle', 400, 2200],
  ]) {
    await page.evaluate(() => {
      const { editor, resetMap } = window.agentParity
      resetMap()
      Object.assign(editor.drawingOptions, { xMagnet: false, yMagnet: false, rightAngle: false })
    })
    await call('execute_app_command', { id: 'map.ribbon.' + option })
    const summary = await call('get_map_context', { entity: 'summary' })
    assert.equal(summary.map.drawingOptions[key], true)
    await page.evaluate(([x, y]) => window.agentParity.editor.addNode(x, y, 1), [x, y])
    const manual = await readMap()
    await page.evaluate(() => window.agentParity.editor.undo())
    const input = { operation: 'add', x, y, connection: 1 }
    const preview = await call('draw_map', { ...input, preview: true })
    assert.equal((await readMap()).nodes.length, 1)
    assert.equal(preview.point.x, manual.nodes[1].x)
    assert.equal(preview.point.y, manual.nodes[1].y)
    await call('draw_map', input)
    assert.deepEqual(await readMap(), manual)
    await call('execute_app_command', { id: 'map.ribbon.' + option })
  }
  await page.evaluate(() => {
    const { editor, resetMap } = window.agentParity
    resetMap()
    Object.assign(editor.drawingOptions, { xMagnet: true, yMagnet: true })
    if (!editor.drawingOptions.pickOverlaps || editor.drawingOptions.checkOverlap)
      throw Error('겹친 노드 선택과 중복 생성 제한의 기본값 오류')
  })
  await call('execute_app_command', { id: 'map.ribbon.BT_check_overlab' })
  await assert.rejects(call('draw_map', { operation: 'add', x: 0, y: 0 }), /같은 좌표/)
  await assert.rejects(call('draw_map', { operation: 'add', x: 200, y: 70, connection: 77 }))
  await assert.rejects(
    call('edit_map', {
      operations: [{ entity: 'node', operation: 'create', value: { x: 0, y: 0 } }],
    }),
  )
  assert.equal((await readMap()).nodes.length, 1)
  await call('execute_app_command', { id: 'map.ribbon.BT_check_overlab' })
  const bothWays = { operation: 'add', x: 2000, y: 0, connection: 1, direction: 1 }
  await assert.rejects(call('draw_map', { ...bothWays, direction: 2 }))
  assert.equal((await call('draw_map', { ...bothWays, preview: true })).direction, 1)
  await call('draw_map', bothWays)
  assert.deepEqual(
    (await readMap()).edges.map(({ from, to, direction }) => [from, to, direction]),
    [[2, 1, 1]],
  )
  await page.evaluate(() => window.agentParity.editor.undo())
  await call('draw_map', { operation: 'add', x: 1300, y: 2100 })
  await call('draw_map', { operation: 'align', axis: 'x', anchor: 2, nodeIds: [1] })
  const aligned = await readMap()
  assert.equal(aligned.nodes[0].x, 1300)
  assert.equal(aligned.ports[0].x, 1400)
  await call('draw_map', { operation: 'connect', from: 2, to: 1 })
  assert.equal((await readMap()).edges.length, 1)
  assert.deepEqual((await call('measure_path', { from: 2, to: 1 })).nodes, [2, 1])
  assert.deepEqual(
    (await call('measure_path', { from: 1, to: 2, basis: 'planning' })).nodes,
    [1, 2],
  )
  await assert.rejects(call('measure_path', { from: 1, to: 2, basis: 'editor' }))
  await assert.rejects(call('measure_path', { from: 2, to: 1, basis: 'unknown' }))
  await page.evaluate(() => window.agentParity.editor.undo())
  assert.deepEqual(await readMap(), aligned)

  /** 전체 화면 명령 레지스트리를 거쳐 속성 편집 결과 확인 */
  const command = (id, parameters) => call('execute_app_command', { id, arguments: parameters })
  const patch = { entity: 'node', operation: 'update', id: '1' }
  await assert.rejects(call('edit_map', { operations: [{ ...patch, value: { virtual: true } }] }))
  assert.deepEqual(await readMap(), aligned)
  const observation = await call('edit_map', { operations: [{ ...patch, value: { x: 1310 } }] })
  assert.equal(observation.observed.nodes[0].x, 1310)
  await page.evaluate(() => window.agentParity.editor.undo())
  assert.deepEqual(await readMap(), aligned)
  const property = { mode: 'node', ids: ['1'], key: 'safetyDistance', value: '123' }
  await command('map.set-field', property)
  assert.equal((await readMap()).nodes[0].safetyDistance, 123)
  const withField = await readMap()
  await assert.rejects(command('map.set-field', { ...property, ids: ['1', '999'] }))
  assert.deepEqual(await readMap(), withField)
  await command('map.area', { category: 'zones', name: 'Work', groups: [] })
  await command('map.area', { category: 'bays', name: 'A', zone: 'Work' })
  await command('map.area', { category: 'bays', name: 'B', zone: 'Work' })
  await command('map.area', { category: 'bays', number: 2, currentName: 'B', name: 'B2' })
  await command('map.area', { category: 'zones', number: 1, currentName: 'Work', name: 'Dock' })
  assert.deepEqual((await readMap()).areas.bays, [
    { name: 'A', zone: 'Dock' },
    { name: 'B2', zone: 'Dock' },
  ])
  const matches = await call('get_map_context', { entity: 'bays', id: '2' })
  assert.deepEqual(matches.rows, [{ number: 2, name: 'B2', zone: 'Dock' }])
  assert.equal((await call('get_map_context', { entity: 'nodes', id: '1300' })).total, 0)
  const areaMap = await readMap()
  await assert.rejects(
    command('map.area', { category: 'bays', number: 2, currentName: 'B', name: 'C' }),
  )
  await assert.rejects(command('map.area', { category: 'bays', name: 'C', zone: 'unknown' }))
  assert.deepEqual(await readMap(), areaMap)
  await page.evaluate(() => window.agentParity.editor.undo())
  assert.equal((await readMap()).areas.bays[1].zone, 'Work')

  const anchor = aligned.ports[0]
  const groupArgs = { nodeId: anchor.nodeId, portIds: [anchor.id] }
  await command('map.port-group', groupArgs)
  const createdGroup = (await readMap()).portGroups[0]
  await command('map.port-group', { id: createdGroup.id, offsetX: 125 })
  const grouped = await readMap()
  assert.equal(grouped.portGroups[0].x, createdGroup.nodeX + 125)
  await assert.rejects(command('map.port-group', groupArgs))
  await assert.rejects(command('map.port-group', { id: createdGroup.id, portIds: ['missing'] }))
  assert.deepEqual(await readMap(), grouped)

  // 동일한 이력을 기준으로 메뉴, 키보드, 직접 편집 및 에이전트의 실행 조건 검증
  await page.evaluate(() => {
    const { editor, resetMap } = window.agentParity
    resetMap()
    editor.commit((doc) => {
      doc.nodes[0].property = 7
    })
    editor.selectedId = 1
    editor.readOnly = true
  })
  const protectedMap = await readMap()
  const sample = await call('inspect_map_profile', {})
  assert.equal(sample.mapChanged, false)
  assert.equal(sample.current.nodes, protectedMap.nodes.length)
  assert.equal(sample.saved.edges, protectedMap.edges.length)
  assert.deepEqual(await readMap(), protectedMap)
  /** 리본 명령 실행 결과 확인 */
  const ribbonCommand = (id) => call('execute_app_command', { id: 'map.ribbon.' + id })
  /** 실행기가 반환한 거부 및 무변경 결과를 에이전트가 최종 답변까지 유지하는지 확인 */
  await page.route('**/api/assistant/propose', (route) =>
    route.fulfill({
      json: {
        role: 'assistant',
        content: '',
        tool_calls: [
          {
            function: {
              name: 'execute_app_command',
              arguments: { id: 'map.ribbon.BT_clear_property' },
            },
          },
        ],
      },
    }),
  )
  const propertyReply = () =>
    page.evaluate(async () => {
      const { runAgent } = await import('/src/features/ai-assistant/model/agent.ts')
      const { call } = window.agentParity
      const states = []
      const reply = await runAgent({
        question: 'Property 초기화',
        history: [],
        signal: new AbortController().signal,
        context: () => ({}),
        execute: ({ function: tool }) => call(tool.name, tool.arguments),
        progress: () => {},
        remember: () => {},
        step: (_, state) => states.push(state),
      })
      return { states, reply }
    })
  const blocked = await propertyReply()
  assert.deepEqual(blocked.states, ['running', 'error'])
  assert.match(blocked.reply, /읽기 전용/)
  for (const id of [
    'BT_set_port_color',
    'BT_clear_manual_deg',
    'BT_clear_correct_deg',
    'BT_reverse_reverse',
    'BT_create_uid',
    'BT_clear_property',
    'BT_clear_path_index',
    'BT_clear_address_type',
    'BT_clear_no_send_goal_loaded',
  ])
    await assert.rejects(ribbonCommand(id), /읽기 전용/)
  await assert.rejects(call('history', { direction: 'undo' }), /읽기 전용/)
  await assert.rejects(call('move_nodes', { nodeIds: [1], dx: 4, dy: 0 }), /읽기 전용/)
  await assert.rejects(
    call('execute_app_command', { id: 'map.tool', arguments: { tool: 'add' } }),
    /읽기 전용/,
  )
  assert.equal((await call('execute_app_command', { id: 'map.fit' })).status, 'completed')
  assert.equal((await ribbonCommand('BT_show_report')).status, 'completed')
  await page.getByRole('button', { name: '팝업 닫기', exact: true }).click()
  await page.locator('.report-content').waitFor({ state: 'hidden' })
  await page.evaluate(() => {
    const { editor } = window.agentParity
    editor.selectedId = 1
    document.activeElement?.blur()
  })
  for (const key of ['Control+z', 'Control+y', 'Delete', 'c']) await page.keyboard.press(key)
  await assert.rejects(
    page.evaluate(() =>
      window.agentParity.editor.commit((doc) => {
        doc.nodes[0].property = 0
      }),
    ),
    /읽기 전용/,
  )
  assert.deepEqual(await readMap(), protectedMap)
  assert.deepEqual(
    await page.evaluate(async () => {
      const { getAppCommandContracts } = await import('/src/shared/lib/input/commands.ts')
      const commands = getAppCommandContracts()
      return ['BT_make_lot_dist', 'BT_capture_minimap'].map(
        (id) => commands.find((item) => item.id === 'map.ribbon.' + id)?.available,
      )
    }),
    [true, true],
  )
  await page.evaluate(() => {
    const { editor } = window.agentParity
    if (editor.canUndo || editor.tool !== 'select') throw new Error('읽기 전용 우회')
    editor.readOnly = false
    editor.fileBusy = true
  })
  await assert.rejects(ribbonCommand('BT_clear_property'), /파일 작업/)
  await page.evaluate(() => {
    window.agentParity.editor.fileBusy = false
  })
  const cancelled = ribbonCommand('BT_clear_property')
  await page.getByTestId('feedback-cancel').click()
  assert.equal((await cancelled).status, 'cancelled')
  assert.deepEqual(await readMap(), protectedMap)
  const clearing = ribbonCommand('BT_clear_property')
  await page.getByTestId('feedback-apply').click()
  assert.equal((await clearing).status, 'completed')
  assert.equal((await readMap()).nodes[0].property, 0)
  const unchanged = await ribbonCommand('BT_clear_property')
  assert.equal(unchanged.status, 'noop')
  assert.equal(unchanged.result.changed, false)
  assert.match(unchanged.result.message, /변경할 내용/)
  assert.match((await propertyReply()).reply, /변경할 내용/)
  await page.unroute('**/api/assistant/propose')
  await page.evaluate(() => window.agentParity.editor.undo())
  assert.deepEqual(await readMap(), protectedMap)
  await assert.rejects(
    page.evaluate(() =>
      window.agentParity.editor.commit((doc) => {
        doc.nodes[0].property = 0
        throw new Error('편집 실패')
      }),
    ),
    /편집 실패/,
  )
  assert.deepEqual(await readMap(), protectedMap)
  await page.evaluate(() => {
    const { editor } = window.agentParity
    if (editor.commit(() => {}) || !editor.canRedo) throw new Error('무변경 이력 생성')
    editor.redo()
  })
  assert.equal((await readMap()).nodes[0].property, 0)
  console.log('Read-only, busy, keyboard, AI, no-op, atomic failure and redo OK')

  await page.evaluate(() => window.agentParity.resetMap())
  const baseline = await readMap()
  // 임의의 좌표와 방향, 닫힘 여부를 검증하고 실패 시 기존 문서와 이력 보존 확인
  const points = [
    { x: 720, y: 888 },
    { x: -520, y: 640 },
    { x: 30, y: 2500 },
  ]
  const trace = { operation: 'polyline', points, closed: true, direction: 0, unit: baseline.units }
  await call('draw_map', trace)
  const traced = await readMap()
  const created = traced.nodes.slice(baseline.nodes.length)
  const bends = await page.evaluate(
    async ([before, after]) => {
      const { reviewMap } = await import('/src/entities/map/model/mapProfile.ts')
      return reviewMap(before, after).targets.bends
    },
    [baseline, traced],
  )
  assert.equal(bends.length, 3)
  assert.ok(bends.every((item) => item.turnDegrees > 0 && item.turnDegrees < 180))
  assert.ok(Math.abs(bends.reduce((total, item) => total + item.turnDegrees, 0) - 360) < 0.002)
  assert.deepEqual(
    created.map(({ x, y }) => ({ x, y })),
    points,
  )
  assert.deepEqual(
    traced.edges
      .slice(baseline.edges.length)
      .map(({ from, to, direction }) => [from, to, direction]),
    created.map(({ id }, index) => [id, created[(index + 1) % created.length].id, 0]),
  )
  await assert.rejects(call('draw_map', { ...trace, points: [...points, points[1]] }))
  await assert.rejects(call('draw_map', { ...trace, unit: 'unknown' }))
  assert.deepEqual(await readMap(), traced)
  await call('history', { direction: 'undo' })
  assert.deepEqual(await readMap(), baseline)
  await call('draw_map', { ...trace, closed: false, direction: 1 })
  assert.equal((await readMap()).edges.length, baseline.edges.length + points.length - 1)
  await call('history', { direction: 'undo' })
  assert.deepEqual(await readMap(), baseline)
  console.log('Open and closed paths, direction, rejection and single undo OK')
  const canvas = page.locator('.map-viewport canvas').first()
  const box = await canvas.boundingBox()
  assert.ok(box)
  await canvas.click({ button: 'right', position: { x: box.width / 4, y: box.height / 4 } })
  await page.getByTestId('context-add').click()
  await page.getByTestId('add-x').locator('input').fill('2500')
  await page.getByLabel(/^Y\s*\(\s*mm\s*\)$/).fill('1200')
  await page.getByTestId('add-connection').locator('.v-field').click()
  await page.getByRole('option', { name: '없음', exact: true }).click()
  await page.getByTestId('confirm-add').click()
  const uiCreated = await readMap()
  assert.equal(uiCreated.nodes.length, 2)
  await page.getByTestId('undo').click()
  assert.deepEqual(await readMap(), baseline)
  await page.getByTestId('redo').click()
  assert.deepEqual(await readMap(), uiCreated)

  await page.evaluate(() => window.agentParity.resetMap())
  await call('edit_map', {
    operations: [
      { entity: 'node', operation: 'create', value: { x: 2500, y: 1200, direction: 0 } },
    ],
  })
  assert.deepEqual(await readMap(), uiCreated)
  await call('history', { direction: 'undo' })
  assert.deepEqual(await readMap(), baseline)
  await call('history', { direction: 'redo' })
  assert.deepEqual(await readMap(), uiCreated)

  await page.evaluate(() => {
    const { editor } = window.agentParity
    editor.selectedId = 1
    editor.nodeEditorOpen = true
  })
  const nodeDialog = page.getByRole('dialog', { name: '노드 편집' })
  await nodeDialog.getByTestId('node-x').locator('input').fill('1000')
  await nodeDialog.getByTestId('node-y').locator('input').fill('-500')
  await nodeDialog.getByTestId('apply').click()
  await nodeDialog.waitFor({ state: 'hidden' })
  const uiMoved = await readMap()
  assert.deepEqual([uiMoved.ports[0].x, uiMoved.ports[0].y], [1100, -300])
  const uiNative = await page.evaluate(() => window.agentParity.roundTripMap())
  await call('history', { direction: 'undo' })
  await page.evaluate(() => {
    window.agentParity.editor.selectedId = 1
  })
  await call('edit_selection', { operation: 'move', target: 'nodes', dx: 1, dy: -0.5, unit: 'm' })
  assert.deepEqual(await readMap(), uiMoved)
  assert.deepEqual(await page.evaluate(() => window.agentParity.roundTripMap()), uiNative)

  await page.evaluate(() => {
    const { editor } = window.agentParity
    editor.nodeEditorOpen = false
    editor.objectEditor = 'ports'
    editor.objectEditorTarget = { id: 'P1' }
  })
  await page.getByRole('dialog').getByRole('tab', { name: '형상', exact: true }).click()
  await page.getByLabel('X 좌표 mm', { exact: true }).fill('1750')
  await page.getByTestId('object-apply').click()
  const uiPort = await readMap()
  assert.equal(uiPort.ports[0].x, 1750)
  await page.getByRole('dialog').getByRole('button', { name: '취소', exact: true }).click()
  await call('history', { direction: 'undo' })
  await page.evaluate(() => {
    window.agentParity.editor.selectedPortId = 'P1'
  })
  await call('edit_selection', { operation: 'move', target: 'port', x: 1750 })
  assert.deepEqual(await readMap(), uiPort)
  await assert.rejects(call('move_nodes', { nodeIds: [999], dx: 1, dy: 0 }), /이동 대상/)
  const invalid = assert.rejects(
    call('edit_map', {
      operations: [
        { entity: 'node', operation: 'create', value: { x: 50, y: 50 } },
        { entity: 'port', operation: 'delete', id: 'missing' },
      ],
    }),
    /missing/,
  )
  await page.getByTestId('feedback-apply').click()
  await invalid
  assert.deepEqual(await readMap(), uiPort)
  await call('history', { direction: 'undo' })
  assert.deepEqual(await readMap(), uiMoved)
  await call('history', { direction: 'redo' })
  assert.deepEqual(await readMap(), uiPort)

  await page.getByTestId('mode-facility').click()
  await page.evaluate(() => window.agentParity.resetFacility())
  const facilityBaseline = await readFacility()
  await page.getByTestId('instance-x').locator('input').fill('2100')
  await page.getByTestId('instance-y').locator('input').fill('-650')
  await page.getByTestId('instance-apply').click()
  const uiFacility = await readFacility()
  assert.deepEqual(uiFacility.instances[0].position, { x: 2100, y: -650, z: 0 })
  assert.deepEqual(uiFacility.instances[0].portOffset, { x: 350, y: -350, z: 0 })
  const uiExport = await page.evaluate(() => window.agentParity.roundTripFacility())
  await page.getByTestId('scene-undo').click()
  assert.deepEqual(await readFacility(), facilityBaseline)
  await page.getByTestId('scene-redo').click()
  assert.deepEqual(await readFacility(), uiFacility)

  await page.evaluate(() => window.agentParity.resetFacility())
  await call('edit_selection', { operation: 'move', target: 'instance', x: 2100, y: -650 })
  assert.deepEqual(await readFacility(), uiFacility)
  assert.deepEqual(await page.evaluate(() => window.agentParity.roundTripFacility()), uiExport)
  await assert.rejects(call('place_equipment', { assetId: 'missing', x: 0, y: 0 }), /모델을 찾지/)
  await assert.rejects(
    call('place_equipment', { assetId: 'model', portIds: ['missing'] }),
    /missing/,
  )
  await call('history', { target: 'equipment', direction: 'undo' })
  assert.deepEqual(await readFacility(), facilityBaseline)
  await call('history', { target: 'equipment', direction: 'redo' })
  assert.deepEqual(await readFacility(), uiFacility)

  const placed = await call('place_equipment', { assetId: 'model', x: 2200, y: 1300, rotation: 45 })
  const inserted = (await readFacility()).instances.find(({ id }) => id === placed.placed[0].id)
  assert.deepEqual(inserted.position, { x: 2200, y: 1300, z: 0 })
  assert.equal(inserted.rotation, 45)
  await call('history', { target: 'equipment', direction: 'undo' })
  assert.deepEqual(await readFacility(), uiFacility)

  await page.evaluate(async () => {
    const { editor } = window.agentParity
    const { emptyDocument } = await import('/src/entities/map/index.ts')
    const { drawingObjectBounds, drawingObjectPixelBox, patchDrawingObjects } =
      await import('/src/features/drawing-import/index.ts')
    const map = emptyDocument()
    const image = document.createElement('canvas')
    image.width = image.height = 200
    map.drawing = {
      id: 'drawing',
      name: 'parity.png',
      image: image.toDataURL(),
      width: 200,
      height: 200,
      routeColor: 'green',
      scaleMmPerPixel: 10,
      frame: { x: 105, y: 150, rotation: 90 },
      objects: [
        {
          id: 'object',
          kind: 'text',
          status: 'accepted',
          label: '검증',
          x: 30,
          y: 40,
          width: 25,
          height: 10,
          rotation: 0,
          confidence: 1,
        },
      ],
    }
    window.agentParity.resetDrawing = () =>
      editor.load(JSON.stringify(map), 'parity-drawing.tsmgs.json')
    window.agentParity.moveDrawingFromForm = () => {
      const current = editor.document
      const next = patchDrawingObjects(current, ['object'], (object) => {
        const bounds = drawingObjectBounds(current, object)
        return drawingObjectPixelBox(current.drawing, {
          ...bounds,
          x: bounds.x + 100,
          y: bounds.y - 10,
        })
      })
      editor.applyComputedMap(next)
      return next.drawing.objects[0]
    }
    window.agentParity.resetDrawing()
  })
  const uiDrawing = await page.evaluate(() => window.agentParity.moveDrawingFromForm())
  await page.evaluate(() => window.agentParity.resetDrawing())
  await call('edit_drawing_objects', { objectIds: ['object'], operation: 'move', dx: 100, dy: -10 })
  const aiDrawing = (await readMap()).drawing.objects[0]
  assert.deepEqual(aiDrawing, uiDrawing)
  assert.ok(Math.abs(aiDrawing.x - 29) < 1e-8)
  assert.ok(Math.abs(aiDrawing.y - 50) < 1e-8)
  await assert.rejects(
    call('edit_drawing_objects', {
      objectIds: ['object', 'missing'],
      operation: 'rename',
      label: '수정',
    }),
    /missing/,
  )
  assert.deepEqual((await readMap()).drawing.objects[0], uiDrawing)

  // 지도 반영 시점의 설비 생성과 무관한 편집 및 이력 복원 검증
  await page.getByTestId('mode-map').click()
  if (!(await page.getByTestId('ai-prompt').isVisible())) await page.getByTestId('open-ai').click()
  await page.getByTestId('ai-prompt').waitFor()
  await page.evaluate(() => window.agentParity.resetFacility())
  const manual = (await readFacility()).instances[0]
  // 새 도면에는 없는 포트 연결만 해제하고 배치 좌표와 회전은 유지
  delete manual.portId
  delete manual.portOffset
  await page.evaluate(() => window.agentParity.importCandidate('review'))
  assert.deepEqual((await readFacility()).instances, [manual])
  await page.evaluate(() => window.agentParity.editor.addNode(150, 600))
  assert.deepEqual((await readFacility()).instances, [manual])
  const pendingMap = await readMap()
  const accept = { objectIds: ['A'], operation: 'accept' }
  await assert.rejects(call('edit_drawing_objects', accept), /autoConnect/)
  assert.deepEqual(await readMap(), pendingMap)
  await call('edit_drawing_objects', { ...accept, autoConnect: true })
  assert.equal((await readMap()).ports.length, 1)
  assert.deepEqual((await readFacility()).instances, [manual])
  await page.evaluate(() => window.agentParity.editor.undo())
  assert.deepEqual(await readMap(), pendingMap)
  const port = {
    name: 'manual',
    x: 200,
    y: 300,
    nodeId: pendingMap.nodes[0].id,
    width: 100,
    height: 100,
  }
  await call('edit_map', {
    operations: [{ entity: 'port', operation: 'create', id: 'manual', value: port }],
  })
  await call('edit_drawing_objects', { ...accept, portId: 'manual' })
  await call('edit_drawing_objects', { objectIds: ['A'], operation: 'reject' })
  assert.deepEqual((await readMap()).ports, [{ id: 'manual', ...port }])
  assert.deepEqual((await readMap()).edges, pendingMap.edges)
  await page.evaluate(() => window.agentParity.importCandidate('accepted', undefined))
  assert.deepEqual((await readFacility()).instances, [manual])
  await page.evaluate(() => window.agentParity.importCandidate('accepted', 900))
  const accepted = await readFacility()
  assert.equal(accepted.instances.length, 2)
  assert.deepEqual(
    accepted.instances.find((item) => item.id === manual.id),
    manual,
  )
  await page.evaluate(() => window.agentParity.editor.addNode(150, 600))
  assert.deepEqual(await readFacility(), accepted)
  await page.evaluate(() => window.agentParity.editor.undo())
  assert.deepEqual(await readFacility(), accepted)
  await page.evaluate(() => window.agentParity.editor.undo())
  assert.deepEqual((await readFacility()).instances, [manual])
  await page.evaluate(() => window.agentParity.editor.redo())
  assert.deepEqual(await readFacility(), accepted)
  assert.deepEqual(pageErrors, [])
  console.log(
    'UI/AI parity: node creation and movement, port position, facility position, undo/redo, failed batches, rotated drawing, JMAPX and 3D round trips',
  )
} finally {
  await browser?.close()
  await server.close()
  await rm(cacheDir, { recursive: true, force: true })
}
