/**
 * 파일명: test-glb-workflow.mjs
 * 설명: GLB 등록 및 설비 편집 흐름 검증
 * 작성자: hwlee
 * 작성일자: 2026-11-18
 */
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import { createRequire } from 'node:module'
import { unzipSync } from 'three/examples/jsm/libs/fflate.module.js'
const require = createRequire(import.meta.url)
const { chromium } = require('./playwright.cjs')
const output = path.resolve(process.env.TS_MGS_GLB_TEST_OUT || 'artifacts/glb-e2e')
await fs.mkdir(output, { recursive: true })
const browser = await chromium.launch({ headless: true, channel: 'msedge' })
const errors = []
/** 저장된 장면 파일 해석 */
const readSceneDownload = async (download, name = 'project.map3d.json') => {
  const entries = unzipSync(await fs.readFile(await download.path()))
  /** 검증에 필요한 현재 데이터 조회 */
  const read = (uri) => Buffer.from(entries['3D/' + uri])
  const project = JSON.parse(read(name).toString('utf8'))
  assert.equal(project.version, 2)
  for (const asset of project.assets) if (asset.glb) assert.ok(read(asset.glb.uri).length > 20)
  return { project, read }
}
/** 내장 자산 기반 검사 자료 구성 */
const embeddedFixture = ({ project, read }) => {
  const { editorCatalog, ...document } = project
  const additional = editorCatalog ? JSON.parse(read(editorCatalog)).assets : []
  const assets = [...document.assets, ...additional].map((asset) => {
    if (!asset.glb) return asset
    const { uri, size, sourceName } = asset.glb
    return { ...asset, glb: { data: read(uri).toString('base64'), size, sourceName } }
  })
  return { ...document, version: 1, assets }
}
try {
  const page = await browser.newPage({
    viewport: { width: 1536, height: 960 },
    acceptDownloads: true,
  })
  await page.addInitScript(() => {
    Object.defineProperty(window, 'showDirectoryPicker', { value: undefined, configurable: true })
  })
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('console', (message) => {
    if (message.type() === 'error' && /THREE.WebGLProgram|VALIDATE_STATUS/.test(message.text()))
      errors.push(message.text())
  })
  await page.goto('http://127.0.0.1:5180/', { waitUntil: 'domcontentloaded', timeout: 60000 })
  await page.getByTestId('mode-facility').waitFor()

  // 기존 양문의 중앙 고무 씰과 고정 문틀에 서로 다른 열림 행렬 적용 검증
  const doubleDoor = await page.evaluate(async () => {
    const { glbDoorOpenMatrix } = await import('/packages/map3d/glb.ts')
    const code = await (await fetch('/packages/map3d/glb.ts')).text()
    const THREE = await import(code.match(/import \* as THREE from "([^"]+)"/)[1])
    const root = new THREE.Group()
    root.userData.doorHanding = 'double'
    const leaf = new THREE.Group()
    const seal = new THREE.Mesh()
    const jamb = new THREE.Mesh()
    const pin = new THREE.Mesh()
    const panel = new THREE.Mesh()
    seal.name = 'Flexible_meeting_stile_weatherstrip'
    leaf.name = 'Right_hinge_glazed_leaf'
    pin.name = 'Heavy-duty_steel_hinge_knuckle'
    pin.position.x = 0.9
    root.add(jamb, seal, leaf)
    leaf.add(pin, panel)
    root.updateMatrixWorld(true)

    const open = glbDoorOpenMatrix(seal)
    return {
      seamMovesWithPanel: open.equals(glbDoorOpenMatrix(panel)),
      sealDisplacement: new THREE.Vector3().setFromMatrixPosition(open).length(),
      closedSeal: seal.getWorldPosition(new THREE.Vector3()).toArray(),
      jambStaysFixed: glbDoorOpenMatrix(jamb).equals(jamb.matrixWorld),
    }
  })
  assert.ok(doubleDoor.seamMovesWithPanel && doubleDoor.sealDisplacement > 1)
  assert.deepEqual(doubleDoor.closedSeal, [0, 0, 0])
  assert.equal(doubleDoor.jambStaysFixed, true)

  await page.evaluate(async () => {
    const code = await (await fetch('/src/widgets/facility-studio/lib/FacilityScene.ts')).text()
    const url = code.match(/import \* as THREE from "([^"]+)"/)[1]
    const THREE = await import(url)
    const previous = THREE.Scene.prototype.onBeforeRender
    THREE.Scene.prototype.onBeforeRender = (renderer, scene, camera, ...rest) => {
      if (scene.children.some(({ type }) => type === 'GridHelper')) {
        const view = { THREE, scene, camera, renderer }
        if (renderer.domElement.closest('.designer-preview')) window.__sketchView = view
        else window.__facilityView = view
      }
      if (
        camera.isOrthographicCamera &&
        renderer.domElement.getAttribute('aria-label')?.startsWith('지도 편집 영역')
      )
        window.__mapView = { THREE, camera, renderer }
      if (scene.name === 'facility-selection-mask') window.__selectedMask = scene
      if (scene.name === 'glb-import-preview') window.__glbPreviewCamera = camera.position.toArray()
      Reflect.apply(previous, scene, [renderer, scene, camera, ...rest])
    }
  })
  await page.evaluate(async () => {
    const { useEditor } = await import('/src/features/map-editor/model/editor.ts')
    useEditor().load(
      JSON.stringify({
        format: 'ts-mgs',
        version: 1,
        name: 'GLB cross-app fixture',
        units: 'mm',
        nodes: Array.from({ length: 35 }, (_, i) => ({
          id: i + 1,
          x: (i % 7) * 6000,
          y: Math.floor(i / 7) * 6000,
          name: `N${i + 1}`,
        })),
        edges: [],
        ports: Array.from({ length: 16 }, (_, i) => ({
          id: `PORT-${i + 1}`,
          name: 'Fixture',
          nodeId: i + 1,
          x: 1000 + (i % 8) * 4300,
          y: 7000 + Math.floor(i / 8) * 6500,
        })),
      }),
      'glb-fixture.tsmgs.json',
    )
  })
  /** 화면 이동 상태 보존 검증 */
  const assertSamePan = async (view) => {
    await page.waitForFunction((view) => !!window[view]?.renderer.domElement.isConnected, view)
    /** 편집기 상태 조회 */
    const state = () =>
      page.evaluate((view) => {
        const { THREE, camera, renderer } = window[view]
        const rect = renderer.domElement.getBoundingClientRect()
        return {
          x: rect.left + rect.width * 0.42,
          y: rect.top + rect.height * 0.46,
          position: camera.position.toArray(),
          zoom: camera.zoom,
          direction: camera.getWorldDirection(new THREE.Vector3()).toArray(),
        }
      }, view)
    const before = await state()
    /** 포인터 이동 입력 재현 */
    const drag = async (button) => {
      await page.mouse.move(before.x, before.y)
      await page.mouse.down({ button })
      await page.mouse.move(before.x + 63, before.y + 37, { steps: 5 })
      await page.mouse.up({ button })
      return state()
    }
    const middle = await drag('middle')
    await page.keyboard.down('Space')
    const space = await drag('left')
    await page.keyboard.up('Space')
    const middleDelta = middle.position.map((value, i) => value - before.position[i])
    const spaceDelta = space.position.map((value, i) => value - middle.position[i])
    assert.ok(Math.hypot(...middleDelta) > 0.01)
    assert.ok(Math.hypot(...spaceDelta.map((value, i) => value - middleDelta[i])) < 0.0001)
    assert.equal(middle.zoom, before.zoom)
    assert.ok(
      Math.hypot(...middle.direction.map((value, i) => value - before.direction[i])) < 0.0001,
    )
  }
  await assertSamePan('__mapView')
  await page.getByTestId('mode-facility').click()
  await page.waitForFunction(
    () =>
      window.__facilityView?.renderer.domElement.nextElementSibling instanceof HTMLCanvasElement,
  )
  await assertSamePan('__facilityView')
  const ribbon = page.getByRole('tablist', { name: '3D 작업 메뉴' })
  /** 리본 도구 선택 */
  const selectRibbon = (name) => ribbon.getByRole('tab', { name, exact: true }).click()
  /** 현재 리본을 복원하면서 이동한 명령을 실행하는 회귀 검사 */
  const ribbonCommand = async (name, id) => {
    const previous = await ribbon.getByRole('tab', { selected: true }).getAttribute('aria-label')
    await selectRibbon(name)
    await page.getByTestId(id).click()
    await selectRibbon(previous)
  }
  const facilityCanvas = page.getByTestId('facility-canvas')
  await page.evaluate(() => {
    window.__ribbonBaseline = window.__facilityView
  })
  for (const name of ['File', 'View', 'Building', 'Lighting', 'Tools', 'Facility']) {
    await selectRibbon(name)
    const toolbar = page.getByRole('toolbar', { name: name + ' 명령', exact: true })
    await toolbar.waitFor()
    if (name === 'View') {
      assert.equal(await toolbar.getByRole('button').count(), 1)
      await toolbar.getByRole('button', { name: '현장 미리보기', exact: true }).waitFor()
      for (const id of ['scene-fit', 'scene-top', 'facility-grid-toggle'])
        await page.getByTestId(id).waitFor()
    }
  }
  // 빈 장면에서 자동으로 접힌 속성 패널을 먼저 열어 두 패널의 너비 복원 기준 확보
  if (!(await page.getByRole('separator', { name: '속성 패널 너비' }).isVisible()))
    await page.getByTestId('inspector-toggle').click()
  await page.getByRole('separator', { name: '속성 패널 너비' }).waitFor()
  const canvasWidth = (await facilityCanvas.boundingBox()).width
  await page.getByTestId('context-toggle').click()
  assert.ok((await facilityCanvas.boundingBox()).width > canvasWidth)
  await page.getByTestId('context-toggle').click()
  await page.getByTestId('inspector-toggle').click()
  assert.ok((await facilityCanvas.boundingBox()).width > canvasWidth)
  await page.getByTestId('inspector-toggle').click()
  const divider = page.getByRole('separator', { name: '작업 설정 너비' })
  const leftWidth = await page.evaluate(
    async () => (await import('/src/shared/theme/workspace.ts')).workspaceWidths.left,
  )
  assert.equal(await divider.getAttribute('aria-valuenow'), String(leftWidth))
  const dividerBox = await divider.boundingBox()
  await page.mouse.move(dividerBox.x + dividerBox.width / 2, dividerBox.y + 40)
  await page.mouse.down()
  await page.mouse.move(dividerBox.x + dividerBox.width / 2 + 32, dividerBox.y + 40)
  await page.mouse.up()
  assert.equal(await divider.getAttribute('aria-valuenow'), String(leftWidth + 32))
  assert.ok((await facilityCanvas.boundingBox()).width < canvasWidth)
  await divider.press('ArrowLeft')
  await divider.press('ArrowLeft')
  assert.equal(await divider.getAttribute('aria-valuenow'), String(leftWidth))
  await page.waitForFunction(() => {
    const { renderer, scene, camera } = window.__facilityView
    const previous = window.__ribbonBaseline
    return (
      previous.renderer === renderer &&
      previous.scene === scene &&
      previous.camera === camera &&
      Math.abs(camera.aspect - renderer.domElement.clientWidth / renderer.domElement.clientHeight) <
        0.005
    )
  })
  await page.evaluate(() => {
    const { renderer } = window.__facilityView
    const context = renderer.domElement.nextElementSibling.getContext('2d')
    const { clearRect, fillText } = context
    window.__rulerText = []
    context.clearRect = function (...args) {
      window.__rulerText = []
      window.__rulerFromAbove = window.__facilityView.camera.matrixWorld.elements[10] > 0.99999
      Reflect.apply(clearRect, this, args)
    }
    context.fillText = function (text, x, y, ...args) {
      if (y === 10 && (/^[XY] · mm$/.test(text) || /^-?[\d,]+$/.test(text)))
        window.__rulerText.push({ text, pixel: x, vertical: Math.abs(this.getTransform().b) > 0.5 })
      Reflect.apply(fillText, this, [text, x, y, ...args])
    }
  })
  await page.getByTestId('scene-top').click()
  await page.waitForFunction(() => window.__rulerFromAbove && window.__rulerText.length > 4)
  const rulerText = await page.evaluate(() => window.__rulerText)
  assert.ok(rulerText.some((tick) => tick.text === 'X · mm' && !tick.vertical))
  assert.ok(rulerText.some((tick) => tick.text === 'Y · mm' && tick.vertical))
  const rulerAccuracy = await page.evaluate((ticks) => {
    const { THREE, renderer, camera } = window.__facilityView
    const { width, height } = renderer.domElement.getBoundingClientRect()
    const plane = new THREE.Plane(new THREE.Vector3(0, 0, 1), 0)
    const ray = new THREE.Raycaster()
    return ticks
      .filter(({ text }) => /^-?[\d,]+$/.test(text))
      .map(({ text, pixel, vertical }) => {
        const x = vertical ? 24 : pixel
        const y = vertical ? height - pixel : 24
        ray.setFromCamera(new THREE.Vector2((2 * x) / width - 1, 1 - (2 * y) / height), camera)
        const hit = ray.ray.intersectPlane(plane, new THREE.Vector3())
        return {
          vertical,
          error: Math.abs(hit[vertical ? 'y' : 'x'] * 1000 - Number(text.replaceAll(',', ''))),
        }
      })
  }, rulerText)
  assert.ok(rulerAccuracy.some(({ vertical }) => vertical))
  assert.ok(rulerAccuracy.some(({ vertical }) => !vertical))
  assert.ok(
    rulerAccuracy.every(({ error }) => error < 0.1),
    JSON.stringify(rulerAccuracy),
  )
  const canvasBounds = await page.locator('canvas[data-engine]').boundingBox()
  await page.mouse.move(
    canvasBounds.x + canvasBounds.width / 2,
    canvasBounds.y + canvasBounds.height / 2,
  )
  await page.mouse.wheel(0, -240)
  await page.waitForFunction(
    (previous) => JSON.stringify(window.__rulerText) !== previous,
    JSON.stringify(rulerText),
  )

  const gridToggle = page.getByTestId('facility-grid-toggle')
  /** 격자 표시 상태 조회 */
  const gridState = () =>
    page.evaluate(() => {
      const grid = window.__facilityView.scene.children.find(({ type }) => type === 'GridHelper')
      const minor = grid.getObjectByName('minor-grid')
      return {
        visible: grid.visible,
        vertexColors: grid.material.vertexColors,
        minorVisible: grid.visible && minor.visible,
        minorStep: minor.material.uniforms.stepMeters.value,
        sharedColor: minor.material.uniforms.gridColor.value === grid.material.color,
      }
    })
  const visibleGrid = {
    visible: true,
    vertexColors: false,
    minorVisible: true,
    minorStep: 0.1,
    sharedColor: true,
  }
  assert.deepEqual(await gridState(), visibleGrid)
  await gridToggle.click()
  assert.equal(await gridToggle.getAttribute('aria-pressed'), 'false')
  assert.deepEqual(await gridState(), { ...visibleGrid, visible: false, minorVisible: false })
  assert.ok(await page.evaluate(() => window.__rulerText.some(({ text }) => text === 'X · mm')))
  await gridToggle.click()
  assert.equal(await gridToggle.getAttribute('aria-pressed'), 'true')
  assert.deepEqual(await gridState(), visibleGrid)
  await page.getByTestId('scene-fit').click()

  await page.getByTestId('default-catalog').click()
  await page.getByTestId('catalog-register-defaults').click()
  await page.waitForFunction(
    async () =>
      (await import('/src/features/facility-editor/model/studio.ts')).useFacilityEditor().document
        .assets.length === 23,
  )
  assert.equal(await page.locator('.facility-library').count(), 0)
  await page.getByTestId('default-catalog').click()
  await page.getByTestId('catalog-model-builtin-storage-rack').click()
  await page.getByTestId('placement-port').selectOption('PORT-1')
  await page.getByTestId('place-port').click()
  await page.getByTestId('direct-transform').waitFor()
  await page.waitForFunction(() => {
    let loaded = false
    window.__facilityView?.scene.traverse((object) => {
      const material = object.material
      if (material?.name === 'rackDeck' && material.map?.image?.width === 128) loaded = true
    })
    return loaded
  })
  await page.waitForTimeout(500)
  await page.getByTestId('selection-focus').click()
  await page.screenshot({ path: path.join(output, 'rack-two-tiers.png') })
  const modelPoint = await page.evaluate(async () => {
    const { THREE, scene, camera, renderer } = window.__facilityView
    const { useFacilityEditor } = await import('/src/features/facility-editor/model/studio.ts')
    const { x, y, z } = useFacilityEditor().selected.position
    const position = new THREE.Vector3(x / 1000, y / 1000, z / 1000)
    renderer.render(scene, camera)
    const p = position
      .clone()
      .add(new THREE.Vector3(1.2, -1.2, 2))
      .project(camera)
    const rect = renderer.domElement.getBoundingClientRect()
    ;(
      await import('/src/features/facility-editor/model/studio.ts')
    ).useFacilityEditor().selectedId = null
    return { x: rect.x + ((p.x + 1) * rect.width) / 2, y: rect.y + ((1 - p.y) * rect.height) / 2 }
  })
  await page.getByTestId('tool-select').click()
  await page.mouse.click(modelPoint.x, modelPoint.y)
  await page.getByTestId('direct-transform').waitFor()
  /** 화면에 붙은 편집 핸들의 실제 포인터 드래그 */
  const dragHandle = async (name, dx, dy) => {
    const bounds = await page.getByTestId('direct-' + name).boundingBox()
    const x = bounds.x + bounds.width / 2
    const y = bounds.y + bounds.height / 2
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(x + dx, y + dy, { steps: 10 })
    await page.mouse.up()
  }
  await page.mouse.move(modelPoint.x, modelPoint.y)
  await page.mouse.down()
  await page.mouse.move(modelPoint.x + 65, modelPoint.y, { steps: 10 })
  await page.mouse.up()
  const moved = await page.evaluate(async () =>
    structuredClone(
      (await import('/src/features/facility-editor/model/studio.ts')).useFacilityEditor().selected,
    ),
  )
  assert.notEqual(moved.position.x, 1000)
  assert.equal(moved.position.x % 100, 0)
  assert.equal(moved.position.y % 100, 0)
  assert.equal(moved.portOffset.x, moved.position.x - 1000)
  assert.equal(
    Number(await page.getByTestId('instance-x').locator('input').inputValue()),
    moved.position.x,
  )
  await dragHandle('se', 30, 25)
  const scaled = await page.evaluate(async () =>
    structuredClone(
      (await import('/src/features/facility-editor/model/studio.ts')).useFacilityEditor().selected,
    ),
  )
  assert.ok(scaled.scale.x > 1 && scaled.scale.x < 3, JSON.stringify(scaled))
  assert.ok(Math.abs(scaled.scale.x - scaled.scale.y) < 0.00001)
  assert.ok(
    Math.abs(
      Number(await page.getByTestId('instance-size-x').locator('input').inputValue()) -
        scaled.scale.x * 2500,
    ) < 0.00001,
  )
  await dragHandle('x', 30, 0)
  const axisScaled = await page.evaluate(async () =>
    structuredClone(
      (await import('/src/features/facility-editor/model/studio.ts')).useFacilityEditor().selected,
    ),
  )
  assert.ok(Math.abs(axisScaled.scale.x - scaled.scale.x) > 0.01)
  assert.ok(Math.abs(axisScaled.scale.x * 25 - Math.round(axisScaled.scale.x * 25)) < 0.00001)
  assert.equal(axisScaled.scale.y, scaled.scale.y)
  assert.equal(axisScaled.scale.z, scaled.scale.z)
  /** 랙의 고정 경계 계산 */
  const fixedRackEdge = (placement) => placement.position.x - 1250 * placement.scale.x
  assert.ok(Math.abs(fixedRackEdge(axisScaled) - fixedRackEdge(scaled)) < 0.001)
  assert.ok(Math.abs(axisScaled.portOffset.x - (axisScaled.position.x - 1000)) < 0.001)
  await page.getByTestId('scene-undo').click()
  await page.getByTestId('scene-redo').click()
  await page.evaluate(async () => {
    const store = (
      await import('/src/features/facility-editor/model/studio.ts')
    ).useFacilityEditor()
    store.setAsset({ ...store.document.assets[0], name: '기존 보관랙' }, store.document.mapRef)
  })
  await page.getByTestId('default-catalog').click()
  await page.getByTestId('catalog-register-defaults').click()
  const refreshed = await page.evaluate(async () =>
    structuredClone(
      (await import('/src/features/facility-editor/model/studio.ts')).useFacilityEditor().document,
    ),
  )
  assert.equal(refreshed.assets.length, 23)
  assert.equal(refreshed.assets[0].name, '보관 랙 · 2단')
  assert.deepEqual(refreshed.instances[0], axisScaled)
  await page.locator('.facility-explorer .facility-row').first().click()
  for (const [field, value] of [
    ['x', '2500'],
    ['y', '8000'],
    ['z', '100'],
    ['size-x', '3750'],
    ['size-y', '2000'],
    ['size-z', '4620'],
  ])
    await page.getByTestId(`instance-${field}`).locator('input').fill(value)
  await page.locator('.facility-form').getByLabel('Z축 회전 °', { exact: true }).fill('90')
  await page.getByTestId('instance-apply').click()
  const first = await page.evaluate(async () =>
    structuredClone(
      (await import('/src/features/facility-editor/model/studio.ts')).useFacilityEditor().selected,
    ),
  )
  assert.deepEqual(first.scale, { x: 1.5, y: 0.8, z: 1.2 })
  assert.deepEqual(first.position, { x: 2500, y: 8000, z: 100 })
  assert.equal(first.rotation, 90)
  await page.getByTestId('scene-undo').click()
  await page.getByTestId('scene-redo').click()
  await page.getByTestId('default-catalog').click()
  const catalog = page.getByTestId('model-catalog')
  const viewport = page.getByTestId('facility-canvas')
  const panelBox = await catalog.boundingBox()
  const mapBox = await viewport.boundingBox()
  assert.ok(panelBox.x >= mapBox.x + mapBox.width - 1)
  const dialog = page.getByTestId('glb-import-dialog')
  const nameInput = page.getByTestId('glb-name').locator('input')
  const registerGlb = page.getByTestId('glb-register')
  /** 가져올 모델 파일 선택 */
  const chooseGlb = async (file) => {
    await page.getByTestId('glb-import').click()
    await dialog.waitFor()
    await page
      .getByTestId('glb-file')
      .setInputFiles(path.resolve(`public/models/default-equipment/${file}.glb`))
    await dialog.getByTestId('glb-preview-canvas').waitFor()
  }
  await chooseGlb('robot')
  await page.waitForFunction(() => !!window.__glbPreviewCamera)
  assert.match(await dialog.getByTestId('glb-preview-size').textContent(), /mm/)
  const previewView = await page.evaluate(() => window.__glbPreviewCamera)
  const previewCanvas = dialog.getByTestId('glb-preview-canvas')
  await previewCanvas.hover()
  const previewBounds = await previewCanvas.boundingBox()
  await page.mouse.move(
    previewBounds.x + previewBounds.width / 2,
    previewBounds.y + previewBounds.height / 2,
  )
  await page.mouse.down()
  await page.mouse.move(
    previewBounds.x + previewBounds.width / 2 + 45,
    previewBounds.y + previewBounds.height / 2 + 15,
    { steps: 5 },
  )
  await page.mouse.up()
  await page.waitForFunction(
    (initial) =>
      window.__glbPreviewCamera.some((value, index) => Math.abs(value - initial[index]) > 0.05),
    previewView,
  )
  await page.screenshot({ path: path.join(output, 'glb-registration-preview.png') })
  assert.equal(await nameInput.inputValue(), 'robot')
  await nameInput.fill('Catalog Robot')
  await registerGlb.click()
  await dialog.waitFor({ state: 'hidden' })

  await chooseGlb('crate')
  await nameInput.fill('  CATALOG ROBOT  ')
  await dialog.getByText('같은 이름의 모델이 이미 있습니다.').waitFor()
  assert.equal(await registerGlb.isDisabled(), true)
  await nameInput.fill('삭제 검증 모델 A')
  await registerGlb.click()
  await dialog.waitFor({ state: 'hidden' })
  await chooseGlb('crate')
  await nameInput.fill('삭제 검증 모델 B')
  await registerGlb.click()
  await dialog.waitFor({ state: 'hidden' })

  const model = await page.evaluate(async () => {
    const { useFacilityEditor } = await import('/src/features/facility-editor/model/studio.ts')
    const { id, name, glb } = useFacilityEditor().document.assets.find(
      ({ name }) => name === 'Catalog Robot',
    )
    return { id, name, sourceName: glb.sourceName }
  })
  assert.match(model.id, /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/)
  assert.equal(model.sourceName, 'robot.glb')
  await page.getByTestId('scene-fit').click()
  /** 지도 좌표를 배치용 캔버스 좌표로 변환 */
  const projectPlacement = (x, y) =>
    page.evaluate(
      ({ x, y }) => {
        const { renderer, camera, THREE } = window.__facilityView
        camera.updateMatrixWorld()
        const point = new THREE.Vector3(x / 1000, y / 1000, 0).project(camera)
        const { width, height } = renderer.domElement.getBoundingClientRect()
        return { x: ((point.x + 1) * width) / 2, y: ((1 - point.y) * height) / 2 }
      },
      { x, y },
    )
  /** 모델 끌어놓기 재현 */
  const dragModelTo = async (x, y, assetId = model.id) => {
    const targetPosition = await projectPlacement(x, y)
    await catalog
      .getByTestId(`catalog-model-${assetId}`)
      .dragTo(viewport.locator('canvas[data-engine]'), { targetPosition })
    return page.evaluate(async () => {
      const { useFacilityEditor } = await import('/src/features/facility-editor/model/studio.ts')
      return structuredClone(useFacilityEditor().selected)
    })
  }
  const floorPlacement = await dragModelTo(21000, 11900)
  assert.equal(floorPlacement.assetId, model.id)
  assert.equal(floorPlacement.portId, undefined)
  assert.ok(Math.abs(floorPlacement.position.x - 21000) < 150)
  assert.ok(Math.abs(floorPlacement.position.y - 11900) < 150)
  const portPlacement = await dragModelTo(5300, 13500)
  assert.equal(portPlacement.portId, 'PORT-10')
  assert.deepEqual(portPlacement.position, { x: 5300, y: 13500, z: 0 })
  await page.getByTestId('scene-undo').click()

  // 모델 선택 후 클릭해도 끌어놓기와 같은 포트에 연결하고 Alt로만 연결 생략
  for (const free of [false, true]) {
    await catalog.getByTestId(`catalog-model-${model.id}`).click()
    await catalog.waitFor({ state: 'hidden' })
    await viewport
      .locator('canvas[data-engine]')
      .click({ position: await projectPlacement(5300, 13500), modifiers: free ? ['Alt'] : [] })
    const clicked = await page.evaluate(
      async () =>
        (await import('/src/features/facility-editor/model/studio.ts')).useFacilityEditor()
          .selected,
    )
    assert.equal(clicked.assetId, model.id)
    assert.equal(clicked.portId, free ? undefined : portPlacement.portId)
    if (!free) assert.deepEqual(clicked.position, portPlacement.position)
    await page.getByTestId('scene-undo').click()
    await page.getByTestId('default-catalog').click()
  }

  await catalog.getByTestId('catalog-select').click()
  assert.equal(await catalog.getByRole('checkbox', { name: /Catalog Robot/ }).isDisabled(), true)
  for (const name of ['삭제 검증 모델 A', '삭제 검증 모델 B']) {
    const checkbox = catalog.getByRole('checkbox', { name: new RegExp(name) })
    await checkbox.click()
    assert.equal(await checkbox.getAttribute('aria-checked'), 'true')
  }
  await catalog.getByTestId('catalog-delete').click()
  await page.getByTestId('feedback-apply').click()
  /** 등록 자산 수 확인 */
  const assetCount = () =>
    page.evaluate(
      async () =>
        (await import('/src/features/facility-editor/model/studio.ts')).useFacilityEditor().document
          .assets.length,
    )
  assert.equal(await assetCount(), 24)
  await page.getByTestId('scene-undo').click()
  assert.equal(await assetCount(), 26)
  await page.getByTestId('scene-redo').click()
  assert.equal(await assetCount(), 24)
  await catalog.getByTestId('catalog-close').click()
  await page.waitForFunction(
    async () =>
      (await import('/src/features/facility-editor/model/studio.ts')).useFacilityEditor().document
        .assets.length === 24,
  )
  await page.waitForTimeout(500)
  const snapshot = await page.evaluate(async () =>
    structuredClone(
      (await import('/src/features/facility-editor/model/studio.ts')).useFacilityEditor().document,
    ),
  )
  assert.equal(snapshot.instances.length, 2)
  assert.ok(snapshot.assets.every((asset) => asset.glb?.data))
  await page.getByTestId('scene-fit').click()
  await page.screenshot({ path: path.join(output, 'ts-mgs-glb-editor.png') })
  /** 장면 다운로드 대기 */
  const sceneDownload = async (testId) => {
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      ribbonCommand('File', testId),
    ])
    return download
  }
  const savedDownload = await sceneDownload('scene-save')
  assert.equal(savedDownload.suggestedFilename(), '3D-project.zip')
  const project = embeddedFixture(await readSceneDownload(savedDownload))
  await fs.writeFile(path.join(output, 'project.map3d.json'), JSON.stringify(project))
  assert.equal(project.format, 'bem-map3d')
  assert.equal(project.instances.length, 2)
  const deployment = await sceneDownload('scene-export')
  assert.equal(deployment.suggestedFilename(), '3D-export.zip')
  await deployment.saveAs(path.join(output, deployment.suggestedFilename()))
  const { project: layout } = await readSceneDownload(deployment, 'map3d.json')
  assert.deepEqual(layout.instances[0].scale, first.scale)
  assert.equal(layout.editorCatalog, undefined)
  assert.deepEqual(
    layout.assets.map(({ id }) => id).sort(),
    [...new Set(layout.instances.map(({ assetId }) => assetId))].sort(),
  )
  await fs.writeFile(
    path.join(output, 'expected.json'),
    JSON.stringify({ firstId: first.id, center: [-465, 72.3, 120], size: [60, 138.6, 112.5] }),
  )
  await page.locator('.facility-explorer .facility-row').first().click()
  await page.keyboard.press('Control+c')
  await page.keyboard.press('Control+v')
  await page.keyboard.press('Control+v')
  const copies = await page.evaluate(async () => {
    const { useFacilityEditor } = await import('/src/features/facility-editor/model/studio.ts')
    return structuredClone(useFacilityEditor().document.instances.slice(2))
  })
  assert.equal(copies.length, 2)
  for (const [index, copy] of copies.entries()) {
    assert.notEqual(copy.id, first.id)
    assert.equal(copy.assetId, first.assetId)
    assert.equal(copy.rotation, first.rotation)
    assert.deepEqual(copy.scale, first.scale)
    assert.deepEqual(copy.position, { x: 2500 + (index + 1) * 2300, y: 8000, z: 100 })
    assert.equal(copy.portId, undefined)
  }
  await page.keyboard.press('Control+z')
  await page.keyboard.press('Control+z')
  assert.equal(await page.getByTestId('instance-count').textContent(), '2')
  await page.locator('.facility-explorer .facility-row').first().click()
  await page.getByTestId('instance-x').locator('input').focus()
  await page.keyboard.press('Control+v')
  assert.equal(await page.getByTestId('instance-count').textContent(), '2')
  await page.evaluate(async () => {
    const { useFacilityEditor } = await import('/src/features/facility-editor/model/studio.ts')
    const studio = useFacilityEditor()
    studio.setAsset(
      {
        id: 'dimensions-fixture',
        name: '사용자 모델 치수 검증',
        kind: 'equipment',
        parts: [
          {
            id: 'box',
            name: 'Box',
            shape: 'box',
            position: { x: 0, y: 0, z: 650 },
            size: { x: 1000, y: 2000, z: 1000 },
            rotation: 90,
            color: '#dddddd',
          },
          {
            id: 'cylinder',
            name: 'Cylinder',
            shape: 'cylinder',
            position: { x: 1250, y: 0, z: 400 },
            size: { x: 500, y: 1000, z: 500 },
            rotation: 0,
            color: '#dddddd',
          },
        ],
      },
      studio.document.mapRef,
    )
    studio.place(4000, 4000)
  })
  for (const [axis, mm] of [
    ['x', 2500],
    ['y', 1000],
    ['z', 1000],
  ])
    assert.equal(
      Number(await page.getByTestId(`instance-size-${axis}`).locator('input').inputValue()),
      mm,
    )
  await page.getByTestId('instance-size-x').locator('input').fill('3750')
  await page.getByTestId('instance-apply').click()
  const partScale = await page.evaluate(async () => {
    const { useFacilityEditor } = await import('/src/features/facility-editor/model/studio.ts')
    return useFacilityEditor().selected.scale
  })
  assert.equal(partScale.x, 1.5)
  assert.equal(partScale.y, 1)
  assert.equal(partScale.z, 1)
  await page.getByTestId('selection-focus').click()
  const sizeHandle = page.getByTestId('direct-z')
  // 선택 보기 이후 카메라 이동이 반영된 크기 조절 핸들 위치 확인
  await sizeHandle.hover()
  const heightControl = await sizeHandle.boundingBox()
  const dragX = heightControl.x + heightControl.width / 2
  const dragY = heightControl.y + heightControl.height / 2
  await page.mouse.move(dragX, dragY)
  await page.mouse.down()
  await page.mouse.move(dragX, dragY - 25, { steps: 5 })
  /** 배치된 모델 상태 조회 */
  const placed = () =>
    page.evaluate(async () => {
      const { useFacilityEditor } = await import('/src/features/facility-editor/model/studio.ts')
      return structuredClone(useFacilityEditor().selected)
    })
  const beforeQuickResize = await placed()
  assert.equal(beforeQuickResize.scale.z, 1)
  await page.mouse.up()
  const resized = await placed()
  assert.equal(resized.scale.x, 1.5)
  assert.equal(resized.scale.y, 1)
  assert.ok(resized.scale.z > 1)
  assert.equal(resized.position.x, beforeQuickResize.position.x)
  assert.equal(resized.position.y, beforeQuickResize.position.y)
  /** 크기 변경의 하단 기준 계산 */
  const fixedBottom = (placement) => placement.position.z + 150 * placement.scale.z
  assert.ok(Math.abs(fixedBottom(resized) - fixedBottom(beforeQuickResize)) < 0.001)
  assert.equal(resized.rotation, beforeQuickResize.rotation)
  assert.ok(Object.values(resized.position).every(Number.isInteger))
  assert.ok(
    Math.abs(
      Number(await page.getByTestId('instance-size-z').locator('input').inputValue()) -
        resized.scale.z * 1000,
    ) < 0.001,
  )
  await page.getByTestId('scene-undo').click()
  await page
    .locator('.facility-explorer')
    .getByRole('button', { name: /사용자 모델 치수 검증/ })
    .click()
  assert.deepEqual(await placed(), beforeQuickResize)
  await sizeHandle.press('Shift+ArrowRight')
  assert.equal((await placed()).scale.z, 1.1)
  assert.ok(Math.abs(fixedBottom(await placed()) - fixedBottom(beforeQuickResize)) < 0.001)
  const resizedHandle = await sizeHandle.boundingBox()
  const handleX = resizedHandle.x + resizedHandle.width / 2
  const handleY = resizedHandle.y + resizedHandle.height / 2
  await page.mouse.move(handleX, handleY)
  await page.mouse.down()
  await page.mouse.move(handleX, handleY - 20)
  await page.keyboard.press('Escape')
  await page.mouse.up()
  assert.equal((await placed()).scale.z, 1.1)

  const beforeFreeResize = await placed()
  await page.keyboard.down('Alt')
  await dragHandle('se', 31, 19)
  await page.keyboard.up('Alt')
  const freeResize = await placed()
  assert.notDeepEqual(freeResize.scale, beforeFreeResize.scale)
  assert.ok(Object.values(freeResize.position).every(Number.isInteger))
  for (const [axis, base] of [
    ['x', 2500],
    ['y', 1000],
    ['z', 1000],
  ]) {
    const savedSize = freeResize.scale[axis] * base
    assert.ok(Math.abs(savedSize - Math.round(savedSize)) < 0.000001)
    const displayed = Number(
      await page.getByTestId(`instance-size-${axis}`).locator('input').inputValue(),
    )
    assert.equal(displayed, Math.round(savedSize))
  }
  await page.getByTestId('scene-undo').click()
  await page
    .locator('.facility-explorer')
    .getByRole('button', { name: /사용자 모델 치수 검증/ })
    .click()
  assert.deepEqual(await placed(), beforeFreeResize)

  /** 월드 공간 중심 계산 */
  const worldCenter = (placement) => {
    const angle = (placement.rotation * Math.PI) / 180
    const centerX = 250 * placement.scale.x
    return {
      x: placement.position.x + centerX * Math.cos(angle),
      y: placement.position.y + centerX * Math.sin(angle),
    }
  }
  const centerBeforeRotation = worldCenter(await placed())
  await page.getByTestId('direct-rotate').press('Shift+ArrowRight')
  const afterRotation = await placed()
  const centerAfterRotation = worldCenter(afterRotation)
  assert.equal(afterRotation.rotation, 15)
  assert.ok(
    Math.hypot(
      centerAfterRotation.x - centerBeforeRotation.x,
      centerAfterRotation.y - centerBeforeRotation.y,
    ) < 0.001,
  )

  const cameraPosition = await page.evaluate(() => window.__facilityView.camera.position.toArray())
  const canvasBox = await viewport.boundingBox()
  const cameraDragX = canvasBox.x + canvasBox.width / 2
  const cameraDragY = canvasBox.y + canvasBox.height / 2
  await page.mouse.move(cameraDragX, cameraDragY)
  await page.mouse.down({ button: 'right' })
  await page.mouse.move(cameraDragX + 120, cameraDragY + 25, { steps: 10 })
  await page.mouse.up({ button: 'right' })
  await page.waitForFunction(
    (original) =>
      window.__facilityView.camera.position
        .toArray()
        .some((value, index) => Math.abs(value - original[index]) > 0.1),
    cameraPosition,
  )
  await page.getByTestId('direct-transform').waitFor()
  const highlight = await page.evaluate(() => ({
    maskParts: window.__selectedMask.children.length,
    boxBorder: getComputedStyle(document.querySelector('[data-testid=direct-transform]'))
      .borderTopWidth,
  }))
  assert.deepEqual(highlight, { maskParts: 2, boxBorder: '0px' })
  assert.deepEqual(await placed(), afterRotation)

  /** 모델 라이브러리 교체 재현 */
  const replaceLibrary = (assets) =>
    page.evaluate(async (assets) => {
      const { useFacilityEditor } = await import('/src/features/facility-editor/model/studio.ts')
      const studio = useFacilityEditor()
      studio.load(
        JSON.stringify({ ...studio.document, instances: [], assets }),
        'catalog-test.map3d.json',
      )
    }, assets)
  await replaceLibrary([project.assets.find(({ id }) => id === model.id)])
  await page.getByTestId('default-catalog').click()
  await catalog.getByTestId('catalog-select').click()
  await catalog.getByRole('checkbox', { name: /Catalog Robot/ }).click()
  await catalog.getByTestId('catalog-delete').click()
  await page.getByTestId('feedback-apply').click()
  const [emptyDownload] = await Promise.all([
    page.waitForEvent('download'),
    ribbonCommand('File', 'scene-save'),
  ])
  const { project: emptyProject } = await readSceneDownload(emptyDownload)
  assert.deepEqual(emptyProject.assets, [])
  assert.deepEqual(emptyProject.instances, [])

  await replaceLibrary(emptyProject.assets)
  await catalog.getByTestId('catalog-select').click()
  await page.getByTestId('scene-fit').click()
  const builtInId = 'builtin-storage-rack'
  assert.equal((await dragModelTo(21000, 11900, builtInId)).assetId, builtInId)
  assert.equal(await assetCount(), 1)
  await page.getByTestId('scene-undo').click()
  assert.equal(await assetCount(), 0)

  await catalog.getByTestId('catalog-close').click()
  const originalGlb = project.assets.find(({ id }) => id === model.id)
  const tinySize = { x: 2.5, y: 2, z: 2.14400005341 }
  await replaceLibrary([{ ...originalGlb, glb: { ...originalGlb.glb, size: tinySize } }])
  await viewport.locator('canvas[data-engine]').click({ button: 'right' })
  await page.getByTestId('place-center').click()
  const targetSize = { x: 1400, y: 1600, z: 2500 }
  for (const [axis, mm] of Object.entries(targetSize))
    await page.getByTestId(`instance-size-${axis}`).locator('input').fill(String(mm))
  await page.getByTestId('instance-apply').click()
  const corrected = await placed()
  for (const [axis, mm] of Object.entries(targetSize))
    assert.ok(Math.abs(corrected.scale[axis] * tinySize[axis] - mm) < 0.0001)
  assert.ok(corrected.scale.z > 1000)
  await page.getByTestId('selection-focus').click()
  await page.getByTestId('direct-z').press('Shift+ArrowRight')
  assert.ok(Math.abs((await placed()).scale.z * tinySize.z - 2750) < 0.0001)
  const [correctedDownload] = await Promise.all([
    page.waitForEvent('download'),
    ribbonCommand('File', 'scene-save'),
  ])
  const { project: correctedProject } = await readSceneDownload(correctedDownload)
  assert.ok(
    Math.abs(correctedProject.instances[0].scale.z * correctedProject.assets[0].glb.size.z - 2750) <
      0.0001,
  )

  const door = {
    id: 'slim-door-fixture',
    name: '유리문 핸들 검증',
    kind: 'equipment',
    parts: [
      { x: -485, z: 1100, width: 30, height: 2200 },
      { x: 485, z: 1100, width: 30, height: 2200 },
      { x: 0, z: 2185, width: 940, height: 30 },
      { x: 0, z: 1100, width: 940, height: 2140, opacity: 0.25 },
    ].map(({ x, z, width, height, opacity }, index) => ({
      id: `door-${index}`,
      name: `Door part ${index}`,
      shape: 'box',
      position: { x, y: 0, z },
      size: { x: width, y: 45, z: height },
      rotation: 0,
      color: '#dddfe2',
      opacity,
    })),
  }
  await replaceLibrary([door])
  await viewport.locator('canvas[data-engine]').click({ button: 'right' })
  await page.getByTestId('place-center').click()
  await page.getByTestId('direct-x-min').waitFor()
  await page.getByTestId('selection-focus').click()
  await page.getByTestId('direct-x-min').hover()
  const left = await page.getByTestId('direct-x-min').boundingBox()
  const right = await page.getByTestId('direct-x').boundingBox()
  assert.ok(left.x < right.x)
  const doorBefore = await placed()
  await dragHandle('x-min', (left.x - right.x) * 0.2, (left.y - right.y) * 0.2)
  const doorAfter = await placed()
  assert.ok(doorAfter.scale.x > 1.1)
  assert.equal(doorAfter.scale.y, 1)
  assert.equal(doorAfter.scale.z, 1)
  /** 크기 변경의 우측 기준 계산 */
  const fixedRight = (placement) => placement.position.x + 500 * (placement.scale?.x ?? 1)
  assert.ok(Math.abs(fixedRight(doorBefore) - fixedRight(doorAfter)) < 0.001)
  assert.equal(await page.evaluate(() => window.__selectedMask.children.length), 4)
  await page.screenshot({ path: path.join(output, 'door-edge-handles.png') })

  await replaceLibrary([])
  await page.getByTestId('facility-building-mode').click()
  await page.getByTestId('interior-layout').click()
  const plan = await page.evaluate(() => {
    const canvas = document.createElement('canvas')
    canvas.width = 320
    canvas.height = 240
    const context = canvas.getContext('2d')
    context.fillStyle = '#fff'
    context.fillRect(0, 0, 320, 240)
    context.fillStyle = '#32445d'
    context.fillRect(40, 110, 240, 6)
    return canvas.toDataURL().split(',')[1]
  })
  await page.getByTestId('layout-file').setInputFiles({
    name: 'wall-plan.png',
    mimeType: 'image/png',
    buffer: Buffer.from(plan, 'base64'),
  })
  await page.getByText('위치와 실제 크기 직접 맞추기', { exact: true }).click()
  await page.getByRole('spinbutton', { name: '실제 가로 길이 mm' }).fill('24000')
  await page.getByTestId('layout-apply').click()
  await page.getByTestId('layout-panel').getByRole('button', { name: '닫기', exact: true }).click()
  await page.waitForFunction(() => {
    const plan = window.__facilityView.scene.getObjectByName('facility-floor-plan')
    return plan.visible && plan.material.map?.image?.width === 320
  })

  /** 화면상 조작 지점 계산 */
  const screenPoint = ([x, y, z]) =>
    page.evaluate(
      ([x, y, z]) => {
        const { THREE, camera, renderer } = window.__facilityView
        camera.updateMatrixWorld()
        const point = new THREE.Vector3(x / 1000, y / 1000, z / 1000).project(camera)
        const bounds = renderer.domElement.getBoundingClientRect()
        return [
          bounds.x + ((point.x + 1) * bounds.width) / 2,
          bounds.y + ((1 - point.y) * bounds.height) / 2,
        ]
      },
      [x, y, z],
    )
  const drawWall = page.getByTestId('interior-wall')
  await drawWall.click()
  await page.getByTestId('wall-thickness').locator('input').fill('210')
  await page.getByTestId('wall-height').locator('input').fill('3000')
  await page.mouse.click(...(await screenPoint([6000, 6000, 0])))
  await page.getByText('벽의 끝점을 클릭하세요.', { exact: true }).waitFor()
  assert.equal(await assetCount(), 0)
  await page.keyboard.press('Escape')
  assert.equal(await drawWall.getAttribute('aria-pressed'), 'false')
  assert.equal(await assetCount(), 0)
  await drawWall.click()
  await page.mouse.click(...(await screenPoint([6000, 6000, 0])))
  const end = await screenPoint([10500, 6600, 0])
  await page.mouse.move(...end)
  await page.waitForFunction(() => {
    const preview = window.__facilityView.scene.getObjectByName('facility-wall-preview')
    return (
      preview.visible && preview.scale.x > 4 && preview.scale.y === 0.21 && preview.rotation.z === 0
    )
  })
  await page.keyboard.down('Alt')
  await page.waitForFunction(() => {
    const preview = window.__facilityView.scene.getObjectByName('facility-wall-preview')
    return preview.visible && preview.rotation.z > 0.05
  })
  await page.keyboard.up('Alt')
  await page.waitForFunction(
    () => window.__facilityView.scene.getObjectByName('facility-wall-preview').rotation.z === 0,
  )
  await page.screenshot({ path: path.join(output, 'drawing-wall-on-plan.png') })
  await page.mouse.click(...end)
  const wall = await placed()
  assert.equal(wall.assetId, 'interior-wall')
  assert.equal(wall.rotation, 0)
  assert.ok(Math.abs(wall.scale.x * 3000 - 4500) < 100)
  assert.ok(Math.abs(wall.scale.y * 150 - 210) < 0.001)
  assert.ok(Math.abs(wall.scale.z * 2600 - 3000) < 0.001)
  assert.equal(await drawWall.getAttribute('aria-pressed'), 'true')
  await drawWall.click()
  await page.getByTestId('scene-undo').click()
  assert.equal(await assetCount(), 0)
  assert.equal(await page.getByTestId('instance-count').textContent(), '0')
  await page.getByTestId('scene-redo').click()
  assert.equal(await page.getByTestId('instance-count').textContent(), '1')

  // 가까운 끝점에서 시작한 직각 벽의 생성과 이동 및 길이 조절 접합 검증
  const wallJoin = { x: wall.position.x + wall.scale.x * 1500, y: wall.position.y }
  /** 접합 시작점 계산 */
  const joinedStart = (instance) => instance.position.y - instance.scale.x * 1500
  await page.evaluate(async () => {
    const studio = (
      await import('/src/features/facility-editor/model/studio.ts')
    ).useFacilityEditor()
    window.__wallSnapBaseline = JSON.stringify(studio.document)
  })
  await drawWall.click()
  const nearWall = await screenPoint([wallJoin.x + 120, wallJoin.y + 120, 0])
  await page.mouse.move(...nearWall)
  await page.waitForFunction(
    () => window.__facilityView.scene.getObjectByName('facility-wall-preview').visible,
  )
  await page.keyboard.down('Alt')
  await page.waitForFunction(
    () => !window.__facilityView.scene.getObjectByName('facility-wall-preview').visible,
  )
  await page.keyboard.up('Alt')
  await page.mouse.click(...nearWall)
  await page.mouse.click(...(await screenPoint([wallJoin.x + 220, wallJoin.y + 2600, 0])))
  await drawWall.click()
  const joined = await placed()
  assert.equal(joined.rotation, 90)
  assert.ok(Math.abs(joined.position.x - wallJoin.x) < 0.01)
  assert.ok(Math.abs(joinedStart(joined) - wallJoin.y) < 0.01)

  await page.evaluate(async (joined) => {
    const studio = (
      await import('/src/features/facility-editor/model/studio.ts')
    ).useFacilityEditor()
    studio.applyPlacementPose(
      joined.id,
      { position: { ...joined.position, y: joined.position.y + 950 } },
      [],
    )
  }, joined)
  await page.getByTestId('direct-x-min').waitFor()
  let wallBodyDrag
  for (const offset of [650, -650, 850, -850]) {
    const from = await screenPoint([joined.position.x, joined.position.y + 950 + offset, 3000])
    if (
      await page.evaluate(
        ([x, y]) => document.elementFromPoint(x, y) instanceof HTMLCanvasElement,
        from,
      )
    ) {
      wallBodyDrag = {
        from,
        to: await screenPoint([joined.position.x + 130, joined.position.y + 150 + offset, 3000]),
      }
      break
    }
  }
  assert.ok(wallBodyDrag, 'Wall body outside the transform handles')
  await page.mouse.move(...wallBodyDrag.from)
  await page.mouse.down()
  await page.mouse.move(...wallBodyDrag.to, { steps: 8 })
  await page.mouse.up()
  const movedWall = await placed()
  assert.ok(Math.abs(movedWall.position.x - wallJoin.x) < 0.01)
  assert.ok(Math.abs(joinedStart(movedWall) - wallJoin.y) < 0.01)

  await page.evaluate(async (joined) => {
    const studio = (
      await import('/src/features/facility-editor/model/studio.ts')
    ).useFacilityEditor()
    studio.applyPlacementPose(
      joined.id,
      {
        position: { ...joined.position, y: joined.position.y + 360 },
        scale: { ...joined.scale, x: joined.scale.x - 720 / 3000 },
      },
      [],
    )
  }, joined)
  await page.getByTestId('direct-x-min').waitFor()
  const resizeFrom = await screenPoint([wallJoin.x, wallJoin.y + 720, 3000])
  const resizeTo = await screenPoint([wallJoin.x, wallJoin.y + 100, 3000])
  await dragHandle('x-min', resizeTo[0] - resizeFrom[0], resizeTo[1] - resizeFrom[1])
  const resizedWall = await placed()
  assert.ok(Math.abs(joinedStart(resizedWall) - wallJoin.y) < 0.01)
  assert.ok(
    Math.abs(
      resizedWall.position.y +
        resizedWall.scale.x * 1500 -
        (joined.position.y + joined.scale.x * 1500),
    ) < 0.01,
  )

  await page.evaluate(async () => {
    const studio = (
      await import('/src/features/facility-editor/model/studio.ts')
    ).useFacilityEditor()
    studio.load(window.__wallSnapBaseline, 'fixtures.map3d.json')
    delete window.__wallSnapBaseline
  })
  await page.getByTestId('interior-door').click()
  await page.getByTestId('place-door-open').getByRole('checkbox').check()
  await page.mouse.click(...(await screenPoint([wall.position.x, wall.position.y, 3000])))
  assert.equal((await placed()).wallDoors.length, 1)
  assert.equal((await placed()).wallDoors[0].open, true)
  assert.equal(
    await page.getByTestId('building-structure-view').getAttribute('aria-pressed'),
    'true',
  )
  assert.equal(await page.getByTestId('wall-elevation-board').count(), 0)

  // 3D 화면에서 문짝만 닫고 다시 열어도 기존 개구부의 치수와 선택 유지
  const opened = (await placed()).wallDoors[0]
  const toggleDoor = page.getByTestId('toggle-door-open')
  await toggleDoor.click()
  const { open: openState, ...closed } = opened
  assert.deepEqual((await placed()).wallDoors[0], closed)
  await toggleDoor.click()
  assert.equal((await placed()).wallDoors[0].open, openState)
  assert.equal(await page.getByTestId('wall-elevation-board').count(), 0)

  // 명시적인 상세 편집에서만 벽 정면을 열고 열림 상태 편집
  await page.getByTestId('edit-wall-opening').click()
  const openInEditor = page.getByTestId('wall-door-open').getByRole('checkbox')
  assert.ok(await openInEditor.isChecked())
  await openInEditor.uncheck()
  await page.getByTestId('wall-door-apply').click()
  assert.deepEqual((await placed()).wallDoors[0], closed)
  await openInEditor.check()
  await page.getByTestId('wall-door-apply').click()
  assert.deepEqual((await placed()).wallDoors[0], opened)
  /** 화면 요소 끌기 재현 */
  const dragElement = async (locator, dx, dy) => {
    const rect = await locator.boundingBox()
    assert.ok(rect)
    const x = rect.x + rect.width / 2
    const y = rect.y + rect.height / 2
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(x + dx, y + dy, { steps: 6 })
    await page.mouse.up()
  }
  const elevation = page.getByTestId('wall-elevation-board')
  const elevationSize = await elevation.boundingBox()
  assert.ok(elevationSize)
  const wallWidth = wall.scale.x * 3000
  const opening = (await placed()).wallDoors[0]
  const doorControl = page.getByRole('button', { name: '문 선택 또는 이동', exact: true })
  await dragElement(doorControl, (-800 * elevationSize.width) / wallWidth, -30)
  const shiftedDoor = (await placed()).wallDoors[0]
  assert.ok(shiftedDoor.offset < opening.offset - 600)
  assert.equal(shiftedDoor.sill, undefined)
  await dragElement(
    page.getByTestId('wall-opening-resize-e'),
    (300 * elevationSize.width) / wallWidth,
    0,
  )
  assert.ok((await placed()).wallDoors[0].width > shiftedDoor.width + 150)
  await page.getByTestId('interior-window').click()
  const windowBefore = (await placed()).wallDoors.find((item) => item.kind === 'window')
  await page.keyboard.down('Alt')
  await dragElement(
    page.getByRole('button', { name: '창문 선택 또는 이동' }),
    0,
    (-137 * elevationSize.height) / 3000,
  )
  await page.keyboard.up('Alt')
  const windowAfter = (await placed()).wallDoors.find((item) => item.kind === 'window')
  assert.ok(windowAfter.sill > windowBefore.sill + 100)
  assert.notEqual(windowAfter.sill % 100, 0)
  await dragElement(
    page.getByRole('button', { name: '창문 선택 또는 이동' }),
    (((await placed()).wallDoors[0].offset - windowAfter.offset) * elevationSize.width) / wallWidth,
    0,
  )
  assert.deepEqual(
    (await placed()).wallDoors.find((item) => item.kind === 'window'),
    windowAfter,
  )
  const [wallDownload] = await Promise.all([
    page.waitForEvent('download'),
    ribbonCommand('File', 'scene-save'),
  ])
  const wallProject = JSON.stringify(embeddedFixture(await readSceneDownload(wallDownload)))
  const restoredWall = await page.evaluate(async (content) => {
    const { useFacilityEditor } = await import('/src/features/facility-editor/model/studio.ts')
    const studio = useFacilityEditor()
    studio.load(content, 'drawn-wall.map3d.json')
    return structuredClone(studio.document.instances[0])
  }, wallProject)
  assert.deepEqual(restoredWall, JSON.parse(wallProject).instances[0])

  await page.getByTestId('building-structure-view').click()
  await drawWall.click()
  await page.mouse.click(...(await screenPoint([3000, 8500, 0])))
  await page.keyboard.down('Alt')
  await page.mouse.click(...(await screenPoint([5200, 10300, 0])))
  await page.keyboard.up('Alt')
  const diagonalWall = await placed()
  assert.ok(Math.abs(diagonalWall.rotation - (Math.atan2(1800, 2200) * 180) / Math.PI) < 1)
  await drawWall.click()
  await page.keyboard.press('Control+z')
  assert.equal(await page.getByTestId('instance-count').textContent(), '1')

  // 라인 끝점에서 도형 하나만 확정하고 다음 포인터 이동 전에 그리기 종료
  const shapeTool = page.getByTestId('floor-marking-tool')
  assert.equal(await shapeTool.getAttribute('aria-label'), '도형')
  await shapeTool.click()
  const shapeEditor = page.getByTestId('floor-marking-editor')
  await shapeEditor.getByRole('heading', { name: '도형', exact: true }).waitFor()
  await page.getByTestId('floor-marking-shape').selectOption('line')
  await page.mouse.click(...(await screenPoint([3000, 2000, 0])))
  await page.mouse.move(...(await screenPoint([8000, 2000, 0])))
  await page.waitForFunction(() =>
    Boolean(window.__facilityView.scene.getObjectByName('facility-floor-marking-preview')),
  )
  await page.mouse.click(...(await screenPoint([8000, 2000, 0])))
  await page.mouse.move(...(await screenPoint([8000, 5000, 0])))
  await page.getByTestId('floor-marking-select').waitFor()
  await page.waitForFunction(
    () => !window.__facilityView.scene.getObjectByName('facility-floor-marking-preview'),
  )
  const paintedLines = await page.evaluate(async () => {
    const { useFacilityEditor } = await import('/src/features/facility-editor/model/studio.ts')
    return useFacilityEditor().document.floorMarkings
  })
  assert.equal(paintedLines.length, 1)
  assert.equal(paintedLines[0].shape, 'line')
  assert.deepEqual(paintedLines[0].points, [
    { x: 3000, y: 2000 },
    { x: 8000, y: 2000 },
  ])
  await page.getByTestId('scene-undo').click()
  await page.getByTestId('floor-marking-editor').waitFor({ state: 'hidden' })

  await page.getByTestId('floor-rectangle').click()
  await page.mouse.move(...(await screenPoint([3000, 2000, 0])))
  await page.mouse.down()
  await page.mouse.move(...(await screenPoint([15000, 10000, 0])), { steps: 8 })
  await page.mouse.up()
  const floorWidth = page.getByTestId('floor-width').locator('input')
  const floorDepth = page.getByTestId('floor-depth').locator('input')
  assert.equal(await floorWidth.inputValue(), '12000')
  assert.equal(await floorDepth.inputValue(), '8000')
  await page.waitForFunction(
    () =>
      [...document.querySelectorAll('.facility-floor-handle')].filter((item) => !item.hidden)
        .length === 8,
  )
  /** 바닥의 네 변 좌표를 읽어 반대쪽 경계 고정 여부를 확인 */
  const floorBounds = () =>
    page.evaluate(async () => {
      const { useFacilityEditor } = await import('/src/features/facility-editor/model/studio.ts')
      const { floorBounds } = await import('/src/entities/facility/model/floorPlacement.ts')
      const { left, right, bottom, top } = floorBounds(
        useFacilityEditor().document.floors[0].points,
      )
      return [left, right, bottom, top]
    })
  const originalFloor = [3000, 15000, 2000, 10000]
  assert.deepEqual(await floorBounds(), originalFloor)
  for (const [side, dx, dy, expected] of [
    ['top', 0, 500, [3000, 15000, 2000, 10500]],
    ['bottom', 0, -500, [3000, 15000, 1500, 10000]],
    ['left', -500, 0, [2500, 15000, 2000, 10000]],
    ['right', 500, 0, [3000, 15500, 2000, 10000]],
    ['top-left', -500, 500, [2500, 15000, 2000, 10500]],
    ['top-right', 500, 500, [3000, 15500, 2000, 10500]],
    ['bottom-left', -500, -500, [2500, 15000, 1500, 10000]],
    ['bottom-right', 500, -500, [3000, 15500, 1500, 10000]],
  ]) {
    const handle = page.getByTestId('floor-resize-' + side)
    await handle.waitFor()
    const bounds = await handle.boundingBox()
    assert.ok(bounds)
    const x = bounds.x + bounds.width / 2
    const y = bounds.y + bounds.height / 2
    const [originX, originY] = await screenPoint([8000, 5000, 0])
    const [offsetX, offsetY] = await screenPoint([8000 + dx, 5000 + dy, 0])
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(x + offsetX - originX, y + offsetY - originY, { steps: 4 })
    assert.deepEqual(await floorBounds(), originalFloor)
    await page.mouse.up()
    assert.deepEqual(await floorBounds(), expected, side)
    await page.keyboard.press('Control+z')
    assert.deepEqual(await floorBounds(), originalFloor)
  }
  await floorWidth.fill('12500')
  await page.getByTestId('floor-apply').click()
  assert.equal(await floorWidth.inputValue(), '12500')
  assert.equal(await floorDepth.inputValue(), '8000')
  await page.getByTestId('floor-material').selectOption('showroom-epoxy')
  assert.equal(await page.getByTestId('floor-repeat').locator('input').inputValue(), '4800')
  await page.getByTestId('floor-apply').click()
  await page.waitForFunction(() => {
    const { scene, THREE } = window.__facilityView
    const floor = scene.getObjectByName('바닥 영역 1')
    return (
      floor?.material.map?.image?.width === 1024 &&
      floor.material.map.wrapS === THREE.MirroredRepeatWrapping &&
      !floor.material.depthTest &&
      floor.material.color.getHex() > 0xc9c9c9 &&
      floor.material.envMap === scene.environment &&
      floor.material.specularIntensity > 0 &&
      floor.material.clearcoat > 0 &&
      floor.material.clearcoatRoughness > 0
    )
  })
  const [epoxyDownload] = await Promise.all([
    page.waitForEvent('download'),
    ribbonCommand('File', 'scene-save'),
  ])
  const { project: epoxyProject, read: image } = await readSceneDownload(epoxyDownload)
  assert.equal(epoxyProject.floors[0].material, 'showroom-epoxy')
  assert.equal(epoxyProject.floors[0].color, '#c9c9c9')
  assert.equal(epoxyProject.floors[0].repeatMm, 4800)
  assert.equal(epoxyProject.floors[0].points.length, 4)
  assert.equal(image(epoxyProject.floors[0].texture.uri).toString('ascii', 8, 12), 'WEBP')

  await page.getByTestId('building-structure-view').click()
  await page.getByTestId('place-ceiling').click()
  await page.getByTestId('building-ceiling-height').fill('3500')
  await page.mouse.click(...(await screenPoint([3000, 3000, 0])))
  await page.getByText('맞은편 모서리를 클릭하세요.', { exact: true }).waitFor()
  await page.mouse.click(...(await screenPoint([12000, 9000, 0])))
  const ceiling = await placed()
  assert.equal(ceiling.cutawayRole, 'ceiling')
  assert.equal(ceiling.position.z, 3500)
  assert.ok(Math.abs(ceiling.scale.x * 3000 - 9000) < 125)
  assert.ok(Math.abs(ceiling.scale.y * 3000 - 6000) < 125)
  const glassId = await page.evaluate(async (asset) => {
    const { useFacilityEditor } = await import('/src/features/facility-editor/model/studio.ts')
    const { createInteriorModel } = await import('/src/entities/facility/interiorModels.ts')
    const studio = useFacilityEditor()
    studio.setAsset(
      {
        ...asset,
        id: 'building-line-fixture',
        name: 'Building fixture',
        catalogCategory: 'lighting',
        light: { kind: 'line', temperature: 6000 },
        glb: { ...asset.glb, sourceName: '19_linear_led.glb', size: { x: 1200, y: 100, z: 70 } },
      },
      studio.document.mapRef,
    )
    const glass = createInteriorModel('glass')
    studio.setAsset(glass, studio.document.mapRef)
    studio.place(12000, 6000)
    const id = studio.selectedId
    studio.place(15000, 6500)
    return id
  }, originalGlb)
  await page.getByTestId('building-mark-wall').click()
  assert.equal((await placed()).cutawayRole, 'wall')
  await page.getByTestId('building-existing-object').selectOption(glassId)
  await page.getByTestId('building-attach-selection').locator('.v-field__append-inner').click()
  await page
    .getByRole('option')
    .filter({ hasText: /^벽 · 벽 / })
    .click()
  assert.equal((await placed()).attachedTo, wall.id)
  await page.getByTestId('building-ceiling-view').click()
  const ceilingPlan = page.getByTestId('ceiling-plan-board')
  await ceilingPlan.waitFor()
  await page.getByTestId('default-catalog').click()
  await page
    .getByTestId('catalog-model-building-line-fixture')
    .dragTo(ceilingPlan, { targetPosition: { x: 180, y: 120 } })
  await page.getByTestId('ceiling-fixture').waitFor()
  const mounted = await placed()
  assert.equal(mounted.attachedTo, ceiling.id)
  assert.equal(mounted.position.z, 3430)
  await dragElement(page.getByTestId('ceiling-fixture'), 38, 23)
  const shifted = await placed()
  assert.notDeepEqual(shifted.position, mounted.position)
  assert.equal(shifted.position.z, mounted.position.z)
  await dragElement(page.getByTestId('ceiling-fixture-rotate'), -18, -36)
  assert.notEqual((await placed()).rotation, shifted.rotation)
  const buildingExport = await page.evaluate(async () => {
    const { useFacilityEditor } = await import('/src/features/facility-editor/model/studio.ts')
    const { useEditor } = await import('/src/features/map-editor/model/editor.ts')
    const { exportFacilityFiles } = await import('/src/entities/facility/index.ts')
    return {
      ...exportFacilityFiles(useFacilityEditor().document),
      nodes: useEditor().document.nodes,
    }
  })
  await fs.writeFile(
    path.join(output, 'building-editor-cross-app.json'),
    JSON.stringify(buildingExport),
  )
  await page.getByTestId('facility-equipment-mode').click()
  assert.equal(await page.getByTestId('building-structure-view').count(), 0)
  await page.getByTestId('new-model').waitFor()
  for (const id of ['tool-place', 'tool-port', 'place-center'])
    assert.equal(await page.getByTestId(id).count(), 0)
  /** 건물 편집 모드 검증 */
  const expectBuildingView = (full, ceilingOutline = false) =>
    page.waitForFunction(
      ({ structures, fixture, full, ceilingOutline }) => {
        const { THREE, scene } = window.__facilityView
        const matrix = new THREE.Matrix4()
        const models = new Map()
        scene.traverse((mesh) => {
          if (!mesh.isInstancedMesh) return
          mesh.userData.ids?.forEach((id, index) => {
            mesh.getMatrixAt(index, matrix)
            const shown = matrix.getMaxScaleOnAxis() > 0
            const previous = models.get(id)
            models.set(id, {
              shown,
              consistent: !previous || (previous.consistent && previous.shown === shown),
            })
          })
        })
        const guide = scene.getObjectByName('facility-building-guide')
        return (
          guide?.visible === (!full || ceilingOutline) &&
          (full || guide.geometry.getAttribute('position').count >= 16) &&
          structures.every(
            (id, index) =>
              models.get(id)?.consistent &&
              models.get(id)?.shown === (full && !(index === 1 && ceilingOutline)),
          ) &&
          models.get(fixture)?.consistent &&
          models.get(fixture)?.shown === !ceilingOutline
        )
      },
      { structures: [wall.id, ceiling.id], fixture: shifted.id, full, ceilingOutline },
    )
  await expectBuildingView(false)
  assert.equal((await placed()).id, shifted.id)
  await page.getByTestId('instance-size-x').locator('input').fill('1800')
  await page.getByTestId('instance-apply').click()
  assert.equal((await placed()).scale?.x, 1.5)
  assert.equal((await placed()).attachedTo, ceiling.id)
  await ribbonCommand('View', 'equipment-show-building')
  await expectBuildingView(true)
  await ribbonCommand('View', 'equipment-show-building')
  await expectBuildingView(false)
  await page.getByTestId('facility-building-mode').click()
  await expectBuildingView(true, true)
  await page.getByTestId('building-show-ceiling').click()
  await expectBuildingView(true)
  await page.getByTestId('building-show-ceiling').click()
  await page.getByTestId('facility-equipment-mode').click()

  const initialGroup = await page.evaluate(async () => {
    const { useFacilityEditor } = await import('/src/features/facility-editor/model/studio.ts')
    const studio = useFacilityEditor()
    const asset = {
      id: 'snap-block',
      name: 'Snap block',
      kind: 'equipment',
      parts: [
        {
          id: 'body',
          name: 'Body',
          shape: 'box',
          color: '#273039',
          surface: 'stainlessSteel',
          rotation: 0,
          position: { x: 0, y: 0, z: 300 },
          size: { x: 1200, y: 800, z: 600 },
        },
      ],
    }
    const instances = [
      { id: 'snap-first', position: { x: 7123, y: 5127, z: 250 }, rotation: 30 },
      { id: 'snap-second', position: { x: 8500, y: 5600, z: 0 }, rotation: 0 },
    ].map((item) => ({ ...item, assetId: asset.id, name: item.id }))
    studio.load(
      JSON.stringify({ ...studio.document, assets: [asset], instances, floors: [] }),
      'snap-test.map3d.json',
    )
    return instances
  })
  await page.getByTestId('facility-snap-step').selectOption('50')
  await page.getByTestId('scene-top').click()
  /** 그룹 구성원 위치 조회 */
  const groupPositions = () =>
    page.evaluate(async () =>
      (await import('/src/features/facility-editor/model/studio.ts'))
        .useFacilityEditor()
        .document.instances.map(({ position }) => ({ ...position })),
    )
  /** 평면상 점유 범위 계산 */
  const footprint = () =>
    page.evaluate(() => {
      const mesh = window.__facilityView.scene.getObjectByName('facility-selection-footprints')
      return Array.from(
        mesh.geometry.attributes.position.array.slice(0, mesh.geometry.drawRange.count * 3),
      )
    })
  await page.waitForFunction(() => {
    const { scene } = window.__facilityView
    let metal
    scene.traverse((object) => {
      if (object.userData.ids?.includes('snap-first')) metal = object.material
    })
    return (
      !!scene.environment &&
      metal?.metalness === 0.85 &&
      metal.roughness === 0.32 &&
      metal.color.getHex() === 0x273039
    )
  })
  const groupStart = await screenPoint([7123, 5127, 850])
  await page.mouse.click(...groupStart)
  await page.keyboard.down('Shift')
  await page.mouse.click(...(await screenPoint([8500, 5600, 600])))
  await page.keyboard.up('Shift')
  await page.waitForFunction(
    () =>
      window.__facilityView.scene.getObjectByName('facility-selection-footprints').geometry
        .drawRange.count === 16,
  )
  const beforeFootprint = await footprint()
  assert.equal(beforeFootprint.length, 48)
  const edge = [beforeFootprint[3] - beforeFootprint[0], beforeFootprint[4] - beforeFootprint[1]]
  assert.ok(Math.abs(Math.hypot(...edge) - 1.2) < 0.00001)
  assert.ok(Math.abs(Math.atan2(edge[1], edge[0]) - Math.PI / 6) < 0.00001)
  assert.ok(
    beforeFootprint
      .filter((_, index) => index % 3 === 2)
      .every((z) => Math.abs(z - 0.004) < 0.00001),
  )
  await page.mouse.move(...groupStart)
  await page.mouse.down()
  await page.mouse.move(...(await screenPoint([7472, 5383, 850])))
  await page.waitForFunction((x) => {
    const mesh = window.__facilityView.scene.getObjectByName('facility-selection-footprints')
    return Math.abs(mesh.geometry.attributes.position.array[0] - x) > 0.1
  }, beforeFootprint[0])
  const snappedPreview = await footprint()
  await page.keyboard.down('Alt')
  await page.waitForFunction(
    (x) => {
      const mesh = window.__facilityView.scene.getObjectByName('facility-selection-footprints')
      const position = mesh.geometry.attributes.position.array
      return Math.hypot(position[0] - x[0], position[1] - x[1]) > 0.004
    },
    snappedPreview.slice(0, 2),
  )
  await page.keyboard.up('Alt')
  await page.mouse.up()
  const groupMoved = await groupPositions()
  assert.equal(groupMoved[0].x % 50, 0)
  assert.equal(groupMoved[0].y % 50, 0)
  const initialPositions = initialGroup.map(({ position }) => position)
  for (const axis of ['x', 'y'])
    assert.equal(
      groupMoved[1][axis] - groupMoved[0][axis],
      initialPositions[1][axis] - initialPositions[0][axis],
    )
  await page.getByTestId('scene-undo').click()
  assert.deepEqual(await groupPositions(), initialPositions)

  /**
   * 화면의 동일한 두 설비를 Shift 클릭으로 다시 선택
   *
   * @returns 다중 선택과 크기 조절 핸들의 표시를 기다리는 작업
   */
  const selectFixtureGroup = async () => {
    await page.mouse.click(...groupStart)
    await page.keyboard.down('Shift')
    await page.mouse.click(...(await screenPoint([8500, 5600, 600])))
    await page.keyboard.up('Shift')
    await page.getByTestId('direct-se').waitFor()
  }

  /**
   * 실행 취소와 선택 표시를 검증할 현재 배치 및 선택 이력 조회
   *
   * @returns 배치 목록과 선택 식별자 및 실행 취소 이력 개수
   */
  const groupState = () =>
    page.evaluate(async () => {
      const { useFacilityEditor } = await import('/src/features/facility-editor/model/studio.ts')
      const studio = useFacilityEditor()
      return structuredClone({
        instances: studio.document.instances,
        selected: [...studio.selectedIds],
        past: studio.past.length,
      })
    })

  // 단축키로 붙여넣을 때 상대 배치와 회전을 유지하고 한 번의 편집 이력에 기록
  await selectFixtureGroup()
  const rotationHandle = page.getByTestId('direct-rotate')
  await rotationHandle.waitFor({ state: 'attached' })
  await rotationHandle.waitFor({ state: 'hidden' })
  const groupBeforeCopy = await groupState()
  await page.keyboard.press('Control+c')
  await page.keyboard.press('Control+v')
  const pastedGroup = await groupState()
  assert.equal(pastedGroup.past, groupBeforeCopy.past + 1)
  const copiedGroup = pastedGroup.instances.slice(2)
  assert.equal(copiedGroup.length, 2)
  assert.deepEqual(
    pastedGroup.selected,
    copiedGroup.map(({ id }) => id),
  )
  const copyOffset = copiedGroup[0].position.x - initialPositions[0].x
  assert.ok(copyOffset > 2000)
  copiedGroup.forEach((instance, index) => {
    const original = initialGroup[index]
    assert.notEqual(instance.id, original.id)
    assert.equal(instance.assetId, original.assetId)
    assert.equal(instance.rotation, original.rotation)
    assert.deepEqual(instance.position, {
      ...original.position,
      x: original.position.x + copyOffset,
    })
  })
  await page.keyboard.press('Control+v')
  const secondPaste = (await groupState()).instances.slice(-2)
  assert.equal(secondPaste[0].position.x - copiedGroup[0].position.x, copyOffset)
  await page.keyboard.press('Control+z')
  await page.keyboard.press('Control+z')
  assert.deepEqual((await groupState()).instances, groupBeforeCopy.instances)

  // 그룹 크기 조절 미리보기의 취소와 일괄 확정 및 실행 이력 검증
  await selectFixtureGroup()
  const groupBeforeResize = await groupState()
  const corner = await page.getByTestId('direct-se').boundingBox()
  const cornerX = corner.x + corner.width / 2
  const cornerY = corner.y + corner.height / 2
  await page.mouse.move(cornerX, cornerY)
  await page.mouse.down()
  await page.mouse.move(cornerX + 34, cornerY + 24)
  await page.keyboard.press('Escape')
  await page.mouse.up()
  assert.deepEqual(await groupState(), groupBeforeResize)
  await dragHandle('se', 34, 24)
  const groupAfterResize = await groupState()
  assert.equal(groupAfterResize.past, groupBeforeResize.past + 1)
  const groupRatio = groupAfterResize.instances[0].scale.x
  assert.ok(groupRatio > 1)
  groupAfterResize.instances.forEach((instance, index) => {
    assert.deepEqual(instance.scale, { x: groupRatio, y: groupRatio, z: groupRatio })
    assert.equal(instance.rotation, initialGroup[index].rotation)
    assert.ok(Object.values(instance.position).every(Number.isInteger))
  })
  for (const axis of ['x', 'y', 'z']) {
    const beforeDistance = initialPositions[1][axis] - initialPositions[0][axis]
    const afterDistance =
      groupAfterResize.instances[1].position[axis] - groupAfterResize.instances[0].position[axis]
    assert.ok(Math.abs(afterDistance - beforeDistance * groupRatio) <= 1)
  }
  await page.keyboard.press('Control+z')
  assert.deepEqual((await groupState()).instances, groupBeforeResize.instances)
  await page.keyboard.press('Control+Shift+z')
  assert.deepEqual((await groupState()).instances, groupAfterResize.instances)
  await page.keyboard.press('Control+z')

  await page.mouse.click(...groupStart)
  await page.getByTestId('direct-rotate').waitFor()
  // 작은 객체 중심을 크기 핸들이 가로채면 이동 대신 배율이 달라지는 회귀 방지
  assert.equal(
    await page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.tagName, groupStart),
    'CANVAS',
  )
  await page.mouse.move(...groupStart)
  await page.mouse.down()
  await page.keyboard.down('Alt')
  await page.mouse.move(...(await screenPoint([7472, 5383, 850])))
  await page.mouse.up()
  await page.keyboard.up('Alt')
  const freePosition = (await groupPositions())[0]
  assert.ok(Object.values(freePosition).every(Number.isInteger))
  assert.ok(Math.abs(freePosition.x - 7472) < 35)
  assert.deepEqual(
    (await groupState()).instances[0].scale,
    initialGroup[0].scale ?? { x: 1, y: 1, z: 1 },
  )
  assert.ok(freePosition.x % 50 !== 0 || freePosition.y % 50 !== 0)
  await page.getByTestId('direct-rotate').waitFor()
  await dragHandle('rotate', 44, 7)
  const snappedRotation = (await placed()).rotation
  assert.notEqual(snappedRotation, 30)
  assert.equal(Math.abs(snappedRotation % 15), 0)
  await page.keyboard.down('Alt')
  await dragHandle('rotate', -31, 12)
  await page.keyboard.up('Alt')
  assert.notEqual(Math.abs((await placed()).rotation % 15), 0)
  await page.getByTestId('scene-fit').click()
  const fromAbove = await footprint()
  await page.getByTestId('scene-top').click()
  assert.deepEqual(await footprint(), fromAbove)

  await page.evaluate(async () => {
    const { THREE } = window.__facilityView
    const { GLTFExporter } =
      await import('/node_modules/three/examples/jsm/exporters/GLTFExporter.js')
    const { useFacilityEditor } = await import('/src/features/facility-editor/model/studio.ts')
    const lens = new THREE.Mesh(
      new THREE.BoxGeometry(2, 0.06, 0.04),
      new THREE.MeshStandardMaterial({ name: 'Diffused lamp lens' }),
    )
    const binary = await new GLTFExporter().parseAsync(lens, { binary: true })
    const data = btoa(String.fromCharCode(...new Uint8Array(binary)))
    const assets = ['18_track_spotlight.glb', '19_linear_led.glb'].map((sourceName, index) => ({
      id: 'light-' + index,
      name: sourceName,
      kind: 'equipment',
      parts: [],
      glb: { data, size: { x: 2000, y: 40, z: 60 }, sourceName },
    }))
    const instances = assets.flatMap(({ id }, index) =>
      Array.from({ length: 4 }, (_, fixture) => ({
        id: id + '-fixture-' + fixture,
        assetId: id,
        name: id,
        rotation: 90,
        position: { x: index * 4000 + fixture * 2500, y: 2000, z: 3700 },
      })),
    )
    const floors = [
      {
        id: 'light-floor',
        name: 'Lighting fixture floor',
        color: '#c9c9c9',
        material: 'showroom-epoxy',
        rotation: 0,
        repeatMm: 4800,
        points: [
          { x: 0, y: 0 },
          { x: 12000, y: 0 },
          { x: 12000, y: 8000 },
          { x: 0, y: 8000 },
        ],
      },
    ]
    const studio = useFacilityEditor()
    studio.load(
      JSON.stringify({ ...studio.document, assets, instances, floors }),
      'fixtures.map3d.json',
    )
  })
  await page.waitForFunction(() => {
    const { scene } = window.__facilityView
    const group = scene.getObjectByName('showroom-fixtures')
    const lights = group.children
    const map = scene.getObjectByName('Lighting fixture floor')?.material.lightMap
    return (
      lights.some((light) => light.isSpotLight && light.userData.temperature === 2000) &&
      lights.some(
        (light) =>
          light.isRectAreaLight &&
          light.userData.temperature === 6000 &&
          Math.abs(light.width - 2) < 0.00001 &&
          Math.abs(light.rotation.z - Math.PI / 2) < 0.00001,
      ) &&
      scene.environmentIntensity === 0.22 &&
      scene.children.filter(
        (child) => child.isDirectionalLight && child.visible && child.castShadow,
      ).length === 1 &&
      lights.length === 8 &&
      group.visible &&
      !!scene.environment &&
      map?.channel === 1 &&
      lights.every((light) => light.visible && light.layers.mask === 0)
    )
  })
  // 조명 전환 시 바닥 반사와 그림자 셰이더의 깊이 텍스처 연결 검증
  assert.equal(await page.evaluate(() => window.__facilityView.renderer.getContext().getError()), 0)
  const bakedId = await page.evaluate(
    () =>
      window.__facilityView.scene.getObjectByName('Lighting fixture floor').material.lightMap.uuid,
  )
  assert.equal(await page.getByTestId('facility-realtime-reflections').count(), 0)
  const lampView = await page
    .getByTestId('facility-canvas')
    .locator('canvas[data-engine]')
    .boundingBox()
  await page.mouse.move(lampView.x + lampView.width * 0.45, lampView.y + lampView.height * 0.5)
  await page.mouse.down({ button: 'right' })
  await page.mouse.move(lampView.x + lampView.width * 0.65, lampView.y + lampView.height * 0.44, {
    steps: 4,
  })
  await page.mouse.up({ button: 'right' })
  assert.deepEqual(
    await page.evaluate(() => {
      const { scene } = window.__facilityView
      return {
        bakedId: scene.getObjectByName('Lighting fixture floor').material.lightMap.uuid,
        lights: scene.getObjectByName('showroom-fixtures').children.filter((light) => light.visible)
          .length,
      }
    }),
    { bakedId, lights: 8 },
  )
  await page.getByRole('button', { name: 'GLB 모델 카탈로그', exact: true }).click()
  await page.getByTestId('model-catalog').getByRole('button', { name: '조명', exact: true }).click()
  await page.getByTestId('catalog-light-edit-light-0').click()
  const temperatureInput = page.getByTestId('glb-light-temperature').locator('input')
  assert.equal(await temperatureInput.inputValue(), '2000')
  await temperatureInput.fill('950')
  assert.equal(await page.getByTestId('catalog-light-save').isDisabled(), true)
  await temperatureInput.fill('2700')
  await page.getByTestId('catalog-light-save').click()
  await page.waitForFunction((previous) => {
    const { scene } = window.__facilityView
    return (
      scene
        .getObjectByName('showroom-fixtures')
        .children.some((light) => light.isSpotLight && light.userData.temperature === 2700) &&
      scene.getObjectByName('Lighting fixture floor').material.lightMap.uuid !== previous
    )
  }, bakedId)
  await chooseGlb('robot')
  await nameInput.fill('Custom light')
  await temperatureInput.fill('5300')
  await registerGlb.click()
  await page.getByTestId('catalog-close').click()
  const [lightingDownload] = await Promise.all([
    page.waitForEvent('download'),
    ribbonCommand('File', 'scene-save'),
  ])
  const lightingProject = embeddedFixture(await readSceneDownload(lightingDownload))
  const defaultAngles = { direction: 0, tilt: 0, beamAngle: 80, penumbra: 0.65 }
  assert.deepEqual(lightingProject.assets.find((asset) => asset.id === 'light-0').light, {
    kind: 'spot',
    temperature: 2700,
    ...defaultAngles,
  })
  assert.deepEqual(lightingProject.assets.find((asset) => asset.name === 'Custom light').light, {
    kind: 'spot',
    temperature: 5300,
    ...defaultAngles,
  })
  await fs.writeFile(path.join(output, 'lighting.map3d.json'), JSON.stringify(lightingProject))
  await page.evaluate(async () => {
    const { useFacilityEditor } = await import('/src/features/facility-editor/model/studio.ts')
    const studio = useFacilityEditor()
    studio.load(JSON.stringify({ ...studio.document, instances: [] }), 'empty-fixtures.map3d.json')
  })
  await page.waitForFunction(() => {
    const { scene } = window.__facilityView
    return (
      scene.getObjectByName('showroom-fixtures').children.length === 0 &&
      scene.environmentIntensity === 0.5 &&
      !scene.getObjectByName('Lighting fixture floor').material.lightMap
    )
  })

  /** 회전된 벽에서 표면과 개구부 부착이 같은 편집 이력에 남는지 검증 */
  {
    await page.getByTestId('facility-equipment-mode').click()
    const mountedFixture = {
      ...originalGlb,
      id: 'wall-attachment-fixture',
      name: 'Wall attachment fixture',
      glb: { ...originalGlb.glb, size: { x: 800, y: 240, z: 900 } },
    }
    const fixtureLight = lightingProject.assets.find((asset) => asset.id === 'light-0')
    await page.evaluate(
      async ({ asset, light }) => {
        const { useFacilityEditor } = await import('/src/features/facility-editor/model/studio.ts')
        const { createInteriorModel } = await import('/src/entities/facility/index.ts')
        const studio = useFacilityEditor()
        const wall = createInteriorModel('wall')
        const ceiling = createInteriorModel('ceiling')
        studio.load(
          JSON.stringify({
            ...studio.document,
            floors: [],
            assets: [wall, ceiling, asset, light],
            instances: [
              {
                id: 'wall-host',
                assetId: wall.id,
                name: 'Wall host',
                position: { x: 13000, y: 9000, z: 0 },
                rotation: 28,
                scale: { x: 2, y: 1, z: 1 },
                cutawayRole: 'wall',
              },
              {
                id: 'ceiling-host',
                assetId: ceiling.id,
                name: 'Ceiling host',
                position: { x: 16500, y: 10500, z: 4500 },
                rotation: 0,
                cutawayRole: 'ceiling',
              },
              {
                id: 'attached-light',
                assetId: light.id,
                name: 'Attached light',
                position: { x: 16500, y: 10500, z: 4300 },
                rotation: 0,
                attachedTo: 'ceiling-host',
              },
            ],
          }),
          'wall-mount-fixture.map3d.json',
        )
        studio.selectedAssetId = asset.id
      },
      { asset: mountedFixture, light: fixtureLight },
    )
    const explorer = page.getByRole('region', { name: 'Scene Explorer' })
    const wallBranch = explorer.locator('[data-scene-branch=wall-host]')
    const ceilingBranch = explorer.locator('[data-scene-branch=ceiling-host]')
    await ceilingBranch.getByRole('button', { name: /Attached light/ }).waitFor()
    assert.equal(
      await explorer
        .locator('[data-scene-branch=lighting]')
        .getByRole('button', { name: /Attached light/ })
        .count(),
      0,
    )
    await page.getByTestId('facility-building-mode').click()
    await page.getByTestId('facility-snap-step').selectOption('100')
    /** 벽면 기준 좌표 계산 */
    const wallPoint = (x, z) =>
      page.evaluate(
        ([x, z]) => {
          const { THREE, camera, renderer } = window.__facilityView
          const a = (28 * Math.PI) / 180
          /** 월드 공간 좌표 환산 */
          const world = (u, v, height) =>
            new THREE.Vector3(
              13 + u * Math.cos(a) - v * Math.sin(a),
              9 + u * Math.sin(a) + v * Math.cos(a),
              height,
            )
          camera.position.copy(world(0, -11, 4.3))
          camera.lookAt(world(0, 0, 1.4))
          camera.updateMatrixWorld()
          const point = world(x / 1000, -0.075, z / 1000).project(camera)
          const rect = renderer.domElement.getBoundingClientRect()
          return [
            rect.left + ((point.x + 1) * rect.width) / 2,
            rect.top + ((1 - point.y) * rect.height) / 2,
          ]
        },
        [x, z],
      )
    // 회전된 벽에서 드래그 시작 평면과 실측 치수 및 실행 취소 검증
    await page.getByTestId('interior-opening').click()
    await page.mouse.move(...(await wallPoint(-1000, 500)))
    await page.mouse.down()
    await page.mouse.move(...(await wallPoint(1000, 2000)), { steps: 5 })
    await page.getByTestId('placement-dimensions').waitFor()
    await page.mouse.up()
    const cut = (await placed()).wallDoors[0]
    assert.equal(cut.kind, 'opening')
    assert.deepEqual([cut.width, cut.height, cut.sill, cut.offset], [2000, 1500, 500, 0])
    // 회전된 벽의 오른쪽 조절점만 이동한 뒤 원래 절삭 치수로 복원
    await page.getByTestId('opening-3d-e').hover()
    await page.mouse.down()
    await page.mouse.move(...(await wallPoint(1500, 1250)), { steps: 5 })
    await page.mouse.up()
    const expanded = (await placed()).wallDoors[0]
    assert.deepEqual([expanded.width, expanded.offset], [2500, 250])
    await page.getByTestId('scene-undo').click()
    await page.getByTestId('scene-undo').click()
    await page.getByTestId('scene-redo').click()
    await page.evaluate(async () => {
      const studio = (
        await import('/src/features/facility-editor/model/studio.ts')
      ).useFacilityEditor()
      const wall = studio.document.instances.find((item) => item.id === 'wall-host')
      if (wall.wallDoors[0].kind !== 'opening') throw new Error('빈 개구부 복원 실패')
    })
    await page.getByTestId('scene-undo').click()
    await page.getByTestId('wall-mount-tool').click()
    await page.mouse.move(...(await wallPoint(-1337, 1585)))
    await page.waitForFunction(() => {
      const { scene } = window.__facilityView
      return (
        scene.getObjectByName('facility-wall-mount-preview').visible &&
        scene.getObjectByName('facility-wall-mount-outline').visible
      )
    })
    /** 배치 미리보기 상태 조회 */
    const ghost = () =>
      page.evaluate(() =>
        window.__facilityView.scene
          .getObjectByName('facility-wall-mount-preview')
          .position.toArray(),
      )
    const snapped = await ghost()
    assert.equal(Math.round(snapped[2] * 1000), 1100)
    await page.keyboard.down('Alt')
    await page.waitForFunction(
      (z) =>
        Math.abs(
          window.__facilityView.scene.getObjectByName('facility-wall-mount-preview').position.z - z,
        ) > 0.02,
      snapped[2],
    )
    const free = await ghost()
    await page.mouse.down()
    await page.mouse.up()
    await page.keyboard.up('Alt')
    const mounted = await placed()
    assert.equal(mounted.attachedTo, 'wall-host')
    assert.equal(mounted.rotation, 28)
    assert.ok(Math.abs(mounted.position.z / 1000 - free[2]) < 0.00001)
    /** 기준 객체의 로컬 좌표 환산 */
    const toLocal = (p, x, y, angle) => {
      const theta = (angle * Math.PI) / 180
      return [
        Math.cos(theta) * (p.x - x) + Math.sin(theta) * (p.y - y),
        Math.cos(theta) * (p.y - y) - Math.sin(theta) * (p.x - x),
      ]
    }
    const surface = toLocal(mounted.position, 13000, 9000, 28)
    assert.ok(Math.abs(surface[1] + 195) < 0.001)
    const mountedRow = wallBranch.getByRole('button', { name: /Wall attachment fixture/ })
    assert.equal(await mountedRow.getAttribute('aria-pressed'), 'true')
    await page.getByTestId('edit-wall-mounted-object').click()
    const wallBoard = page.getByTestId('wall-elevation-board')
    const mountedMarker = wallBoard
      .getByTestId('wall-mounted-object')
      .filter({ hasText: 'Wall attachment fixture' })
    await mountedMarker.waitFor()
    assert.equal(await mountedMarker.getAttribute('aria-pressed'), 'true')
    const elevationBox = await wallBoard.boundingBox()
    /** 부착된 객체 상태 조회 */
    const readMounted = () =>
      page.evaluate(async (id) => {
        const { useFacilityEditor } = await import('/src/features/facility-editor/model/studio.ts')
        return structuredClone(
          useFacilityEditor().document.instances.find((instance) => instance.id === id),
        )
      }, mounted.id)
    await dragElement(mountedMarker, elevationBox.width * 0.1, -elevationBox.height * 0.04)
    const dragged = await readMounted()
    const draggedLocal = toLocal(dragged.position, 13000, 9000, 28)
    assert.equal(dragged.attachedTo, 'wall-host')
    assert.equal(dragged.rotation, mounted.rotation)
    assert.ok(Math.abs(draggedLocal[1] - surface[1]) < 0.001)
    assert.ok(draggedLocal[0] > surface[0] + 400)
    assert.ok(dragged.position.z > mounted.position.z + 50)
    await page.getByTestId('scene-undo').click()
    assert.deepEqual((await readMounted()).position, mounted.position)
    await page.getByTestId('scene-redo').click()
    assert.deepEqual((await readMounted()).position, dragged.position)
    await page.keyboard.down('Alt')
    await dragElement(mountedMarker, -elevationBox.width * 0.06, elevationBox.height * 0.05)
    await page.keyboard.up('Alt')
    const freeDrag = await readMounted()
    const freeLocal = toLocal(freeDrag.position, 13000, 9000, 28)
    assert.ok(freeLocal[0] < draggedLocal[0] - 250)
    assert.ok(freeDrag.position.z < dragged.position.z - 80)
    assert.ok(Math.abs(freeLocal[0] - Math.round(freeLocal[0] / 100) * 100) > 15)
    await page.getByTestId('scene-undo').click()
    await page.getByTestId('scene-undo').click()
    const markerBox = await mountedMarker.boundingBox()
    await page.mouse.move(markerBox.x + markerBox.width / 2, markerBox.y + markerBox.height / 2)
    await page.mouse.down()
    await page.mouse.move(markerBox.x - 30, markerBox.y + 30)
    await page.keyboard.press('Escape')
    await page.mouse.up()
    assert.deepEqual((await readMounted()).position, mounted.position)
    await page.getByTestId('building-structure-view').click()
    await page.getByTestId('wall-mounted-z').locator('input').fill('1300')
    await page.getByTestId('instance-apply').click()
    assert.equal((await placed()).position.z, 1300)
    await page.evaluate(async (id) => {
      const { useFacilityEditor } = await import('/src/features/facility-editor/model/studio.ts')
      useFacilityEditor().attachInstances([id], undefined)
    }, mounted.id)
    assert.equal((await placed()).attachedTo, undefined)
    await page.getByTestId('create-mounted-opening').click()
    assert.equal(await page.getByTestId('wall-elevation-board').count(), 0)
    assert.equal((await placed()).id, mounted.id)
    await page.getByTestId('edit-linked-opening').waitFor()
    const converted = await page.evaluate(async (id) => {
      const { useFacilityEditor } = await import('/src/features/facility-editor/model/studio.ts')
      const { instanceParts } = await import('/src/entities/facility/index.ts')
      const { instances, assets } = useFacilityEditor().document
      const model = instances.find((instance) => instance.id === id)
      const wall = instances.find((instance) => instance.id === model.attachedTo)
      const parts = instanceParts(
        assets.find(({ id }) => id === wall.assetId),
        wall,
      )
      return {
        opening: wall.wallDoors[0],
        bottom: model.position.z,
        onlyWallParts: parts.every(({ wall }) => wall),
      }
    }, mounted.id)
    assert.equal(converted.opening.modelId, mounted.id)
    assert.ok(Math.abs(converted.opening.offset - surface[0]) < 0.001)
    assert.equal(converted.bottom, 0)
    assert.equal(converted.onlyWallParts, true)
    await page.getByTestId('scene-undo').click()
    await page.getByTestId('building-structure-view').click()
    await page.evaluate(async (id) => {
      const { useFacilityEditor } = await import('/src/features/facility-editor/model/studio.ts')
      useFacilityEditor().attachInstances([id], 'wall-host')
    }, mounted.id)
    await ceilingBranch.locator('summary').click({ position: { x: 4, y: 8 } })
    await page.evaluate(async () => {
      const { useFacilityEditor } = await import('/src/features/facility-editor/model/studio.ts')
      useFacilityEditor().selectedId = 'attached-light'
    })
    assert.equal(await ceilingBranch.getAttribute('open'), '')
    await page.getByTestId('wall-mount-tool').click()
    await page.getByTestId('wall-mount-kind').selectOption('door')
    await page.mouse.move(...(await wallPoint(1400, 960)))
    await page.waitForFunction(
      () => window.__facilityView.scene.getObjectByName('facility-wall-mount-preview').visible,
    )
    await page.mouse.down()
    await page.mouse.up()
    const linked = await placed()
    /** 벽 구조 조회 */
    const readWall = () =>
      page.evaluate(async () => {
        const { useFacilityEditor } = await import('/src/features/facility-editor/model/studio.ts')
        const { instanceParts, exportFacilityFiles, importFacilityFiles } =
          await import('/src/entities/facility/index.ts')
        const studio = useFacilityEditor()
        const wall = studio.document.instances.find(({ id }) => id === 'wall-host')
        const wallAsset = studio.document.assets.find(({ id }) => id === wall.assetId)
        const parts = instanceParts(wallAsset, wall)
        const { layout, library } = exportFacilityFiles(studio.document)
        const restored = importFacilityFiles(JSON.stringify(layout), JSON.stringify(library))
        return {
          wall: structuredClone(wall),
          parts,
          instances: structuredClone(studio.document.instances),
          restored: restored.instances.find(({ id }) => id === wall.id),
        }
      })
    let mountedState = await readWall()
    assert.equal(mountedState.wall.wallDoors[0].modelId, linked.id)
    assert.equal(linked.position.z, 0)
    assert.ok(mountedState.parts.every((part) => part.wall))
    assert.deepEqual(mountedState.restored.wallDoors, mountedState.wall.wallDoors)
    await page.getByTestId('edit-linked-opening').click()
    const linkedDoor = page.getByRole('button', { name: '문 선택 또는 이동', exact: true })
    await linkedDoor.waitFor()
    const boardWidth = (await page.getByTestId('wall-elevation-board').boundingBox()).width
    await dragElement(linkedDoor, (-300 * boardWidth) / 6000, 0)
    mountedState = await readWall()
    const edited = mountedState.instances.find(({ id }) => id === linked.id)
    assert.ok(
      Math.abs(
        toLocal(edited.position, 13000, 9000, 28)[0] - mountedState.wall.wallDoors[0].offset,
      ) < 0.001,
    )
    const horizontalOffset = mountedState.wall.wallDoors[0].offset
    await dragElement(linkedDoor, 0, -elevationBox.height / 10)
    mountedState = await readWall()
    const raisedOpening = mountedState.wall.wallDoors[0]
    const raisedModel = mountedState.instances.find(({ id }) => id === linked.id)
    assert.equal(raisedOpening.offset, horizontalOffset)
    assert.ok(raisedOpening.sill > 100)
    assert.equal(raisedModel.attachedTo, 'wall-host')
    assert.equal(raisedModel.position.z, raisedOpening.sill)
    assert.equal(
      mountedState.parts.find(({ name }) => name === '하부 벽체').size.z,
      raisedOpening.sill,
    )
    assert.deepEqual(mountedState.restored.wallDoors, mountedState.wall.wallDoors)
    await page.getByTestId('wall-door-apply').click()
    assert.deepEqual((await readWall()).wall.wallDoors, mountedState.wall.wallDoors)
    await page.getByTestId('wall-mount-tool').click()
    await page.getByTestId('wall-mount-kind').selectOption('window')
    const board = page.getByTestId('wall-elevation-board')
    const boardBox = await board.boundingBox()
    await page.mouse.move(boardBox.x + boardBox.width * 0.15, boardBox.y + boardBox.height * 0.28)
    await page.getByTestId('wall-mount-preview').waitFor()
    await page.mouse.down()
    await page.mouse.up()
    const windowPlacement = await placed()
    const windowOpening = (await readWall()).wall.wallDoors.find(({ kind }) => kind === 'window')
    assert.equal(windowOpening.modelId, windowPlacement.id)
    assert.ok(windowOpening.sill > 0)

    // 구조물의 복사와 일괄 크기 조절에서 연결된 개구부의 소유자와 배치 복원 검증
    const structureEdit = await page.evaluate(async () => {
      const { useFacilityEditor } = await import('/src/features/facility-editor/model/studio.ts')
      const studio = useFacilityEditor()
      const original = studio.document.instances
      const selection = ['wall-host', 'ceiling-host']
      studio.selectedIds = selection
      studio.copySelection([])
      studio.pasteSelection()
      const copies = studio.document.instances.slice(original.length)
      const copiedWall = copies.find((instance) => instance.cutawayRole === 'wall')
      const connectedToCopy = copiedWall.wallDoors.every(({ modelId }) =>
        copies.some((instance) => instance.id === modelId && instance.attachedTo === copiedWall.id),
      )
      studio.undo()
      const restoredCopy = studio.document.instances === original

      studio.selectedIds = selection
      studio.resizeSelection({ x: 0, y: 0, z: 0 }, 1.25, [])
      const wall = studio.document.instances.find(({ id }) => id === 'wall-host')
      const openings = wall.wallDoors.map(({ modelId, sill, height, width }) => {
        const model = studio.document.instances.find(({ id }) => id === modelId)
        return { modelId, sill, height, width, parent: model.attachedTo, z: model.position.z }
      })
      studio.undo()
      return {
        connectedToCopy,
        restoredCopy,
        restoredResize: studio.document.instances === original,
        openings,
      }
    })
    assert.ok(
      structureEdit.connectedToCopy && structureEdit.restoredCopy && structureEdit.restoredResize,
    )
    assert.equal(structureEdit.openings.length, 2)
    for (const [resized, original] of [
      [structureEdit.openings[0], windowOpening],
      [structureEdit.openings[1], raisedOpening],
    ]) {
      assert.equal(resized.modelId, original.modelId)
      assert.equal(resized.width, original.width * 1.25)
      assert.equal(resized.height, original.height * 1.25)
      assert.equal(resized.z, original.sill * 1.25)
      assert.equal(resized.parent, 'wall-host')
    }
    await page.evaluate(async () => {
      const { useFacilityEditor } = await import('/src/features/facility-editor/model/studio.ts')
      useFacilityEditor().updateInstance('wall-host', {
        position: { x: 13500, y: 9400, z: 12 },
        rotation: 58,
      })
    })
    mountedState = await readWall()
    const followed = mountedState.instances.find(({ id }) => id === mounted.id)
    const relative = toLocal(followed.position, 13500, 9400, 58)
    assert.ok(Math.abs(relative[0] - surface[0]) < 0.001)
    assert.ok(Math.abs(relative[1] - surface[1]) < 0.001)
    assert.equal(followed.rotation, 58)
    await page.getByTestId('scene-undo').click()
    assert.equal((await readWall()).wall.rotation, 28)
    await page.getByTestId('scene-redo').click()
    assert.equal((await readWall()).wall.rotation, 58)
    await page.getByTestId('building-structure-view').click()
    await page.getByTestId('wall-mount-tool').click()
    await page.keyboard.press('Escape')
    assert.equal(await page.getByTestId('wall-mount-tool').getAttribute('aria-pressed'), 'false')
  }

  // 제작 화면의 치수와 배치된 모델의 공유 데이터 일치 검증
  {
    await page.getByTestId('facility-equipment-mode').click()
    await selectRibbon('Facility')
    await replaceLibrary([])
    await page.getByTestId('scene-top').click()
    await page.getByTestId('scene-fit').click()
    await page.getByTestId('new-model').click()
    const preview = page.getByTestId('designer-preview')
    await preview.locator('canvas').waitFor()
    await page.waitForFunction(() => !!window.__sketchView)
    /** 제작 화면의 모델 좌표를 실제 마우스 입력 위치로 투영 */
    const projectPoint = async (xyz) =>
      page.evaluate((values) => {
        const { THREE, renderer, camera } = window.__sketchView
        const point = new THREE.Vector3(...values).multiplyScalar(0.001).project(camera)
        const box = renderer.domElement.getBoundingClientRect()
        return [
          box.left + ((1 + point.x) * box.width) / 2,
          box.top + ((1 - point.y) * box.height) / 2,
        ]
      }, xyz)
    /** 평면 위에서 스케치 또는 면 이동 동작 재현 */
    const drawProfile = async (mode, from, to, abort = false) => {
      await page.getByTestId('sketch-' + mode).click()
      await page.mouse.move(...(await projectPoint(from)))
      await page.mouse.down()
      await page.mouse.move(...(await projectPoint(to)), { steps: 8 })
      await page.getByTestId('sketch-guide').filter({ hasText: /mm/ }).waitFor({ timeout: 4000 })
      if (abort) await page.keyboard.press('Escape')
      await page.mouse.up()
    }
    const depth = page.getByTestId('sketch-depth').locator('input')
    await depth.fill('200')
    await drawProfile('rectangle', [-600, -400, 0], [600, 400, 0])
    /** 현재 선택한 부품의 축별 치수 조회 */
    const size = async (axis) =>
      Number(
        await page
          .getByTestId('part-size-' + axis)
          .locator('input')
          .inputValue(),
      )
    assert.equal(await size('z'), 200)
    await drawProfile('pull', [0, 0, 200], [0, 0, 430])
    assert.equal(await size('z'), 430)
    const base =
      Number(await page.getByTestId('part-position-z').locator('input').inputValue()) -
      (await size('z')) / 2
    assert.ok(Math.abs(base) < 0.01)
    await page.getByTestId('designer-undo').click()
    assert.equal(await size('z'), 200)
    // 옆면을 기준으로 돌출한 원통 중심이 높이의 절반만큼 바깥으로 이동하는지 검증
    await drawProfile('circle', [0, -400, 100], [100, -400, 100])
    assert.equal(
      Number(await page.getByTestId('part-position-y').locator('input').inputValue()),
      -500,
    )
    await page.getByTestId('designer-undo').click()
    await drawProfile('circle', [0, 0, 200], [200, 0, 200], true)
    assert.equal(await page.getByTestId('designer-part-count').textContent(), '1')
    await depth.fill('340')
    await drawProfile('circle', [0, 0, 200], [200, 0, 200])
    assert.equal(await size('x'), await size('y'))
    assert.equal(await size('z'), 340)
    assert.equal(await page.getByTestId('designer-part-count').textContent(), '2')
    assert.equal(
      Number(await page.getByTestId('part-position-z').locator('input').inputValue()),
      370,
    )
    await page.screenshot({ path: path.join(output, 'designed.png') })
    await page.getByTestId('model-apply-place').click()
    await page.getByTestId('model-designer').waitFor({ state: 'hidden' })
    await page.getByTestId('facility-canvas').locator('canvas[data-engine]').click()
    const result = await page.evaluate(async () => {
      const studio = (
        await import('/src/features/facility-editor/model/studio.ts')
      ).useFacilityEditor()
      return studio.document.assets.find((a) => a.id === studio.selected?.assetId)?.parts
    })
    assert.deepEqual(
      result.map((item) => item.shape),
      ['box', 'cylinder'],
    )
    assert.deepEqual(result[0].size, { x: 1200, y: 800, z: 200 })
    assert.deepEqual(result[1].size, { x: 400, y: 400, z: 340 })
  }

  // 평면 치수 입력과 연속 벽, 사각 벽 및 천장 일괄 배치 검증
  {
    await replaceLibrary(lightingProject.assets.filter((asset) => asset.id === 'light-0'))
    await page.getByTestId('facility-building-mode').click()
    await selectRibbon('Building')
    await page.getByTestId('scene-top').click()
    await page.getByTestId('scene-fit').click()
    /** 현재 문서의 배치와 부착 관계 조회 */
    const instances = () =>
      page.evaluate(async () => {
        const { useFacilityEditor } = await import('/src/features/facility-editor/model/studio.ts')
        return useFacilityEditor().document.instances
      })
    /** 시작점 클릭 후 임시 치수가 표시된 캔버스에 실측값 입력 */
    const enterSize = async (x, y, value) => {
      await page.mouse.move(...(await screenPoint([x, y, 0])), { steps: 4 })
      const guide = page.getByTestId('plan-dimensions')
      await guide.filter({ hasText: /mm/ }).waitFor()
      await page.keyboard.type(value)
      await guide.filter({ hasText: 'Enter 확정' }).waitFor()
      await page.keyboard.press('Enter')
    }
    await page.getByTestId('interior-wall').click()
    await page.getByTestId('wall-chain').click()
    await page.mouse.click(...(await screenPoint([9000, 10000, 0])))
    await enterSize(15000, 10400, '6400')
    await enterSize(15500, 17000, '4800')
    const walls = await instances()
    assert.equal(walls.length, 2)
    assert.equal(walls[1].rotation, 90)
    assert.equal(walls[1].position.x, walls[0].position.x + 3200)
    await page.getByTestId('wall-rectangle').click()
    await page.mouse.click(...(await screenPoint([19000, 8000, 0])))
    await enterSize(28000, 14300, '10000,6000')
    assert.deepEqual(
      (await instances())
        .slice(2)
        .map((w) => Math.round(w.scale.x * 3000))
        .sort((a, b) => a - b),
      [6000, 6000, 10000, 10000],
    )
    await page.getByTestId('scene-undo').click()
    assert.equal((await instances()).length, 2)
    await page.getByTestId('scene-redo').click()
    assert.equal((await instances()).length, 6)
    for (const tool of ['floor-rectangle', 'place-ceiling']) {
      await page.getByTestId(tool).click()
      await page.mouse.click(...(await screenPoint([6000, 6000, 0])))
      await enterSize(18000, 13000, '12000,8000')
      if (tool === 'floor-rectangle')
        assert.equal(await page.getByTestId('floor-width').locator('input').inputValue(), '12000')
    }
    const ceiling = await placed()
    assert.equal(ceiling.cutawayRole, 'ceiling')
    assert.equal(ceiling.scale.y * 3000, 8000)
    await selectRibbon('Lighting')
    await page.getByTestId('lamp-ceiling').click()
    await page.getByRole('listbox').getByRole('option').first().click()
    await page.getByTestId('light-fill-ceiling').click()
    /** 천장에 실제 연결된 조명만 조회 */
    const attached = async () =>
      (await instances()).filter((item) => item.attachedTo === ceiling.id)
    assert.equal((await attached()).length, 24)
    await page.getByTestId('light-brightness').locator('input').fill('65')
    await page.getByTestId('lamps-apply').click()
    assert.ok((await attached()).every((item) => item.light.brightness === 65))
    await page.getByTestId('scene-undo').click()
    assert.equal((await attached()).length, 24)
    await page.getByTestId('scene-undo').click()
    assert.equal((await attached()).length, 0)
  }

  // 리본에서 그린 윤곽이 실제 입체와 가공 이력으로 저장되는지 검증
  {
    await replaceLibrary([])
    await selectRibbon('Building')
    await page.getByTestId('scene-top').click()
    const panel = page.getByRole('toolbar', { name: 'Building 명령', exact: true })
    for (const id of [
      'interior-wall',
      'interior-door',
      'floor-rectangle',
      'place-ceiling',
      'building-wall-view',
    ]) {
      assert.equal(await panel.getByTestId(id).count(), 0)
      await page.getByTestId(id).waitFor()
    }
    const canvas = facilityCanvas.locator('canvas').first()
    const bounds = await canvas.boundingBox()
    const x = Math.round(bounds.x + bounds.width / 2)
    const y = Math.round(bounds.y + bounds.height / 2)
    /** 도구의 실측 입력값 변경과 반영 */
    const setSize = async (id, size) => {
      const input = page.getByTestId(id).locator('input').first()
      await input.fill(String(size))
      await input.blur()
    }
    await panel.getByTestId('building-rectangle').click()
    await setSize('building-depth', 1600)
    await page.mouse.click(x, y)
    await page.keyboard.type('6000,4000')
    await page.keyboard.press('Enter')
    await page.getByTestId('solid-properties').waitFor()
    const part = await placed()
    assert.equal(part.solid.features[0].depth, 1600)
    await panel.getByTestId('building-pull').click()
    await setSize('building-depth', 2200)
    await page.getByTestId('building-apply').click()
    await page.getByTestId('building-input').waitFor({ state: 'hidden' })
    const raised = await placed()
    assert.equal(raised.id, part.id)
    assert.equal(raised.solid.features[0].depth, 2200)
    await page.waitForFunction((id) => {
      let found = false
      window.__facilityView.scene.traverse((obj) => {
        if (obj.userData.ids?.includes(id) && obj.isInstancedMesh) found = true
      })
      return found
    }, part.id)
    await panel.getByTestId('building-circle').click()
    await page.getByTestId('building-operation').locator('.v-field').click()
    await page.getByRole('option', { name: '관통', exact: true }).click()
    const middle = await screenPoint([part.position.x, part.position.y, 2200])
    await page.mouse.click(...middle)
    await page.keyboard.type('800')
    await page.keyboard.press('Enter')
    await page.getByTestId('building-input').waitFor({ state: 'hidden', timeout: 8000 })
    const opened = await placed()
    assert.equal(opened.solid.features.length, 2)
    assert.ok(opened.solid.features[1].cut)
    assert.equal(opened.solid.features[1].through, true)
    const { computeMeshVolume } = await import('three-bvh-csg')
    const { GLTFLoader } = await import('three/examples/jsm/loaders/GLTFLoader.js')
    const glb = await page.evaluate(async () => {
      const { useFacilityEditor } = await import('/src/features/facility-editor/model/studio.ts')
      const studio = useFacilityEditor()
      return studio.document.assets.find((a) => a.id === studio.selected.assetId).glb.data
    })
    const bytes = Buffer.from(glb, 'base64')
    const decoded = await new GLTFLoader().parseAsync(
      bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
      '',
    )
    const volume = computeMeshVolume(decoded.scene.children[0]) * 1e9
    assert.ok(
      Math.abs(volume - (6000 * 4000 - Math.PI * 800 ** 2) * 2200) < 6000 * 4000 * 2200 * 0.001,
    )
    // 기존 관통 가공보다 큰 높이로 변경한 뒤 윗면과 관통 깊이 및 복원 결과 확인
    await panel.getByTestId('building-pull').click()
    await setSize('building-depth', 9000)
    await page.getByTestId('building-apply').click()
    await page.getByTestId('building-input').waitFor({ state: 'hidden' })
    const edited = await placed()
    assert.ok(Math.abs(edited.solid.features[1].origin.z - 9000) < 0.1)
    assert.ok(edited.solid.features[1].depth > 9000)
    await page.getByTestId('scene-undo').click()
    assert.equal(await placed(), undefined)
    await page.locator(`[data-scene-id="${opened.id}"]`).click()
    assert.deepEqual((await placed()).solid, opened.solid)
    await panel.getByTestId('building-array').click()
    await setSize('building-dx', 7500)
    await page.getByTestId('building-apply').click()
    assert.equal(await page.getByTestId('instance-count').textContent(), '2')
    await page.getByTestId('scene-undo').click()
    assert.equal(await page.getByTestId('instance-count').textContent(), '1')
    await page.getByTestId('scene-redo').click()
    await page.getByTestId('scene-fit').click()
    await page.screenshot({ path: path.join(output, 'building-solids.png') })
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      ribbonCommand('File', 'scene-save'),
    ])
    const saved = await readSceneDownload(download)
    assert.equal(saved.project.instances.length, 2)
    assert.equal(saved.project.instances[0].solid.features.length, 2)
    const embedded = embeddedFixture(saved)
    await fs.writeFile(path.join(output, 'solid-roundtrip.json'), JSON.stringify(embedded))
    await page.evaluate(async (doc) => {
      const { useFacilityEditor } = await import('/src/features/facility-editor/model/studio.ts')
      useFacilityEditor().load(JSON.stringify(doc), 'solid-roundtrip.json')
    }, embedded)
    await page.getByRole('button', { name: '기준층 편집 잠금' }).click()
    const protectedEdit = await page.evaluate(async () => {
      const { useFacilityEditor } = await import('/src/features/facility-editor/model/studio.ts')
      const studio = useFacilityEditor()
      const original = studio.document
      try {
        studio.updateInstance(original.instances[0].id, { name: '변경' })
      } catch {
        return original === studio.document && studio.past.length === 0
      }
      return false
    })
    assert.equal(protectedEdit, true)

    /** 새 GLB가 장면에 반영된 후 실제 치수 반환 */
    const renderedSize = async (item) => {
      const size = await page.evaluate(async (assetId) => {
        const { useFacilityEditor } = await import('/src/features/facility-editor/model/studio.ts')
        return useFacilityEditor().document.assets.find((asset) => asset.id === assetId).glb.size
      }, item.assetId)
      await page.waitForFunction(
        ({ id, size }) => {
          const { scene, THREE } = window.__facilityView
          let found = false
          scene.traverse((obj) => {
            if (!obj.isInstancedMesh || !obj.userData.ids?.includes(id)) return
            const box = new THREE.Box3().setFromObject(obj)
            const extent = box.getSize(new THREE.Vector3()).multiplyScalar(1000)
            found ||= extent.distanceTo(size) < 1
          })
          return found
        },
        { id: item.id, size },
      )
      return size
    }

    /** 입력 확정 후 비동기 메시 교체 대기 */
    const applyEdit = async () => {
      await page.getByTestId('building-apply').click()
      await page.getByTestId('building-input').waitFor({ state: 'hidden' })
      return placed()
    }

    // 관통 구멍의 모서리 근처에 생기는 짧은 삼각형이 선택 면의 꼭짓점을 없애지 않는지 검증
    const innerFaces = await page.evaluate(async () => {
      const { THREE } = window.__facilityView
      const { buildSolid, moveSolidFace } =
        await import('/src/entities/facility/lib/buildingSolid.ts')
      const { faceRegion } = await import('/src/entities/facility/lib/buildingFace.ts')
      const { profileSelection } =
        await import('/src/widgets/facility-studio/lib/buildingProjection.ts')
      const rectangle = (width, height) => [
        { x: 0, y: 0 },
        { x: width, y: 0 },
        { x: width, y: height },
        { x: 0, y: height },
      ]
      const base = {
        origin: { x: -3500, y: -2250, z: 0 },
        normal: { x: 0, y: 0, z: 1 },
        horizontal: { x: 1, y: 0, z: 0 },
        points: rectangle(7000, 4500),
        cut: false,
        inset: 0,
        depth: 3000,
      }
      const hole = {
        ...base,
        origin: { x: -500, y: -500, z: 3000 },
        points: rectangle(1000, 1000),
        depth: 4000,
        cut: true,
      }
      const features = [base, hole]
      const part = { id: 'test', position: new THREE.Vector3(), rotation: 0, solid: { features } }
      const edge = [new THREE.Vector3(-500, -500, 3000), new THREE.Vector3(-500, 500, 3000)]
      const boundary = profileSelection(part, { id: part.id, kind: 'edge', edge })
      const geometry = buildSolid(features)
      const face = faceRegion(
        geometry,
        new THREE.Matrix4(),
        new THREE.Vector3(-500, 0, 1430),
        new THREE.Vector3(1, 0, 0),
      )
      geometry.dispose()
      const ranges = [-100, 100].map((distance) => {
        const result = buildSolid(moveSolidFace(features, face, distance, part))
        const mesh = new THREE.Mesh(result)
        const hits = [100, 1500, 2900].map(
          (z) =>
            new THREE.Raycaster(
              new THREE.Vector3(0, 0, z),
              new THREE.Vector3(-1, 0, 0),
            ).intersectObject(mesh)[0]?.distance,
        )
        mesh.material.dispose()
        result.dispose()
        return hits
      })
      return { ranges, boundary }
    })
    assert.deepEqual(innerFaces.boundary, { index: 1, indices: [0, 3] })
    for (const [i, expected] of [600, 400].entries()) {
      assert.ok(innerFaces.ranges[i].every((value) => Math.abs(value - expected) < 0.01))
    }

    // 여섯 방향에서 선택한 면만 이동하고 반대쪽 기준면 유지
    await replaceLibrary([])
    await selectRibbon('Building')
    await page.getByTestId('scene-top').click()
    await panel.getByTestId('building-rectangle').click()
    await setSize('building-depth', 3000)
    await page.mouse.click(x, y)
    await page.keyboard.type('7000,4500')
    await page.keyboard.press('Enter')
    await page.getByTestId('solid-properties').waitFor()
    await page.getByTestId('scene-fit').click()
    for (const axis of ['y', 'x', 'z']) {
      for (const sign of [-1, 1]) {
        const before = await placed()
        const size = await renderedSize(before)
        const point = { ...before.position }
        point.z += size.z / 2
        point[axis] += (sign * size[axis]) / 2
        await panel.getByTestId('building-pull').click()
        await page.getByTestId(`building-view-${axis}-${sign}`).click()
        await page.mouse.click(...(await screenPoint([point.x, point.y, point.z])))
        await setSize('building-shift', sign * 300)
        const after = await applyEdit()
        const actual = await renderedSize(after)
        assert.equal(after.id, before.id)
        assert.ok(Math.abs(actual[axis] - size[axis] - sign * 300) < 0.01)
        const shift = axis === 'z' ? (sign < 0 ? 300 : 0) : 150
        assert.ok(Math.abs(after.position[axis] - before.position[axis] - shift) < 0.01)
      }
    }

    // 원호 벽체의 여러 분할면을 가로지르는 개구부와 외경 편집 검증
    await replaceLibrary([])
    await selectRibbon('Building')
    await page.getByTestId('scene-top').click()
    await panel.getByTestId('building-arc').click()
    await page.getByTestId('arc-wall').getByRole('checkbox').check({ force: true })
    await setSize('building-width', 250)
    await setSize('building-depth', 3400)
    await page.mouse.click(x, y)
    for (const input of ['4000,-4000', '4000,4000']) {
      await page.keyboard.type(input)
      await page.keyboard.press('Enter')
    }
    await page.getByTestId('solid-properties').waitFor()
    await page.getByTestId('scene-fit').click()
    const arc = await placed()
    const size = await renderedSize(arc)
    const center = arc.position
    const onArc = (z) => screenPoint([center.x + 180, center.y - size.y / 2, z])
    await page.getByTestId('interior-opening').click()
    await page.mouse.click(...(await onArc(1400)))
    await setSize('opening-width', 1600)
    await setSize('opening-height', 1300)
    await setSize('opening-sill', 950)
    const cut = await applyEdit()
    assert.equal(cut.solid.features[1].opening.width, 1600)
    await page.getByTestId('solid-properties').locator('summary').click()
    await page.getByTestId('edit-solid-opening').click()
    await setSize('opening-width', 2000)
    const adjusted = await applyEdit()
    assert.equal(adjusted.solid.features[1].opening.width, 2000)
    await renderedSize(adjusted)
    await panel.getByTestId('building-pull').click()
    await page.mouse.click(...(await onArc(2700)))
    await page.getByTestId('building-radial').waitFor()
    await setSize('building-shift', 300)
    const enlarged = await applyEdit()
    assert.equal(enlarged.id, arc.id)
    assert.equal(enlarged.solid.features.length, 2)
    assert.deepEqual(enlarged.solid.features[1].opening, adjusted.solid.features[1].opening)
    const larger = await renderedSize(enlarged)
    assert.ok(Math.abs(larger.x - size.x - 600) < 1)
    const occluded = await page.evaluate(({ id, position }) => {
      const { scene, THREE } = window.__facilityView
      const bodies = []
      scene.traverse((obj) => {
        if (obj.isInstancedMesh && obj.userData.ids?.includes(id)) bodies.push(obj)
      })
      return [500, 1500, 2700].map((z) => {
        const start = new THREE.Vector3(position.x / 1000, position.y / 1000 - 5, z / 1000)
        return (
          new THREE.Raycaster(start, new THREE.Vector3(0, 1, 0)).intersectObjects(bodies).length > 0
        )
      })
    }, enlarged)
    assert.deepEqual(occluded, [true, false, true])
    await page.screenshot({ path: path.join(output, 'curve-wall.png') })
    const [curveDownload] = await Promise.all([
      page.waitForEvent('download'),
      ribbonCommand('File', 'scene-save'),
    ])
    const curveDocument = embeddedFixture(await readSceneDownload(curveDownload))
    assert.deepEqual(curveDocument.instances[0].solid, enlarged.solid)
    await fs.writeFile(path.join(output, 'curve-roundtrip.json'), JSON.stringify(curveDocument))

    // 저장본에서 개구부 하단만 들어 올리고 윗면과 나머지 이력 유지
    await page.evaluate(async (doc) => {
      const { useFacilityEditor } = await import('/src/features/facility-editor/model/studio.ts')
      useFacilityEditor().load(JSON.stringify(doc), 'curve-roundtrip.json')
    }, curveDocument)
    await page.locator(`[data-scene-id="${enlarged.id}"]`).click()
    await page.getByTestId('scene-fit').click()
    await renderedSize(enlarged)
    const originalOpening = enlarged.solid.features[1].opening
    const sillPoint = await screenPoint([
      enlarged.position.x,
      enlarged.position.y - larger.y / 2 + 230,
      originalOpening.sill,
    ])
    await panel.getByTestId('building-pull').click()
    await page.mouse.click(...sillPoint)
    await setSize('building-shift', 100)
    const changed = await applyEdit()
    assert.equal(changed.solid.features.length, 2)
    assert.deepEqual(changed.solid.features[1].opening, {
      ...originalOpening,
      sill: originalOpening.sill + 100,
      height: originalOpening.height - 100,
    })
    await page.getByTestId('scene-undo').click()
    await page.locator(`[data-scene-id="${enlarged.id}"]`).click()
    assert.deepEqual((await placed()).solid, enlarged.solid)

    // 직선 부재의 기존 벽체 편집기 진입과 취소 및 개구부 호환 확인
    await replaceLibrary([])
    await selectRibbon('Building')
    await page.getByTestId('scene-top').click()
    await panel.getByTestId('building-rectangle').click()
    await setSize('building-depth', 3200)
    await page.mouse.click(x, y)
    await page.keyboard.type('9000,200')
    await page.keyboard.press('Enter')
    const convert = page.getByTestId('solid-wall')
    await convert.waitFor()
    const sketch = await placed()
    await convert.click()
    await page.getByRole('dialog').getByRole('button', { name: '취소', exact: true }).click()
    assert.deepEqual(await placed(), sketch)
    await convert.click()
    await page.getByRole('button', { name: '벽체로 변환', exact: true }).click()
    await page.getByTestId('wall-elevation-board').waitFor()
    await page.getByTestId('interior-window').click()
    await page.getByTestId('interior-door').click()
    const wall = await placed()
    assert.equal(wall.id, sketch.id)
    assert.deepEqual(wall.wallSource.features, sketch.solid.features)
    assert.equal(wall.wallSource.level, sketch.solid.level)
    // 기존 문서 계약에서 종류가 생략된 개구부는 기본 문으로 해석
    assert.deepEqual(wall.wallDoors.map((item) => item.kind ?? 'door').sort(), ['door', 'window'])
    await page.getByRole('button', { name: '문 선택 또는 이동', exact: true }).waitFor()
    await page.getByRole('button', { name: '창문 선택 또는 이동', exact: true }).waitFor()
    await page.screenshot({ path: path.join(output, 'sketch-wall.png') })
  }

  assert.deepEqual(errors, [])
  console.log(
    JSON.stringify({
      editor: true,
      buildingSolidCutArrayRoundTrip: true,
      buildingFaceShiftSixDirections: true,
      innerFaceAndProfileSelection: true,
      arcWallOpeningAndRadialResize: true,
      sketchExtrusionAndPlacement: true,
      facilityRulers: true,
      facilityGridToggle: true,
      catalog: 23,
      importedGlb: true,
      glbMillimeterSizeCorrection: true,
      catalogDragAndDrop: true,
      catalogBatchDeletion: true,
      catalogEmptySave: true,
      scaled: true,
      mouseSelectionMoveScale: true,
      anchoredResize: true,
      meshSelectionOutline: true,
      transformSnappingAndFootprints: true,
      wallDrawingFromPlan: true,
      wallEndSnapping: true,
      numericWallAndPanelDrawing: true,
      directOpeningResize: true,
      ceilingLightBatchUndo: true,
      wallMountHierarchyAndGlbOpening: true,
      showroomEpoxyFloor: true,
      showroomFixtureLighting: true,
      glbImportPreview: true,
      catalogRefreshPreservesPlacement: true,
      undoRedo: true,
      portableExport: true,
      errors,
    }),
  )
} finally {
  await browser.close()
}
