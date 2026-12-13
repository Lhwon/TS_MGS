/**
 * 파일명: check-map-data.mjs
 * 설명: 원본 MGS 부가 자료 왕복 및 리본 입력과 DB 제어 방향 회귀 검증
 * 작성자: 이희원
 * 작성일자: 2026-12-13
 */
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, rm, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { createServer } from 'vite'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const { chromium } = require('./playwright.cjs')
const { readMapData, writeMapData } = require('../dist-electron/map-data.cjs')
const temp = await mkdtemp(path.join(tmpdir(), 'mgs-data-'))
const directory = path.join(temp, 'RCS', 'A', 'MAP')
const server = await createServer({
  cacheDir: path.join(temp, 'vite'),
  server: { host: '127.0.0.1', port: 0, watch: null, hmr: false },
})
let browser
try {
  await mkdir(directory, { recursive: true })
  await server.listen()
  browser = await chromium.launch({
    headless: true,
    channel: 'msedge',
    args: ['--enable-unsafe-swiftshader'],
  })
  const page = await browser.newPage({ viewport: { width: 1920, height: 1000 } })
  /** 명시한 증적 폴더에만 테스트용 편집 화면 기록 */
  const capture = async (name) => {
    if (process.env.MGS_QA_CAPTURE)
      await page.screenshot({
        path: path.join(process.env.MGS_QA_CAPTURE, name + '.png'),
        animations: 'disabled',
      })
  }
  page.setDefaultTimeout(9000)
  const errors = []
  page.on('console', (message) => {
    if (message.text().includes('[Vue warn]')) errors.push(message.text().slice(0, 300))
  })
  page.on('pageerror', (error) => errors.push(error.message))
  await page.goto(server.resolvedUrls.local[0], { waitUntil: 'networkidle' })
  await page.getByTestId('mgs-workspace').waitFor()
  const { readScheduleGroups, writeScheduleGroups } = await server.ssrLoadModule(
    '/src/features/map-editor/model/contextFiles.ts',
  )
  const { copySchedules, assignScheduleNodes, scheduleIssues, copyTargets } =
    await server.ssrLoadModule('/src/features/map-editor/model/scheduleOperations.ts')
  const scmd = readScheduleGroups()
  const baseRow = ['11', '0', '0', '101', '10', '0', '0', '0', '0', '1', '1', '5', '2', '0']
  scmd[0].set(1, [baseRow, ['13', ...baseRow.slice(1)]])
  scmd[1].set(2, [baseRow.slice()])
  const scheduleMap = {
    ports: [
      { id: 'A', uid: 1, nodeId: 2 },
      { id: 'B', uid: 2, nodeId: 2, settings: { b_load_port: 1, b_unload_port: 1 } },
      { id: 'C', uid: 3, nodeId: 1, settings: { b_load_port: 1 } },
    ],
    nodes: [
      { id: 1, uid: 101, realId: 10, noSendGoal: true },
      { id: 2, uid: 102, realId: 20 },
    ],
    edges: [{ from: 2, to: 1 }],
  }
  assert.deepEqual(copyTargets(scheduleMap.ports, 1, ['b_load_port', 'b_unload_port']), [2])
  copySchedules(scmd, 1, [2], false)
  assert.equal(scmd[1].has(2), false)
  assert.equal(scmd[0].get(2)[0][3], '-1')
  assert.deepEqual(scheduleIssues(scmd, scheduleMap, true), ['C · UID 3'])
  assert.deepEqual(assignScheduleNodes(scmd, scheduleMap, false), { updated: 2, unresolved: 0 })
  assert.deepEqual(scmd[0].get(2)[0], baseRow)
  assert.deepEqual(scmd[0].get(2)[1].slice(3, 5), ['102', '20'])
  assert.equal(scheduleIssues(scmd, scheduleMap, false).length, 3)
  copySchedules(scmd, 1, [2], true)
  scmd[0].get(2)[0][11] = '9'
  assert.equal(baseRow[11], '5')
  assert.deepEqual(readScheduleGroups(writeScheduleGroups(scmd)), scmd)
  console.log('SCMD copy, node assignment, goal audit and messages OK')
  if (process.argv[3]) {
    const results = await readFile(process.argv[3], 'utf8')
    assert.ok(results.includes('Property 0 0'))
    assert.ok(results.includes('Correction 0 0'))
    assert.ok(results.includes('UID 1 2 2 2'))

    // 원본 WPF에서 한 항목을 클릭했을 때 해제한 표시 옵션과 대조
    const { viewCommands, excludedLayers } = await server.ssrLoadModule(
      '/src/features/map-editor/config/ribbonControls.ts',
    )
    const views = results.split(/\r?\n/).filter((line) => line.startsWith('VIEW '))
    assert.equal(new Set(views.map((line) => line.split('|')[0])).size, 35)
    for (const row of views) {
      const [id, disabled] = row.slice(5).split('|')
      assert.ok(viewCommands[id], id)
      const expected = disabled
        .split(',')
        .filter(Boolean)
        .map((key) => viewCommands[key])
      assert.deepEqual(excludedLayers(viewCommands[id]).sort(), expected.sort(), id)
    }
    console.log('WPF view exclusions matched', views.length)
    const rows = [11, 13, 15, 17, 19, 23, 25, 31, 61, 9].map((id) => [
      String(id),
      '0',
      '0',
      '-1',
      '-1',
    ])
    const draft = readScheduleGroups()
    draft[0].set(1, rows)
    assignScheduleNodes(draft, scheduleMap, false)
    assert.ok(
      results.includes(
        'SCMD result ' + rows.map((row) => [row[0], row[3], row[4]].join(':')).join(','),
      ),
    )
  }
  await page.evaluate(async () => {
    const { useEditor } = await import('/src/features/map-editor/model/editor.ts')
    const { emptyDocument, serializeLegacy } = await import('/src/entities/map/index.ts')
    const map = emptyDocument()
    map.nodes = [
      { id: 1, uid: 101, realId: 10, x: 0, y: 0, name: 'A' },
      { id: 2, uid: 102, realId: 20, x: 1000, y: 0, name: 'B' },
    ]
    map.edges = [{ id: 'a', from: 2, to: 1, direction: 1 }]
    map.ports = [{ id: 'P1', uid: 222, nodeId: 2, name: 'Load', x: 1000, y: 500 }]
    const e = useEditor()
    e.load(serializeLegacy(map).content, 'sample.jmapx')
    e.selectedIds = [1, 2]
  })

  const { inspectConnections, inspectBlocking, inspectSchedules } = await server.ssrLoadModule(
    '/src/features/map-editor/model/manualIntegrity.ts',
  )
  const testMap = {
    ...scheduleMap,
    nodes: [
      ...scheduleMap.nodes.map((node, i) => ({ ...node, x: i * 10, y: 0 })),
      { id: 3, x: 5, y: 5 },
      { id: 4, x: 5, y: -5 },
    ],
    edges: [
      {
        from: 2,
        to: 1,
        id: 'forward',
        bays: [1],
        controls: { forward: { controlSpeed: 300, reverse: 1, odsField0: 2 } },
      },
      { from: 3, to: 2, id: 'next', bays: [2] },
      { from: 3, to: 4, id: 'cross' },
    ],
  }
  for (const [check, length] of Object.entries({
    emptyPath: 1,
    emptyPort: 3,
    unequalPath: 1,
    unrelatedPort: 5,
    unequalPort: 5,
    ods: 1,
    reverse: 1,
    speed: 1,
    overlap: 1,
  })) {
    assert.equal(inspectConnections(testMap, check).length, length, check)
  }
  assert.equal(inspectSchedules(testMap, 'noGoal', writeScheduleGroups(scmd), '').length, 4)
  const block = '1\t0\t0\t0\t0\t0\t1\t2\t0\t0\t0'
  const entry = block.replace('\t0\t1\t2', '\t1\t2\t1\t2')
  assert.deepEqual(
    inspectBlocking(['3', block, entry].join('\n')).map((row) => row.node),
    [2],
  )
  assert.deepEqual(inspectBlocking(['3', entry, entry].join('\n')), [])
  await page.keyboard.press('Control+s')
  const manual = page.getByTestId('manual-integrity')
  await manual.locator('button.v-expansion-panel-title').click()
  await manual.getByTestId('manual-check').click()
  await manual.getByText(/해당 항목 2건/).waitFor()
  await capture('manual')
  await manual.getByText('N1 → N2', { exact: true }).click()
  await page.getByTestId('map-save-dialog').waitFor({ state: 'hidden' })
  await page.evaluate(async () => {
    const { useEditor } = await import('/src/features/map-editor/model/editor.ts')
    const editor = useEditor()
    editor.clearSelection()
    editor.selectedIds = [1, 2]
  })
  console.log('Manual integrity: bay, control, path, port, blocking, SCMD and selection OK')
  await page.keyboard.press('Control+s')
  await manual.locator('button.v-expansion-panel-title').click()
  await manual.getByText('선택 노드 차량 각도', { exact: true }).click()
  await page.getByTestId('map-save-dialog').waitFor({ state: 'hidden' })
  await page.waitForFunction(async () => {
    const { useEditor } = await import('/src/features/map-editor/model/editor.ts')
    return useEditor().vehicleInspection.length === 2
  })
  await capture('vehicle-angles')
  await page.keyboard.press('Control+s')
  await manual.locator('button.v-expansion-panel-title').click()
  await manual.getByText('Blocking 유형 확인', { exact: true }).click()
  await page.getByText('BLK Open', { exact: true }).waitFor()
  if (process.argv[2]) {
    const dialog = page.getByTestId('mgs-block-review')
    const raw = await readFile(path.join(process.argv[2], 'fork.fmd'), 'utf8')
    const grouped = await readFile(path.join(process.argv[2], 'fork.blk'), 'utf8')
    await dialog
      .locator('input[accept=".blk"]')
      .setInputFiles(path.join(process.argv[2], 'fork.blk'))
    await dialog.locator('tbody button').first().click()
    await dialog
      .locator('input[accept=".fmd"]')
      .setInputFiles(path.join(process.argv[2], 'fork.fmd'))
    await dialog.getByTestId('block-value').locator('input').fill('2')
    await dialog.getByText('소속 전체 반영', { exact: true }).click()
    const download = page.waitForEvent('download')
    await dialog.getByText('FMD 저장', { exact: true }).click()
    const edited = await readFile(await (await download).path(), 'utf8')
    const { readBlockReview, editBlocks } = await server.ssrLoadModule(
      '/src/features/map-editor/model/blockReview.ts',
    )
    const ids = readBlockReview(grouped, 'blk').rows[0].blockIds
    const expected = editBlocks(raw, 'fmd', ids, [2])
    assert.equal(edited, expected)
    const folder = path.join(directory, '../DATA')
    await mkdir(folder, { recursive: true })
    for (const [kind, before, after] of [
      ['fmd', raw, expected],
      ['blk', grouped, editBlocks(grouped, 'blk', [1], [2])],
    ]) {
      await writeFile(path.join(folder, 'fork.' + kind), before)
      const { version } = await readMapData(directory, 'fork.jmapx', kind)
      await assert.rejects(
        writeMapData(
          directory,
          'fork.jmapx',
          kind,
          before.replace(/\n\d+\t\d+\t/, '\n1\t99\t'),
          version,
        ),
      )
      await writeMapData(directory, 'fork.jmapx', kind, after, version)
      assert.equal((await readMapData(directory, 'fork.jmapx', kind)).content, after)
      await assert.rejects(writeMapData(directory, 'fork.jmapx', kind, before, version))
    }
    await capture('blocking')
    console.log('Original BLK and FMD edit, save, stale and immutable checks OK')
  }
  await page.getByLabel('팝업 닫기', { exact: true }).last().click()
  const overflowList = page.getByLabel('리본 더보기', { exact: true }).and(page.locator('.v-list'))
  /** 실제 리본의 기본 표시 및 더보기 양쪽에서 명령 실행 */
  const open = async (tab, id) => {
    await page.locator('[data-ribbon-tab="' + tab + '"]').click()
    const button = page.locator('[data-tool="' + id + '"]:visible').first()
    await overflowList.waitFor({ state: 'hidden' })
    if (!(await button.isVisible())) await page.getByTestId('ribbon-overflow').click()
    await button.click()
    await overflowList.waitFor({ state: 'hidden' })
    console.log('open', id)
  }

  /** 리본의 직접 버튼 및 더보기 목록에서 실제 체크 상태 조회 */
  const active = async (id) => {
    await overflowList.waitFor({ state: 'hidden' })
    const button = page.locator('[data-tool="' + id + '"]:visible').first()
    const hidden = !(await button.isVisible())
    if (hidden) await page.getByTestId('ribbon-overflow').click()
    const result = await button.evaluate(
      (el) =>
        el.getAttribute('aria-pressed') === 'true' || el.classList.contains('v-list-item--active'),
    )
    if (hidden) {
      await page.keyboard.press('Escape')
      await overflowList.waitFor({ state: 'hidden' })
    }
    return result
  }
  await page.locator('[data-ribbon-tab="View"]').click()
  // 리본의 모든 표시 설정을 실제로 조작해 버튼 상태와 화면 설정의 연결 확인
  const controls = await page.evaluate(async () => {
    const { MGS_RIBBON } = await import('/src/features/map-editor/config/ribbon.ts')
    return MGS_RIBBON.find((tab) => tab.name === 'View').groups.flatMap((group) =>
      group.buttons.map((button) => button.id),
    )
  })
  for (const id of controls) {
    const checked = await active(id)
    await open('View', id)
    assert.equal(await active(id), !checked, id)
  }
  console.log('View buttons toggled', controls.length)
  const snap = () =>
    page.evaluate(async () => {
      const { useEditor } = await import('/src/features/map-editor/model/editor.ts')
      const { xMagnet, yMagnet, rightAngle } = useEditor().drawingOptions
      return [xMagnet, yMagnet, rightAngle]
    })
  const snapDefaults = await snap()
  for (const key of ['x', 'y', 'a']) await page.keyboard.press(key)
  assert.deepEqual(
    await snap(),
    snapDefaults.map((value) => !value),
  )
  for (const key of ['x', 'y', 'a']) await page.keyboard.press(key)
  assert.deepEqual(await snap(), snapDefaults)
  await page.keyboard.press('p')
  await page.getByTestId('path-plan-test').waitFor()
  await page.keyboard.press('p')
  await page.getByTestId('path-plan-test').waitFor({ state: 'hidden' })
  console.log('Snap shortcuts and path plan toggle OK')
  const scope = () =>
    page.evaluate(async () => {
      const { useEditor } = await import('/src/features/map-editor/model/editor.ts')
      const editor = useEditor()
      return {
        limited: !!editor.focusBounds,
        nodes: editor.document.nodes.length,
        history: editor.canUndo,
      }
    })
  const full = await scope()
  await page.keyboard.press('F2')
  assert.deepEqual(await scope(), { ...full, limited: true })
  await page.keyboard.press('F3')
  assert.deepEqual(await scope(), full)
  for (const [before, after] of [
    ['distance', 'position'],
    ['port_name', 'port_id'],
    ['path_weight', 'vhl_speed'],
    ['lu_shift', 'lu_height'],
    ['node_dir', 'curve_type'],
  ]) {
    const one = 'TBT_show_' + before
    const two = 'TBT_show_' + after
    if (!(await active(one))) await open('View', one)
    assert.ok(await active(one), one)
    if (await active(two)) await open('View', two)
    await open('View', two)
    assert.ok(await active(two), two)
    assert.equal(await active(one), false, one)
  }
  const initial = await page.evaluate(async () => {
    const { useEditor } = await import('/src/features/map-editor/model/editor.ts')
    const editor = useEditor()
    const source = editor.legacySource.content
    editor.commit((map) => {
      map.nodes[0].property = 42
      map.nodes[1].property = 23
      const edge = map.edges[0]
      edge.speed = 830
      edge.controls = { forward: { controlSpeed: 725, vehicleCorrection: 1900, manualDegree: 1 } }
    })
    editor.selectedId = 1
    return source
  })
  await open('Expert / Developer', 'BT_show_ic_jc')
  assert.deepEqual(
    await page.evaluate(async () => {
      const { useEditor } = await import('/src/features/map-editor/model/editor.ts')
      const editor = useEditor()
      return [editor.selectedId, editor.boundaryNodes?.map((node) => node.id)]
    }),
    [1, [1, 2]],
  )
  await open('Expert / Developer', 'BT_clear_correct_deg')
  await page.getByTestId('feedback-apply').click()
  assert.deepEqual(
    await page.evaluate(async () => {
      const { useEditor } = await import('/src/features/map-editor/model/editor.ts')
      const edge = useEditor().document.edges[0]
      const { controlSpeed, vehicleCorrection, manualDegree } = edge.controls.forward
      return [edge.speed, controlSpeed, vehicleCorrection, manualDegree]
    }),
    [830, 0, 0, 1],
  )
  await open('Expert / Developer', 'BT_clear_property')
  await page.getByTestId('feedback-apply').click()
  await page.waitForFunction(async () => {
    const { useEditor } = await import('/src/features/map-editor/model/editor.ts')
    return useEditor().document.nodes.every((node) => node.property === 0)
  })
  await open('Expert / Developer', 'BT_create_uid')
  await page.getByTestId('feedback-apply').click()
  const uidResult = await page.evaluate(async (source) => {
    const { useEditor } = await import('/src/features/map-editor/model/editor.ts')
    const { serializeLegacy, previewLegacy } = await import('/src/entities/map/index.ts')
    const editor = useEditor()
    const output = serializeLegacy(editor.document, editor.legacySource).content
    const loaded = previewLegacy(output, 'sample.jmapx')
    const path = output
      .split(/\r?\n/)
      [2 + Number(output.split(/\r?\n/)[1].split('\t')[0])].split('\t')
    editor.load(source, 'sample.jmapx')
    editor.selectedIds = [1, 2]
    return { ids: loaded.nodes.map((n) => n.uid), anchor: loaded.ports[0].anchorIssue, conn: path }
  }, initial)
  assert.deepEqual(uidResult.ids, [1, 2])
  assert.equal(uidResult.conn[25 + 26], '2')
  assert.equal(uidResult.anchor, undefined)
  console.log('Layer exclusions, full property reset and UID remap OK')
  /** 웹 다운로드의 원본 바이트와 데스크톱 저장 및 변경 충돌 검사 */
  const save = async (kind) => {
    const event = page.waitForEvent('download')
    await page.getByTestId('map-data-save').click()
    const file = await event
    const content = await readFile(await file.path(), 'utf8')
    console.log(file.suggestedFilename(), JSON.stringify(content))
    if (kind !== 'repeat') {
      const version = await writeMapData(directory, 'sample.jmapx', kind, content, null, 'AGV')
      assert.deepEqual(await readMapData(directory, 'sample.jmapx', kind, 'AGV'), {
        content,
        version,
      })
      await assert.rejects(writeMapData(directory, 'sample.jmapx', kind, content, null, 'AGV'))
      if (process.argv[2]) {
        const expected = await readFile(
          path.join(
            process.argv[2],
            kind === 'pof' ? 'TRAFFIC' : kind === 'ods' ? '../../../GS/AGV/DATA' : '',
            file.suggestedFilename(),
          ),
        )
        assert.deepEqual(Buffer.from(content), expected)
      }
    }
    await page.getByTestId('map-data-save').waitFor({ state: 'hidden' })
    return content
  }
  await assert.rejects(readMapData(directory, '../sample.jmapx', 'vla'))
  await assert.rejects(readMapData(directory, 'sample.jmapx', 'unknown'))
  await open('Data', 'BT_vhl_limited_area')
  await page.getByTestId('traffic-add').click()
  await page.getByTestId('traffic-limit').locator('input').fill('3')
  await page.getByTestId('traffic-append').click()
  assert.match(await save('vla'), /3\t2\t101\t102\t/)
  await open('Data', 'BT_pre_occupation_setting')
  if (process.argv[2]) {
    await page
      .locator('input[accept=".pof"]')
      .setInputFiles(path.join(process.argv[2], 'TRAFFIC', 'sample.pof'))
    await page.getByText('UID 101,102', { exact: false }).first().waitFor()
  } else {
    await page.getByTestId('traffic-add').click()
    await page.getByTestId('traffic-append').click()
  }
  assert.match(await save('pof'), /101\t102/)
  await open('Data', 'BT_pre_occupation_setting')
  await page.getByTestId('po-generate').click()
  await page.getByText('UID 101,102', { exact: false }).first().waitFor()
  await page.getByText('UID 102,101', { exact: false }).first().waitFor()
  await page.getByLabel('팝업 닫기', { exact: true }).last().click()
  await open('Data', 'BT_make_command_list')
  await page.getByTestId('command-add').focus()
  await page.keyboard.press('a')
  await page.getByTestId('field-0').locator('input').waitFor()
  assert.deepEqual(await snap(), snapDefaults)
  await page.getByLabel('팝업 닫기', { exact: true }).last().click()
  await open('Data', 'BT_make_command_list')
  await page.getByTestId('command-add').click()
  await page.getByTestId('field-0').locator('input').fill('운행')
  await page.getByText('복사 추가', { exact: true }).click()
  await page.getByText('운송 명령 일괄 편집', { exact: true }).click()
  await page.getByText('명령 전체 선택', { exact: true }).click()
  await page.getByTestId('command-bulk-value').locator('input').fill('운행 일괄')
  await page.getByText('선택 명령에 반영', { exact: true }).click()
  await capture('commands')
  assert.equal((await save('repeat')).match(/운행 일괄/g)?.length, 2)
  for (const [id, file, kind] of [
    ['BT_scmd_item_setting', 'scmd_item.dat', 'scmd'],
    ['BT_schedule_list_setting', 'scmd_group.dat', 'schedule'],
  ]) {
    await open('Data', id)
    if (process.argv[2]) {
      await page.locator('input[accept=".dat"]').setInputFiles(path.join(process.argv[2], file))
      if (kind === 'scmd') await page.getByTestId('field-4').waitFor()
      else await page.getByText('명령 추가', { exact: true }).waitFor()
    } else if (kind === 'scmd') {
      await page.getByTestId('command-add').click()
      await page.getByTestId('field-4').locator('input').fill('21')
    } else {
      await page.getByText('그룹 추가', { exact: true }).click()
      await page.getByText('명령 추가', { exact: true }).click()
    }
    if (kind === 'schedule') {
      await page.getByText('스케줄 복사 및 일괄 관리', { exact: true }).click()
      await page.getByText('미등록 포트 검사', { exact: true }).click()
      await page.getByText('미등록 포트 0건', { exact: true }).waitFor()
      await page.getByText('No Send Goal 검사', { exact: true }).click()
      await page.getByText('Real ID 자동 설정', { exact: true }).click()
      await page.getByText('노드 연결 0건 · 미지정 0건', { exact: true }).waitFor()
      await capture('schedule')
    }
    assert.match(await save(kind), /^1\t/)
  }
  await assert.rejects(readMapData(directory, 'sample.jmapx', 'ods', '../other'))
  for (const [kind, file] of [
    ['carrier', 'contour_carrier.bem'],
    ['contour', 'contour_vhl_and_lu.bem'],
    ['ods', 'ods_field_area.bem'],
  ]) {
    await open('Vehicle', 'BT_' + kind + '_setting')
    const area = '-400\t-500\t400\t-500\t400\t500\t-400\t500\t\r\n'
    const data =
      kind === 'ods'
        ? '1\t\r\nODS\t1\t\r\nF1\t1\t\r\n' + area
        : kind === 'carrier'
          ? 'C1\tBOX\t\r\n' + area.repeat(4)
          : 'V1\t1300\t\r\n' + area.repeat(4) + 'L1\tLift\t0\t0\t0\tC1\t0\t0\t0\t\r\n'
    await page
      .locator('input[accept=".bem"]')
      .setInputFiles(
        process.argv[2]
          ? path.join(process.argv[2], kind === 'ods' ? '../../../GS/AGV/DATA' : '', file)
          : { name: file, mimeType: 'text/plain', buffer: Buffer.from(data) },
      )
    await page.locator('svg[aria-label="외곽선 미리보기"] polygon').waitFor()
    await capture(kind)
    assert.equal(await save(kind), data)
  }
  const sample = '-400\t-500\t400\t-500\t400\t500\t-400\t500\t\r\n'
  const carrier = {
    name: 'contour_carrier.bem',
    mimeType: 'text/plain',
    buffer: Buffer.from('C1\tBOX\t\r\n' + sample.repeat(4)),
  }
  const vehicle = {
    name: 'contour_vhl_and_lu.bem',
    mimeType: 'text/plain',
    buffer: Buffer.from(
      'V1\t1300\t\r\n' + sample.repeat(4) + 'L1\tLift\t0\t0\t0\tC1\t0\t0\t0\t\r\n',
    ),
  }
  const originalLog = process.argv[3] ? await readFile(process.argv[3], 'utf8') : ''
  await open('Vehicle', 'BT_carrier_setting')
  await page.locator('input[accept=".bem"]').setInputFiles(carrier)
  const coords = page.getByLabel('외곽선 좌표', { exact: true }).first()
  await page.getByText('외곽선 분할', { exact: true }).click()
  const split = (await coords.inputValue()).replaceAll('\t', ',').replaceAll('\n', ';')
  assert.equal(
    split,
    '-400,-500;0,-500;400,-500;400,-167;400,166;400,499;0,500;-400,500;-400,167;-400,-166',
  )
  if (originalLog) assert.ok(originalLog.includes('Div ' + split))
  await coords.fill('-400 -500\n400 -500\n400 500\n-400 500')
  await page.getByText('OBS 생성', { exact: true }).click()
  const obs = (await coords.inputValue()).replaceAll('\t', ',').replaceAll('\n', ';')
  assert.equal(obs, '-600,-700;600,-700;600,700;-600,700')
  if (originalLog) assert.ok(originalLog.includes('OBS ' + obs))
  await page.getByText('외곽점 편집', { exact: true }).click()
  await page.getByText('점 아래로', { exact: true }).click()
  assert.match(await coords.inputValue(), /^600\t-700/)
  await page.getByLabel('팝업 닫기', { exact: true }).last().click()
  await open('Vehicle', 'BT_contour_setting')
  await page.locator('input[accept=".bem"]').first().setInputFiles(vehicle)
  await page.locator('input[accept=".bem"]').nth(1).setInputFiles(carrier)
  await page.getByText('Carrier 참조 열기 (1)', { exact: true }).waitFor()
  await page.getByText('장축 계산', { exact: true }).click()
  assert.equal(await page.getByLabel('장축', { exact: true }).inputValue(), '640')
  if (originalLog) assert.ok(originalLog.includes('Axis 640'))
  await page.getByLabel('팝업 닫기', { exact: true }).last().click()
  console.log('Contour division, OBS, reorder and long axis OK')
  const { patchIni, readIni } = require('../dist-electron/map-ini.cjs')
  const original = '[Other]\r\nName=보존\r\n[draw]\r\ndiagonal_left_width=2 ; keep\r\n'
  for (const encoding of ['utf8', 'utf16le']) {
    const raw = Buffer.from('\uFEFF' + original, encoding)
    assert.equal(
      patchIni(raw, 'draw', '[DRAW]\r\ndiagonal_left_width=4').toString(encoding),
      '\uFEFF' + original.replace('width=2', 'width=4'),
    )
    assert.doesNotMatch(readIni(raw, 'draw'), /Other/)
    assert.throws(() => patchIni(raw, 'draw', '[Other]\nName=1'))
  }
  for (const [tab, id, field, value] of [
    ['Vehicle', 'BT_agv_type', 'agv_type_01.width', '1654'],
    ['GRID', 'BT_setting_grid', 'grid.len_col', '1290'],
    ['Drawing', 'BT_setting_draw', 'draw.diagonal_left_width', '4'],
  ]) {
    await open(tab, id)
    await capture(id.replace('BT_setting_', ''))
    await page
      .getByTestId('ini-' + field)
      .locator('input')
      .fill(value)
    const output = tab === 'Drawing' ? null : page.waitForEvent('download')
    await page.getByTestId('project-settings-apply').click()
    if (output)
      assert.ok((await readFile(await (await output).path(), 'utf8')).includes('=' + value))
    await page.getByTestId('project-settings-apply').waitFor({ state: 'hidden' })
  }
  assert.deepEqual(
    await page.evaluate(async () => {
      const { useEditor } = await import('/src/features/map-editor/model/editor.ts')
      const e = useEditor()
      return [
        e.vehicleIni.includes('width=1654'),
        e.gridOptions.spacingX,
        e.theme.strokes.get(4)?.width,
      ]
    }),
    [true, 1290, 40],
  )
  await open('Expert / Developer', 'BT_apply_db_data')
  for (const [name, body] of [
    ['NODE', 'NODE ID\tNO SEND GOAL\n10\tY'],
    ['PATH', 'NODE ID\tCONN NODE ID\tPATH WEIGHT\n10\t20\t35'],
    ['PORT', 'PORT ID\tPORT FLOOR\tUCS IDX\tPORT ORIENTATION\nP1\t2\t3\t90'],
  ]) {
    await page
      .getByTestId('db-file')
      .setInputFiles({ name: name + '.tsv', mimeType: 'text/plain', buffer: Buffer.from(body) })
    await page.getByText('SD_O_' + name + ' (1)', { exact: true }).waitFor()
  }
  await page.getByTestId('db-apply').click()
  await page.getByTestId('db-apply').waitFor({ state: 'hidden' })
  const result = await page.evaluate(async () => {
    const { useEditor } = await import('/src/features/map-editor/model/editor.ts')
    const e = useEditor()
    const snapshot = () => {
      const { nodes, edges, ports } = e.document
      return [
        nodes[0].noSendGoal,
        edges[0].controls?.forward?.pathWeight,
        edges[0].controls?.backward?.pathWeight,
        ports[0].floor,
        ports[0].settings?.ucs_setting_idx,
        ports[0].settings?.orientation,
      ]
    }
    const applied = snapshot()
    e.undo()
    const before = snapshot()
    e.redo()
    return { applied, before, after: snapshot() }
  })
  assert.deepEqual(result.applied, [true, 35, result.before[2], 2, 3, 90])
  assert.notDeepEqual(result.applied, result.before)
  assert.deepEqual(result.applied, result.after)
  // 테스트가 운영체제 클립보드를 변경하지 않도록 브라우저 경계 격리
  await page.evaluate(async () => {
    const { useEditor } = await import('/src/features/map-editor/model/editor.ts')
    useEditor().selectedIds = [1, 2]
    let clipboard = ''
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        writeText: async (value) => {
          clipboard = value
        },
        readText: async () => clipboard,
      },
    })
  })
  await page.getByTestId('mgs-quick').getByTestId('more-tools').click()
  await page.getByTestId('open-map-copy').click()
  await page.getByTestId('map-copy').focus()
  await page.keyboard.press('Control+c')
  await page.waitForFunction(async () => {
    const { useEditor } = await import('/src/features/map-editor/model/editor.ts')
    return !useEditor().selectedIds.length
  })
  await page.evaluate(async () => {
    const { useEditor } = await import('/src/features/map-editor/model/editor.ts')
    useEditor().selectedIds = [1, 2]
  })
  await page.getByTestId('map-copy').click()
  await page.getByTestId('map-copy-x').locator('input').fill('2000')
  await page.getByTestId('map-copy-prefix').locator('input').fill('T_')
  await page.getByTestId('map-paste').click()
  await page.getByTestId('map-paste').waitFor({ state: 'hidden' })
  assert.deepEqual(
    await page.evaluate(async () => {
      const { useEditor } = await import('/src/features/map-editor/model/editor.ts')
      const editor = useEditor()
      const { nodes, edges, ports } = editor.document
      const added = [
        nodes[2].x,
        nodes[3].x,
        edges[1].from,
        edges[1].to,
        ports[1].id,
        ports[1].nodeId,
      ]
      editor.undo()
      return [
        ...added,
        editor.document.nodes.length,
        editor.document.edges.length,
        editor.document.ports.length,
      ]
    }),
    [2000, 3000, 4, 3, 'T_P1', 4, 2, 1, 1],
  )
  await page.getByTestId('mgs-quick').getByTestId('more-tools').click()
  await page.getByTestId('open-map-copy').click()
  await page.getByTestId('map-clipboard').click()
  await page.getByTestId('map-copy-x').locator('input').fill('4000')
  await page.getByTestId('map-copy-prefix').locator('input').fill('K_')
  await page.getByTestId('map-clipboard').focus()
  await page.keyboard.press('Control+v')
  await page.getByTestId('map-paste').waitFor({ state: 'hidden' })
  assert.deepEqual(
    await page.evaluate(async () => {
      const { useEditor } = await import('/src/features/map-editor/model/editor.ts')
      const editor = useEditor()
      const pasted = [editor.document.nodes[2].x, editor.document.ports[1].id]
      editor.undo()
      return pasted
    }),
    [4000, 'K_P1'],
  )
  console.log('Map Copy shortcuts and undo OK')
  await page.evaluate(async () => {
    const { useEditor } = await import('/src/features/map-editor/model/editor.ts')
    useEditor().selectedIds = [1, 2]
  })
  await open('Expert / Developer', 'BT_make_dpp_test')
  await page
    .getByTestId('dpp-result')
    .getByText(/회피 후보 없음/)
    .waitFor()
  await page.getByLabel('팝업 닫기', { exact: true }).last().click()
  await open('Expert / Developer', 'BT_show_except_po_node')
  const review = page.getByTestId('mgs-block-review')
  const selection = await page.evaluate(async () => {
    const { useEditor } = await import('/src/features/map-editor/model/editor.ts')
    return useEditor().selectedIds
  })
  await review.getByText(/선점 제외 표시 0개/).waitFor()
  await review.getByRole('button', { name: 'AES 기준 재계산' }).click()
  await review.getByText(/선점 제외 표시 1개/).waitFor()
  await review.getByRole('button', { name: 'Draw', exact: true }).click()
  await review.waitFor({ state: 'hidden' })
  assert.deepEqual(
    await page.evaluate(async () => {
      const { useEditor } = await import('/src/features/map-editor/model/editor.ts')
      const editor = useEditor()
      return [editor.exceptionNodes, editor.selectedIds]
    }),
    [[2], selection],
  )
  await page.evaluate(async () => {
    const { useEditor } = await import('/src/features/map-editor/model/editor.ts')
    const editor = useEditor()
    editor.openPathPlan()
    editor.pathPlanTargets = [1, 2]
  })
  const box = page.getByTestId('use-block-pp').locator('input')
  assert.ok(await box.isChecked())
  await page.waitForFunction(async () => {
    const { useEditor } = await import('/src/features/map-editor/model/editor.ts')
    return useEditor().pathPlanPreview.join(',') === '1,2'
  })
  await page
    .getByTestId('path-plan-test')
    .getByRole('button', { name: 'Close', exact: true })
    .click()
  // 원본 기준 좌표와 실제 위치 오류를 같은 트랜잭션으로 복구하고 이력 검증
  await page.evaluate(async () => {
    const { useEditor } = await import('/src/features/map-editor/model/editor.ts')
    const { serializeLegacy } = await import('/src/entities/map/model/legacyWriter.ts')
    const editor = useEditor()
    const lines = serializeLegacy(editor.document, editor.legacySource).content.split(/\r?\n/)
    const counts = lines[1].split('\t').map(Number)
    const index = 2 + counts[0] + counts[3]
    const port = lines[index].split('\t')
    port[2] = port[9] = '1234'
    lines[index] = port.join('\t')
    editor.load(lines.join('\r\n'), 'bad-anchor.jmapx')
  })
  await open('Data', 'BT_illegal_port')
  await page.getByTestId('match-port').click()
  await page.getByTestId('match-port').waitFor({ state: 'hidden' })
  const anchors = await page.evaluate(async () => {
    const { useEditor } = await import('/src/features/map-editor/model/editor.ts')
    const { serializeLegacy } = await import('/src/entities/map/model/legacyWriter.ts')
    const editor = useEditor()
    const read = () => {
      const lines = serializeLegacy(editor.document, editor.legacySource).content.split(/\r?\n/)
      const counts = lines[1].split('\t').map(Number)
      const row = lines[2 + counts[0] + counts[3]].split('\t')
      return [1, 2, 9, 10, 13, 14, 154].map((i) => Number(row[i]))
    }
    const repaired = read()
    editor.undo()
    const before = read()
    editor.redo()
    return { before, repaired, after: read() }
  })
  console.log('Port match', anchors)
  assert.deepEqual(anchors.repaired, [2, 1000, 1000, 500, 0, 500, 102])
  assert.deepEqual(anchors.before, [2, 1234, 1234, 500, 0, 500, 102])
  assert.deepEqual(anchors.after, anchors.repaired)
  await page.getByTestId('map-operations').getByLabel('팝업 닫기', { exact: true }).click()
  await open('Expert / Developer', 'BT_verify_aes_data_quick')
  await page.getByRole('button', { name: '충돌 참조 계산' }).click()
  await page.locator('svg[aria-label="차량 및 선택 경로 검사 외곽선"] polygon').first().waitFor()
  const originalAes = await page.evaluate(async () => {
    const { useEditor } = await import('/src/features/map-editor/model/editor.ts')
    const { makeAesData, readAesVehicle } = await import('/src/features/map-editor/model/aes.ts')
    const editor = useEditor()
    return makeAesData(editor.document, readAesVehicle(editor.vehicleIni), editor.legacySource)
      .content
  })
  /** 인접 경로 선택과 수동 변경 검토본의 별도 내보내기 확인 */
  const editAes = async (id) => {
    await page.getByTestId(id).locator('input').click()
    await page.getByRole('option', { name: '2', exact: true }).last().click()
    await page.getByTestId('aes-change').click()
    await page.getByTestId('apply-map-operation').click()
    const output = page.waitForEvent('download')
    await page.getByRole('button', { name: '파일 저장', exact: true }).last().click()
    return readFile(await (await output).path(), 'utf8')
  }
  const modified = await editAes('aes-current')
  assert.notEqual(modified, originalAes)
  assert.equal(await editAes('aes-near'), originalAes)
  console.log('AES remove, add and export OK')
  // 외부에 격리한 기존 MGS 실행 결과가 있는 경우 같은 지도에서 경로와 저장 파일 전체 대조
  if (process.argv[2] && process.argv[3]) {
    const data = process.argv[2]
    const content = await readFile(path.join(data, '../MAP/fork.jmapx'), 'utf8')
    const trace = await readFile(process.argv[3], 'utf8')
    const routes = Array.from(trace.matchAll(/^PP (\d+) (\d+) ([\d,]*)/gm), ([, a, b, path]) => ({
      start: Number(a),
      goal: Number(b),
      path,
    }))
    const { makeTraffic } = require('../dist-electron/map-traffic.js')
    const { fmd, blk, pof } = makeTraffic(content)
    const actual = await page.evaluate(
      async ({ content, routes, fmd }) => {
        const { previewLegacy } = await import('/src/entities/map/model/legacy.ts')
        const { blockPlanner, buildFeatureMap } =
          await import('/src/features/map-editor/model/blockPath.ts')
        const { makeAesData, DEFAULT_AES_VEHICLE } =
          await import('/src/features/map-editor/model/aes.ts')
        const { makeAroundData } = await import('/src/features/map-editor/model/around.ts')
        const map = previewLegacy(content, 'fork.jmapx')
        const source = { baseline: map, content }
        const planners = [fmd, buildFeatureMap(map, source)].map((data) => blockPlanner(map, data))
        return {
          count: map.nodes.length,
          paths: planners.map((plan) =>
            routes.map(({ start, goal }) => plan(start, goal, []).nodes.join(',')),
          ),
          aes: makeAesData(map, DEFAULT_AES_VEHICLE, source).content,
          around: makeAroundData(map, 2000).content,
        }
      },
      { content, routes, fmd },
    )
    assert.equal(
      new Set(routes.map((r) => r.start + ',' + r.goal)).size,
      actual.count * (actual.count - 1),
    )
    for (const paths of actual.paths)
      assert.deepEqual(
        paths,
        routes.map((r) => r.path),
      )
    console.log('Block PP', routes.length, 'routes OK (saved and rebuilt)')
    for (const [name, output] of Object.entries({
      'fork.fmd': fmd,
      'fork.blk': blk,
      'TRAFFIC/fork.pof': pof,
      'TRAFFIC/fork.aesx': actual.aes,
      'fork_path_around.bem': actual.around,
    })) {
      assert.deepEqual(Buffer.from(output), await readFile(path.join(data, name)))
      console.log(name, Buffer.byteLength(output), 'bytes OK')
    }
  }
  assert.deepEqual(errors, [])
  console.log('map data parity OK', result)
} finally {
  await browser?.close()
  await server.close()
  await rm(temp, { recursive: true, force: true })
}
