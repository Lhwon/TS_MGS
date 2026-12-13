/**
 * 파일명: check-facility-lifecycle.mjs
 * 설명: 실제 설비 인스턴스와 지도 전환의 비용 및 표시 자원 검증
 * 작성자: 이희원
 * 작성일자: 2026-12-12
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createServer } from 'vite'
import playwright from './playwright.cjs'

// 실제 렌더러의 공개 명령과 표시 자원 관찰용 Vite 계측
const server = await createServer({
  cacheDir: 'node_modules/.vite-facility-lifecycle',
  server: { host: '127.0.0.1', port: 0, watch: null, hmr: false },
  plugins: [
    {
      name: 'facility-lifecycle',
      enforce: 'pre',
      transform: (source, id) =>
        id.endsWith('/facility-studio/lib/FacilityScene.ts')
          ? source.replace(
              /  resizeViewport\(\)\r?\n  return \{/,
              `  resizeViewport()
  window.probe={renderer,models,camera,controls,setDocument,setSelected,fit,setSitePreview,instanceBindings,instanceBounds,glbCache,errors:[],current:()=>facilityDocument}
  const reportError=events.error
  events.error=message=>{ window.probe.errors.push(message);reportError(message) }
  return {`,
            )
          : undefined,
    },
  ],
})
await server.listen()
const browser = await playwright.chromium.launch({
  channel: 'msedge',
  args: ['--enable-precise-memory-info', '--js-flags=--expose-gc'],
})
try {
  const page = await browser.newPage({ viewport: { width: 1560, height: 980 } })
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.goto(server.resolvedUrls.local[0], { waitUntil: 'networkidle' })
  if (process.env.FACILITY_MAP)
    await page.evaluate(
      async (content) => {
        const map = (await import('/src/features/map-editor/model/editor.ts')).useEditor()
        map.load(content, 'layout.jmapx')
        if (!map.document.nodes.length) throw Error(map.message)
      },
      readFileSync(process.env.FACILITY_MAP, 'utf8'),
    )
  /** 새 장면의 첫 프레임 제출까지 걸린 화면 전환 시간 반환 */
  const enter = async () => {
    const start = Date.now()
    await page.getByTestId('mode-facility').click()
    await page.waitForFunction(
      () =>
        window.probe?.renderer.domElement.isConnected &&
        window.probe.renderer.info.render.frame > 0,
    )
    return Date.now() - start
  }
  console.log('enter', await enter())
  console.log(
    await page.evaluate(async () => {
      const gl = window.probe.renderer.getContext()
      const ext = gl.getExtension('WEBGL_debug_renderer_info')
      const assets = []
      for (const id of ['crate', 'dummy-crate-loader', 'robot']) {
        const sourceName = id + '.glb'
        const response = await fetch('/models/default-equipment/' + sourceName)
        if (!response.ok) throw Error(sourceName)
        const data = await response.arrayBuffer()
        assets.push({
          id,
          name: id,
          kind: 'equipment',
          parts: [],
          glb: { sourceName, data, size: { x: 920, y: 750, z: 940 } },
        })
      }
      window.assets = assets
      return {
        gpu: ext && gl.getParameter(ext.UNMASKED_RENDERER_WEBGL),
        map: (await import('/src/features/map-editor/model/editor.ts')).useEditor().document.nodes
          .length,
      }
    }),
  )
  for (const count of [100, 500, 1000])
    for (const mixed of [false, true]) {
      const data = await page.evaluate(
        async ({ count, mixed }) => {
          const p = window.probe
          const assets = window.assets.slice(0, mixed ? 3 : 1)
          const instances = Array.from({ length: count }, (_, i) => ({
            name: 'P' + i,
            id: 'P' + i,
            assetId: assets[i % assets.length].id,
            position: { x: (i % 32) * 1400, y: Math.floor(i / 32) * 1400, z: 0 },
            rotation: (i % 4) * 90,
          }))
          const doc = { assets, instances }
          /** 명령 실행부터 다음 프레임 제출까지의 시간 측정 */
          const measure = async (action) => {
            const start = performance.now()
            await action()
            const sync = performance.now() - start
            await new Promise(requestAnimationFrame)
            return [sync, performance.now() - start]
          }
          await measure(() => p.setDocument({ assets: [], instances: [] }))
          const load = await measure(async () => {
            await p.setDocument(doc)
            p.fit()
          })
          if (p.instanceBounds.size !== count) throw Error(JSON.stringify(p.errors))
          const first = p.instanceBindings.get('P0')[0]
          /** 검증용 카메라 상태 확인 */
          const camera = () => {
            p.camera.position.x += 0.05
            p.controls.update()
          }
          const pan = await measure(camera)
          const zoom = await measure(() => {
            p.camera.position.lerp(p.controls.target, 0.05)
            p.controls.update()
          })
          const frames = []
          for (let i = 0; i < 24; i++) frames.push((await measure(camera))[1])
          const { memory, render } = p.renderer.info
          window.gc()
          const stats = {
            ...memory,
            calls: render.calls,
            triangles: render.triangles,
            heap: performance.memory.usedJSHeapSize / 1048576,
          }
          const single = await measure(() => p.setSelected(['P0']))
          const multi = await measure(() => p.setSelected(instances.slice(0, 20).map((i) => i.id)))
          if (p.instanceBindings.get('P0')[0].mesh !== first.mesh) throw Error('selection rebuilt')
          const moved = {
            ...instances[0],
            rotation: 35,
            scale: { x: 1.2, y: 1, z: 1 },
            position: { x: 0, y: -2500, z: 50 },
          }
          const change = await measure(() =>
            p.setDocument({ assets, instances: [moved, ...instances.slice(1)] }),
          )
          if (p.instanceBounds.get('P0').max.y >= 0) throw Error('transform')
          p.setSelected([])
          const copy = await measure(() =>
            p.setDocument({ assets, instances: [...instances, { ...moved, id: 'extra' }] }),
          )
          const remove = await measure(() => p.setDocument(doc))
          if (p.instanceBounds.has('extra')) throw Error('deleted')
          const result = {
            count,
            mixed,
            load,
            pan,
            zoom,
            frames,
            stats,
            single,
            multi,
            change,
            copy,
            remove,
            errors: p.errors,
          }
          if (count === 100 && !mixed) {
            const part = {
              id: 'wall',
              name: 'wall',
              shape: 'box',
              wall: true,
              position: { x: 0, y: 0, z: 1200 },
              size: { x: 4800, y: 150, z: 2400 },
              color: '#eeeeee',
              rotation: 0,
            }
            const wall = { id: 'wall', name: 'wall', kind: 'equipment', parts: [part] }
            const layout = {
              assets: [...assets, wall],
              instances: [
                ...instances,
                { ...moved, id: 'wall', assetId: 'wall', cutawayRole: 'wall' },
              ],
            }
            await measure(() => p.setDocument(layout))
            result.wall = await measure(() =>
              p.setDocument({
                ...layout,
                assets: [
                  ...assets,
                  { ...wall, parts: [{ ...part, size: { ...part.size, x: 5300 } }] },
                ],
              }),
            )
            result.light = await measure(() => p.setSitePreview(true))
            await measure(() => p.setSitePreview(false))
            await measure(() => p.setDocument(doc))
          }
          return result
        },
        { count, mixed },
      )
      console.log(JSON.stringify(data))
      assert.deepEqual(data.errors, [])
      if (process.env.FACILITY_CAPTURE && count === 100)
        await page.screenshot({
          path: process.env.FACILITY_CAPTURE + (mixed ? '-mixed' : '-same') + '.png',
        })
    }
  // 같은 파일을 참조하는 독립 모델과 실제 비동기 파싱을 이용한 소유권 및 경합 검증
  const ownership = await page.evaluate(async () => {
    const p = window.probe
    const { glbModelSize } = await import('/packages/map3d/glb.ts')
    const asset = window.assets[0]
    const other = { ...asset, id: 'other' }
    const a = {
      id: 'A',
      assetId: asset.id,
      name: 'A',
      position: { x: 1000, y: 2000, z: 500 },
      scale: { x: 2, y: 1, z: 1 },
      rotation: 90,
    }
    const b = { ...a, id: 'B', assetId: other.id }
    const empty = { assets: [], instances: [] }
    const both = { assets: [asset, other], instances: [a, b] }
    const one = { assets: [asset], instances: [a] }
    /** 다음 렌더 프레임 대기 */
    const frame = () => new Promise(requestAnimationFrame)
    await p.setDocument(empty)
    await p.setDocument(both)
    const source = await p.glbCache.load(asset.glb)
    const native = source.userData.nativeSize
    const m = glbModelSize(source, 'm')
    const mm = glbModelSize(source, 'mm')
    const sizeOk = ['x', 'y', 'z'].every(
      (axis) =>
        m[axis] === Math.max(1, native[axis] * 1000) && mm[axis] === Math.max(1, native[axis]),
    )
    const left = p.instanceBindings.get('A')[0].mesh
    const right = p.instanceBindings.get('B')[0].mesh
    const bounds = p.instanceBounds.get('A')
    const world = [
      bounds.min.x,
      bounds.max.x,
      bounds.min.y,
      bounds.max.y,
      bounds.min.z,
      bounds.max.z,
    ]
    const otherColor = right.material.color.getHex()
    left.material.color.setHex(otherColor ^ 0xffffff)
    const isolated =
      left.geometry === right.geometry && right.material.color.getHex() === otherColor
    let released = 0
    let disposed = 0
    left.geometry.addEventListener('dispose', () => released++)
    right.material.addEventListener('dispose', () => disposed++)
    await p.setDocument(one)
    const retained =
      disposed === 1 && released === 0 && left === p.instanceBindings.get('A')[0].mesh
    await p.setDocument(empty)
    await frame()
    const counts = []
    for (let i = 0; i < 4; i++) {
      await p.setDocument(both)
      await frame()
      await p.setDocument(empty)
      await frame()
      counts.push({ ...p.renderer.info.memory, programs: p.renderer.info.programs.length })
    }
    const late = []
    for (const next of [
      empty,
      { assets: [window.assets[1]], instances: [{ ...b, assetId: window.assets[1].id }] },
    ]) {
      await p.setDocument(empty)
      // 첫 요청은 GLB 로더의 실제 비동기 지점에서 중단되며 다음 문서가 즉시 대체
      const pending = p.setDocument(one)
      await Promise.all([pending, p.setDocument(next)])
      await frame()
      late.push([...p.instanceBindings.keys()])
    }
    await p.setDocument({
      assets: [{ ...asset, glb: { ...asset.glb, data: new ArrayBuffer(8) } }],
      instances: [a],
    })
    const failed = p.errors.length === 1 && !p.models.visible
    p.errors.length = 0
    await p.setDocument(one)
    const recovered = p.current() === one && p.models.visible && p.instanceBindings.has('A')
    await p.setDocument(empty)
    return {
      world,
      sizeOk,
      isolated,
      retained,
      released,
      counts,
      late,
      failed,
      recovered,
      errors: p.errors,
    }
  })
  console.log(JSON.stringify({ ownership }))
  assert.ok(ownership.sizeOk && ownership.isolated && ownership.retained)
  assert.equal(ownership.released, 1)
  assert.deepEqual(ownership.late, [[], ['B']])
  assert.ok(ownership.failed && ownership.recovered)
  assert.deepEqual(ownership.errors, [])
  const expected = [0.625, 1.375, 1.08, 2.92, 0.5, 1.44]
  ownership.world.forEach((value, i) => assert.ok(Math.abs(value - expected[i]) < 0.001))
  for (const row of ownership.counts) assert.deepEqual(row, ownership.counts[0])
  // 제작 창에서 추가와 취소, 복원 후 실제 자산 등록 확인
  await page.getByTestId('new-model').click()
  await page.getByTestId('part-box').click()
  await page.getByTestId('part-cylinder').click()
  const count = page.getByTestId('designer-part-count')
  assert.equal(await count.textContent(), '2')
  await page.getByTestId('designer-undo').click()
  assert.equal(await count.textContent(), '1')
  await page.getByTestId('designer-redo').click()
  assert.equal(await count.textContent(), '2')
  if (process.env.FACILITY_CAPTURE)
    await page.screenshot({ path: process.env.FACILITY_CAPTURE + '-designer.png' })
  await page.getByTestId('model-apply').click()
  await page.getByTestId('model-designer').waitFor({ state: 'hidden' })
  const parts = await page.evaluate(async () =>
    (await import('/src/features/facility-editor/model/studio.ts'))
      .useFacilityEditor()
      .document.assets.at(-1)
      .parts.map((part) => part.shape),
  )
  assert.deepEqual(parts, ['box', 'cylinder'])
  console.log('Model draft', parts)
  const switches = []
  for (let i = 0; i < 3; i++) {
    // DOM 분리만으로 확인할 수 없는 이전 WebGL 컨텍스트의 실제 종료 여부 검증
    await page.evaluate(() => {
      window.previousContext = window.probe.renderer.getContext()
      window.checkLoss = Boolean(window.previousContext.getExtension('WEBGL_lose_context'))
    })
    await page.getByTestId('mode-map').click()
    await page.waitForFunction(() => !window.probe.renderer.domElement.isConnected)
    await page.waitForFunction(() => !window.checkLoss || window.previousContext.isContextLost())
    await page.evaluate(() => {
      delete window.previousContext
    })
    const ms = await enter()
    switches.push({
      ms,
      ...(await page.evaluate(() => {
        window.gc()
        return {
          ...window.probe.renderer.info.memory,
          heap: performance.memory.usedJSHeapSize,
          canvas: document.querySelectorAll('.facility-layout canvas').length,
        }
      })),
    })
  }
  console.log(JSON.stringify({ switches, errors }))
  for (const { canvas, geometries, textures } of switches) {
    assert.ok(canvas > 0)
    assert.equal(canvas, switches[0].canvas)
    assert.equal(geometries, switches[0].geometries)
    assert.equal(textures, switches[0].textures)
  }
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
  await server.close()
}
