/**
 * 파일명: test-handling-workflow.mjs
 * 설명: 물류 설비 편집 흐름 검증
 * 작성자: hwlee
 * 작성일자: 2026-11-18
 */
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const { chromium } = require('./playwright.cjs')
const output = path.resolve('artifacts/handling-models')
await fs.mkdir(output, { recursive: true })
const browser = await chromium.launch({ headless: true, channel: 'msedge' })
try {
  const page = await browser.newPage({ viewport: { width: 1720, height: 1080 } })
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.goto('http://127.0.0.1:5180/', { waitUntil: 'domcontentloaded' })
  await page.getByTestId('mode-facility').waitFor()
  await page.evaluate(async () => {
    const code = await (await fetch('/src/widgets/facility-studio/lib/FacilityScene.ts')).text()
    const THREE = await import(code.match(/import \* as THREE from "([^"]+)"/)[1])
    const previous = THREE.Scene.prototype.onBeforeRender
    THREE.Scene.prototype.onBeforeRender = (renderer, scene, camera, ...rest) => {
      // 선택 윤곽과 마스크의 후처리 패스가 실제 작업 장면을 덮어쓰지 않도록 구분
      if (
        renderer.domElement.closest('.facility-canvas-wrap') &&
        scene.children.some(({ type }) => type === 'GridHelper')
      )
        window.__handlingScene = scene
      Reflect.apply(previous, scene, [renderer, scene, camera, ...rest])
    }
    window.__handlingStore = (
      await import('/src/features/facility-editor/model/studio.ts')
    ).useFacilityEditor()
    const map = (await import('/src/features/map-editor/model/editor.ts')).useEditor()
    map.load(
      JSON.stringify({
        format: 'ts-mgs',
        version: 1,
        name: 'Isolated model check',
        units: 'mm',
        nodes: [{ id: 1, x: 0, y: 0, name: 'N1' }],
        edges: [],
        ports: [],
      }),
      'model-check.json',
    )
    if (map.colorMode !== 'dark') map.toggleColorMode()
  })
  await page.getByTestId('mode-facility').click()
  await page.getByTestId('default-catalog').click()
  await page.getByTestId('catalog-register-defaults').click()
  await page.waitForFunction(() => window.__handlingStore.document.assets.length === 23)
  assert.equal(await page.getByTestId('instance-count').textContent(), '0')
  await page.getByTestId('default-catalog').click()
  await page.getByTestId('catalog-register-defaults').click()
  assert.equal(await page.getByTestId('instance-count').textContent(), '0')
  const assets = await page.evaluate(async () =>
    structuredClone(
      (await import('/src/features/facility-editor/model/studio.ts'))
        .useFacilityEditor()
        .document.assets.filter(({ id }) =>
          /(?:wooden-crate(?:-stack)?|centering-station|double-deck-conveyor|quick-shutter-(?:open|closed))$/.test(
            id,
          ),
        )
        .map(({ id }) => id),
    ),
  )
  const meshes = {}
  for (const id of assets) {
    await page.getByTestId('default-catalog').click()
    await page.getByTestId(`catalog-model-${id}`).click()
    await page
      .getByTestId('facility-canvas')
      .locator('canvas[data-engine]')
      .click({ button: 'right' })
    await page.getByTestId('place-center').click()
    // Promise 자체를 완료로 보는 실행 환경에서도 실제 배치 ID가 확인될 때까지 동기 검사
    const placed = await page.waitForFunction((assetId) => {
      const store = window.__handlingStore
      const item = store.document.instances.find((instance) => instance.assetId === assetId)
      if (!item || store.selectedId !== item.id) return false
      let count = 0
      window.__handlingScene?.traverse((object) => {
        if (object.userData.ids?.includes(item.id)) count++
      })
      return count > 0 && item.id
    }, id)
    await page.getByTestId('selection-focus').click()
    await page.getByTestId('tool-select').click()
    // 선택 전환 중 임시 메시에서 최종 렌더링 메시로 교체되는 프레임 대기
    const instanceId = await placed.jsonValue()
    const rendered = await page.waitForFunction((instanceId) => {
      if (!window.__handlingStore.document.instances.some((item) => item.id === instanceId))
        throw Error('배치 참조 소실')
      let count = 0
      window.__handlingScene?.traverse((object) => {
        if (object.isMesh && object.visible && object.userData.ids?.includes(instanceId)) count++
      })
      return count
    }, instanceId)
    meshes[id] = await rendered.jsonValue()
    await rendered.dispose()
    await placed.dispose()
    assert.ok(meshes[id] > 0, id)
    assert.equal(await page.locator('.facility-status.error').count(), 0)
    await page.locator('.facility-canvas-wrap').screenshot({ path: path.join(output, `${id}.png`) })
    await page.getByTestId('instance-remove').click()
    await page.getByTestId('feedback-apply').click()
    await page.getByTestId('instance-count').filter({ hasText: /^0$/ }).waitFor()
  }
  const stableSave = await page.evaluate(async () => {
    const store = (
      await import('/src/features/facility-editor/model/studio.ts')
    ).useFacilityEditor()
    const stale = structuredClone(store.document)
    const other = stale.assets.find((asset) => !asset.id.includes('wooden-crate'))
    for (const asset of stale.assets.filter((asset) => asset.id.includes('wooden-crate')))
      asset.glb = {
        ...other.glb,
        size: { x: 1200, y: 1016, z: asset.id.endsWith('-stack') ? 2000 : 1000 },
      }
    const previousDesktop = window.desktop
    let saved
    window.desktop = {
      saveScene: async (content) => {
        saved = JSON.parse(content)
        return 'test.map3d.json'
      },
    }
    try {
      store.document = stale
      await store.save()
      const sizes = saved.assets
        .filter((asset) => asset.id.includes('wooden-crate'))
        .map((asset) => asset.glb.size)
      const current = store.document.assets
        .filter((asset) => asset.id.includes('wooden-crate'))
        .map((asset) => asset.glb.size)
      return { sizes, current }
    } finally {
      window.desktop = previousDesktop
    }
  })
  assert.deepEqual(stableSave.sizes, [
    { x: 1800, y: 1016, z: 500 },
    { x: 1800, y: 1016, z: 1000 },
  ])
  assert.deepEqual(stableSave.current, stableSave.sizes)
  assert.deepEqual(errors, [])
  console.log(
    JSON.stringify({
      libraryOnly: true,
      noAutomaticPlacement: true,
      repeatedImport: true,
      staleMemorySaveProtected: true,
      renderedModels: meshes,
      errors,
    }),
  )
} finally {
  await browser.close()
}
