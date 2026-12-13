/**
 * 파일명: check-map-lifecycle.mjs
 * 설명: 대량 지도 편집과 프레임 제출 및 작업 화면 전환 자원 회귀 검증
 * 작성자: 이희원
 * 작성일자: 2026-12-12
 */
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { createServer } from 'vite'
const { chromium } = createRequire(import.meta.url)('./playwright.cjs')

// 배포 경로를 변경하지 않고 실제 렌더러 제출과 레이블 완료 시점만 기록
const server = await createServer({
  cacheDir: 'node_modules/.vite-map-lifecycle',
  server: { host: '127.0.0.1', port: 0, hmr: false, watch: null },
  plugins: [
    {
      name: 'map-lifecycle',
      enforce: 'pre',
      transform: (code, id) => {
        if (!id.endsWith('/map-canvas/lib/MapScene.ts')) return
        return code
          .replace(
            /  return \{\r?\n    capture,/,
            '  window.probe = {renderer,scene,camera,zoomBy,fit,frame:0,end:0};\n  return {\n    capture,',
          )
          .replace(
            'drawLabels()',
            'drawLabels(); window.probe.frame++; window.probe.end=performance.now()',
          )
      },
    },
  ],
})
await server.listen()
const browser = await chromium.launch({
  channel: 'msedge',
  args: ['--enable-precise-memory-info', '--enable-unsafe-swiftshader'],
})
const page = await browser.newPage({ viewport: { width: 1560, height: 980 }, deviceScaleFactor: 1 })
const errors = []
page.on('pageerror', (e) => errors.push(e.message))
try {
  await page.goto(server.resolvedUrls.local[0], { waitUntil: 'networkidle' })
  await page.waitForFunction(() => !!window.probe)
  await page.mouse.move(400, 450)
  const session = await page.context().newCDPSession(page)
  /** 동일한 수집 조건에서 현재 JS 힙과 WebGL 객체 수 기록 */
  const usage = async () => {
    await session.send('HeapProfiler.collectGarbage')
    return page.evaluate(() => ({
      ...window.probe.renderer.info.memory,
      programs: window.probe.renderer.info.programs.length,
      heap: performance.memory?.usedJSHeapSize,
      canvases: document.querySelectorAll('.map-viewport canvas').length,
    }))
  }
  console.log(
    '환경',
    browser.version(),
    await page.evaluate(() => {
      const gl = window.probe.renderer.getContext()
      return gl.getParameter(
        gl.getExtension('WEBGL_debug_renderer_info')?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER,
      )
    }),
  )
  for (const size of [8000, 15000]) {
    const samples = []
    for (let trial = 0; trial < 3; trial++) {
      const result = await page.evaluate(async (size) => {
        const { useEditor } = await import('/src/features/map-editor/model/editor.ts')
        const { emptyDocument } = await import('/src/entities/map/model/map.ts')
        const editor = useEditor()
        const map = emptyDocument()
        for (let id = 1; id <= size; id++) {
          const x = ((id - 1) % 100) * 1000
          const y = Math.floor((id - 1) / 100) * 1000
          map.nodes.push({ id, name: 'N' + id, x, y, direction: 0 })
          if (id % 100 !== 1) map.edges.push({ id: 'E' + id, from: id - 1, to: id, direction: 0 })
          if (id % 10 === 0)
            map.ports.push({
              id: 'P' + id,
              nodeId: id,
              name: '',
              x,
              y: y + 300,
              width: 600,
              height: 400,
            })
        }
        const body = JSON.stringify(map)
        const view = window.probe
        const canvas = view.renderer.domElement
        /** 지정 프레임 경과 대기 */
        const ticks = () =>
          new Promise((resolve) => {
            requestAnimationFrame(resolve)
          })
        /** 입력부터 레이블까지 실제로 새 프레임이 제출되는 시간 측정 */
        const measure = async (action) => {
          const frame = view.frame
          const start = performance.now()
          action()
          const sync = performance.now() - start
          for (let i = 0; i < 30 && view.frame === frame; i++) await ticks()
          if (view.frame === frame) throw Error('렌더링 요청 누락 ' + action.toString())
          return { sync, ms: view.end - start }
        }
        const load = await measure(() => editor.load(body, 'load.tsmgs.json'))
        /** 객체 재사용 여부 확인용 식별 정보 반환 */
        const identity = () => {
          const nodes = view.scene.getObjectByName('nodes')
          return [nodes.geometry.uuid, nodes.material.uuid]
        }
        const original = identity()
        const rect = canvas.getBoundingClientRect()
        /** 지도 포인터 입력 재현 */
        const pointer = (type, dx) =>
          canvas.dispatchEvent(
            new PointerEvent(type, {
              clientX: rect.left + 200 + dx,
              clientY: rect.top + 200,
              pointerId: 1,
              button: 1,
              bubbles: true,
            }),
          )
        /** 화면 이동 입력 재현 */
        const pan = () => {
          pointer('pointerdown', 0)
          pointer('pointermove', 6)
          pointer('pointerup', 6)
        }
        /** 배율 변경 재현 */
        const zoom = (delta) =>
          canvas.dispatchEvent(
            new WheelEvent('wheel', {
              clientX: rect.left + 200,
              clientY: rect.top + 200,
              deltaY: delta,
              cancelable: true,
            }),
          )
        const startX = view.camera.position.x
        const firstPan = await measure(pan)
        if (startX === view.camera.position.x) throw Error('화면 이동 실패')
        const firstZoom = await measure(() => zoom(-1))
        const warm = []
        for (let i = 0; i < 10; i++)
          warm.push([(await measure(pan)).ms, (await measure(() => zoom(i % 2 ? -1 : 1))).ms])
        const node = await measure(() => (editor.selectedId = 1))
        await ticks()
        await ticks()
        const edge = await measure(() => editor.selectEdge('E2'))
        const panel = await measure(() =>
          document.querySelector('[data-testid=toggle-left]').click(),
        )
        await measure(() => document.querySelector('[data-testid=toggle-left]').click())
        const reused = JSON.stringify(original) === JSON.stringify(identity())
        const single = await measure(() => editor.updateNode(1, { x: 20 }))
        const rebuilt = identity().map((v, i) => v !== original[i])
        const batch = await measure(() =>
          editor.moveNodes(
            map.nodes.slice(0, 100).map((n) => n.id),
            20,
            30,
          ),
        )
        await measure(() => editor.undo())
        await measure(() => editor.redo())
        await measure(() => editor.clearSelection())
        await ticks()
        return {
          load,
          firstPan,
          firstZoom,
          warm,
          node,
          edge,
          panel,
          single,
          batch,
          reused,
          rebuilt,
          calls: view.renderer.info.render.calls,
          x: editor.document.nodes[0].x,
        }
      }, size)
      assert.ok(result.reused)
      assert.equal(result.x, 40)
      samples.push({ ...result, resources: await usage() })
    }
    console.log(JSON.stringify({ size, samples }))
  }

  // 같은 단면을 사용하는 포트의 위치, 색상 및 면별 식별자 독립성 검증
  const ports = await page.evaluate(() => {
    const mesh = window.probe.scene.getObjectByName('ports')
    const ids = mesh.userData.portFaces
    const position = mesh.geometry.getAttribute('position')
    const colors = mesh.geometry.getAttribute('color')
    const boundary = ids.indexOf('P20')
    /** 검증용 가로 좌표 계산 */
    const x = (i) => position.getX(i * 3)
    return {
      faces: ids.length,
      triangles: position.count / 3,
      colors: colors.count,
      unique: new Set(ids).size,
      first: ids[0],
      last: ids.at(-1),
      spacing: x(boundary) - x(0),
      layers: [...new Set(position.array.filter((_, i) => i % 3 === 2))],
    }
  })
  assert.equal(ports.faces, ports.triangles)
  assert.equal(ports.colors, ports.faces * 3)
  assert.equal(ports.unique, 1500)
  assert.equal(ports.first, 'P10')
  assert.equal(ports.last, 'P15000')
  assert.equal(ports.spacing, 10000)
  assert.deepEqual(ports.layers, [94, 95])
  console.log('Port faces', ports)
  const transitions = []
  for (let i = 0; i < 3; i++) {
    const old = await page.evaluateHandle(() => window.probe.renderer.domElement)
    await page.getByTestId('mode-facility').click()
    await page.locator('.facility-layout canvas').first().waitFor()
    assert.equal(await old.evaluate((canvas) => canvas.isConnected), false)
    await old.dispose()
    await page.getByTestId('mode-map').click()
    await page.waitForFunction(
      () => window.probe.renderer.domElement.isConnected && window.probe.frame > 0,
    )
    transitions.push(await usage())
  }
  console.log(JSON.stringify({ transitions, errors }))
  for (const entry of transitions) {
    assert.equal(entry.canvases, 2)
    for (const key of ['geometries', 'textures', 'programs'])
      assert.equal(entry[key], transitions[0][key])
  }
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
  await server.close()
}
