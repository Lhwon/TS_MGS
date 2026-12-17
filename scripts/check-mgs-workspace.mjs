/**
 * 파일명: check-mgs-workspace.mjs
 * 설명: 기존 MGS 작업 영역의 구성과 작은 화면 배치 및 지도 도구 이관 검증
 * 작성자: 이희원
 * 작성일자: 2026-11-23
 */
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { createServer } from 'vite'

const require = createRequire(import.meta.url)
const { chromium } = require('./playwright.cjs')
const { readProjectBayFilter, saveProjectBayFilter } = require('../dist-electron/map-files.cjs')
const root = path.resolve(import.meta.dirname, '..')
const temp = await mkdtemp(path.join(tmpdir(), 'mgs-workspace-'))
const server = await createServer({
  root,
  cacheDir: path.join(temp, 'vite'),
  server: { host: '127.0.0.1', port: 0, watch: null, hmr: false },
  plugins: [
    {
      name: 'mgs-workspace-projection',
      enforce: 'pre',
      transform: (source, id) =>
        id.replaceAll('\\', '/').endsWith('/map-canvas/lib/MapScene.ts')
          ? source.replace(
              '  return {\n    capture,',
              String.raw`
  ;(window as any).__mgsGridVisible = () => grid.visible
  ;(window as any).__mgsProject = (x: number, y: number) => {
    camera.updateMatrixWorld()
    const point = new THREE.Vector3(x, y, 0).project(camera)
    const rect = renderer.domElement.getBoundingClientRect()
    return { x: rect.left + (1 + point.x) * rect.width / 2, y: rect.top + (1 - point.y) * rect.height / 2 }
  }
  ;(window as any).__mgsPlanContour = () => pathBodies?.geometry.getAttribute('position').count
  ;(window as any).__mgsPlanVehicles = () => {
    if (!pathVehicles.visible || pathVehicles.parent !== scene) return []
    if (!pathBodies || pathBodies.parent !== scene || pathBodies.count * verticesPerVehicle !== pathVehicles.geometry.drawRange.count)
      throw Error('차량 본체와 외곽선 재생 단계 불일치')
    const positions = pathVehicles.geometry.getAttribute('position')
    const frames = []
    for (let i = 0; i < pathVehicles.geometry.drawRange.count; i += verticesPerVehicle) {
      const x = positions.getX(i + 8)
      const y = positions.getY(i + 8)
      const angle = Math.atan2(positions.getY(i + 9) - y, positions.getX(i + 9) - x)
      frames.push([x + pathVehicles.position.x, y + pathVehicles.position.y, Math.round(angle * 180 / Math.PI)])
    }
    return frames
  }
  ;(window as any).__mgsNodePreview = () => {
    if (!nodePlacementPoint.visible) return null
    const { x, y } = nodePlacementPoint.position
    return { x, y, guideCount: nodePlacementGuides.geometry.drawRange.count / 2 }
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
  const mapDir = path.join(temp, 'RCS', 'MAP')
  const setting = path.join(temp, 'RCS', 'SETTING')
  await mkdir(mapDir, { recursive: true })
  await mkdir(setting)
  const ini = path.join(setting, 'SYSTEM.INI')
  const original =
    '[Common]\r\nname=테스트\r\n\r\n[Bay]\r\n; keep\r\nbay_to_use=8;3;\r\n\r\n[Other]\r\nvalue=1\r\n'
  for (const encoding of ['utf8', 'utf16le']) {
    const bom = encoding === 'utf16le' ? '\uFEFF' : ''
    await writeFile(ini, bom + original, encoding)
    assert.deepEqual(await readProjectBayFilter(mapDir), [3, 8])
    await saveProjectBayFilter(mapDir, [7, 3, 7])
    assert.equal(await readFile(ini, encoding), bom + original.replace('8;3;', '3;7;'))
  }

  await server.listen()
  browser = await chromium.launch({
    headless: true,
    channel: 'msedge',
    args: ['--enable-unsafe-swiftshader'],
  })
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.goto(server.resolvedUrls.local[0], { waitUntil: 'networkidle' })
  await page.getByTestId('mgs-workspace').waitFor()

  // 시스템 설정 취소와 적용 및 재시작 시 언어와 테마 복원 검증
  const gear = page.getByTestId('open-system-settings')
  const system = page.getByTestId('system-settings')
  const gridButton = page.getByTestId('map-grid-toggle')
  await gear.click()
  await system.waitFor({ timeout: 4000 })
  assert.equal(await page.locator('.studio-menu:visible').count(), 0)
  await system.getByTestId('language-en').click()
  await system.getByTestId('theme-dark').click()
  await page.getByTestId('system-settings-cancel').click()
  await system.waitFor({ state: 'hidden' })
  assert.equal(await page.locator('html').getAttribute('lang'), 'ko')
  assert.equal(await page.locator('html').getAttribute('data-theme'), 'light')
  await gear.click()
  await system.getByTestId('language-en').click()
  await system.getByTestId('theme-dark').click()
  await page.getByTestId('system-settings-apply').click()
  await system.waitFor({ state: 'hidden' })
  assert.equal(await gridButton.getAttribute('aria-label'), 'Show grid')
  await page.reload({ waitUntil: 'networkidle' })
  await gear.waitFor()
  assert.equal(await gear.getAttribute('aria-label'), 'System settings')
  assert.equal(await page.locator('html').getAttribute('data-theme'), 'dark')
  assert.equal(await page.locator('html').getAttribute('lang'), 'en')
  await gear.click()
  await system.getByTestId('language-ko').click()
  await system.getByTestId('theme-light').click()
  await page.getByTestId('system-settings-apply').click()
  await system.waitFor({ state: 'hidden' })
  assert.equal(await gridButton.getAttribute('aria-label'), '격자 표시')

  // 빠른 격자 전환과 GRID 리본이 동일한 지도 렌더링 상태를 공유하는지 검증
  await gridButton.click()
  await page.waitForFunction(() => !window.__mgsGridVisible(), null, { timeout: 4000 })
  assert.equal(await gridButton.getAttribute('aria-pressed'), 'false')
  assert.equal(await page.locator('.studio-menu:visible').count(), 0)
  await page.locator('[data-ribbon-tab="GRID"]').click()
  const gridRibbon = page.getByTestId('mgs-quick').locator('[data-tool="TBT_show_grid"]')
  assert.equal(await gridRibbon.getAttribute('aria-pressed'), 'false')
  await gridRibbon.click()
  await page.waitForFunction(() => window.__mgsGridVisible(), null, { timeout: 4000 })
  assert.equal(await gridButton.getAttribute('aria-pressed'), 'true')
  await page.locator('[data-ribbon-tab="Drawing"]').click()
  console.log('System preferences, cancel, reload, grid and ribbon synchronization OK')

  await page.evaluate(async () => {
    const { useEditor } = await import('/src/features/map-editor/index.ts')
    const { emptyDocument, serializeLegacy, previewLegacy } =
      await import('/src/entities/map/index.ts')
    const editor = useEditor()
    const map = emptyDocument()
    map.nodes = [
      { id: 1, x: -1200, y: -400, name: 'N1', realId: 10 },
      { id: 2, x: 1200, y: -400, name: 'N2', realId: 20 },
      { id: 3, x: 1200, y: 1200, name: 'N3', realId: 30 },
    ]
    map.edges = [
      { id: 'edge-a', from: 1, to: 2, direction: 0, bays: [1] },
      { id: 'edge-b', from: 2, to: 3, direction: 0, bays: [2] },
    ]
    map.ports = [
      {
        id: 'P1',
        name: 'Load',
        nodeId: 2,
        x: 1200,
        y: 100,
        width: 500,
        height: 400,
        bays: [2],
        settings: { b_load_port: 1, b_isolation_port: 1, b_low_height_port: 1 },
      },
    ]
    const legacy = serializeLegacy(map).content
    if (previewLegacy(legacy, 'fixture.jmapx').ports[0].settings.b_low_height_port !== 1)
      throw new Error('포트 후행 유형 설정 저장 복원 실패')
    editor.load(JSON.stringify(map), 'workspace-fixture.json')
    window.__mgsEditor = editor
  })
  const workspace = page.getByTestId('mgs-workspace')
  const quick = page.getByTestId('mgs-quick')
  // 작업 패널 전환에 따른 캔버스와 편집 도구의 상대 위치 검증
  /** 화면의 지도 영역 측정 */
  const mapBounds = () => workspace.locator('.mgs-map').boundingBox()
  // 선택이 없는 초기 화면에서 수동 속성 패널 표시 후 크기 비교
  await page.getByTestId('toggle-right').click()
  const initial = await mapBounds()
  for (const id of ['toggle-left', 'toggle-right', 'tray-Output']) {
    await page.getByTestId(id).click()
    const resized = await mapBounds()
    const dock = await quick.boundingBox()
    assert.ok(
      id === 'tray-Output' ? resized.height < initial.height : resized.width > initial.width,
    )
    assert.ok(dock.x >= 0 && dock.x + dock.width <= 1440 && dock.y + dock.height <= resized.y)
    await page.getByTestId(id).click()
  }
  // 셸 변경이 문서와 선택 및 캔버스 호스트를 교체하지 않는지 검증
  /** 화면 상태 반영 대기 */
  const settle = () =>
    page.evaluate(
      () =>
        new Promise((resolve) => {
          requestAnimationFrame(() => requestAnimationFrame(resolve))
        }),
    )
  /** 검증 시점의 작업 상태 기록 */
  const snapshot = () =>
    page.evaluate(() => {
      const e = window.__mgsEditor
      return JSON.stringify([
        e.document,
        e.mapRevision,
        e.dirty,
        e.canUndo,
        e.canRedo,
        e.selectedNodeIds,
      ])
    })
  const screen = await snapshot()
  const canvasHandle = await workspace.locator('.map-viewport canvas').first().elementHandle()
  assert.equal(await page.getByTestId('project-picker').count(), 0)
  assert.equal(await page.locator('.studio-dock').count(), 0)
  assert.equal(await page.locator('.studio-header').count(), 1)

  // 직접 도구와 더보기 도구의 전체 접근 경로 및 활성 상태 대조
  const mapCommands = await page.evaluate(async () =>
    (await import('/src/features/map-editor/config/ribbon.ts')).MGS_RIBBON.map((tab) => ({
      name: tab.name,
      ids: tab.groups.flatMap((g) => g.buttons.map((b) => b.id)),
    })),
  )
  // 미등록 원본 기능과 일시적으로 비활성화된 명령을 구분해 이전 점검과 대조
  const commands = await page.evaluate(async () => {
    const { getAppCommandContracts } = await import('/src/shared/lib/input/commands.ts')
    return getAppCommandContracts().map((command) => command.id)
  })
  const declared = mapCommands.flatMap((tab) => tab.ids)
  const missing = declared.filter((id) => !commands.includes('map.ribbon.' + id))
  console.log('2D ribbon', JSON.stringify({ declared: declared.length, missing }))
  assert.deepEqual(missing, [], '리본에 정의된 명령은 공통 실행 모듈에 모두 등록해야 합니다.')
  /** 작업 탭 전환 */
  const switchTab = async (name) => {
    await page.locator('[data-ribbon-tab="' + name + '"]').click()
    await settle()
  }
  const overflow = page.getByTestId('ribbon-overflow')
  const extras = page.getByLabel('리본 더보기', { exact: true }).and(page.locator('.v-list'))
  for (const tab of mapCommands) {
    await switchTab(tab.name)
    const items = await quick
      .locator('[data-tool]')
      .evaluateAll((rows) => rows.map((r) => r.dataset.tool))
    if (await overflow.isVisible()) {
      await overflow.click()
      await extras.waitFor()
      items.push(
        ...(await extras
          .locator('[data-tool]')
          .evaluateAll((rows) => rows.map((r) => r.dataset.tool))),
      )
      await page.keyboard.press('Escape')
      await extras.waitFor({ state: 'hidden' })
    }
    assert.deepEqual(
      items.filter((id) => tab.ids.includes(id)).sort(),
      [...tab.ids].sort(),
      tab.name,
    )
  }
  await switchTab('View')
  // 화면 폭에 따라 표시 항목이 같은 그룹 안에서만 이동하는지 확인
  const viewGroups = await page.evaluate(async () => {
    const { MGS_RIBBON } = await import('/src/features/map-editor/config/ribbon.ts')
    return MGS_RIBBON.find((tab) => tab.name === 'View').groups.map((group) => ({
      name: group.name,
      ids: group.selector ? [group.selector] : group.buttons.map((button) => button.id),
    }))
  })

  /** 그룹별 명령과 표시 제목을 실제 화면에서 조회 */
  const readGroups = (container) =>
    container.locator('[role="group"]').evaluateAll((groups) =>
      groups.map((group) => ({
        name: group.getAttribute('aria-label'),
        heading: group.querySelector('.display-heading, strong')?.textContent.trim(),
        ids: Array.from(group.querySelectorAll('[data-tool]'), (element) => element.dataset.tool),
      })),
    )

  for (const width of [1920, 740, 1440]) {
    await page.setViewportSize({ width, height: 900 })
    await settle()
    const direct = await readGroups(quick)
    assert.ok(
      await quick.evaluate(
        (el) =>
          el.scrollWidth <= el.clientWidth &&
          Array.from(el.querySelectorAll('button[data-tool]')).every(
            (item) =>
              item.scrollWidth <= item.clientWidth + 1 &&
              item.scrollHeight <= item.clientHeight + 1,
          ),
      ),
      'View 리본 명령 잘림 방지',
    )
    const more = await overflow.isVisible()
    if (width === 1920) {
      assert.equal(more, false)
      assert.deepEqual(
        direct.map((group) => group.name),
        viewGroups.map((group) => group.name),
      )
    }
    if (more) {
      await overflow.click()
      await extras.waitFor()
    }
    const displayed = more ? direct.concat(await readGroups(extras)) : direct
    assert.equal(displayed.length, viewGroups.length)
    for (const group of viewGroups) {
      assert.deepEqual(
        displayed.find((item) => item.name === group.name),
        { ...group, heading: group.name },
      )
    }
    if (width !== 1440) {
      const selector = (width === 1920 ? quick : extras).locator('[data-tool="portType"]')
      if (width === 740) assert.match(await selector.innerText(), /LowHeight Port/)
      await selector.locator('.v-field').click()
      await page
        .getByRole('option', { name: width === 1920 ? 'LowHeight Port' : '강조 없음', exact: true })
        .click()
      await settle()
      assert.equal(
        await page.evaluate(() => window.__mgsEditor.portDisplayType),
        width === 1920 ? 'LowHeight Port' : '',
      )
    }
    if (more && (await extras.isVisible())) {
      await page.keyboard.press('Escape')
      await extras.waitFor({ state: 'hidden' })
    }
    console.log('View groups', width, direct.length, displayed.length)
  }

  /** 레이어 표시 변경 재현 */
  const changeLayer = async () => {
    await overflow.click()
    await extras.waitFor()
    // 뷰포트 단위를 픽셀로 잘못 제한해 목록이 한 줄만 보이는 문제 검증
    assert.ok(await extras.evaluate((list) => list.clientHeight > 160))
    const layer = extras.locator('[data-tool="TBT_show_lu_height"]')
    const active = await layer.evaluate((el) => el.classList.contains('v-list-item--active'))
    await layer.click()
    await extras.waitFor({ state: 'hidden' })
    return active
  }
  const originalLayer = await changeLayer()
  assert.notEqual(await changeLayer(), originalLayer)
  await switchTab('Drawing')
  await page.evaluate(() => {
    window.__mgsEditor.readOnly = true
  })
  for (const id of ['tool-add', 'tool-connect']) assert.ok(await page.getByTestId(id).isDisabled())
  assert.ok(await page.getByTestId('tool-pan').isEnabled())
  await page.evaluate(() => {
    window.__mgsEditor.readOnly = false
  })

  // 분할선 및 하단 패널 조작 이후 실제 노드 투영 위치에서 선택 검증
  for (const label of ['탐색기 너비', '속성 너비']) {
    const divider = page.getByRole('separator', { name: label, exact: true })
    const width = await divider.getAttribute('aria-valuenow')
    await divider.press('ArrowRight')
    assert.notEqual(await divider.getAttribute('aria-valuenow'), width)
  }
  await page.getByTestId('tray-Output').click()
  const bottom = page.getByRole('separator', { name: '하단 패널 높이' })
  await bottom.press('ArrowUp')
  assert.equal(await bottom.getAttribute('aria-valuenow'), '170')
  await page.getByRole('button', { name: '패널 최대화' }).click()
  assert.ok(Number(await bottom.getAttribute('aria-valuenow')) > 170)
  await page.getByRole('button', { name: '패널 복원' }).click()
  await settle()
  await page.getByTestId('fit-map').click()
  await settle()
  const projected = await page.evaluate(() => window.__mgsProject(-1200, -400))
  await page.mouse.click(projected.x, projected.y)
  assert.equal(await page.evaluate(() => window.__mgsEditor.selectedId), 1)
  await page.getByTestId('open-ai').click()
  await page.getByTestId('ai-prompt').fill('도면 확인')
  await page.getByTestId('toggle-right').click()
  assert.ok(await page.getByTestId('node-x').isVisible())
  await page.getByTestId('open-ai').click()
  assert.equal(await page.getByTestId('ai-prompt').inputValue(), '도면 확인')
  await page.getByTestId('open-ai').click()
  await settle()
  const normal = await mapBounds()
  await page.getByTestId('maximize-canvas').click()
  await settle()
  const large = await mapBounds()
  assert.ok(large.width > normal.width && large.height > normal.height)
  await page.getByTestId('maximize-canvas').click()
  await settle()
  assert.deepEqual(await mapBounds(), normal)
  assert.ok(
    await canvasHandle.evaluate((el) => el === document.querySelector('.map-viewport canvas')),
  )
  await page.evaluate(() => window.__mgsEditor.clearSelection())
  await page.getByTestId('tray-Output').click()
  await page.getByTestId('ribbon-collapse').click()
  assert.ok(await quick.isHidden())
  await page.getByTestId('ribbon-collapse').click()
  await settle()
  assert.equal(await snapshot(), screen)
  console.log(
    'Ribbon access, overflow execution, splitters, projected pointer, AI draft and canvas identity OK',
  )

  // 화면 이동과 두 지점 측정이 원본 지도에 미치는 영향 검증
  const documentBefore = await page.evaluate(() => JSON.stringify(window.__mgsEditor.document))
  await page.getByTestId('tool-pan').click()
  /** 원점의 화면 좌표 계산 */
  const projectOrigin = () => page.evaluate(() => window.__mgsProject(0, 0))
  const origin = await projectOrigin()
  await page.mouse.move(initial.x + 190, initial.y + 190)
  await page.mouse.down()
  await page.mouse.move(initial.x + 220, initial.y + 220, { steps: 5 })
  await page.mouse.up()
  assert.notDeepEqual(await projectOrigin(), origin)
  await quick.getByRole('button', { name: /거리 측정/ }).click()
  await page.mouse.click(initial.x + 180, initial.y + 190)
  await page.mouse.click(initial.x + 260, initial.y + 190)
  assert.match(await page.evaluate(() => window.__mgsEditor.message), /^거리 [0-9.]+ mm$/)
  assert.equal(
    await page.evaluate(() => JSON.stringify(window.__mgsEditor.document)),
    documentBefore,
  )
  await page.getByTestId('tool-select').click()
  const explorer = page.getByTestId('mgs-summary')
  const nodeGroup = explorer.getByRole('button', { name: /^Node\s*3$/ })
  await nodeGroup.click()
  const filter = explorer.getByLabel('Node 필터')
  assert.ok((await filter.boundingBox()).width > 150)
  await filter.fill('N2')
  await explorer.locator('button[title="2 · N2"]').click()
  assert.equal(await page.getByTestId('node-x').locator('input').inputValue(), '1200')
  await page.getByRole('button', { name: '노드 편집', exact: true }).click({ timeout: 3000 })
  const nodeDialog = page.getByRole('dialog', { name: '노드 편집' })
  const nodeState = await snapshot()
  await nodeDialog.getByLabel('Real ID', { exact: true }).fill('10')
  await nodeDialog.getByRole('button', { name: 'Edit', exact: true }).click()
  assert.match(await nodeDialog.getByRole('alert').textContent(), /이미 사용 중/)
  assert.equal(await snapshot(), nodeState)
  await nodeDialog.getByLabel('Real ID', { exact: true }).fill('21')
  await nodeDialog.getByLabel('Safety Dist.', { exact: true }).fill('800')
  await nodeDialog.getByRole('button', { name: 'Barcode', exact: true }).click()
  await nodeDialog.getByRole('button', { name: 'Edit', exact: true }).click()
  await nodeDialog.waitFor({ state: 'hidden' })
  assert.deepEqual(
    await page.evaluate(() => {
      const node = window.__mgsEditor.selectedNode
      return [node.id, node.realId, node.safetyDistance, node.addressType]
    }),
    [2, 21, 800, 1],
  )
  await page.evaluate(() => window.__mgsEditor.undo())
  assert.equal(await page.evaluate(() => window.__mgsEditor.selectedNode.realId), 20)

  await page.getByRole('button', { name: '노드 편집', exact: true }).click()
  await nodeDialog.getByRole('button', { name: 'X Map Click', exact: true }).click()
  const visibleMap = await mapBounds()
  await page.mouse.click(visibleMap.x + 30, visibleMap.y + 150)
  assert.notEqual(await nodeDialog.getByLabel('X', { exact: true }).inputValue(), '1200')
  assert.equal(await nodeDialog.getByLabel('Y', { exact: true }).inputValue(), '-400')
  await nodeDialog.getByRole('button', { name: '취소', exact: true }).click()
  await nodeDialog.waitFor({ state: 'hidden' })
  assert.equal(await page.evaluate(() => window.__mgsEditor.selectedNode.x), 1200)

  // 분기에서 선택한 진출 경로에만 주행 속성을 반영하는 편집 검증
  await page.evaluate(() => {
    const editor = window.__mgsEditor
    editor.commit((map) => {
      map.edges.push({ id: 'edge-reverse', from: 2, to: 1, direction: 0, drivingType: 1 })
    })
  })
  await page.getByRole('button', { name: '노드 편집', exact: true }).click()
  await nodeDialog.getByLabel('Connected Node', { exact: true }).press('Enter')
  await page.getByRole('option', { name: 'N1', exact: true }).click()
  await nodeDialog.getByLabel('Direction Num.', { exact: true }).press('Enter')
  await page.getByRole('option', { name: 'BOTH-WAY', exact: true }).click()
  await nodeDialog.getByLabel('Driving Type', { exact: true }).press('Enter')
  await page.getByRole('option', { name: 'Right Diagonal', exact: true }).click()
  await nodeDialog.getByRole('button', { name: 'Edit', exact: true }).click()
  await nodeDialog.waitFor({ state: 'hidden' })
  assert.deepEqual(
    await page.evaluate(() =>
      window.__mgsEditor.document.edges.map(({ id, direction, drivingType }) => [
        id,
        direction,
        drivingType,
      ]),
    ),
    [
      ['edge-a', 0, undefined],
      ['edge-b', 0, undefined],
      ['edge-reverse', 1, 5],
    ],
  )
  await page.evaluate(() => {
    window.__mgsEditor.undo()
    window.__mgsEditor.undo()
  })
  console.log(
    'Node editor: direct access, Real ID validation, map coordinates and branch settings OK',
  )
  await nodeGroup.click()
  await page.getByTestId('activity-Search').click()
  await explorer.getByLabel('노드 식별자 종류').selectOption('port')
  await explorer.getByLabel('포트 식별자 검색').fill('P1')
  await page.getByTestId('mgs-find-node').click()
  const portName = workspace.getByLabel('포트 이름')
  await portName.fill('Changed')
  assert.equal(await page.evaluate(() => window.__mgsEditor.document.ports[0].name), 'Load')
  await workspace.getByRole('button', { name: '변경 사항 적용' }).click()
  assert.equal(await page.evaluate(() => window.__mgsEditor.document.ports[0].name), 'Changed')
  await page.getByTestId('undo').click()
  assert.equal(await page.evaluate(() => window.__mgsEditor.document.ports[0].name), 'Load')
  await page.getByTestId('fit-map').click()
  const menu = page.getByTestId('app-menu')
  await menu.click()
  const ribbon = page.getByTestId('mgs-ribbon')
  /** 작업 탭 탐색 */
  const tab = (name) => ribbon.getByRole('tab', { name, exact: true })
  await ribbon.waitFor()
  assert.deepEqual(await ribbon.getByRole('tab').allInnerTexts(), [
    'File',
    'View',
    'Drawing',
    'Data',
    'Vehicle',
    'Shape',
    'GRID',
    'Expert / Developer',
  ])
  await page.keyboard.press('Escape')
  await page.locator('.studio-menu').waitFor({ state: 'hidden' })
  assert.equal(
    await quick.getByTestId('port-mode').getAttribute('aria-label'),
    '포트 편집 (E) · MAP 우클릭',
  )
  await quick.getByTestId('more-tools').click()
  const tools = page.locator('.studio-menu:visible')
  await tools.waitFor()
  assert.deepEqual(
    (await tools.locator('button').allInnerTexts()).map((label) => label.trim()).filter(Boolean),
    [
      '그리기 설정',
      'Render VHL',
      'Set Real ID',
      'Verify Node',
      'Verify Path',
      'Verify Port',
      '[P] Path Plan Test',
      'Show Layout',
      'Use Crosshair',
      'Capture',
      'Map Copy',
      '포트 진입 설정',
      'AES 데이터 생성',
    ],
  )
  await page.keyboard.press('Escape')
  await page.locator('.studio-menu').waitFor({ state: 'hidden' })
  await page.getByRole('button', { name: 'Bay Filter' }).click()
  await page.getByTestId('mgs-summary').getByLabel('추가할 Bay').selectOption('2')
  await page.getByTestId('mgs-summary').getByRole('button', { name: 'Add', exact: true }).click()
  await page.getByTestId('mgs-summary').getByRole('button', { name: 'Apply', exact: true }).click()
  assert.deepEqual(
    await page.evaluate(() => window.__mgsEditor.visibleDocument.edges.map((e) => e.id)),
    ['edge-b'],
  )
  await page.getByTestId('mgs-summary').getByRole('button', { name: 'Reset', exact: true }).click()
  /** 테스트 대상의 좌표 반환 */
  const point = (x, y) => page.evaluate(([x, y]) => window.__mgsProject(x, y), [x, y])
  const before = await point(1200, -400)
  await workspace.getByRole('button', { name: 'Rotate Map' }).click()
  const after = await point(1200, -400)
  assert.notDeepEqual(after, before)
  assert.equal(await page.evaluate(() => window.__mgsEditor.document.nodes[1].x), 1200)
  const canvas = workspace.locator('.map-viewport canvas').first()
  await canvas.hover({ position: { x: 100, y: 110 } })
  await workspace.locator('.map-crosshair:not([hidden])').waitFor()
  await quick.getByTestId('more-tools').click()
  await tools.getByRole('button', { name: 'Use Crosshair' }).click()
  assert.equal(await workspace.locator('.map-crosshair:not([hidden])').count(), 0)

  await menu.click()
  await tab('View').click()
  await tools.getByRole('combobox', { name: 'Port Type' }).selectOption('LowHeight Port')
  assert.equal(await page.evaluate(() => window.__mgsEditor.portDisplayType), 'LowHeight Port')
  await page.keyboard.press('Escape')
  await page.locator('.studio-menu').waitFor({ state: 'hidden' })
  await page.keyboard.press('m')
  await quick.getByTestId('more-tools').click()
  await tools.getByRole('button', { name: 'Path Plan Test' }).click()
  const plan = page.getByTestId('path-plan-test')
  await plan.waitFor()
  await plan.evaluate(async (card) => {
    const overlay = card.closest('.v-overlay__content')
    await Promise.all(overlay.getAnimations().map((transition) => transition.finished))
  })
  /** 경로 시험 팝업을 연 상태에서 실제 지도 노드 클릭 */
  const planClick = async (x, y, button) => {
    const screen = await point(x, y)
    const target = await page.evaluate(({ x, y }) => {
      const element = document.elementFromPoint(x, y)
      return [element?.tagName, element?.className, element?.closest('[role="dialog"]')?.className]
    }, screen)
    assert.equal(target[0], 'CANVAS', JSON.stringify({ screen, target }))
    await page.mouse.click(screen.x, screen.y, { button })
  }
  await planClick(1200, 1200, 'right')
  assert.deepEqual(await page.evaluate(() => [...window.__mgsEditor.pathPlanTargets]), [])
  await planClick(-1200, -400, 'left')
  assert.deepEqual(await page.evaluate(() => window.__mgsPlanVehicles()), [[-1200, -400, 0]])
  await planClick(1200, 1200, 'right')
  assert.deepEqual(await page.evaluate(() => [...window.__mgsEditor.pathPlanTargets]), [1, 3])
  await plan.getByText('4,000 mm').waitFor({ timeout: 4000 })
  await page.waitForFunction(() => window.__mgsEditor.pathPlanPreview.length === 3)
  assert.deepEqual(await page.evaluate(() => window.__mgsPlanVehicles()), [
    [-1200, -400, 0],
    [1200, -400, 90],
    [1200, 1200, 90],
  ])
  // 단계별 재생, 도착점 변경, 새 출발점 선택과 도달 불가능한 경로의 잔상 검증
  await plan.getByText('One step by step').click()
  assert.equal(await page.evaluate(() => window.__mgsPlanVehicles().length), 1)
  await plan.getByRole('button', { name: 'Next' }).click()
  assert.equal(await page.evaluate(() => window.__mgsPlanVehicles().length), 2)
  await plan.getByText('One step by step').click()
  await planClick(1200, -400, 'right')
  assert.deepEqual(await page.evaluate(() => [...window.__mgsEditor.pathPlanTargets]), [1, 2])
  await planClick(1200, 1200, 'left')
  assert.deepEqual(await page.evaluate(() => [...window.__mgsEditor.pathPlanTargets]), [3])
  await planClick(-1200, -400, 'right')
  await plan.getByText(/도달할 수 있는 경로가 없습니다/).waitFor({ timeout: 4000 })
  assert.equal(await page.evaluate(() => window.__mgsPlanVehicles().length), 1)
  await plan.getByRole('button', { name: 'Close', exact: true }).click()
  assert.deepEqual(await page.evaluate(() => window.__mgsPlanVehicles()), [])

  await page.getByTestId('tray-Problems').click()
  await page.getByRole('button', { name: 'Verify Blocking Data' }).click()
  const review = page.getByTestId('mgs-block-review')
  await review.locator('input[type=file]').setInputFiles({
    name: 'fixture.blk',
    mimeType: 'text/plain',
    buffer: Buffer.from('2\n1\t0\t1\t0\t1\t1\t1\t1\t2\t1\t2\t0\t0\t0\n'),
  })
  await review.getByText('PRE_O', { exact: true }).waitFor()
  await review.getByRole('button', { name: '1', exact: true }).click()
  await review.getByRole('button', { name: 'Draw', exact: true }).click()
  assert.deepEqual(await page.evaluate(() => [...window.__mgsEditor.selectedIds]), [1, 2])

  for (const [width, height] of [
    [1440, 900],
    [1024, 640],
    [740, 620],
  ]) {
    await page.setViewportSize({ width, height })
    for (let theme = 0; theme < 2; theme++) {
      await page.getByTestId('theme-toggle').click()
      await menu.click()
      for (const name of ['File', 'View', 'Drawing', 'Data', 'Vehicle', 'Expert / Developer']) {
        await tab(name).click()
        const violations = await tools
          .locator('.menu-commands button .v-btn__content')
          .evaluateAll((labels) =>
            labels
              .filter((label) => {
                const section = label.closest('button').getBoundingClientRect()
                const text = label.getBoundingClientRect()
                return (
                  text.bottom > section.bottom + 1 ||
                  text.left < section.left - 1 ||
                  text.right > section.right + 1 ||
                  text.top < section.top - 1
                )
              })
              .map((label) => label.textContent),
          )
        assert.deepEqual(violations, [], `${width}px ${name}`)
      }
      await page.keyboard.press('Escape')
      await page.locator('.studio-menu').waitFor({ state: 'hidden' })
      const bounds = await workspace.locator('.mgs-map').boundingBox()
      assert.ok(bounds && bounds.height > 180 && bounds.x + bounds.width <= width + 1)
      await page.getByTestId('tray-Selection').click()
      const cards = workspace.locator('.selected-actions button')
      assert.equal(await cards.count(), 4)
      assert.ok(
        await cards.evaluateAll((buttons) =>
          buttons.every(
            (b) =>
              b.clientWidth >= b.scrollWidth - 1 && b.getBoundingClientRect().right <= innerWidth,
          ),
        ),
      )
      const dock = await quick.boundingBox()
      assert.ok(dock.x >= 0 && dock.x + dock.width <= width && dock.y + dock.height <= bounds.y)
      await page.getByTestId('tray-Problems').click()
    }
  }

  if (process.env.MGS_WORKSPACE_SCREENSHOT) {
    await page.setViewportSize({ width: 1440, height: 900 })
    await menu.click()
    await tab('Data').click()
    await page.screenshot({ path: process.env.MGS_WORKSPACE_SCREENSHOT })
    await page.keyboard.press('Escape')
  }
  // 선택한 행과 편집 대상 및 읽기 전용 명령의 실행 조건 대조
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.evaluate(() => {
    const editor = window.__mgsEditor
    const map = structuredClone(editor.document)
    map.edges.push({ id: 'return', from: 2, to: 1, speed: 35, direction: 0 })
    map.areas = {
      bays: ['Alpha', 'Bravo'].map((name) => ({ name, zone: 'Z1' })),
      groups: ['G1', 'G2'].map((name) => ({
        name,
        zone: 'Z1',
        loadLimit: -1,
        unloadLimit: -1,
        agvType: 0,
        bays: [2],
      })),
      zones: [
        { name: 'Z1', groups: [1, 2] },
        { name: 'Z2', groups: [] },
      ],
      offsets: ['First', 'Second'].map((name) => ({ name, realId: 1, offset: 0, groups: [2] })),
      limits: ['First', 'Second'].map((name) => ({ name, loadLimit: 1, unloadLimit: 1 })),
    }
    editor.load(JSON.stringify(map), 'selection.json')
  })
  const area = page.getByTestId('area-editor')
  /** 도구 그룹 실행 버튼 탐색 */
  const groupButton = (name) =>
    explorer.getByRole('button', { name: new RegExp('^' + name + '\\s*\\d+$') })
  /** 검토용 화면 기록이 요청된 경우에만 현재 조작 결과 저장 */
  const capture = async (name) => {
    if (process.env.MGS_PHASE_SCREENSHOTS)
      await page.screenshot({
        path: path.join(process.env.MGS_PHASE_SCREENSHOTS, name + '.png'),
        animations: 'disabled',
      })
  }
  await groupButton('Bay').click()
  await explorer.getByLabel('Bay 필터').fill('Bravo')
  await explorer.locator('[title="2 · Bravo"]').click()
  const bay = await area.getByLabel('Bay 이름').inputValue()
  await capture('bay')
  await area.getByRole('button', { name: '취소' }).click()
  await area.waitFor({ state: 'hidden' })
  await groupButton('Path').click()
  await explorer.locator('[title$="· return"]').click()
  const paths = await explorer.locator('button[title*="→"][aria-pressed="true"]').allTextContents()
  await capture('path')
  await page.evaluate(() => {
    window.__mgsEditor.readOnly = true
  })
  await menu.click()
  await ribbon.waitFor()
  const differences = []
  for (const label of await ribbon.getByRole('tab').allInnerTexts()) {
    await tab(label).click()
    await tools.locator('[data-command]').first().waitFor()
    differences.push(
      ...(await tools.locator('[data-command]').evaluateAll(async (buttons) => {
        const { getAppCommandContracts } = await import('/src/shared/lib/input/commands.ts')
        const contracts = getAppCommandContracts()
        return buttons
          .map((b) => {
            const id = b.dataset.command
            const command = contracts.find((c) => c.id === 'map.ribbon.' + id)
            return !b.disabled !== !!command?.available ? id : null
          })
          .filter(Boolean)
      })),
    )
  }
  const property = page.locator('[data-command="BT_clear_property"]')
  assert.ok(await property.isDisabled())
  await capture('readonly')
  await page.keyboard.press('Escape')
  await tools.waitFor({ state: 'hidden' })
  assert.deepEqual(
    { bay, paths: paths.length, differences },
    { bay: 'Bravo', paths: 1, differences: [] },
  )

  await page.evaluate(() => {
    window.__mgsEditor.readOnly = false
  })
  // 원본 행 참조와 설정창 재실행 및 한 기반 번호 재계산 검증
  /** 영역 편집 종료 */
  const closeArea = async () => {
    await area.getByRole('button', { name: '취소' }).click()
    await area.waitFor({ state: 'hidden' })
  }
  for (const [name, label, expected] of [
    ['Zone', 'Zone 이름', 'Z2'],
    ['Bay Group', '그룹 이름', 'G2'],
    ['Bay', 'Bay 이름', 'Alpha'],
  ]) {
    await groupButton(name).click()
    await explorer.getByLabel(name + ' 필터').fill(expected)
    await explorer.locator('[title$="· ' + expected + '"]').click()
    assert.equal(await area.getByLabel(label, { exact: true }).inputValue(), expected)
    if (name === 'Bay') {
      await area.getByRole('button', { name: '삭제', exact: true }).click()
      await page.getByTestId('feedback-apply').click()
      assert.ok(await area.getByLabel(label).isDisabled())
      await area.getByRole('button', { name: '적용', exact: true }).click()
      assert.deepEqual(
        await page.evaluate(() => {
          const map = window.__mgsEditor.document
          return [
            map.areas.bays[0].name,
            map.areas.groups[0].bays,
            map.ports[0].bays,
            map.edges[1].bays,
          ]
        }),
        ['Bravo', [1], [1], [1]],
      )
    }
    await closeArea()
  }
  await explorer.getByLabel('Bay 필터').fill('Bravo')
  await explorer.locator('[title="1 · Bravo"]').click()
  assert.equal(await area.getByLabel('Bay 이름').inputValue(), 'Bravo')
  await closeArea()
  await page.evaluate(() => {
    const editor = window.__mgsEditor
    editor.openAreaEditor('bays', { name: 'Bravo', zone: 'Z1' })
    if (editor.areaEditorOpen) throw new Error('잘못된 원본 행 허용')
    editor.undo()
  })
  for (const [category, label] of [
    ['offsets', 'Offset 이름'],
    ['limits', '제한 이름'],
  ]) {
    await page.evaluate((key) => {
      const editor = window.__mgsEditor
      editor.openAreaEditor(key, editor.document.areas[key][1])
    }, category)
    assert.equal(await area.getByLabel(label, { exact: true }).inputValue(), 'Second')
    await closeArea()
  }

  // 단일 경로와 노드 기반 일괄 편집의 대상 분리
  await groupButton('Path').click()
  await explorer.locator('[title$="· return"]').click()
  const speed = workspace.getByLabel('Speed', { exact: true })
  assert.equal(await speed.inputValue(), '35')
  const forward = await page.evaluate(() => window.__mgsEditor.document.edges[0])
  await speed.fill('72')
  await workspace.getByRole('button', { name: '변경 사항 적용' }).click()
  assert.deepEqual(
    await page.evaluate(async () => {
      const { agentContext } = await import('/src/widgets/ai-assistant/model/tools.ts')
      const editor = window.__mgsEditor
      const { edge, nodeIds } = agentContext().selection
      return [editor.document.edges[0], edge.id, edge.speed, nodeIds, editor.selectedEdges.length]
    }),
    [forward, 'return', 72, [], 1],
  )
  await page.getByTestId('undo').click()
  assert.equal(await speed.inputValue(), '35')
  await page.getByTestId('redo').click()
  assert.equal(await speed.inputValue(), '72')
  // 개별 경로의 일괄 편집에서도 반대 경로가 변경되지 않는지 확인
  const selectionTab = page.getByTestId('tray-Selection')
  await selectionTab.click()
  await page.getByRole('button', { name: 'Selected Path Edit', exact: true }).click()
  const selectedEditor = page.getByTestId('selected-map-editor')
  const pathSpeed = selectedEditor.locator('[data-field="controlSpeed"]')
  await pathSpeed.getByLabel('Speed m/min', { exact: true }).fill('15')
  await pathSpeed.getByRole('button', { name: 'Set' }).click()
  assert.deepEqual(
    await page.evaluate(() => {
      const edges = window.__mgsEditor.document.edges
      return [edges[0], edges[2].controls.forward.controlSpeed, !!edges[2].controls.backward]
    }),
    [forward, 25, false],
  )
  await selectedEditor.getByRole('button', { name: '닫기', exact: true }).click()
  await selectionTab.click()
  await page.getByTestId('fit-map').click()
  const middle = await point(0, -400)
  for (const expected of ['edge-a', 'return']) {
    await page.mouse.click(middle.x, middle.y)
    assert.equal(await page.evaluate(() => window.__mgsEditor.selectedEdge?.id), expected)
  }
  await page.keyboard.press('Escape')
  assert.deepEqual(
    await page.evaluate(() => {
      const editor = window.__mgsEditor
      if (editor.selectedEdge) throw new Error('경로 선택 해제 실패')
      editor.selectedIds = [1, 2]
      return editor.selectedEdges.map((edge) => edge.id)
    }),
    ['edge-a', 'return'],
  )
  // 사용자 취소가 이력과 원본 문서에 미치는 영향 검증
  await selectionTab.click()
  await page.getByTestId('edit-selected-node').click()
  await page.evaluate(() => {
    window.beforeCancel = window.__mgsEditor.document
  })
  await selectedEditor.getByRole('button', { name: '선택 삭제', exact: true }).click()
  await page.getByTestId('feedback-cancel').click()
  await page.getByTestId('app-feedback').waitFor({ state: 'hidden' })
  assert.ok(await page.evaluate(() => window.beforeCancel === window.__mgsEditor.document))
  await selectedEditor.getByRole('button', { name: '닫기', exact: true }).click()
  await page.evaluate(() => {
    const editor = window.__mgsEditor
    editor.selectEdge('return')
    editor.commit((map) => {
      map.edges = map.edges.filter((edge) => edge.id !== 'return')
    })
    if (editor.selectedEdge || editor.selectedIds.length) throw new Error('삭제한 경로 선택 잔류')
    editor.undo()
    editor.redo()
    if (editor.selectedEdge || editor.selectedIds.length)
      throw new Error('이력 이동 후 경로 선택 잔류')
    editor.undo()
    editor.selectEdge('return')
    editor.load(JSON.stringify(editor.document), 'other.json')
    if (editor.selectedEdge || editor.selectedIds.length)
      throw new Error('다른 지도에 이전 선택 잔류')
  })
  console.log('Bay, Zone, Group, Offset, Limit, path identity, Inspector, canvas, undo/redo OK')

  const beforeSwitch = await snapshot()
  await page.getByTestId('mode-facility').click()
  await page.locator('.facility-layout').waitFor()
  await gear.click()
  await system.waitFor()
  await page.getByTestId('system-settings-cancel').click()
  await system.waitFor({ state: 'hidden' })
  const facilityGrid = page.getByTestId('facility-grid-toggle')
  await facilityGrid.click({ timeout: 5000 })
  assert.equal(await facilityGrid.getAttribute('aria-pressed'), 'false')
  await page.getByTestId('mode-map').click()
  await workspace.waitFor()
  assert.equal(await gridButton.getAttribute('aria-pressed'), 'false')
  await gridButton.click()
  await page.waitForFunction(() => window.__mgsGridVisible(), null, { timeout: 4000 })
  assert.equal(await snapshot(), beforeSwitch)
  {
    // 편집 초안 수명과 선택 변경 및 실제 필드 이력 검증
    await page.evaluate(async () => {
      const editor = window.__mgsEditor
      const { emptyDocument } = await import('/src/entities/map/model/map.ts')
      const map = emptyDocument()
      map.nodes = [
        { id: 1, x: -2000, y: -1000, name: 'A', property: 1 },
        { id: 2, x: 2000, y: 1000, name: 'B', property: 2 },
      ]
      window.fixture = JSON.stringify(map)
      editor.load(window.fixture, 'edit.json')
      editor.selectedIds = [1, 2]
    })
    if (!(await page.getByTestId('edit-selected-node').isVisible())) await selectionTab.click()
    await page.getByTestId('edit-selected-node').click()
    const property = selectedEditor.locator('[data-field="property"]')
    const value = property.locator('input').first()
    await property
      .getByText(/값 다름/)
      .first()
      .waitFor({ timeout: 4000 })
    await value.fill('7')
    await page.evaluate(() => (window.__mgsEditor.selectedIds = [2]))
    await page.waitForFunction(
      () => document.querySelector('[data-field=property] input')?.value === '',
    )
    await value.fill('2')
    await property.getByRole('button', { name: 'Set', exact: true }).click()
    assert.equal(await page.evaluate(() => window.__mgsEditor.canUndo), false)
    await value.fill('7')
    await property.getByRole('button', { name: 'Set', exact: true }).click()
    assert.deepEqual(
      await page.evaluate(() => window.__mgsEditor.document.nodes.map((n) => n.property)),
      [1, 7],
    )
    await value.fill('9')
    await page.evaluate(() => window.__mgsEditor.load(window.fixture, 'replacement.json'))
    await selectedEditor.waitFor({ state: 'hidden', timeout: 3500 })
    assert.deepEqual(
      await page.evaluate(() => window.__mgsEditor.document.nodes.map((n) => n.property)),
      [1, 2],
    )
    console.log('Mixed values, target reset, no-op and stale draft OK')
    // 좌표 계산을 렌더러와 독립적으로 검산하는 실제 포인터 입력
    /** 장면 좌표의 화면 투영 */
    const project = async (x, y) => page.evaluate(([x, y]) => window.__mgsProject(x, y), [x, y])
    /** 대상 좌표 클릭 재현 */
    const clickAt = async (x, y) => {
      const point = await project(x, y)
      await page.mouse.click(point.x, point.y)
      await settle()
    }
    await page.evaluate(() => {
      const e = window.__mgsEditor
      e.tool = 'select'
      e.portMode = false
      e.viewTurns = 1
    })
    await settle()
    for (const expanded of [true, false]) {
      await page.getByTestId('maximize-canvas').click()
      await settle()
      await page.getByTestId('fit-map').click()
      await settle()
      await clickAt(expanded ? -2000 : 2000, expanded ? -1000 : 1000)
      assert.equal(await page.evaluate(() => window.__mgsEditor.selectedId), expanded ? 1 : 2)
    }
    await page.evaluate(() => {
      const e = window.__mgsEditor
      e.viewTurns = 0
      e.clearSelection()
      e.shapeTool = 1
    })
    await settle()
    /** 작업 중인 포인터를 취소 또는 정상 완료할 수 있는 드래그 시작 */
    const startDrag = async () => {
      const p = await project(-850, -650)
      const q = await project(850, 650)
      await page.mouse.move(p.x, p.y)
      await page.mouse.down()
      await page.mouse.move(q.x, q.y, { steps: 4 })
    }
    /** 지도 도형 상태 확인 */
    const shapes = () => page.evaluate(() => window.__mgsEditor.document.shapes?.length ?? 0)
    await startDrag()
    await page.keyboard.press('Escape')
    await page.mouse.up()
    assert.equal(await shapes(), 0)
    await page.evaluate(() => (window.__mgsEditor.shapeTool = 1))
    await startDrag()
    await page.evaluate(() => window.__mgsEditor.load(window.fixture, 'other.json'))
    await page.mouse.up()
    assert.equal(await shapes(), 0)
    await page.evaluate(() => {
      const e = window.__mgsEditor
      e.shapeTool = 1
      e.tool = 'select'
      e.readOnly = true
    })
    await settle()
    await startDrag()
    await page.mouse.up()
    assert.equal(await shapes(), 0)
    await page.evaluate(() => {
      const e = window.__mgsEditor
      e.readOnly = false
      e.shapeTool = 1
    })
    await settle()
    await startDrag()
    await page.mouse.up()
    assert.equal(await shapes(), 1)
    await page.evaluate(() => window.__mgsEditor.undo())
    assert.equal(await shapes(), 0)
    await page.evaluate(() => window.__mgsEditor.redo())
    assert.equal(await shapes(), 1)
    console.log(
      'Rotation, maximize/restore, Escape, replacement, read-only, shape drag and undo/redo OK',
    )
    await page.evaluate(() => {
      const e = window.__mgsEditor
      e.clearSelection()
      e.tool = 'add'
      e.curveOptions.force = false
      e.curveOptions.autoSelect = false
      // 직각 보정과 축 자석을 독립적으로 검증하기 위한 자유 작도 상태
      e.drawingOptions.rightAngle = false
    })
    await settle()
    await clickAt(300, -420)
    assert.equal(await page.evaluate(() => window.__mgsEditor.document.nodes.length), 3)
    const lastNode = () =>
      page.evaluate(() => {
        const node = window.__mgsEditor.document.nodes.at(-1)
        return { x: node.x, y: node.y }
      })
    const original = await lastNode()
    const verticalPointer = await project(390, 200)
    await page.mouse.move(verticalPointer.x, verticalPointer.y)
    const preview = await page.evaluate(() => window.__mgsNodePreview())
    assert.equal(preview.x, original.x, '미리보기의 수직 정렬')
    assert.equal(preview.guideCount, 1)
    const readout = workspace.locator('.map-placement-readout')
    assert.equal(
      await readout.locator('.placement-distance').innerText(),
      `${preview.y - original.y} mm`,
    )
    assert.equal(
      await readout.locator('.placement-point').innerText(),
      `(${preview.x}, ${preview.y}) 90.0°`,
    )
    await page.mouse.move(1, 1)
    assert.equal(await page.evaluate(() => window.__mgsNodePreview()), null)
    assert.equal(await readout.isVisible(), false, '지도 바깥에서는 작도 치수 숨김')
    await clickAt(390, 200)
    const vertical = await lastNode()
    assert.equal(vertical.x, original.x, '연속 노드의 X 좌표 수직 정렬')
    assert.notEqual(vertical.y, original.y)
    assert.deepEqual(vertical, { x: preview.x, y: preview.y })
    const nextPoint = await project(1300, 320)
    await page.mouse.move(nextPoint.x, nextPoint.y)
    assert.equal(await readout.locator('.placement-angle').innerText(), '90.0° - 90.0° → 0.0°')
    await clickAt(1300, 320)
    const horizontal = await lastNode()
    assert.equal(horizontal.y, vertical.y, '연속 노드의 Y 좌표 수평 정렬')
    assert.notEqual(horizontal.x, vertical.x)
    await page.keyboard.press('x')
    await page.keyboard.press('y')
    await clickAt(390, 350)
    assert.deepEqual(await lastNode(), { x: 390, y: 350 }, '자석 끄기 후 자유 배치')
    const edgeCount = await page.evaluate(() => window.__mgsEditor.document.edges.length)
    await page.keyboard.press('a')
    await clickAt(1500, 650)
    assert.deepEqual(await lastNode(), { x: 1500, y: 350 }, '자동 곡선을 끈 직선 작도에 직각 적용')
    assert.equal(await page.evaluate(() => window.__mgsEditor.document.edges.length), edgeCount + 1)
    const chain = await page.evaluate(() =>
      window.__mgsEditor.document.edges
        .slice(-4)
        .map(({ from, to, direction }) => [from, to, direction]),
    )
    assert.deepEqual(chain, [
      [4, 3, 0],
      [5, 4, 0],
      [6, 5, 0],
      [7, 6, 0],
    ])
    // 연결을 생략하더라도 별도로 지정한 정렬 기준과 기존 경로 유지
    await page.evaluate(() => {
      const e = window.__mgsEditor
      e.undo()
      e.addNode(1500, 650, null, 6)
    })
    assert.deepEqual(await lastNode(), { x: 1500, y: 350 }, '연결 없이 직각 기준 노드 적용')
    assert.equal(await page.evaluate(() => window.__mgsEditor.document.edges.length), edgeCount)
    await page.keyboard.press('a')
    await page.keyboard.press('x')
    await page.keyboard.press('y')
    await page.evaluate(() => {
      window.__mgsEditor.undo()
      window.__mgsEditor.undo()
      window.__mgsEditor.undo()
      window.__mgsEditor.undo()
    })
    console.log('Node magnet: default axis snapping, preview and free placement OK')
    await page.evaluate(() => {
      const e = window.__mgsEditor
      e.clearSelection()
      e.tool = 'connect'
    })
    await settle()
    await clickAt(-2000, -1000)
    await clickAt(300, -420)
    assert.equal(await page.evaluate(() => window.__mgsEditor.document.edges.length), 1)
    await page.evaluate(() => {
      const e = window.__mgsEditor
      e.tool = 'add'
      e.selectedId = 3
      Object.assign(e.curveOptions, {
        force: true,
        radius: 500,
        divide: 15,
        angle: 90,
        dynamicRadius: false,
      })
    })
    await settle()
    const curvePoint = await project(980, 400)
    await page.mouse.move(curvePoint.x, curvePoint.y)
    assert.equal(await readout.locator('.placement-distance').innerText(), 'R 500 mm')
    await clickAt(980, 400)
    assert.ok(
      await page.evaluate(() => window.__mgsEditor.document.nodes.some((n) => n.curve)),
      await page.evaluate(() => window.__mgsEditor.message),
    )
    await page.evaluate(() => {
      const e = window.__mgsEditor
      e.curveOptions.force = false
      e.tool = 'select'
      e.addPort(3, 200, 570)
      e.portMode = true
    })
    await settle()
    await clickAt(200, 570)
    assert.ok(
      await page.evaluate(
        () => window.__mgsEditor.selectedPortId === window.__mgsEditor.document.ports[0].id,
      ),
    )
    console.log('Node, path, pointer-driven curve, port creation and picking OK')
    // 경로 원점 위치에서 미니맵과 실제 캔버스의 선택 및 중심 이동 검증
    await page.evaluate(() => {
      const editor = window.__mgsEditor
      editor.portMode = false
      editor.clearSelection()
    })
    const mini = page.getByRole('img', { name: '전체 지도 미니맵' })
    if (!(await mini.isVisible())) await page.getByTestId('toggle-left').click()
    await settle()
    const first = await mini
      .locator('path')
      .first()
      .evaluate((path) => {
        const p = path.getPointAtLength(0).matrixTransform(path.getScreenCTM())
        return { x: p.x, y: p.y }
      })
    await page.mouse.click(first.x, first.y)
    await settle()
    const focus = await page.evaluate(() => {
      const editor = window.__mgsEditor
      const node = editor.document.nodes.find((n) => n.id === editor.document.edges[0].from)
      const point = window.__mgsProject(node.x, node.y)
      const box = document.querySelector('.map-viewport canvas').getBoundingClientRect()
      return {
        selected: editor.selectedId === node.id,
        center: Math.hypot(point.x - box.left - box.width / 2, point.y - box.top - box.height / 2),
      }
    })
    assert.ok(focus.selected && focus.center < 1, JSON.stringify(focus))
    await page.getByTestId('fit-map').click()
    await page.evaluate(() => window.__mgsEditor.clearSelection())
    await settle()
    // 영역 선택은 문서와 이력을 보존하며 드래그한 범위의 노드만 추가
    const rect = await page.locator('.map-viewport canvas').first().boundingBox()
    const beforeArea = await page.evaluate(() => {
      window.originalMap = window.__mgsEditor.document
      return window.__mgsEditor.dirty
    })
    await page.mouse.move(rect.x + 45, rect.y + 50)
    await page.mouse.down()
    await page.mouse.move(rect.x + rect.width - 43, rect.y + rect.height - 48, { steps: 4 })
    await page.mouse.up()
    assert.ok(
      await page.evaluate((dirty) => {
        const editor = window.__mgsEditor
        return (
          editor.dirty === dirty &&
          editor.document === window.originalMap &&
          [1, 2, 3].every((id) => editor.selectedIds.includes(id))
        )
      }, beforeArea),
    )
    console.log('Overview focus and area selection without document edits OK')
  }
  // JMAPX의 계획 방향으로 실제 출발 및 도착 선택과 Block PP 전환 검증
  await page.setViewportSize({ width: 1600, height: 950 })
  await page.evaluate(async () => {
    const { emptyDocument, serializeLegacy } = await import('/src/entities/map/index.ts')
    const editor = window.__mgsEditor
    const map = emptyDocument()
    map.nodes = [
      [0, 0],
      [3000, 0],
      [6000, 0],
      [6000, 3000],
      [6000, 6000],
    ].map(([x, y], i) => ({
      id: i + 1,
      uid: i + 1,
      realId: i + 1,
      name: 'N' + (i + 1),
      x,
      y,
    }))
    map.edges = map.nodes.slice(1).map(({ id }) => ({
      id: 'link-' + id,
      from: id,
      to: id - 1,
      direction: 0,
      drivingType: 1,
    }))
    editor.load(serializeLegacy(map).content, 'path-plan.jmapx')
    editor.projectSettings.agv =
      '[AGV_TYPE_01]\nwidth=1600\nheight=980\npoly_vhl=-800;-490;600;-490;800;-290;800;290;600;490;-800;490;'
  })
  await page.getByTestId('fit-map').click()
  await settle()
  await page.keyboard.press('p')
  await plan.waitFor({ timeout: 4000 })
  await settle()
  assert.equal(await page.evaluate(() => window.__mgsEditor.pathPlanOpen), true)
  await planClick(0, 0, 'left')
  await planClick(6000, 6000, 'right')
  const blockOption = plan.getByTestId('use-block-pp').locator('input')
  assert.ok(await blockOption.isChecked())
  assert.deepEqual(await page.evaluate(() => window.__mgsEditor.pathPlanTargets), [1, 5])
  await plan.getByText('12,000 mm').waitFor({ timeout: 4000 })
  await page.waitForFunction(() => window.__mgsPlanVehicles().length === 5, null, { timeout: 4000 })
  const journey = await page.evaluate(() => window.__mgsPlanVehicles())
  assert.deepEqual(
    journey.map(([x, y]) => [x, y]),
    [
      [0, 0],
      [3000, 0],
      [6000, 0],
      [6000, 3000],
      [6000, 6000],
    ],
  )
  assert.deepEqual(
    journey.map((frame) => frame[2]),
    [0, 0, 90, 90, 90],
  )
  assert.equal(await page.evaluate(() => window.__mgsPlanContour()), 6)
  if (process.env.MGS_PLAN_SCREENSHOT) {
    await settle()
    await page.screenshot({ path: process.env.MGS_PLAN_SCREENSHOT })
  }
  await plan.getByText('Use Block PP').click()
  await page.waitForFunction(() => window.__mgsPlanVehicles().length === 5, null, { timeout: 4000 })
  assert.deepEqual(await page.evaluate(() => window.__mgsPlanVehicles()), journey)
  await plan.getByRole('button', { name: 'Path Clear' }).click()
  assert.deepEqual(await page.evaluate(() => window.__mgsPlanVehicles()), [])
  assert.equal(await page.evaluate(() => window.__mgsEditor.dirty), false)
  await plan.getByRole('button', { name: 'Close', exact: true }).click()
  assert.deepEqual(errors, [])
  console.log(
    'MGS workspace layout, both themes, rotate, crosshair, Bay INI, port types and path picking passed',
  )
} finally {
  await browser?.close()
  await server.close()
  await rm(temp, { recursive: true, force: true })
}
