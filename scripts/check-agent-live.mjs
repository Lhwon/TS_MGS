/**
 * 파일명: check-agent-live.mjs
 * 설명: 격리된 브라우저와 로컬 Ollama에서 도면 초안 및 자연어 지도·설비 편집 검증
 * 작성자: 이희원
 * 작성일자: 2026-12-13
 */
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { createServer } from 'vite'

const { chromium } = createRequire(import.meta.url)('./playwright.cjs')
const [file, model, question] = process.argv.slice(2)
assert(file && model && question, '도면 경로, 설치된 모델명, 질문을 순서대로 지정하세요.')

// 현장 파일을 외부로 전송하지 않도록 로컬 테스트 서버로 제한
process.env.TS_MGS_AI_URL = 'http://127.0.0.1:11434'
const server = await createServer({
  server: { host: '127.0.0.1', port: 0, watch: null, hmr: false },
})
let browser
try {
  await server.listen()
  browser = await chromium.launch({ headless: true, channel: 'msedge' })
  const page = await browser.newPage()
  await page.addInitScript((name) => localStorage.setItem('mgs-ai-model', name), model)
  await page.goto(server.resolvedUrls.local[0], { waitUntil: 'networkidle' })
  await page.getByTestId('open-ai').click()
  if (!file.startsWith('--')) {
    await page.getByTestId('drawing-file').setInputFiles(resolve(file))
    await page.getByTestId('drawing-attachment').first().waitFor()
  }
  await page.getByTestId('ai-prompt').fill(question)

  // 다음 추론으로 전달한 도구 호출 순서와 검토 자료 수신 여부만 기록
  let reviewed = false
  const tools = []
  // 최종 호출은 후속 이력이 없을 수 있어 모델의 제안과 실행 후 관찰을 따로 기록
  page.on('response', async (response) => {
    if (!response.url().endsWith('/api/assistant/propose')) return
    const body = await response.json().catch(() => null)
    const turn = body?.result
    console.log(
      'proposal',
      turn?.target,
      turn?.tool_calls?.map((call) => [call.function.name, call.function.arguments.id]),
      turn?.content?.length,
    )
  })
  page.on('request', (request) => {
    if (!request.url().endsWith('/api/assistant/propose')) return
    const history = request.postDataJSON()?.history ?? []
    const last = history.at(-1)
    if (last?.role === 'tool') {
      tools.push(last.tool_name)
      try {
        const outcome = JSON.parse(last.content)
        if (!outcome.ok) console.error('도구 실패', outcome.category, outcome.error?.slice(0, 160))
        const review = outcome.result?.review
        if (review?.targets && review.topologyDelta) reviewed = true
      } catch {
        // 잘린 이력은 편집 검토의 증거에서 제외
      }
      console.log(Date.now() - start, last.tool_name)
    }
  })

  const start = Date.now()
  await page.getByTestId('ai-send').click()
  const cancel = page.getByTestId('ai-cancel')
  await cancel.waitFor()
  const timeout = 420000
  try {
    await Promise.race([
      cancel.waitFor({ state: 'hidden', timeout }),
      page.locator('.question-card[data-state="waiting"]').waitFor({ timeout }),
    ])
  } catch (cause) {
    console.error(JSON.stringify({ model, tools, elapsedMs: Date.now() - start }))
    if (await cancel.isVisible()) await cancel.click()
    throw cause
  }

  // 응답 문구 대신 실제 문서 상태와 대기 여부를 검사하고 원본 자료는 출력하지 않음
  const result = await page.evaluate(async (scenario) => {
    const { useEditor } = await import('/src/features/map-editor/model/editor.ts')
    const { mapProfile } = await import('/src/entities/map/model/mapProfile.ts')
    const map = useEditor().document
    const ids = new Set(map.nodes.map((node) => node.id))
    const walls = []
    if (scenario === '--wall') {
      const { useFacilityEditor } = await import('/src/features/facility-editor/model/studio.ts')
      const scene = useFacilityEditor().document
      for (const item of scene.instances) {
        const part = scene.assets.find((a) => a.id === item.assetId)?.parts.find((p) => p.wall)
        if (part)
          walls.push({
            position: item.position,
            rotation: item.rotation,
            size: ['x', 'y', 'z'].map((k) => Math.round(part.size[k] * (item.scale?.[k] ?? 1))),
          })
      }
    }
    return {
      walls,
      coordinates: scenario === '--loop' ? map.nodes.map((n) => [n.x, n.y]).sort() : undefined,
      topology: mapProfile(map).topology,
      color: map.drawing?.routeColor,
      units: map.units,
      nodes: map.nodes.length,
      broken: map.edges.filter((edge) => !ids.has(edge.from) || !ids.has(edge.to)).length,
      edges: map.edges.length,
      ports: map.ports.length,
      waiting: !!document.querySelector('.question-card[data-state="waiting"]'),
      error: !!document.querySelector('[data-testid="ai-error"]'),
    }
  }, file)
  console.log(JSON.stringify({ model, tools, reviewed, elapsedMs: Date.now() - start, ...result }))
  if (result.error)
    console.error((await page.getByTestId('ai-error').last().innerText()).slice(0, 300))
  if (file === '--wall') {
    assert(!result.waiting && !result.error)
    assert.deepEqual(result.walls, [
      { position: { x: 3000, y: 0, z: 0 }, rotation: 0, size: [6000, 150, 3000] },
    ])
  } else {
    if (file === '--loop') {
      assert.deepEqual(result.coordinates, [
        [0, 0],
        [0, 4000],
        [6000, 0],
        [6000, 4000],
      ])
      assert.equal(result.edges, 4)
      assert.equal(result.ports, 0)
      assert.equal(result.topology.components, 1)
      assert.equal(result.topology.endpoints, 0)
    }
    assert(
      !result.waiting &&
        !result.error &&
        result.nodes > 1 &&
        result.edges > 0 &&
        result.broken === 0,
      '도면 초안 생성 미완료',
    )
  }
} finally {
  await browser?.close()
  await server.close()
}
