/**
 * 파일명: check-project-workflow.mjs
 * 설명: 프로젝트 시작과 명시적 저장 및 쇼룸 설계 알고리즘 회귀 검증
 * 작성자: 이희원
 * 작성일자: 2026-11-19
 */
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import { execFileSync } from 'node:child_process'
import { createServer } from 'vite'

const require = createRequire(import.meta.url)
const { chromium } = require('./playwright.cjs')
const { openMapFolder, readMapSample } = require('../dist-electron/map-files.cjs')
const { saveMapVersion, backupMapVersion } = require('../dist-electron/save-map.cjs')
const root = path.resolve(import.meta.dirname, '..')
const temporary = await fs.mkdtemp(path.join(os.tmpdir(), 'ts-mgs-project-'))
const server = await createServer({
  root,
  server: { host: '127.0.0.1', port: 0, watch: null, hmr: false },
})
await server.listen()
const browser = await chromium.launch({ headless: true, channel: 'msedge' })
try {
  const page = await browser.newPage()
  await page.addInitScript(() => {
    window.operations = []
    window.desktop = {
      apiVersion: 2,
      setDirty: () => {},
      restoreMapProject: async () => {
        window.operations.push('restore')
        return null
      },
      openMapFolder: async () => {
        window.operations.push('select')
        return { token: 'workspace', project: 'SHOW_ROOM' }
      },
      saveMap: async (content, name, options) => {
        window.operations.push({ content, name, options })
        return { name: '20261119_110000.jmapx', token: 'workspace' }
      },
    }
  })
  await page.goto(server.resolvedUrls.local[0], { waitUntil: 'networkidle' })
  assert.deepEqual(await page.evaluate(() => window.operations), ['restore', 'select'])
  const result = await page.evaluate(async () => {
    const { useEditor } = await import('/src/features/map-editor/index.ts')
    const { searchMgsTraining } = await import('/src/features/ai-assistant/index.ts')
    const { executeDrawingTool } = await import('/src/widgets/ai-assistant/model/drawingTools.ts')
    const { applyDrawingObjects, planDrawingRoute, supportedDimensionLine } =
      await import('/src/features/drawing-import/index.ts')
    const { previewLegacy } = await import('/src/entities/map/model/legacy.ts')
    const { planningEdges, serializeLegacy } =
      await import('/src/entities/map/model/legacyWriter.ts')
    const canvas = document.createElement('canvas')
    const image = canvas.toDataURL()
    const pixels = new Uint8ClampedArray(100 * 100 * 4).fill(255)
    for (let x = 20; x <= 80; x++) pixels.set([0, 0, 0, 255], (15 * 100 + x) * 4)
    const sampleLine = { axis: 'x', start: 200, end: 800, cross: 150, mm: 15000 }
    const evidence = { analysisWidth: 100, analysisHeight: 100, pixels }
    if (
      !supportedDimensionLine(evidence, sampleLine) ||
      supportedDimensionLine(evidence, { ...sampleLine, cross: 500 })
    )
      throw new Error('Reference evidence verification')
    const drawing = {
      id: 'showroom-fixture',
      name: '쇼룸.png',
      width: 796,
      height: 1061,
      image,
      visionImage: image,
    }
    // 서로 다른 주행 방향과 거리 보정 기준을 가진 연속 경로의 저장 형식 검증
    const mixed = planDrawingRoute(drawing, {
      waypoints: [
        { x: 100, y: 800 },
        { x: 700, y: 800 },
        { x: 700, y: 400 },
      ],
      segmentDirections: [0, 1],
      references: [{ axis: 'x', start: 100, end: 700, mm: 3000 }],
      spacingMm: 1500,
    }).map
    const directions = mixed.edges.map(({ direction }) => direction)
    if (directions.join(',') !== '0,0,1,1') throw Error('Mixed travel directions were discarded')
    if (mixed.nodes[3].y - mixed.nodes[2].y !== 1500)
      throw Error('The first interval of a partial span must keep the requested spacing')
    const serialized = serializeLegacy(mixed)
    const links = planningEdges(previewLegacy(serialized.content, 'mixed.jmapx', serialized.groups))
    if (
      links.get(2)?.some(({ target }) => target === 1) ||
      !links.get(4)?.some(({ target }) => target === 3)
    )
      throw Error('Mixed travel directions changed on native round trip')
    let blocked = false
    try {
      await executeDrawingTool(
        'generate_drawing_map',
        { drawingColor: 'blue' },
        new AbortController(),
        { ...drawing, colors: { blue: 120 }, vision: { directionMarkerColors: ['blue'] } },
        {
          internal: () => {
            throw Error('Unexpected edit')
          },
        },
      )
    } catch (error) {
      blocked = error.message.includes('방향 표식은 중심선 추적에 사용할 수 없습니다.')
    }
    if (!blocked) throw Error('Direction marker contours must not become roads')
    const text = {
      kind: 'text',
      status: 'accepted',
      x: 5,
      y: 10,
      width: 15,
      height: 20,
      rotation: 0,
      confidence: 0.8,
    }
    const labels = applyDrawingObjects(mixed, [
      { ...text, id: 'unreadable', label: ' ' },
      { ...text, id: 'legible', label: 'A1' },
    ]).shapes
    if (labels.map(({ text }) => text).join(',') !== 'A1')
      throw Error('Unreadable labels must not become map text')
    /** 도면 크기에 대한 좌표 정규화 */
    const normal = (x, y) => ({ x: (x * 1000) / drawing.width, y: (y * 1000) / drawing.height })
    const request = {
      waypoints: [
        [364, 816],
        [364, 728],
        [364, 660],
        [364, 592],
        [364, 524],
        [364, 476],
        [578, 476],
        [578, 769],
      ].map(([x, y]) => normal(x, y)),
      references: [
        { axis: 'x', start: normal(275, 0).x, end: normal(645, 0).x, mm: 15000 },
        { axis: 'y', start: normal(0, 310).y, end: normal(0, 826).y, mm: 21400 },
      ],
      racks: [728, 660, 592, 524].map((y, i) => ({
        bounds: {
          ...normal(290, y - 26),
          width: (48 * 1000) / drawing.width,
          height: (52 * 1000) / drawing.height,
        },
        approach: normal(352, y),
        routeIndex: i + 1,
        levels: 4,
      })),
      ports: [
        { id: 'IN_01', routeIndex: 0, floor: 1, width: 250, height: 450 },
        ...[728, 660, 592, 524].flatMap((y, rackIndex) =>
          Array.from({ length: 4 }, (_, i) => ({
            id: `ST_0${rackIndex + 1}_${i + 1}F`,
            routeIndex: rackIndex + 1,
            rackIndex,
            position: normal(296 + i * 12, y),
            floor: i + 1,
            width: 250,
            height: 450,
          })),
        ),
        { id: 'OUT_01', routeIndex: 7, floor: 1, width: 250, height: 450 },
      ],
      spacingMm: 1200,
      radiusMm: 900,
      applyBackground: true,
    }
    let obstacleRejected = false
    try {
      planDrawingRoute(drawing, {
        ...request,
        obstacles: [{ ...normal(350, 740), width: 30, height: 50 }],
      })
    } catch (error) {
      obstacleRejected = error.message.includes('장애물')
    }
    const output = await executeDrawingTool(
      'plan_drawing_route',
      request,
      new AbortController(),
      drawing,
      {
        internal: () => {},
        generated: () => {},
        progress: () => {},
        findings: { value: [] },
        settings: { tiles: 4, radius: 0, vehicleWidth: 0, clearance: 0 },
      },
    )
    const editor = useEditor()
    return {
      output,
      token: editor.projectToken,
      dirty: editor.dirty,
      filename: editor.sourceName,
      dimensions: [editor.document.layout.width, editor.document.layout.height],
      obstacleRejected,
      training: searchMgsTraining('실제 도면 축척')[0]?.source,
      px: planDrawingRoute(drawing, { waypoints: request.waypoints }).map.units,
    }
  })
  assert.equal(result.output.saved, false)
  assert.equal(result.output.ports, 18)
  assert.equal(result.output.rounded, 2)
  assert.equal(result.output.dimensionAxes, 2)
  assert.equal(result.token, 'workspace')
  assert.equal(result.dirty, true)
  assert.match(result.filename, /\.jmapx$/)
  assert.ok(result.dimensions[0] > 32000 && result.dimensions[1] > 43000)
  assert.equal(result.obstacleRejected, true)
  assert.match(result.training, /슬라이드/)
  assert.equal(result.px, 'px')
  assert.deepEqual(await page.evaluate(() => window.operations), ['restore', 'select'])
  await page.keyboard.press('Control+s')
  const wizard = page.getByTestId('map-save-dialog')
  await wizard.waitFor()
  assert.deepEqual(await page.evaluate(() => window.operations), ['restore', 'select'])
  await wizard.getByRole('button', { name: '저장', exact: true }).click()
  await wizard.waitFor({ state: 'hidden' })
  const operation = await page.evaluate(() => window.operations.at(-1))
  assert.equal(operation.options.token, 'workspace')
  assert.equal(operation.options.backup, true)
  const empty = await openMapFolder(temporary, true)
  assert.equal(empty.content, undefined)
  await assert.rejects(fs.stat(empty.directory), { code: 'ENOENT' })
  const name = await saveMapVersion(
    empty.directory,
    operation.content,
    operation.options.groups,
    operation.options.auxiliary,
  )
  const opened = await openMapFolder(temporary, true)
  assert.equal(opened.name, name)
  const sample = await readMapSample(empty.directory, 0)
  assert.equal(sample.content, opened.content)
  assert.deepEqual(await readMapSample(empty.directory, 1), { versions: 1 })
  await assert.rejects(readMapSample(empty.directory, -1))
  await assert.rejects(readMapSample(temporary, 0))
  if (process.platform === 'win32') {
    await backupMapVersion(empty.directory, name)
    const archive = path.join(temporary, '!COMPRESSED', name.replace('.jmapx', '.zip'))
    const items = execFileSync('tar.exe', ['-tf', archive], { encoding: 'utf8' })
    assert.ok(items.includes('MAP/' + name))
    assert.match(items, /DATA\/.*_port_group\.bem/)
  }
  console.log('Project startup, unsaved agent generation, native save, restart load and backup OK')
} finally {
  await browser.close()
  await server.close()
  assert.equal(path.dirname(temporary), path.resolve(os.tmpdir()))
  await fs.rm(temporary, { recursive: true, force: true })
}
