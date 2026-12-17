/**
 * 파일명: check-mgs-migration.mjs
 * 설명: 노드 간격과 참조 재정렬 및 원본 제어값의 저장 복원을 검증하는 이관 회귀 점검
 * 작성자: 이희원
 * 작성일자: 2026-11-18
 */
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { createServer } from 'vite'
import path from 'node:path'
import { tmpdir } from 'node:os'
import fs from 'node:fs/promises'
const require = createRequire(import.meta.url)
const { chromium } = require('./playwright.cjs')
const root = path.resolve(import.meta.dirname, '..')
// 다른 브라우저 검증의 의존성 재최적화로 인한 Pinia 인스턴스 분리 방지
const cacheDir = await fs.mkdtemp(path.join(tmpdir(), 'ts-mgs-migration-'))
const server = await createServer({
  root,
  cacheDir,
  server: { host: '127.0.0.1', port: 0, watch: null, hmr: false },
  plugins: [
    {
      name: 'map-context-pointer-positions',
      enforce: 'pre',
      transform: (code, id) =>
        id.replaceAll('\\', '/').endsWith('/map-canvas/lib/MapScene.ts')
          ? code.replace(
              '  return {\n    capture,',
              `
  ;(window as any).__contextPoint = (x: number, y: number) => {
    const projected = new THREE.Vector3(x, y, 0).project(camera)
    const box = renderer.domElement.getBoundingClientRect()
    return { x: box.left + (1 + projected.x) * box.width / 2, y: box.top + (1 - projected.y) * box.height / 2 }
  }
  return {
    capture,`,
            )
          : undefined,
    },
  ],
})
let browser
try {
  await server.listen()
  browser = await chromium.launch({ headless: true, channel: 'msedge' })
  const page = await browser.newPage()
  await page.goto(server.resolvedUrls.local[0], { waitUntil: 'networkidle' })
  await page.getByTestId('open-ai').waitFor({ state: 'attached' })
  const results = await page.evaluate(async () => {
    const {
      emptyDocument,
      serializeLegacy,
      previewLegacy,
      calculateCurve,
      appendCurve,
      editSelectedNodes,
    } = await import('/src/entities/map/index.ts')
    const {
      subdividePaths,
      shortestMapPath,
      useEditor,
      createGrid,
      makeAroundData,
      assignRealIds,
      findNearbyNodes,
      applyAutomaticControls,
      findFeatureBoundaries,
      makeLotDistance,
    } = await import('/src/features/map-editor/index.ts')
    const map = emptyDocument()
    map.nodes = [
      { id: 1, uid: 1, realId: 1, name: 'N1', x: 0, y: 0 },
      { id: 2, uid: 2, realId: 2, name: 'N2', x: 2500, y: 0 },
      { id: 3, uid: 3, realId: 3, name: 'N3', x: 2500, y: 2000 },
    ]
    map.edges = [
      {
        id: 'e1',
        from: 1,
        to: 2,
        direction: 1,
        drivingType: 1,
        controls: { forward: { reverse: 1, manualDegree: 1, vehicleDegree: 12345 } },
      },
      { id: 'e2', from: 2, to: 3, direction: 0, drivingType: 1 },
    ]
    map.ports = [{ id: 'P1', nodeId: 3, name: 'port', x: 2600, y: 2100, width: 100, height: 100 }]
    const output = subdividePaths(map, 1000)
    if (output.added !== 3 || output.map.edges.length !== 5 || output.map.ports[0].nodeId !== 3)
      throw Error('subdivision')
    if (shortestMapPath(output.map, 1, 3).distance !== 4500) throw Error('route distance')
    let rejected = false
    try {
      subdividePaths({ ...map, units: 'px' }, 1000)
    } catch {
      rejected = true
    }
    if (!rejected) throw Error('invented physical scale')
    const grid = createGrid(emptyDocument(), {
      rows: 2,
      columns: 3,
      spacingX: 1000,
      spacingY: 2000,
      x: 0,
      y: 0,
    })
    if (grid.nodes.length !== 6 || grid.edges.length !== 7) throw Error('grid topology')
    const around = makeAroundData(map, 3000)
    if (!around.content.startsWith('3000\t\r\n') || around.pairs !== 4) throw Error('around format')
    const original = serializeLegacy(map)
    const e = useEditor()
    if (
      !e.drawingOptions.rightAngle ||
      !e.curveOptions.autoSelect ||
      !e.drawingOptions.pickOverlaps
    )
      throw Error('원본 MGS 직각, 자동 곡선, 중복 검사 기본값')
    e.load(original.content, 'test.jmapx')
    for (const autoSelect of [true, false]) {
      e.curveOptions.autoSelect = autoSelect
      e.selectedId = 3
      e.connectNode(2)
      const edge = e.document.edges.find((item) => item.from === 2 && item.to === 3)
      if (
        e.document.edges.filter((item) => item.from === 2 && item.to === 3).length !== 1 ||
        !edge ||
        e.document.edges.length !== 2 ||
        e.canUndo
      )
        throw Error('이미 존재하는 경로 중복 연결 방지')
      e.selectedId = 2
      e.connectNode(3)
      if (
        !e.document.edges.some((item) => item.from === 3 && item.to === 2 && item.direction === 0)
      )
        throw Error('직선 자동 판별 상태와 무관한 우클릭 연결 방향')
      e.undo()
    }
    e.curveOptions.autoSelect = true
    e.drawingOptions.autoPrevious = false
    e.selectedId = 3
    e.addNode(4500, 2100, 3)
    if (e.selectedId !== null || e.document.nodes.at(-1).y !== 2000)
      throw Error('직각 보정 또는 자동 선택 해제')
    e.undo()
    e.curveOptions.force = true
    e.addNode(3500, 3000, 3)
    if (
      e.selectedId !== null ||
      e.curveOptions.force ||
      !e.document.nodes.some((item) => item.curve)
    )
      throw Error('강제 곡선 적용 후 선택 및 일회성 상태 해제')
    e.undo()
    e.drawingOptions.autoPrevious = true
    e.insertPathNodes(
      e.document.edges.find((edge) => edge.from === 1 && edge.to === 2).id,
      2,
      [1000, 2000],
    )
    const split = previewLegacy(serializeLegacy(e.document, e.legacySource).content, 'test.jmapx')
    if (
      split.nodes.length !== 5 ||
      split.nodes.find((node) => node.id === 4).x !== 500 ||
      split.nodes.find((node) => node.id === 5).x !== 1500 ||
      shortestMapPath(split, 1, 3).distance !== 4500 ||
      split.edges
        .filter((edge) => edge.from === 1 || edge.from >= 4)
        .some((edge) => edge.direction !== 1 || edge.controls?.forward?.vehicleDegree !== 12345)
    )
      throw Error('context repeat insertion native round trip: ' + JSON.stringify(split.edges))
    e.undo()
    e.fitAndConnect(1, 3, { x: 2400, y: 1900 }, false)
    if (
      e.document.nodes.find((node) => node.id === 3).x !== 2400 ||
      e.document.ports[0].x !== 2500 ||
      !e.document.edges.some((edge) => edge.from === 3 && edge.to === 1)
    )
      throw Error('context fit and connect with anchored port')
    e.undo()
    const { readRouteSetting, patchRouteSetting, readScheduleGroups, patchScheduleGroup } =
      await import('/src/features/map-editor/model/contextFiles.ts')
    const route = patchRouteSetting('2\t4\t5\t6\t0\t12\t90\t\r\n', [1, 1, 2, 3], [8, 10])
    if (
      readRouteSetting(route, [1, 1, 2, 3]).join(',') !== '2,8,10' ||
      readRouteSetting(route, [2, 4, 5, 6]).join(',') !== '0,12,90'
    )
      throw Error('connected path sidecar preservation')
    const command = ['1', '2', '0', '3', '3', '0', '0', '0', '0', '0', '1', 'FUNC', '100', '1']
    const firstSchedule = patchScheduleGroup('0\t\r\n'.repeat(4), 0, 21, [command, command])
    const secondSchedule = patchScheduleGroup(firstSchedule, 2, 22, [command])
    const groups = readScheduleGroups(secondSchedule)
    if (
      groups[0].get(21).length !== 2 ||
      groups[0].get(21)[0].join(',') !== command.join(',') ||
      groups[2].get(22)[0][11] !== 'FUNC'
    )
      throw Error('SCMD sidecar preservation')
    e.commit((m) => {
      m.nodes = m.nodes.filter((n) => n.id !== 2)
      m.edges = []
    })
    if (e.document.nodes[1].id !== 2 || e.document.ports[0].nodeId !== 2)
      throw Error('renumber references')
    const saved = serializeLegacy(e.document, e.legacySource)
    const back = previewLegacy(saved.content, 'test.jmapx')
    if (back.nodes.find((node) => node.id === 2)?.uid !== 3 || back.ports[0].nodeId !== 2)
      throw Error(
        'renumber native ' +
          JSON.stringify({
            nodes: back.nodes,
            ports: back.ports,
            source: e.legacySource.baseline.nodes,
          }),
      )
    e.undo()
    if (e.document.nodes.length !== 3 || e.document.ports[0].nodeId !== 3)
      throw Error('renumber undo')
    e.commit((m) => {
      m.ports[0].settings = { ...(m.ports[0].settings ?? {}), lu_shift: 125 }
      m.portGroups = [
        {
          id: 'PG1',
          nodeId: 3,
          x: 2500,
          y: 2000,
          width: 1000,
          height: 500,
          strokeColor: 0,
          fillColor: 0,
          fontSize: 40,
          nameAlign: 2,
          portIds: ['P1'],
        },
      ]
      m.nodes[0].noSendGoalLoaded = true
      m.nodes[0].addressType = 4
      m.edges[0].controls.forward.reverse = 0
      m.edges[0].controls.forward.vehicleCorrection = 123
    })
    const control = serializeLegacy(e.document, e.legacySource)
    const read = previewLegacy(control.content, 'test.jmapx', control.groups)
    if (
      read.ports[0].settings.lu_shift !== 125 ||
      read.portGroups[0].id !== 'PG1' ||
      read.portGroups[0].fontSize !== 40 ||
      read.portGroups[0].nameAlign !== 2
    )
      throw Error('port settings/group roundtrip')
    if (
      read.nodes[0].noSendGoalLoaded !== true ||
      read.nodes[0].addressType !== 4 ||
      read.edges[0].controls.forward.reverse !== 0 ||
      read.edges[0].controls.forward.vehicleCorrection !== 123
    )
      throw Error('control roundtrip')
    const junction = applyAutomaticControls(map, 'spin-junction')
    const boundary = findFeatureBoundaries(map)
    if (boundary.map((node) => node.id).join(',') !== '1,2,3')
      throw Error('Feature boundaries at ends and direction change')
    const lot = structuredClone(map)
    lot.ports = [
      { id: 'CV_1', nodeId: 1, x: 0, y: 3000, name: '' },
      { id: 'RACK_A_1_1_1', nodeId: 3, x: 0, y: 100, name: '' },
      { id: 'RACK_A_1_2_1', nodeId: 2, x: 0, y: 4000, name: '' },
    ]
    if (makeLotDistance(lot).content !== 'RACK_A_1_2_1\t2101\nRACK_A_1_1_1\t200001101\n\r\n')
      throw Error('Original LOT priority based on anchor coordinates')
    if (
      !junction.nodes.find((node) => node.id === 2).spinturnable ||
      map.nodes[1].spinturnable !== undefined
    )
      throw Error('IC JC automatic control atomic update')
    const retained = applyAutomaticControls(map, 'retain-auto')
    if (!retained.nodes[0].dontRemoveCmd || retained.nodes[1].dontRemoveCmd)
      throw Error('Bidirectional command retention')
    const numbered = assignRealIds(map, [2, 3], { start: 10, step: 2, order: 'id', insert: false })
    if (
      numbered.map.nodes[1].realId !== 10 ||
      numbered.map.nodes[2].realId !== 12 ||
      map.nodes[1].realId !== 2
    )
      throw Error('Real ID atomic assignment')
    for (const drivingType of [4, 5, 6, 7, 8, 9]) {
      const special = emptyDocument()
      special.nodes = [
        { id: 1, name: 'N1', x: 0, y: 0 },
        { id: 2, name: 'N2', x: 1000, y: 0 },
        { id: 3, name: 'N3', x: 1000, y: 1000 },
      ]
      special.edges = [
        { id: 'special', from: 1, to: 2, drivingType, direction: 1 },
        { id: 'straight', from: 2, to: 3, drivingType: 1, direction: 1 },
      ]
      const first = serializeLegacy(special)
      const base = previewLegacy(first.content, 'special.jmapx')
      const degree = base.edges.find((edge) => edge.from === 1).controls
      if (degree.forward.vehicleDegree !== 270000 || degree.backward.vehicleDegree !== 270000)
        throw Error('Special driving reference degree')
      const changed = structuredClone(base)
      changed.nodes[2].x = 2000
      const updated = previewLegacy(
        serializeLegacy(changed, { ...first, baseline: base }).content,
        'special.jmapx',
      )
      if (updated.edges.find((edge) => edge.from === 1).controls.forward.vehicleDegree !== 225000)
        throw Error('Dependent special angle after remote straight movement')
      if (drivingType === 9) {
        const controlled = structuredClone(base)
        const specialEdge = controlled.edges.find((edge) => edge.from === 1)
        specialEdge.controls.forward.reverse = 1
        const rebuilt = serializeLegacy(
          controlled,
          { ...first, baseline: base },
          { autoReverseOrthogonal: true },
        )
        const roundTrip = previewLegacy(rebuilt.content, 'auto-reverse.jmapx')
        if (roundTrip.edges.find((edge) => edge.from === 1).controls.backward.reverse !== 1)
          throw Error('Automatic Reverse must propagate to the opposite special path')
        e.load(first.content, 'special.jmapx')
        e.moveNodes([3], 1000, 0)
        if (
          e.document.edges.find((edge) => edge.from === 1).controls.forward.vehicleDegree !== 225000
        )
          throw Error('Editor native metadata synchronization')
      }
    }
    const locked = structuredClone(map)
    locked.nodes[0].removable = false
    let protectedNode = false
    try {
      editSelectedNodes(locked, [1], { operation: 'delete' })
    } catch {
      protectedNode = true
    }
    if (!protectedNode || locked.nodes.length !== 3) throw Error('Removable protection')
    const close = structuredClone(map)
    close.nodes[1].x = 300
    if (
      findNearbyNodes(close, 300).nodes.length !== 2 ||
      findNearbyNodes(close, 299).nodes.length !== 0
    )
      throw Error('Nearby inclusive threshold')
    close.nodes[1].x = 0
    if (findNearbyNodes(close, 0).pairs !== 1) throw Error('Coincident node detection')
    const portMap = structuredClone(map)
    portMap.ports.push({ ...portMap.ports[0], id: 'P2' })
    const portSource = serializeLegacy(portMap)
    const portBase = previewLegacy(portSource.content, 'ports.jmapx')
    const edited = structuredClone(portBase)
    edited.ports[0].reservations.startBuffer = [edited.ports[1].uid]
    edited.ports[0].reservations.loadedReserved = [edited.ports[0].uid, edited.ports[1].uid]
    edited.ports[0].bays = [2, 4]
    const reserved = serializeLegacy(edited, { ...portSource, baseline: portBase })
    const reread = previewLegacy(reserved.content, 'ports.jmapx')
    if (
      reread.ports[0].reservations.startBuffer[0] !== edited.ports[1].uid ||
      reread.ports[0].bays.join(',') !== '2,4'
    )
      throw Error('Reservation variable record splice')
    const removed = structuredClone(reread)
    removed.ports.pop()
    let refused = false
    try {
      serializeLegacy(removed, { ...reserved, baseline: reread })
    } catch {
      refused = true
    }
    if (!refused) throw Error('Referenced port deletion accepted')
    removed.ports[0].reservations = { startBuffer: [], loadedReserved: [] }
    if (
      previewLegacy(
        serializeLegacy(removed, { ...reserved, baseline: reread }).content,
        'ports.jmapx',
      ).ports.length !== 1
    )
      throw Error('Reservation repair and delete')
    e.load(reserved.content, 'ports.jmapx')
    const temporaryPort = e.addPort(1, 0, 0)
    const stablePort = e.addPort(1, 0, 500)
    const stableUid = e.document.ports.find((port) => port.id === stablePort).uid
    e.removePort(temporaryPort)
    if (e.document.ports.find((port) => port.id === stablePort).uid !== stableUid)
      throw Error('New port UID changed after sibling deletion')
    const curved = emptyDocument()
    curved.nodes = [{ id: 1, name: 'N1', x: 0, y: 0 }]
    const arc = calculateCurve(
      curved,
      1,
      { x: 1000, y: 1000 },
      {
        force: true,
        autoSelect: false,
        reverse: false,
        dynamicRadius: false,
        radius: 1000,
        angle: 90,
        divide: 15,
        direction: 1,
      },
    )
    const curveHead = appendCurve(curved, 1, arc, 1, 0)
    const curveFile = serializeLegacy(curved)
    e.load(curveFile.content, 'curve.jmapx')
    const positions = new Map(
      e.document.nodes.map((node) => [
        node.id,
        { x: node.x, y: node.y, move: node.id === curveHead || node.curve },
      ]),
    )
    e.moveNodes([curveHead], 100, 200)
    for (const node of e.document.nodes) {
      const before = positions.get(node.id)
      if (
        node.x !== before.x + (before.move ? 100 : 0) ||
        node.y !== before.y + (before.move ? 200 : 0)
      )
        throw Error('Curve virtual node move')
    }
    previewLegacy(serializeLegacy(e.document, e.legacySource).content, 'curve.jmapx')
    // 실제 연결 대상이 일반 노드인 곡선 시작점의 삭제 보호 및 명시적 해제 확인
    const { executeAppCommand } = await import('/src/shared/lib/input/commands.ts')
    const guarded = emptyDocument()
    guarded.nodes = [
      { id: 1, x: 0, y: 0, name: 'start', curveStart: true },
      { id: 2, x: 1000, y: 0, name: 'end' },
    ]
    guarded.edges = [{ id: '1-2', from: 1, to: 2, realConnection: 2, direction: 1, drivingType: 1 }]
    e.load(serializeLegacy(guarded).content, 'curve-start.jmapx')
    const guardedDocument = e.document
    const removeStart = () => e.applyMapEdits([{ entity: 'node', operation: 'delete', id: '1' }])
    let deletionRefused = false
    try {
      removeStart()
    } catch (error) {
      deletionRefused = error.message.includes('곡선 시작')
    }
    if (!deletionRefused || e.document !== guardedDocument)
      throw Error('Curve start deletion bypass')
    await executeAppCommand('map.ribbon.TBT_force_delete_cv_start')
    removeStart()
    // 삭제 후 연속 번호로 재정렬된 잔여 노드의 좌표와 연결 검증
    if (e.document.nodes.length !== 1 || e.document.nodes[0].x !== 1000 || e.document.edges.length)
      throw Error('Explicit curve deletion')
    e.undo()
    if (e.document.nodes.length !== 2) throw Error('Curve start undo')
    const { editMapObjects } = await import('/src/entities/map/model/editing.ts')
    const deletion = [{ entity: 'node', operation: 'delete', id: '1' }]
    const protectedCurve = structuredClone(guarded)
    protectedCurve.nodes[0].removable = false
    let lockedRefused = false
    try {
      editMapObjects(protectedCurve, deletion, undefined, undefined, true)
    } catch (error) {
      lockedRefused = error.message.includes('Removable')
    }
    if (!lockedRefused) throw Error('Removable bypass')
    const joint = structuredClone(guarded)
    joint.nodes[1].curveStart = true
    if (editMapObjects(joint, deletion).map.nodes.length !== 1) throw Error('Curve joint deletion')
    e.bayFilter = [99]
    e.newMap()
    if (e.drawingOptions.forceDeleteCurveStart) throw Error('Stale deletion override')
    if (e.bayFilter.length) throw Error('Stale Bay filter after map replacement')
    return {
      added: output.added,
      distance: 4500,
      renumber: true,
      controls: true,
      undo: true,
      reservations: true,
      curveMove: true,
      nearby: true,
    }
  })
  console.log(results)
  const actual = process.env.MGS_REFERENCE_MAP
  if (actual) {
    const content = await fs.readFile(actual, 'utf8')
    const result = await page.evaluate(async (content) => {
      const { previewLegacy, serializeLegacy } = await import('/src/entities/map/index.ts')
      const map = previewLegacy(content, 'reference.jmapx')
      const output = serializeLegacy(map, { content, groups: '', baseline: map })
      if (output.content !== content) throw Error('unchanged map modified')
      const changed = structuredClone(map)
      changed.ports[0].settings.lu_shift += 1
      const updated = serializeLegacy(changed, { content, groups: '', baseline: map })
      const read = previewLegacy(updated.content, 'reference.jmapx')
      if (read.ports[0].settings.lu_shift !== changed.ports[0].settings.lu_shift)
        throw Error('actual port edit')
      return {
        nodes: map.nodes.length,
        edges: map.edges.length,
        controls: map.edges.filter((edge) => edge.controls).length,
      }
    }, content)
    console.log('Read-only original map', result)
  }
  await page.evaluate(async () => {
    const { useEditor } = await import('/src/features/map-editor/index.ts')
    const { emptyDocument, serializeLegacy } = await import('/src/entities/map/index.ts')
    const map = emptyDocument()
    map.nodes = [
      { id: 1, name: 'N1', x: 0, y: 0 },
      { id: 2, name: 'N2', x: 1000, y: 0 },
      { id: 3, name: 'N3', x: 2000, y: 0 },
    ]
    map.edges = [
      { id: 'a', from: 1, to: 2, direction: 1 },
      { id: 'b', from: 2, to: 3, direction: 1 },
    ]
    map.ports = [
      { id: 'P1', name: '', nodeId: 1, x: 0, y: 100 },
      { id: 'P2', name: '', nodeId: 2, x: 1000, y: 100 },
      { id: 'P3', name: '', nodeId: 3, x: 2000, y: 100 },
    ]
    const editor = useEditor()
    editor.load(serializeLegacy(map).content, 'selected.jmapx')
    editor.selectedIds = [1, 2]
  })
  const selectedEditor = page.getByTestId('selected-map-editor')
  await page.getByTestId('tray-Selection').click()
  await page.getByTestId('edit-selected-node').click()
  await selectedEditor.getByText('Selected Node Edit', { exact: true }).waitFor()
  const property = selectedEditor.locator('[data-field="property"]')
  await property.locator('input').fill('2')
  assert.equal(
    await property.locator('input').evaluate((input) => getComputedStyle(input).outlineStyle),
    'none',
  )
  await property.getByRole('button', { name: 'Set' }).click()
  await selectedEditor.getByRole('tab', { name: 'Node Shift' }).click()
  await selectedEditor.getByLabel('Y Offset mm', { exact: true }).fill('150')
  await selectedEditor.getByRole('button', { name: 'Run' }).click()
  await selectedEditor.getByRole('button', { name: '닫기', exact: true }).click()
  await page.getByRole('button', { name: 'Selected Path Edit', exact: true }).click()
  await selectedEditor.getByRole('button', { name: 'OPPOSITE', exact: true }).click()
  const speed = selectedEditor.locator('[data-field="controlSpeed"]')
  await speed.getByLabel('Speed m/min', { exact: true }).fill('15')
  await speed.getByRole('button', { name: 'Set' }).click()
  await selectedEditor.getByRole('button', { name: '닫기', exact: true }).click()
  await page.getByRole('button', { name: 'Selected Port Edit', exact: true }).click()
  await selectedEditor.getByRole('tab', { name: 'Shape', exact: true }).click()
  const offset = selectedEditor.locator('[data-field="offsetY"]')
  await offset.locator('input').fill('500')
  await offset.getByRole('button', { name: 'Set' }).click()
  const data = await page.evaluate(async () => {
    const { useEditor } = await import('/src/features/map-editor/index.ts')
    const editor = useEditor()
    const { nodes, edges, ports } = editor.document
    return {
      nodes: nodes.map((node) => [node.id, node.property, node.y]).sort((a, b) => a[0] - b[0]),
      paths: edges
        .map((edge) => [
          edge.from,
          edge.controls.forward.controlSpeed,
          edge.controls.backward.controlSpeed,
        ])
        .sort((a, b) => a[0] - b[0]),
      ports: ports.map((port) => port.y),
    }
  })
  assert.deepEqual(data.nodes, [
    [1, 2, 150],
    [2, 2, 150],
    [3, 0, 0],
  ])
  assert.deepEqual(data.paths, [
    [1, 0, 25],
    [2, 0, 0],
  ])
  assert.deepEqual(data.ports, [650, 650, 100])
  await selectedEditor.getByRole('tab', { name: 'Main', exact: true }).click()
  await selectedEditor.getByLabel('Port ID 접두사', { exact: true }).fill('RACK')
  await selectedEditor.getByRole('button', { name: '포트 추가', exact: true }).click()
  const additions = await page.evaluate(async () => {
    const { useEditor } = await import('/src/features/map-editor/index.ts')
    const { previewLegacy, serializeLegacy } = await import('/src/entities/map/index.ts')
    const editor = useEditor()
    const files = serializeLegacy(editor.document, editor.legacySource)
    const native = previewLegacy(files.content, 'test.jmapx')
    const created = native.ports
      .filter((port) => port.id.startsWith('RACK'))
      .map((port) => [port.id, port.uid, port.nodeId])
    editor.undo()
    return { created, remainingPorts: editor.document.ports.length }
  })
  assert.deepEqual(additions, {
    created: [
      ['RACK_1', 4, 1],
      ['RACK_2', 5, 2],
    ],
    remainingPorts: 3,
  })
  await selectedEditor.getByRole('button', { name: '닫기', exact: true }).click()
  await page.getByTestId('theme-toggle').click()
  await page.getByTestId('edit-selected-node').click()
  const focusField = selectedEditor.locator('[data-field="property"]')
  await focusField.locator('input').focus()
  const appearance = await focusField.evaluate((row) => {
    const probe = document.createElement('span')
    probe.style.color = 'var(--accent)'
    row.append(probe)
    const result = {
      outline: getComputedStyle(row.querySelector('input')).outlineStyle,
      color: getComputedStyle(row.querySelector('.v-field__outline')).color,
      accent: getComputedStyle(probe).color,
    }
    probe.remove()
    return result
  })
  assert.equal(appearance.outline, 'none')
  assert.equal(appearance.color, appearance.accent)
  await selectedEditor.getByRole('button', { name: '닫기', exact: true }).click()
  await page.getByTestId('tray-Selection').click()
  await page.evaluate(async () => {
    const { useEditor } = await import('/src/features/map-editor/index.ts')
    const { emptyDocument, serializeLegacy } = await import('/src/entities/map/index.ts')
    const map = emptyDocument()
    map.nodes = [
      { id: 1, name: 'N1', x: 0, y: 0 },
      { id: 2, name: 'N2', x: 3000, y: 0 },
    ]
    map.edges = [{ id: 'route', from: 1, to: 2, direction: 1 }]
    map.ports = [{ id: 'P1', name: 'Port 1', nodeId: 1, x: 0, y: 1600, width: 500, height: 500 }]
    map.shapes = [
      {
        id: 1,
        description: '작업 구역',
        text: '',
        type: 1,
        x1: 2200,
        y1: 1000,
        x2: 2600,
        y2: 1400,
        centerX: 2400,
        centerY: 1200,
        radius: 0,
        width: 400,
        height: 400,
        strokeColor: 0,
        strokeStyle: 0,
        strokeWidth: 1,
        fillColor: 0,
        fontColor: 0,
        fontAlign: 0,
        fontDirection: 0,
        fillStyle: 0,
      },
    ]
    const editor = useEditor()
    editor.load(serializeLegacy(map).content, 'context.jmapx')
  })
  await page.waitForFunction(() => !!window.__contextPoint)
  /** 테스트 대상의 좌표 반환 */
  const point = (x, y) =>
    page.evaluate(
      async ([x, y]) => {
        // 이력 적용 이후 ResizeObserver와 카메라가 동일한 화면 좌표를 반환하는지 확인
        let previous = window.__contextPoint(x, y)
        for (let frame = 0; frame < 60; frame++) {
          await new Promise((resolve) => {
            requestAnimationFrame(() => requestAnimationFrame(resolve))
          })
          const current = window.__contextPoint(x, y)
          if (Math.hypot(current.x - previous.x, current.y - previous.y) < 0.01) return current
          previous = current
        }
        throw Error('Unstable projection after history change')
      },
      [x, y],
    )
  /** 상황 메뉴 호출 재현 */
  const rightClick = async (x, y) => {
    const screen = await point(x, y)
    await page.mouse.click(screen.x, screen.y, { button: 'right' })
  }
  const context = page.getByRole('menu')
  // 선택 도구로 직각 커브를 가리킨 뒤 실제 레이블 캔버스에서 원호의 점선 간격 검증
  const originalCurve = await page.evaluate(async () => {
    const { useEditor } = await import('/src/features/map-editor/index.ts')
    const editor = useEditor()
    const before = { ...editor.curveOptions }
    editor.selectedId = 2
    editor.tool = 'select'
    Object.assign(editor.curveOptions, {
      autoSelect: true,
      force: false,
      reverse: false,
      dynamicRadius: false,
      radius: 1000,
      angle: 90,
      divide: 90,
    })
    return before
  })
  /** 분할각이 큰 경우도 현을 잇는 직선 대신 호를 따라 표시되는지 점검 */
  const arcDashes = (radius, reverse = false) =>
    page.evaluate(
      async ({ radius, reverse }) => {
        await new Promise((resolve) => {
          requestAnimationFrame(() => requestAnimationFrame(resolve))
        })
        const canvas = document.querySelector('canvas.map-labels')
        const bounds = canvas.getBoundingClientRect()
        const ctx = canvas.getContext('2d')
        const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height).data
        let on = false
        let runs = 0
        for (let i = 5; i < 85; i += 0.25) {
          const angle = (i * Math.PI) / 180
          const p = window.__contextPoint(
            reverse ? 3000 - radius * Math.sin(angle) : 3000 - radius + radius * Math.cos(angle),
            reverse ? radius - radius * Math.cos(angle) : radius * Math.sin(angle),
          )
          const x = Math.floor(((p.x - bounds.left) * canvas.width) / bounds.width)
          const y = Math.floor(((p.y - bounds.top) * canvas.height) / bounds.height)
          const index = (y * canvas.width + x) * 4
          const lit =
            !document.elementFromPoint(p.x, p.y)?.closest('[role="menu"]') &&
            pixels[index] > 200 &&
            pixels[index + 1] > 90 &&
            pixels[index + 1] < 210 &&
            pixels[index + 2] < 100 &&
            pixels[index + 3] > 120
          if (lit && !on) runs++
          on = lit
        }
        return runs
      },
      { radius, reverse },
    )
  const bend = await point(1900, 1100)
  await page.mouse.move(bend.x, bend.y)
  const runs = await arcDashes(1000)
  assert.ok(runs >= 5, '선택 도구에서 곡선 미리보기 점선 표시')
  await page.evaluate(async () => {
    const { useEditor } = await import('/src/features/map-editor/index.ts')
    const editor = useEditor()
    editor.tool = 'add'
    editor.curveOptions.reverse = true
  })
  await page.mouse.move(bend.x - 1, bend.y)
  assert.ok((await arcDashes(1000, true)) >= 5, '노드 도구의 반대 방향 커브 미리보기')
  await page.evaluate(async () => {
    const { useEditor } = await import('/src/features/map-editor/index.ts')
    const editor = useEditor()
    editor.tool = 'select'
    editor.curveOptions.reverse = false
  })
  await rightClick(1900, 1100)
  const nodeItems = [
    '[A] Add (Node)',
    '[E] Edit (Node)',
    '[Q] Edit (Path)',
    '[S] Setting (Connected Path)',
    '[D] Delete',
    '[R] Repeat Insert',
    '[I] Insert (1)',
    '[F] Fit and Connect',
    '[C] Connect',
  ]
  assert.deepEqual(
    await context
      .getByRole('menuitem')
      .allTextContents()
      .then((items) => items.map((text) => text.trim())),
    nodeItems,
  )
  assert.ok((await arcDashes(1000)) >= 5, '우클릭 상태에서 곡선 유지')
  await page.keyboard.press('a')
  await page.getByTestId('add-curve-radius').locator('input').fill('800')
  const changedRuns = await arcDashes(800)
  assert.ok(changedRuns >= 5, '추가 창 반경 변경에 따른 곡선 갱신')
  await page.getByTestId('confirm-add').click()
  const arcEnd = await page.evaluate(async (before) => {
    const { useEditor } = await import('/src/features/map-editor/index.ts')
    const editor = useEditor()
    const { x, y } = editor.selectedNode
    editor.undo()
    Object.assign(editor.curveOptions, before)
    return [x, y]
  }, originalCurve)
  assert.deepEqual(arcEnd, [2200, 800])
  assert.equal(await arcDashes(800), 0, '작도 종료 후 점선 제거')
  console.log('Arc preview', { runs, changedRuns, arcEnd })

  // 기본 작도 설정에서 짧은 이동과 선택 해제 후 두 기존 노드의 교차 축 확인
  await page.evaluate(async () => {
    const { useEditor } = await import('/src/features/map-editor/index.ts')
    const editor = useEditor()
    editor.selectedId = 2
    editor.tool = 'add'
  })
  await rightClick(0, 0)
  assert.ok(await page.getByTestId('context-add').isDisabled())
  await page.keyboard.press('f')
  await context.getByText('[C] Current Node Fit to Target', { exact: true }).waitFor()
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')
  const short = await point(2690, 50)
  await page.mouse.move(short.x, short.y)
  const shortLabels = await page
    .locator('.map-placement-readout span')
    .evaluateAll((labels) =>
      labels.map((label) => label.getBoundingClientRect().top).sort((a, b) => a - b),
    )
  assert.equal(shortLabels.length, 3)
  assert.ok(
    shortLabels.slice(1).every((y, index) => y - shortLabels[index] >= 22),
    '짧은 구간에서 작도 수치 분리',
  )
  await page.mouse.click(short.x, short.y)
  const shortNode = await page.evaluate(async () => {
    const { useEditor } = await import('/src/features/map-editor/index.ts')
    const editor = useEditor()
    const { x, y } = editor.selectedNode
    editor.undo()
    editor.clearSelection()
    editor.tool = 'add'
    return { x, y }
  })
  console.log('Short step', shortNode)
  assert.equal(shortNode.y, 0)
  assert.ok(Math.abs(shortNode.x - 2690) <= 10, '짧은 수평 이동 시 기준 노드와 중첩 방지')
  const vertical = await point(2920, 950)
  await page.mouse.move(vertical.x, vertical.y)
  assert.equal(
    await page.locator('.map-placement-readout').isVisible(),
    false,
    '선택점 없이 치수 숨김',
  )
  const cursorX = await page
    .locator('.map-crosshair')
    .evaluate(
      (el) =>
        parseFloat(el.style.getPropertyValue('--pointer-x')) +
        el.parentElement.querySelector('canvas').getBoundingClientRect().left,
    )
  assert.ok(Math.abs(cursorX - (await point(3000, 950)).x) < 1, '선택 없이 기존 노드의 X축에 정렬')
  await page.mouse.click(vertical.x, vertical.y)
  const crossing = await point(95, 1050)
  await page.mouse.click(crossing.x, crossing.y)
  const positions = await page.evaluate(async () => {
    const { useEditor } = await import('/src/features/map-editor/index.ts')
    const editor = useEditor()
    const points = editor.document.nodes.slice(-2).map(({ x, y }) => [x, y])
    editor.undo()
    editor.undo()
    editor.selectedId = 2
    editor.tool = 'select'
    return points
  })
  assert.equal(positions[0][0], 3000)
  assert.deepEqual(positions[1], [0, positions[0][1]], '서로 다른 노드의 X와 Y 동시 정렬')
  const xInput = page.getByTestId('add-x').locator('input')
  const yInput = page.getByLabel(/^Y\s*\(\s*mm\s*\)$/)
  // 선택 도구에서 우클릭 직전의 십자선과 추가 창, 다시 찍은 위치와 실제 저장 좌표 비교
  const nearAxis = await point(1700, 100)
  const axis = await point(1700, 0)
  await page.mouse.move(nearAxis.x, nearAxis.y)
  const measurement = page.locator('.map-placement-readout')
  assert.equal(await measurement.isVisible(), true, '선택 도구에서도 연결할 노드의 치수 표시')
  assert.equal(await measurement.locator('.placement-distance').innerText(), '1,300 mm')
  assert.equal(await measurement.locator('.placement-angle').innerText(), '0.0° + 180.0° → 180.0°')
  assert.equal(await measurement.locator('.placement-point').innerText(), '(1,700, 0) 180.0°')
  const angleBox = await measurement.locator('.placement-angle').boundingBox()
  const compass = await page.locator('.map-compass').boundingBox()
  assert.ok(
    angleBox.y + angleBox.height <= compass.y || angleBox.x + angleBox.width <= compass.x,
    '각도와 나침반의 겹침 방지',
  )
  const cursorY = await page
    .locator('.map-crosshair')
    .evaluate(
      (el) =>
        parseFloat(el.style.getPropertyValue('--pointer-y')) +
        el.parentElement.querySelector('canvas').getBoundingClientRect().top,
    )
  await rightClick(1700, 100)
  await page.getByTestId('context-add').click()
  assert.equal(await measurement.isVisible(), false, '노드 추가 창과 작도 치수 중복 표시 방지')
  assert.equal(await yInput.inputValue(), '0')
  const repick = await point(1350, 160)
  await page.mouse.click(repick.x, repick.y)
  const resultY = Number(await yInput.inputValue())
  await page.getByTestId('confirm-add').click()
  const savedY = await page.evaluate(async () => {
    const { useEditor } = await import('/src/features/map-editor/index.ts')
    const editor = useEditor()
    const y = editor.selectedNode.y
    editor.undo()
    editor.selectedId = 2
    return y
  })
  console.log('Horizontal snap', { cursorY, axis: axis.y, resultY, savedY })
  assert.deepEqual([resultY, savedY], [0, 0])
  assert.ok(Math.abs(cursorY - axis.y) < 1, '우클릭 직전 십자선 정렬')
  await rightClick(1700, 100)
  await page.getByTestId('context-add').click()
  await xInput.press('f')
  await xInput.fill('-1350')
  await yInput.fill('200')
  await xInput.press('d')
  await xInput.press('x')
  const picked = await point(1500, 650)
  await page.mouse.click(picked.x, picked.y)
  assert.ok(Math.abs(Number(await xInput.inputValue()) + 1500) < 15)
  assert.equal(await yInput.inputValue(), '200')
  await xInput.press('x')
  const axisOnly = await point(90, 1100)
  await page.mouse.click(axisOnly.x, axisOnly.y)
  assert.equal(await xInput.inputValue(), '-3000', '상대 좌표에서 X만 자석으로 지정')
  assert.equal(await yInput.inputValue(), '200', '직접 입력한 Y 유지')
  await xInput.fill('-1350')
  await page.getByTestId('confirm-add').click()
  const added = await page.evaluate(async () => {
    const { useEditor } = await import('/src/features/map-editor/index.ts')
    const editor = useEditor()
    const { nodes, edges } = editor.document
    const node = nodes.find((item) => item.x === 1650 && item.y === 200)
    const edge = edges.find((item) => item.from === node?.id && item.to === 2)
    editor.undo()
    editor.clearSelection()
    return [node?.direction, edge?.direction, editor.document.nodes.length]
  })
  assert.deepEqual(added, [1, 1, 2], 'Offset, 축 지정, 방향과 단일 실행 취소')
  const form = page.getByRole('form', { name: 'Node Add' })
  /** 연결 노드를 선택하고 지도에서 실제 추가 창 실행 */
  const openConnected = async () => {
    await page.evaluate(async () => {
      const { useEditor } = await import('/src/features/map-editor/index.ts')
      useEditor().selectedId = 2
    })
    await rightClick(1700, 100)
    await page.getByTestId('context-add').click()
    assert.equal(await form.getByLabel('Node ID', { exact: true }).inputValue(), '3')
    assert.equal(await form.getByLabel('Distance').inputValue(), '1300')
    assert.equal(await form.getByLabel('Virtual Node').isChecked(), false)
  }
  /** 주행 유형 목록에서 표시 이름으로 선택 */
  const chooseDriving = async (name) => {
    await page.getByTestId('add-driving').locator('.v-field').click()
    await page.getByRole('option', { name, exact: true }).click()
  }
  await openConnected()
  await xInput.press('v')
  await xInput.press('d')
  for (const name of ['Overlap', 'BLK Separ', 'Magnet'])
    await form.getByRole('button', { name, exact: true }).click()
  await chooseDriving('Left Diagonal')
  await page.getByTestId('confirm-add').click()
  // 기존 직선이 없는 연결점의 특수 주행 거절과 설정 보존 확인
  assert.match(await form.getByRole('alert').innerText(), /기준 직선/)
  assert.equal(await form.getByLabel('Node ID', { exact: true }).inputValue(), '3')
  await page.getByTestId('add-connection').locator('.v-field').click()
  await page.getByRole('option', { name: '1', exact: true }).click()
  await page.getByTestId('confirm-add').click()
  const persisted = await page.evaluate(async () => {
    const { useEditor } = await import('/src/features/map-editor/index.ts')
    const { serializeLegacy, previewLegacy } = await import('/src/entities/map/index.ts')
    const editor = useEditor()
    const saved = serializeLegacy(editor.document, editor.legacySource)
    const restored = previewLegacy(saved.content, 'added.jmapx')
    const result = [editor.document, restored].map((map) => {
      const node = map.nodes.find((item) => item.id === 3)
      const edge = map.edges.find((item) => item.from === 3 && item.to === 1)
      return [
        node?.virtual,
        node?.realId,
        node?.property,
        node?.addressType,
        edge?.direction,
        edge?.drivingType,
      ]
    })
    editor.undo()
    return result
  })
  for (const values of persisted)
    assert.deepEqual(
      values,
      [true, 100001, 33, 2, 1, 4],
      '신규 가상 노드 속성과 연결 경로의 저장 및 복원',
    )

  await openConnected()
  await chooseDriving('Right Curve')
  await form.getByLabel('Radius', { exact: true }).fill('900')
  await form.getByLabel('Degree', { exact: true }).fill('90')
  await form.getByLabel('Divide Degree', { exact: true }).fill('30')
  await form.getByRole('button', { name: 'Barcode', exact: true }).click()
  assert.equal(await form.getByLabel('Node ID', { exact: true }).inputValue(), '5')
  const end = [Number(await xInput.inputValue()), Number(await yInput.inputValue())]
  await page.getByTestId('confirm-add').click()
  const curved = await page.evaluate(async () => {
    const { useEditor } = await import('/src/features/map-editor/index.ts')
    const editor = useEditor()
    const { nodes, edges } = editor.document
    const node = nodes.at(-1)
    const result = [
      nodes.length,
      node.id,
      node.x,
      node.y,
      node.addressType,
      nodes.slice(2, -1).every((mid) => mid.virtual && !mid.addressType),
      edges
        .slice(1)
        .every((edge) => edge.radius === 900 && edge.curveAngle === 90 && edge.drivingType === 3),
    ]
    editor.undo()
    editor.clearSelection()
    return result
  })
  assert.deepEqual(
    curved,
    [5, 5, ...end, 1, true, true],
    '커브 미리보기와 실제 끝점의 번호, 좌표 및 속성',
  )
  // 연결 없는 추가 창에서 드래그와 빈 좌표, 음수 직접 입력 및 취소 확인
  await rightClick(1700, 100)
  await page.getByTestId('context-add').click()
  assert.equal(await form.getByLabel('Distance').inputValue(), '-1')
  assert.equal(await form.getByRole('button', { name: 'Offset' }).isDisabled(), true)
  const title = await form.locator('header').boundingBox()
  await page.mouse.move(title.x + 40, title.y + 16)
  await page.mouse.down()
  await page.mouse.move(title.x - 60, title.y + 16)
  await page.mouse.up()
  assert.equal((await form.locator('header').boundingBox()).x, title.x - 100)
  await xInput.fill('')
  assert.equal(await page.getByTestId('confirm-add').isDisabled(), true)
  await xInput.pressSequentially('-1200')
  assert.equal(await xInput.inputValue(), '-1200')
  await xInput.press('Escape')
  await form.waitFor({ state: 'detached' })
  console.log('Node Add', { persisted, curved })

  await page.evaluate(async () => {
    const { useEditor } = await import('/src/features/map-editor/index.ts')
    const editor = useEditor()
    const map = structuredClone(editor.document)
    map.nodes.push({ id: 3, name: '겹친 점', x: 0, y: 0, uid: 3, realId: 3 })
    editor.load(JSON.stringify(map), 'overlap.tsmgs.json')
  })
  await rightClick(0, 0)
  await context.getByRole('menuitem', { name: /^N3 / }).click()
  await context.getByText('Node[3] is selected.').waitFor()
  await page.keyboard.press('Escape')
  await page.evaluate(async () => {
    const { useEditor } = await import('/src/features/map-editor/index.ts')
    const { serializeLegacy } = await import('/src/entities/map/index.ts')
    const editor = useEditor()
    const map = structuredClone(editor.document)
    map.nodes.pop()
    editor.load(serializeLegacy(map).content, 'context.jmapx')
  })
  console.log('Original node form, axis pick, offset, direction, overlap selection OK')
  await rightClick(1500, 0)
  await context.getByRole('menuitem', { name: '[I] Insert (1)', exact: true }).click()
  await page.getByRole('dialog').getByRole('button', { name: '삽입', exact: true }).click()
  await page.getByRole('dialog').waitFor({ state: 'hidden' })
  assert.equal(
    await page.evaluate(async () => {
      const { useEditor } = await import('/src/features/map-editor/index.ts')
      const editor = useEditor()
      const count = editor.document.nodes.length
      editor.undo()
      return count
    }),
    3,
  )
  await rightClick(0, 0)
  await context.getByRole('menuitem', { name: '[R] Repeat Insert', exact: true }).click()
  await page.getByRole('dialog').getByRole('button', { name: '삽입', exact: true }).click()
  await page.getByRole('dialog').waitFor({ state: 'hidden' })
  assert.equal(
    await page.evaluate(async () => {
      const { useEditor } = await import('/src/features/map-editor/index.ts')
      return useEditor().document.nodes.length
    }),
    4,
  )
  await rightClick(0, 0)
  await context.getByRole('menuitem', { name: '[S] Setting (Connected Path)', exact: true }).click()
  await page.getByRole('dialog').getByRole('button', { name: '빈 파일로 시작' }).click()
  await page.getByLabel('제한 사이트 코드 목록').fill('7, 8')
  const routeDownload = page.waitForEvent('download')
  await page.getByRole('button', { name: '파일 내보내기', exact: true }).click()
  const routeFile = await routeDownload
  assert.equal(routeFile.suggestedFilename(), 'conn_path_setting.data')
  assert.match(await fs.readFile(await routeFile.path(), 'utf8'), /^1\t\d+\t\d+\t\d+\t2\t7\t8\t/)
  await page.getByRole('dialog').getByRole('button', { name: '취소', exact: true }).click()
  await page.getByRole('dialog').waitFor({ state: 'hidden' })
  // 상단 편집 모드와 실제 지도 우클릭을 통한 포트 편집 검증
  await page.getByTestId('quick-edit-port').click()
  const portDialog = page.getByTestId('port-editor')
  const portButton = (name) => portDialog.getByRole('button', { name, exact: true })
  const portTab = (name) => portDialog.getByRole('tab', { name, exact: true })
  const closePort = async () => {
    await portButton('취소').click()
    await portDialog.waitFor({ state: 'hidden' })
  }
  const readPorts = () =>
    page.evaluate(async () => {
      const { useEditor } = await import('/src/features/map-editor/index.ts')
      return useEditor().document.ports
    })
  const originalPorts = await readPorts()
  await rightClick(0, 1600)
  await context.getByRole('menuitem', { name: '[A] Add', exact: true }).click()
  await portDialog.getByTestId('port-id').locator('input').fill('P2')
  await closePort()
  assert.deepEqual(await readPorts(), originalPorts, 'Add 취소 시 원본 포트 유지')
  await rightClick(0, 1600)
  await context.getByRole('menuitem', { name: '[E] Edit', exact: true }).click()
  await portDialog.getByLabel('Caption', { exact: true }).fill('Modified')
  await portDialog.getByTestId('port-id').locator('input').fill('P_01')
  await portButton('Load').click()
  await portButton('Modify Node ID').click()
  await portDialog.waitFor({ state: 'hidden' })
  await rightClick(3000, 0)
  await portDialog.waitFor()
  await portTab('Shape').click()
  await portButton('Map Click').click()
  await portDialog.waitFor({ state: 'hidden' })
  const portCenter = await point(2000, 800)
  await page.mouse.click(portCenter.x, portCenter.y)
  await portTab('Setting').click()
  await portDialog.getByLabel('LU Height [0]', { exact: true }).fill('130')
  await portDialog.getByLabel('LU Height [0]', { exact: true }).press('Enter')
  await page.getByTestId('feedback-cancel').click()
  assert.deepEqual(await readPorts(), originalPorts, '수정 거부 시 기존 포트 유지')
  await portButton('Save').click()
  await page.getByTestId('feedback-apply').click()
  const [modifiedPort] = await readPorts()
  assert.equal(modifiedPort.id, 'P_01')
  assert.equal(modifiedPort.uid, originalPorts[0].uid)
  assert.equal(modifiedPort.name, 'Modified')
  assert.notEqual(modifiedPort.nodeId, 1)
  assert.ok(Math.hypot(modifiedPort.x - 2000, modifiedPort.y - 800) < 15)
  assert.equal(modifiedPort.settings.b_load_port, 1)
  assert.equal(modifiedPort.settings.lu_height0, 130)
  await closePort()
  await page.evaluate(async () => {
    const { useEditor } = await import('/src/features/map-editor/index.ts')
    useEditor().undo()
  })
  assert.deepEqual(await readPorts(), originalPorts, '포트 변경 이력과 UID 복원')
  await rightClick(0, 1600)
  await page.keyboard.press('r')
  await context.getByText('[F] Bring to Front', { exact: true }).waitFor()
  await page.keyboard.press('Escape')
  await context.getByRole('menuitem', { name: '[R] Sort', exact: true }).hover()
  await context.getByRole('menuitem', { name: 'Send Backward', exact: true }).hover()
  await page.keyboard.press('Escape')
  await context.getByRole('menuitem', { name: '[S] Add Schedule', exact: true }).click()
  await page.getByRole('dialog').getByRole('button', { name: '빈 파일로 시작' }).click()
  await page.getByRole('dialog').getByRole('button', { name: '명령 추가' }).click()
  await page.getByLabel('상위 메시지', { exact: true }).fill('FUNC\t100\t1')
  const scheduleDownload = page.waitForEvent('download')
  await page.getByRole('button', { name: '파일 내보내기', exact: true }).click()
  const scheduleFile = await scheduleDownload
  assert.equal(scheduleFile.suggestedFilename(), 'scmd_group.dat')
  assert.match(await fs.readFile(await scheduleFile.path(), 'utf8'), /\t1\tFUNC\t100\t1\t/)
  await page.getByRole('dialog').getByRole('button', { name: '취소', exact: true }).click()
  await page.getByRole('dialog').waitFor({ state: 'hidden' })
  await rightClick(0, 1600)
  await context.getByRole('menuitem', { name: '[G] Add Port Group', exact: true }).click()
  await page.getByTestId('object-add').click()
  const group = await page.evaluate(async () => {
    const { useEditor } = await import('/src/features/map-editor/index.ts')
    return useEditor().document.portGroups[0]
  })
  assert.equal(group.nodeId, 1)
  assert.deepEqual(group.portIds, ['P1'])
  await portButton('New Port').click()
  await portDialog.getByTestId('port-id').locator('input').fill('P2')
  await portButton('Save').click()
  const addedPorts = await readPorts()
  assert.equal(addedPorts.length, 2)
  assert.equal(addedPorts[1].id, 'P2')
  assert.equal(addedPorts[1].nodeId, 1)
  assert.ok(addedPorts[1].uid > addedPorts[0].uid)
  assert.equal(addedPorts[1].settings.handshaking, 1)
  await portButton('취소').click()
  await portButton('Edit Selected Ports').click()
  await selectedEditor.getByText('P2', { exact: true }).first().waitFor()
  await selectedEditor.getByRole('button', { name: '닫기', exact: true }).click()
  await closePort()
  await rightClick(0, 0)
  await context.getByRole('menuitem', { name: '[T] Edit Port Group', exact: true }).click()
  assert.equal(await portDialog.getByTestId('port-id').locator('input').inputValue(), group.id)
  await portTab('Shape').click()
  await portDialog.getByLabel('Port Width', { exact: true }).fill('1550')
  await portButton('Save').click()
  await page.getByTestId('feedback-apply').click()
  const updatedGroup = await page.evaluate(async () => {
    const { useEditor } = await import('/src/features/map-editor/index.ts')
    return useEditor().document.portGroups[0]
  })
  assert.equal(updatedGroup.width, 1550)
  assert.deepEqual(updatedGroup.portIds, ['P1', 'P2'])
  console.log('Port editor, map picking, rename, group members and shape OK')
  await page.getByRole('dialog').getByRole('button', { name: '취소', exact: true }).click()
  await page.getByRole('dialog').waitFor({ state: 'hidden' })
  await rightClick(0, 0)
  await context.getByRole('menuitem', { name: '[U] Delete Port Group', exact: true }).click()
  await page.getByTestId('feedback-apply').click()
  await page.getByTestId('feedback-apply').waitFor({ state: 'hidden' })
  assert.deepEqual(await readPorts(), addedPorts, '그룹 삭제 시 포트 유지')
  /** 포트 표시 순서 명령의 실제 메뉴 경로 검증 */
  const sortPort = async (x, y, command, expected) => {
    await rightClick(x, y)
    await context.getByRole('menuitem', { name: '[R] Sort', exact: true }).hover()
    await context.getByRole('menuitem', { name: command, exact: true }).click()
    assert.deepEqual(
      (await readPorts()).map((port) => port.id),
      expected,
    )
  }
  await sortPort(0, 1600, '[F] Bring to Front', ['P2', 'P1'])
  await sortPort(0, 1600, '[B] Send to Back', ['P1', 'P2'])
  await sortPort(0, 1600, 'Bring Forward', ['P2', 'P1'])
  await sortPort(0, 1600, 'Send Backward', ['P1', 'P2'])
  await rightClick(0, 0)
  await context.getByRole('menuitem', { name: '[E] Edit', exact: true }).click()
  await portTab('Setting').click()
  await portTab('Connect').click()
  await portButton('Start Buffer').click()
  await portDialog.waitFor({ state: 'hidden' })
  const connectedPort = await point(0, 1600)
  await page.mouse.click(connectedPort.x, connectedPort.y)
  await portButton('Save').click()
  await page.getByTestId('feedback-apply').click()
  assert.deepEqual((await readPorts())[1].reservations.startBuffer, [addedPorts[0].uid])
  await closePort()
  await rightClick(0, 0)
  await context.getByRole('menuitem', { name: '[D] Delete', exact: true }).click()
  await page.getByTestId('feedback-apply').click()
  await page.getByTestId('feedback-apply').waitFor({ state: 'hidden' })
  assert.deepEqual(await readPorts(), originalPorts)
  await rightClick(0, 0)
  await context.getByRole('menuitem', { name: '[A] Add', exact: true }).click()
  await portTab('Array').click()
  await portDialog.getByLabel('Column Length', { exact: true }).fill('3000')
  await portDialog.getByLabel('Row Num.', { exact: true }).fill('1')
  await portButton('Wall').click()
  await portButton('Make Port').click()
  const arrayPorts = (await readPorts()).slice(1)
  assert.deepEqual(
    arrayPorts.map((port) => port.x),
    [0, 3000],
  )
  assert.ok(arrayPorts.every((port) => /^W_\d{8}$/.test(port.id)))
  await closePort()
  await page.evaluate(async () => {
    const { useEditor } = await import('/src/features/map-editor/index.ts')
    useEditor().undo()
  })
  assert.deepEqual(await readPorts(), originalPorts)
  console.log('Sort, connection, delete, array and undo OK')
  await page.getByTestId('quick-edit-port').click()
  await rightClick(2400, 1200)
  await context.getByRole('menuitem', { name: '[M] Move', exact: true }).click()
  const destination = await point(2000, 1200)
  await page.mouse.click(destination.x, destination.y)
  const movedShape = await page.evaluate(async () => {
    const { useEditor } = await import('/src/features/map-editor/index.ts')
    return useEditor().document.shapes[0]
  })
  assert.ok(Math.abs(movedShape.centerX - 2000) < 10)
  assert.equal(movedShape.x2 - movedShape.x1, 400)
  await page.evaluate(async () => {
    const { useEditor } = await import('/src/features/map-editor/index.ts')
    useEditor().vehiclePreviewMode = true
  })
  await rightClick(0, 0)
  await context.getByRole('menuitem', { name: '[A] Add', exact: true }).click()
  await rightClick(0, 0)
  const clearVehicles = context.getByRole('menuitem', { name: '[C] Clear', exact: true })
  assert.ok(await clearVehicles.isEnabled())
  assert.equal(await context.getByTestId('context-add').count(), 0)
  await page.keyboard.press('d')
  await context.getByText('[3] 90°', { exact: true }).waitFor()
  await page.keyboard.press('3')
  await context.waitFor({ state: 'hidden' })
  await rightClick(0, 0)
  await clearVehicles.click()
  await rightClick(0, 0)
  assert.ok(await clearVehicles.isDisabled())
  await page.keyboard.press('Escape')
  // 넓은 지도의 전체 보기에서 기존 500mm보다 먼 위치도 화면상 가까운 축으로 정렬
  await page.evaluate(async () => {
    const { useEditor } = await import('/src/features/map-editor/index.ts')
    const { emptyDocument } = await import('/src/entities/map/index.ts')
    const editor = useEditor()
    const map = emptyDocument()
    map.nodes = [
      { id: 1, name: 'Left', x: -90000, y: -45000 },
      { id: 2, name: 'Right', x: 90000, y: 45000 },
      { id: 3, name: 'Center', x: 0, y: 0 },
    ]
    editor.load(JSON.stringify(map), 'wide.tsmgs.json')
    editor.vehiclePreviewMode = false
    editor.clearSelection()
    editor.tool = 'add'
  })
  const center = await point(0, 0)
  const scale = (await point(1000, 0)).x - center.x
  assert.ok(scale > 0 && scale * 0.5 < 5, '축소 상태에서 확인')
  await page.mouse.click(center.x + 5, center.y - 65)
  const zoomed = await page.evaluate(async () => {
    const { useEditor } = await import('/src/features/map-editor/index.ts')
    const { x, y } = useEditor().selectedNode
    return { x, y }
  })
  assert.equal(zoomed.x, 0, '축소 상태에서 화면 기준 X 자석 적용')
  assert.ok(Math.abs((zoomed.y * scale) / 1000 - 65) < 1, '자유 이동 축 거리 보존')
  console.log('Zoomed', { scale, zoomed })
  console.log('Migration core and UI checks OK')
} finally {
  await browser?.close()
  await server.close()
  await fs.rm(cacheDir, { recursive: true, force: true })
}
