/**
 * 파일명: check-agent-commands.mjs
 * 설명: 공통 기능 탐색과 기존 화면 동작의 일치 및 다단계 에이전트 실행 회귀 검증
 * 작성자: hwlee
 * 작성일자: 2026-11-26
 */
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { mkdtemp, writeFile, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { createServer } from 'vite'
const require = createRequire(import.meta.url)
const { chromium } = require('./playwright.cjs')
const { aiPropose, cancelAi } = require('../dist-electron/ai-service.cjs')
const live = process.argv.includes('--live')
const model = process.argv.find((arg) => arg.startsWith('--model='))?.slice(8) ?? 'gpt-oss:20b'
const cacheDir = await mkdtemp(path.join(tmpdir(), 'mgs-agent-commands-'))
const server = await createServer({
  root: path.resolve(import.meta.dirname, '..'),
  cacheDir,
  server: { host: '127.0.0.1', port: 0, watch: null, hmr: false },
  optimizeDeps: { include: ['three/examples/jsm/environments/RoomEnvironment.js'] },
})
/** 명령 검증용 도구 요청 구성 */
const tool = (name, args) => ({
  role: 'assistant',
  content: '',
  tool_calls: [{ function: { name, arguments: args } }],
})

/**
 * 채팅 창의 마크다운 구조와 외부 콘텐츠 표시 범위 검증
 * @param page 별도 브라우저 탭
 */
const verifyMarkdownReply = async (page) => {
  const lessonUrl = 'https://example.test/manual?t=141'
  const content = [
    '## 2D 맵 편집',
    '',
    '1. **노드 추가**',
    '2. `Ctrl+S`로 저장',
    '',
    '| 항목 | 입력 |',
    '| --- | --- |',
    '| 단위 | mm |',
    '',
    '```text',
    '부품의긴이름'.repeat(40),
    '```',
    '',
    '<em data-raw-html>원문 HTML</em>',
    '',
    '![참고 그림](https://example.test/reference.png)',
    '',
    '[참고 문서](' + lessonUrl + ')',
    '',
    'https://example.test/reference',
    '',
    '[로컬 파일](file:///C:/manual.txt)',
  ].join('\n')
  const externalRequests = []
  await page.context().route('https://example.test/**', (route) => {
    externalRequests.push(route.request().url())
    return route.fulfill({ contentType: 'text/html', body: '<title>참고 문서</title>' })
  })
  await page.route('**/api/assistant/status', (route) =>
    route.fulfill({ json: { ready: true, defaultModel: model, models: [{ name: model }] } }),
  )
  await page.route('**/api/assistant/propose', (route) =>
    route.fulfill({ json: { role: 'assistant', content } }),
  )
  await page.setViewportSize({ width: 1024, height: 600 })
  await page.goto(server.resolvedUrls.local[0], { waitUntil: 'networkidle' })
  await page.getByTestId('open-ai').click()
  await page.getByTestId('ai-prompt').fill('**맵 편집 방법**')
  await page.getByTestId('ai-send').click()

  const answer = page.getByTestId('ai-answer').last()
  await answer.getByRole('heading', { name: '2D 맵 편집', level: 2 }).waitFor({ timeout: 5000 })
  assert.deepEqual(await answer.locator('ol li').allTextContents(), ['노드 추가', 'Ctrl+S로 저장'])
  assert.equal(await answer.locator('strong').textContent(), '노드 추가')
  assert.equal(await answer.getByRole('cell', { name: 'mm' }).count(), 1)
  assert.equal(await answer.locator('pre code').count(), 1)
  assert.match(await answer.textContent(), /<em data-raw-html>원문 HTML<\/em>/)
  assert.match(await answer.textContent(), /참고 그림/)
  assert.match(await answer.textContent(), /참고 문서/)
  assert.equal(await answer.locator('[data-raw-html], img').count(), 0)
  const lesson = answer.getByRole('link', { name: '참고 문서', exact: true })
  assert.equal(await lesson.getAttribute('href'), lessonUrl)
  assert.equal(await lesson.getAttribute('rel'), 'noopener noreferrer')
  assert.equal(
    await answer.getByRole('link', { name: 'https://example.test/reference' }).count(),
    1,
  )
  assert.equal(await answer.getByRole('link', { name: '로컬 파일' }).count(), 0)
  assert.deepEqual(externalRequests, [])
  assert.equal(
    await page.locator('[data-role="user"] .message-content').textContent(),
    '**맵 편집 방법**',
  )
  assert.ok(await answer.evaluate((element) => element.scrollWidth <= element.clientWidth + 1))
  const originalPage = page.url()
  const newPage = page.waitForEvent('popup')
  await lesson.click()
  const destination = await newPage
  await destination.waitForURL(lessonUrl)
  assert.equal(page.url(), originalPage)
  assert.deepEqual(externalRequests, [lessonUrl])
  await destination.close()
  await page.close()
}

/**
 * 도면 분석 뒤 모델이 요청한 질문의 입력 검증과 도구 실행 재개 확인
 * @param page 별도 브라우저 탭
 */
const verifyQuestionCard = async (page) => {
  const requests = []
  await page.route('**/api/assistant/status', (route) =>
    route.fulfill({ json: { ready: true, defaultModel: model, models: [{ name: model }] } }),
  )
  await page.route('**/api/assistant/propose', async (route) => {
    const payload = route.request().postDataJSON()
    requests.push(payload)
    const replies = [
      tool('ask_user', {
        question: '도면의 기준 길이와 벽체 치수를 알려주세요.',
        fields: [
          { id: 'reference', label: '기준 구간과 길이', type: 'text' },
          {
            id: 'thickness',
            label: '벽체 두께',
            type: 'number',
            units: ['mm', 'm'],
            unit: 'mm',
            min: 0.001,
          },
          {
            id: 'height',
            label: '벽체 높이',
            type: 'number',
            units: ['mm', 'm'],
            unit: 'mm',
            min: 0.001,
          },
        ],
      }),
      tool('get_map_context', { entity: 'nodes' }),
      { role: 'assistant', content: '입력한 기준을 확인했습니다.' },
      tool('ask_user', { question: '어느 포트로 이동할까요?' }),
    ]
    await route.fulfill({ json: replies[requests.length - 1] })
  })
  await page.goto(server.resolvedUrls.local[0], { waitUntil: 'networkidle' })
  await page.getByTestId('open-ai').click()

  /** 채팅 입력을 통한 작업 요청 */
  const send = async (text) => {
    await page.getByTestId('ai-prompt').fill(text)
    await page.getByTestId('ai-send').click()
  }
  const card = page.locator('[data-testid="agent-question"][data-state="waiting"]')
  /** 사용자 입력 항목 조회 */
  const input = (id) =>
    card.locator('input[data-field-id="' + id + '"],[data-field-id="' + id + '"] input').first()
  await send('도면에 맞춰 벽을 만들어줘')
  await card.waitFor({ timeout: 7000 })
  await card.getByTestId('question-submit').click()
  await card.locator('.answer-error').waitFor({ timeout: 3000 })
  assert.equal(requests.length, 1)
  await input('reference').fill('가로 100m')
  await input('thickness').fill('150')
  await input('height').fill('3000')
  assert.equal(await card.locator('.answer-error').count(), 0)
  const output = process.argv.find((arg) => arg.startsWith('--output='))?.slice(9)
  if (output) await card.screenshot({ path: path.join(path.dirname(output), 'question.png') })
  assert.ok(await card.evaluate((node) => node.scrollWidth <= node.clientWidth + 1))
  await card.getByTestId('question-submit').click()
  await page.getByText('입력한 기준을 확인했습니다.', { exact: true }).waitFor({ timeout: 7000 })
  const reply = requests[1].history.findLast((item) => item.tool_name === 'ask_user')
  const answer = JSON.parse(reply.content).result.answer
  assert.deepEqual(answer.values, { reference: '가로 100m', thickness: 150, height: 3000 })
  assert.deepEqual(answer.units, { thickness: 'mm', height: 'mm' })
  assert.equal(requests[2].history.at(-1).tool_name, 'get_map_context')
  await send('포트로 이동해줘')
  await card.waitFor({ timeout: 5000 })
  await card.getByText('작업 중단').click({ timeout: 3000 })
  await card.waitFor({ state: 'hidden', timeout: 5000 })
  assert.equal(requests.length, 4)
  await page.close()
}
/**
 * 질문 취소와 확인 후 도면 외곽 일괄 배치 및 단일 실행 이력 검증
 * @param page 별도 편집 세션의 브라우저 화면
 */
const verifyWallDraft = async (page) => {
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.route('**/api/assistant/status', (route) =>
    route.fulfill({ json: { ready: true, defaultModel: model, models: [{ name: model }] } }),
  )
  await page.route('**/api/assistant/propose', (route) =>
    route.fulfill({
      json: { ...tool('trace_drawing_walls', { heightMm: 3100 }), target: 'scene' },
    }),
  )
  await page.goto(server.resolvedUrls.local[0], { waitUntil: 'networkidle' })
  const image = await page.evaluate(async () => {
    const { useFacilityEditor } = await import('/src/features/facility-editor/model/studio.ts')
    window.commandTest = { facility: useFacilityEditor() }
    const canvas = document.createElement('canvas')
    canvas.width = 600
    canvas.height = 400
    const ctx = canvas.getContext('2d')
    ctx.fillStyle = 'white'
    ctx.fillRect(0, 0, 600, 400)
    ctx.lineWidth = 3
    ctx.strokeRect(80, 50, 440, 300)
    ctx.fillRect(180, 40, 50, 20)
    return canvas.toDataURL().split(',')[1]
  })
  const state = () =>
    page.evaluate(() => {
      const f = window.commandTest.facility
      return [f.document.instances.length, f.past.length]
    })
  const card = page.locator('[data-testid="agent-question"][data-state="waiting"]')
  const send = async () => {
    await page.locator('input[type=file][multiple]').setInputFiles({
      name: 'outline.png',
      mimeType: 'image/png',
      buffer: Buffer.from(image, 'base64'),
    })
    await page.getByTestId('drawing-attachment').waitFor()
    await page.getByTestId('ai-prompt').fill('이 도면에서 외벽을 만들어 줘')
    await page.getByTestId('ai-send').click()
    await card.getByTestId('wall-trace-preview').waitFor({ timeout: 10000 })
    assert.deepEqual(await state(), [0, 0])
  }
  await page.getByTestId('open-ai').click()
  await send()
  await card.getByTestId('question-skip').click()
  await page.getByTestId('ai-cancel').waitFor({ state: 'hidden' })
  assert.deepEqual(await state(), [0, 0])
  await send()
  const input = (id) =>
    card.locator('input[data-field-id="' + id + '"],[data-field-id="' + id + '"] input').first()
  assert.equal(await input('heightMm').inputValue(), '3100')
  await input('widthMm').fill('44000')
  await input('depthMm').fill('28000')
  await input('thicknessMm').fill('200')
  await card.locator('[data-field-id="openings"]').first().click({ force: true })
  await page.getByRole('option', { name: '1 · 상단' }).click({ timeout: 4000 })
  await page.keyboard.press('Escape')
  await card.getByTestId('question-submit').click()
  await page.getByTestId('ai-cancel').waitFor({ state: 'hidden' })
  assert.deepEqual(await state(), [5, 1], await page.locator('body').innerText())
  await page.evaluate(() => window.commandTest.facility.undo())
  assert.deepEqual(await state(), [0, 0])
  await page.evaluate(() => window.commandTest.facility.redo())
  assert.deepEqual(await state(), [5, 1])
  assert.deepEqual(errors, [])
  await page.close()
}

const plan = [
  tool('get_app_commands', { id: 'workspace.mode' }),
  tool('execute_app_command', { id: 'workspace.mode', arguments: { mode: 'facility' } }),
  tool('get_app_commands', { id: 'scene.light-settings' }),
  tool('execute_app_command', {
    id: 'scene.light-settings',
    arguments: { assetId: 'lamp', temperature: 5500 },
  }),
  tool('get_app_commands', { id: 'scene.wall-create' }),
  tool('execute_app_command', {
    id: 'scene.wall-create',
    arguments: { x1: 0, y1: 0, x2: 3000, y2: 0, height: 2500, thickness: 100 },
  }),
  { role: 'assistant', content: '조명을 5500 K로 변경하고 벽을 생성했습니다.' },
]
/** 지연된 편집 응답과 교체된 문서 및 후속 대화의 격리 검증
 * @param page 빈 테스트 지도를 열 독립 브라우저 탭
 */
const verifyLateReply = async (page) => {
  /** 식별자에 해당하는 항목 조회 */
  const byId = (id) => page.getByTestId(id)
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.route('**/api/assistant/status', (route) =>
    route.fulfill({ json: { ready: true, defaultModel: model, models: [{ name: model }] } }),
  )
  await page.route('**/api/assistant/propose', (route) =>
    route.fulfill({ json: { role: 'assistant', content: '최근 요청을 확인했습니다.' } }),
  )
  await page.goto(server.resolvedUrls.local[0], { waitUntil: 'networkidle' })
  await byId('open-ai').click()

  /** 지도 교체 또는 사용자 취소가 끝난 뒤에만 도구 호출 반환 */
  const delayedEdit = async (interrupt) => {
    const ready = page.waitForRequest('**/api/assistant/propose')
    const blocked = Promise.withResolvers()
    const returned = Promise.withResolvers()
    await page.route(
      '**/api/assistant/propose',
      async (route) => {
        await blocked.promise
        try {
          await route.fulfill({
            json: tool('edit_map', {
              operations: [{ entity: 'node', operation: 'create', value: { x: 33, y: 44 } }],
            }),
          })
        } finally {
          returned.resolve()
        }
      },
      { times: 1 },
    )
    await byId('ai-prompt').fill('노드 생성')
    await byId('ai-send').click()
    await ready
    try {
      await interrupt()
      await byId('ai-cancel').waitFor({ state: 'hidden' })
    } finally {
      blocked.resolve()
    }
    await returned.promise
  }
  await delayedEdit(async () => {
    await page.getByRole('button', { name: 'AI 대화 닫기' }).click()
    await byId('open-ai').click()
    await byId('ai-cancel').waitFor()
    await page.evaluate(async () =>
      (await import('/src/features/map-editor/model/editor.ts')).useEditor().newMap(),
    )
  })
  await delayedEdit(() => byId('ai-cancel').click())
  await byId('ai-prompt').fill('현재 상태')
  await byId('ai-send').click()
  await page.getByText('최근 요청을 확인했습니다.', { exact: true }).waitFor()
  assert.equal(
    await page.evaluate(
      async () =>
        (await import('/src/features/map-editor/model/editor.ts')).useEditor().document.nodes
          .length,
    ),
    0,
  )
  assert.deepEqual(errors, [])
  await page.close()
}

let browser
try {
  await server.listen()
  // 브라우저 테스트용 응답을 주입하기 전에 실제 개발 서버의 입력 거부 확인
  const endpoint = new URL('/api/assistant/propose', server.resolvedUrls.local[0])
  const denied = await fetch(endpoint, {
    method: 'POST',
    headers: { Origin: 'https://invalid.example', 'Content-Type': 'application/json' },
    body: '{}',
  })
  assert.equal(denied.status, 403)
  const textRequest = await fetch(endpoint, { method: 'POST', body: '{}' })
  assert.equal(textRequest.status, 415)
  browser = await chromium.launch({
    headless: true,
    channel: 'msedge',
    args: ['--enable-unsafe-swiftshader'],
  })
  const page = await browser.newPage({ viewport: { width: 1550, height: 1000 } })
  const errors = []
  const requests = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.route('**/api/assistant/status', (route) =>
    route.fulfill({
      json: { ready: true, defaultModel: model, models: [{ name: model, size: 0 }] },
    }),
  )
  await page.route('**/api/assistant/propose', async (route) => {
    const request = route.request().postDataJSON()
    requests.push(request)
    if (live) console.log(JSON.stringify({ round: requests.length, at: new Date().toISOString() }))
    try {
      const response = live
        ? await aiPropose(request)
        : (plan.shift() ?? { role: 'assistant', content: '완료했습니다.' })
      if (live) console.log(JSON.stringify({ round: requests.length, response }))
      await route.fulfill({ json: response })
    } catch (error) {
      await route.fulfill({ status: 500, json: { error: error.message } })
    }
  })
  await page.goto(server.resolvedUrls.local[0], { waitUntil: 'networkidle' })
  await page.getByTestId('undo').waitFor()
  await page.evaluate(async () => {
    const { useFacilityEditor } = await import('/src/features/facility-editor/index.ts')
    const { useEditor } = await import('/src/features/map-editor/index.ts')
    const { emptyFacilityDocument, loadDefaultCatalog } =
      await import('/src/entities/facility/index.ts')
    const { executeAgentTool, agentContext } =
      await import('/src/widgets/ai-assistant/model/tools.ts')
    const { listAppCommands, registerAppCommands } = await import('/src/shared/lib/input/index.ts')
    const editor = useEditor()
    const facility = useFacilityEditor()
    const doc = emptyFacilityDocument()
    doc.assets = ['box', 'lamp'].map((id) => ({
      id,
      name: id === 'box' ? '설비' : '원통 조명',
      kind: 'equipment',
      parts: [
        {
          id: 'body',
          name: '본체',
          shape: 'box',
          color: '#999999',
          rotation: 0,
          position: { x: 0, y: 0, z: 500 },
          size: { x: 1000, y: 500, z: 1000 },
        },
      ],
      ...(id === 'lamp'
        ? { catalogCategory: 'lighting', light: { kind: 'spot', temperature: 4000 } }
        : {}),
    }))
    const source = (await loadDefaultCatalog()).assets.find((asset) => asset.glb)
    doc.assets[1].parts = []
    doc.assets[1].glb = JSON.parse(JSON.stringify(source.glb))
    doc.instances = [
      { id: 'placed', assetId: 'box', name: '설비 1', position: { x: 0, y: 0, z: 0 }, rotation: 0 },
    ]
    facility.load(JSON.stringify(doc), 'commands.map3d.json')
    window.commandTest = {
      editor,
      facility,
      list: listAppCommands,
      register: registerAppCommands,
      call: (name, args, request = new AbortController(), internal = () => {}) =>
        executeAgentTool({ function: { name, arguments: args } }, request, {
          context: () => agentContext(),
          drawing: async () => {
            throw Error('도면 접근 금지')
          },
          internal,
          generated: () => {},
          focus: () => {},
          progress: () => {},
          findings: { value: [] },
          settings: { tiles: 4, radius: 0, vehicleWidth: 900, clearance: 150 },
        }),
    }
  })
  /** 화면별 등록 명세와 실행 가능 조건 수집 */
  const catalog = () =>
    page.evaluate(async () => {
      const { getAppCommandContracts } = await import('/src/shared/lib/input/commands.ts')
      return getAppCommandContracts()
    })
  const mapCatalog = await catalog()
  // 첫 화면에서도 다른 업무 기능을 탐색하되 비활성 화면의 실행 함수 차단
  const inactive = await page.evaluate(() =>
    window.commandTest.call('get_app_commands', { scope: 'all', id: 'scene.wall-create' }),
  )
  assert.equal(inactive.command.id, 'scene.wall-create')
  assert.equal(inactive.command.available, false)
  await assert.rejects(
    page.evaluate(() =>
      window.commandTest.call('execute_app_command', { id: 'scene.wall-create' }),
    ),
    /현재 화면/,
  )

  // 비동기 명령이 승인 대기 중에는 사용자 편집을 허용하고 실제 쓰기 구간에서만 자기 취소 방지
  const guarded = await page.evaluate(async () => {
    const { register, call } = window.commandTest
    const states = []
    let inside = false
    let request = new AbortController()
    const dispose = register(() => [
      {
        id: 'test.async',
        label: '비동기 편집',
        category: 'Test',
        effect: 'edit',
        description: '승인 대기와 변경 시점 확인',
        /** 승인 응답 뒤 변경 구간의 소유권 검증 */
        run: async (_args, commit) => {
          await Promise.resolve()
          states.push(inside)
          return commit(() => states.push(inside))
        },
      },
    ])
    /** 취소 이전에 승인되었더라도 취소된 명령의 쓰기 차단 */
    const execute = () =>
      call('execute_app_command', { id: 'test.async' }, request, (active) => {
        inside = active
      })
    try {
      await execute()
      request = new AbortController()
      const late = execute()
      request.abort()
      const blocked = await late.then(
        () => false,
        (cause) => cause.name === 'AbortError',
      )
      return { states, inside, blocked }
    } finally {
      dispose()
    }
  })
  assert.deepEqual(guarded, { states: [false, true, false], inside: false, blocked: true })
  const initial = await page.evaluate(() => window.commandTest.list({ limit: 30 }))
  // 화면에서 실제 등록된 조회 도구와 교육 자료의 현행 명령 연결 검증
  await page.evaluate(async () => {
    const { call, editor } = window.commandTest
    const original = editor.document
    const samples = [
      ['노드의 반복 삽입 기준을 알려줘', 'l01-repeat'],
      ['curve reverse', 'l01-curve'],
      ['기존 경로 중간에 합류', 'l01-insert'],
      ['스탠바이 포트', 'l01-standby'],
      ['캡션 위치', 'l01-caption'],
      ['리얼 아이디 경고', 'l01-real-id'],
      ['PP Test', 'l01-pp'],
      ['Port Caption', 'l01-port-id'],
      ['도면 축척', '도면 PNG와 실제 축척'],
      ['쇼룸', '쇼룸 검증 사례'],
    ]
    for (const [query, id] of samples) {
      const hits = await call('search_mgs_training', { query })
      if (hits[0]?.id !== id || hits.length > 5 || !hits[0]?.source)
        throw Error(query + ' ' + JSON.stringify(hits.map((hit) => hit.id)))
    }
    for (const query of ['커피 맛 추천', 'important support']) {
      if ((await call('search_mgs_training', { query })).length)
        throw Error('무관한 검색 결과 ' + query)
    }
    const [topic] = await call('search_mgs_training', { query: '자석 정렬' })
    const aliases = await call('get_app_commands', { query: '축별 자석 정렬' })
    for (const id of topic.commands.split(' ')) {
      if (
        ![...aliases.commands, ...(aliases.suggestions ?? [])].some((command) => command.id === id)
      )
        throw Error('교육 명칭으로 명령 조회 실패 ' + id)
    }
    const [related] = await call('search_mgs_training', { query: topic.related[0] })
    if (related.id !== 'l01-kink') throw Error('관련 항목 불일치')
    for (const id of topic.commands.split(' ')) {
      const { command } = await call('get_app_commands', { id })
      if (command?.id !== id || !command.available) throw Error('명령 연결 오류 ' + id)
      const option = id.includes('_x_') ? 'xMagnet' : 'yMagnet'
      const before = editor.drawingOptions[option]
      const outcome = await call('execute_app_command', { id })
      if (outcome.result?.checked !== editor.drawingOptions[option])
        throw Error('실제 토글 상태 응답 불일치')
      if (editor.drawingOptions[option] === before) throw Error('자석 설정 미반영')
      await call('execute_app_command', { id })
      if (editor.drawingOptions[option] !== before) throw Error('자석 설정 복원 실패')
    }
    if (original !== editor.document) throw Error('교육 조회 및 자석 설정 중 문서 변경')
  })
  await page.evaluate(async () => {
    const { call, editor } = window.commandTest
    const request = new AbortController()
    const initialCount = editor.document.nodes.length
    const batch = {
      operations: [{ entity: 'node', operation: 'create', value: { x: 100, y: 200 } }],
    }
    const result = await call('edit_map', batch, request)
    const current = editor.document
    const replay = await call(
      'edit_map',
      { operations: [{ operation: 'create', entity: 'node', value: { y: 200, x: 100 } }] },
      request,
    )
    if (
      !replay.replayed ||
      replay.existing[0].id !== result.changed[0].id ||
      editor.document !== current
    )
      throw Error('이미 생성된 노드가 중복 실행됨')
    editor.undo()
    if (editor.document.nodes.length !== initialCount) throw Error('중복 실행 이력 발생')
    await call('edit_map', batch, request)
    if (editor.document.nodes.length !== initialCount + 1) throw Error('문서 변경 이후의 생성 차단')
    await call('edit_map', batch)
    if (editor.document.nodes.length !== initialCount + 2) throw Error('새 요청의 생성 차단')
    editor.undo()
    editor.undo()
  })
  // 리본 팝업과 동일한 편집기를 호출하고 취소 시 이력 보존 확인
  const bulk = await page.evaluate(async () => {
    const { feedback } = await import('/src/shared/lib/feedback.ts')
    const { call, editor } = window.commandTest
    const original = editor.document
    /** 동적으로 등록된 명령을 실제 도구 진입점으로 실행 */
    const run = (id, args) => call('execute_app_command', { id, arguments: args })
    const grid = await run('map.grid', {
      rows: 2,
      columns: 2,
      spacingX: 800,
      spacingY: 1200,
      x: 47000,
      y: 35000,
    })
    const created = editor.document
    const ids = created.nodes.slice(-4).map((node) => node.id)
    const nearby = await run('map.nearby', { radius: 801 })
    const unchanged = editor.document === created
    /** 실제 확인창 요청을 확인한 다음 취소 또는 승인 */
    const respond = async (id, args, answer) => {
      const pending = run(id, args)
      if (!feedback.value) {
        const outcome = await pending
        throw Error(id + ' 일괄 변경 확인 누락 ' + outcome.status)
      }
      feedback.value.finish(answer)
      return (await pending).status
    }
    const args = { nodeIds: ids, start: 42000, step: 2, order: 'id', insert: false }
    // 기본 잠금 상태의 채번 거부를 먼저 확인한 뒤 편집 권한이 있는 문서로 검증
    const blocked = await run('map.real-ids', args).then(
      () => false,
      (cause) => cause.message.includes('Changeable'),
    )
    if (!blocked || editor.document !== created) throw Error('Real ID 변경 금지 위반')
    editor.commit((doc) => {
      for (const node of doc.nodes) if (ids.includes(node.id)) node.changeable = true
    })
    const editable = editor.document
    const cancelled = await respond('map.real-ids', args, 'cancel')
    if (editor.document !== editable) throw Error('취소한 채번 반영')
    await respond('map.real-ids', args, 'apply')
    const numbers = editor.document.nodes.slice(-4).map((n) => n.realId)
    const controls = await respond('map.automatic-controls', { action: 'spin-on' }, 'apply')
    if (controls === 'completed') editor.undo()
    editor.undo()
    if (JSON.stringify(editor.document) !== JSON.stringify(editable)) throw Error('채번 복원 실패')
    editor.undo()
    editor.undo()
    return {
      added: grid.result.nodesAdded,
      pairs: nearby.result.pairs,
      unchanged,
      cancelled,
      numbers,
      controls,
      restored: JSON.stringify(editor.document) === JSON.stringify(original),
    }
  })
  assert.deepEqual(bulk, {
    added: 4,
    pairs: 2,
    unchanged: true,
    cancelled: 'cancelled',
    numbers: [42000, 42002, 42004, 42006],
    controls: 'completed',
    restored: true,
  })
  console.log('PASS map batch operations', bulk)
  assert(initial.total > 60)
  assert(initial.commands.every((command) => !('run' in command)))
  await assert.rejects(
    page.evaluate(() => window.commandTest.call('execute_app_command', { id: 'unknown' })),
    /사용할 수 없는/,
  )
  await assert.rejects(
    page.evaluate(() =>
      window.commandTest.call('execute_app_command', {
        id: 'workspace.layer',
        arguments: { layer: 'grid', visible: 'yes' },
      }),
    ),
    /입력값/,
  )
  await assert.rejects(
    page.evaluate(() =>
      window.commandTest.call('execute_app_command', {
        id: 'workspace.layer',
        arguments: { layer: 'grid', visible: true, arbitrary: 1 },
      }),
    ),
    /허용되지 않은/,
  )
  const lifecycle = await page.evaluate(async () => {
    let called = 0
    const dispose = window.commandTest.register(() => [
      {
        id: 'test.current',
        label: '상태 검증',
        category: 'Test',
        description: '현재 가용 상태 검증',
        effect: 'view',
        available: false,
        run: () => {
          called++
        },
      },
    ])
    let blocked = false
    try {
      await window.commandTest.call('execute_app_command', { id: 'test.current' })
    } catch {
      blocked = true
    }
    dispose()
    return { blocked, called, remaining: window.commandTest.list({ query: 'test.current' }).total }
  })
  assert.deepEqual(lifecycle, { blocked: true, called: 0, remaining: 0 })
  if (process.argv.includes('--facility'))
    await page.evaluate(() =>
      window.commandTest.call('execute_app_command', {
        id: 'workspace.mode',
        arguments: { mode: 'facility' },
      }),
    )
  const request = live
    ? '3D 화면으로 전환해서 lamp 조명의 색온도를 5500 K로 바꾸고, 시작점 (0,0) 끝점 (3000,0)에 높이 2500mm 두께 100mm의 벽을 만들어줘.'
    : '조명을 5500 K로 바꾸고 높이 2500mm 두께 100mm의 벽을 만들어줘.'
  await page.getByTestId('open-ai').click()
  await page.getByTestId('ai-prompt').fill(request)
  await page.getByTestId('ai-send').click()
  try {
    await page.waitForFunction(
      () =>
        !document.querySelector('[data-testid="ai-cancel"]') ||
        !!document.querySelector('[data-testid="agent-question"]'),
      undefined,
      {
        timeout: 300000,
      },
    )
  } finally {
    // 응답 대기 한도에 도달하더라도 실제 문서 변경과 완료 문구를 따로 검증
    if (live)
      console.log(
        'Observed document',
        await page.evaluate(() => {
          const { facility } = window.commandTest
          return {
            assets: facility.document.assets.map((item) => ({
              id: item.id,
              temperature: item.light?.temperature,
            })),
            instances: facility.document.instances.map((item) => item.assetId),
            edits: facility.past.length,
          }
        }),
      )
  }
  assert.equal(
    await page.getByTestId('agent-question').count(),
    0,
    await page.getByTestId('agent-question').allTextContents(),
  )
  assert.equal(
    await page.getByTestId('ai-error').count(),
    0,
    await page.locator('[data-testid="ai-answer"]').allTextContents(),
  )
  assert(
    await page.evaluate(() => !!window.commandTest.list({ query: 'scene.wall-create' }).total),
    JSON.stringify(await page.locator('[data-testid="ai-answer"]').allTextContents()),
  )
  const state = await page.evaluate(() => ({
    commands: window.commandTest.list({ limit: 30 }),
    light: window.commandTest.facility.document.assets.find((asset) => asset.id === 'lamp').light,
    instances: window.commandTest.facility.document.instances.length,
    past: window.commandTest.facility.past.length,
  }))
  assert.equal(state.light.temperature, 5500)
  assert.equal(state.instances, 2)
  assert.equal(state.past, 2)
  const canvas = await page.locator('.facility-studio canvas').first().elementHandle()
  await page.evaluate(async () => {
    await window.commandTest.call('execute_app_command', {
      id: 'scene.menu',
      arguments: { menu: 'View' },
    })
    await window.commandTest.call('execute_app_command', {
      id: 'scene.snap',
      arguments: { step: 100 },
    })
    await window.commandTest.call('execute_app_command', {
      id: 'scene.select',
      arguments: { ids: ['placed'] },
    })
    await window.commandTest.call('execute_app_command', {
      id: 'scene.pose',
      arguments: { x: 1500, rotation: 45 },
    })
  })
  // 설비 배치 화면에서 생성한 벽체의 실제 치수와 건물 가시성 검증
  const wallSize = await page.evaluate(() => {
    const doc = window.commandTest.facility.document
    const wall = doc.instances.find((item) => item.assetId.includes('wall'))
    const part = doc.assets
      .find((item) => item.id === wall?.assetId)
      ?.parts.find((item) => item.wall)
    return part && ['x', 'y', 'z'].map((axis) => part.size[axis] * (wall.scale?.[axis] ?? 1))
  })
  assert.deepEqual(wallSize, [3000, 100, 2500])
  // 회전된 벽의 외곽 겹침과 단순 접촉 및 부착 관계 구분 검증
  const placement = await page.evaluate(async () => {
    const { reviewPlacement } = await import('/src/entities/facility/placementReview.ts')
    const doc = window.commandTest.facility.document
    const source = doc.instances.find((item) => item.assetId.includes('wall'))
    const wall = { ...source, position: { x: 0, y: 0, z: 0 }, rotation: 90 }
    const offset = (id, x) => ({ ...wall, id, position: { ...wall.position, x } })
    const before = {
      ...doc,
      instances: [
        offset('touch', 100),
        offset('near', 99),
        { ...offset('mounted', 0), attachedTo: wall.id },
      ],
    }
    return reviewPlacement(before, { ...before, instances: [...before.instances, wall] }, [])
  })
  assert.deepEqual(placement.items[0].sizeMm, [100, 3000, 2500])
  assert.deepEqual(placement.items[0].overlapCandidates, ['near'])
  assert.equal(
    await page
      .getByTestId('equipment-show-building')
      .getAttribute('aria-pressed', { timeout: 3000 }),
    'true',
  )
  assert(await canvas.evaluate((node) => node.isConnected))
  const pose = await page.evaluate(() =>
    window.commandTest.facility.document.instances.find((item) => item.id === 'placed'),
  )
  assert.equal(pose.position.x, 1500)
  assert.equal(pose.rotation, 45)
  const beforeBad = await page.evaluate(() => JSON.stringify(window.commandTest.facility.document))
  await assert.rejects(
    page.evaluate(() =>
      window.commandTest.call('execute_app_command', { id: 'scene.snap', arguments: { step: 42 } }),
    ),
    /입력값/,
  )
  assert.equal(
    await page.evaluate(() => JSON.stringify(window.commandTest.facility.document)),
    beforeBad,
  )
  await page.evaluate(() =>
    window.commandTest.call('execute_app_command', {
      id: 'scene.ceiling-create',
      arguments: { x1: 0, y1: 0, x2: 3000, y2: 2000, height: 3000 },
    }),
  )
  await page.evaluate(() =>
    window.commandTest.call('execute_app_command', {
      id: 'scene.floor-create',
      arguments: { points: [0, 0, 3000, 0, 3000, 2000, 0, 2000] },
    }),
  )
  assert.equal(await page.evaluate(() => window.commandTest.facility.document.floors.length), 1)
  const mounted = await page.evaluate(async () => {
    const wall = window.commandTest.facility.document.instances.find(
      (item) => item.id !== 'placed' && item.assetId.includes('wall'),
    )
    const wallId = wall?.id ?? window.commandTest.facility.document.instances[1].id
    const before = window.commandTest.facility.document.instances.length
    const result = await window.commandTest.call('execute_app_command', {
      id: 'scene.mount',
      arguments: { assetId: 'box', hostId: wallId, x: 0, y: 500 },
    })
    return { before, after: window.commandTest.facility.document.instances.length, result, wallId }
  })
  assert.equal(mounted.after, mounted.before + 1)
  assert.equal(mounted.result.result.instance.attachedTo, mounted.wallId)
  const snapshot = await page.evaluate(() => JSON.stringify(window.commandTest.facility.document))
  await assert.rejects(
    page.evaluate(() =>
      window.commandTest.call('execute_app_command', {
        id: 'scene.mount',
        arguments: { assetId: 'box', hostId: 'missing', x: 0, y: 500 },
      }),
    ),
    /찾을 수 없/,
  )
  assert.equal(
    await page.evaluate(() => JSON.stringify(window.commandTest.facility.document)),
    snapshot,
  )
  const fallback = await page.evaluate(() =>
    window.commandTest.list({ category: 'map', query: 'wall-create' }),
  )
  assert.equal(fallback.commands[0].id, 'scene.wall-create')
  const categorySearch = await page.evaluate(() =>
    window.commandTest.list({ category: 'lighting' }),
  )
  assert(categorySearch.commands.some((command) => command.id === 'scene.light-settings'))
  const files = await page.evaluate(async () => {
    const original = window.desktop
    try {
      window.desktop = {
        setDirty: () => {},
        saveScene: async () => 'verified.map3d.json',
        exportScene: async () => 'isolated-test',
        openScene: async () => null,
      }
      const saved = await window.commandTest.call('execute_app_command', {
        id: 'scene.project-save',
      })
      const exported = await window.commandTest.call('execute_app_command', { id: 'scene.export' })
      window.desktop.saveScene = async () => null
      const cancelled = await window.commandTest.call('execute_app_command', {
        id: 'scene.project-save',
      })
      const before = JSON.stringify(window.commandTest.facility.document)
      window.desktop.saveScene = async () => {
        throw Error('검증용 저장 실패')
      }
      let failed = false
      try {
        await window.commandTest.call('execute_app_command', { id: 'scene.project-save' })
      } catch (error) {
        failed = error.message.includes('검증용 저장 실패')
      }
      return {
        saved: saved.status,
        saveNote: saved.note,
        exported: exported.status,
        cancelled: cancelled.status,
        failed,
        preserved: JSON.stringify(window.commandTest.facility.document) === before,
      }
    } finally {
      if (original) window.desktop = original
      else delete window.desktop
    }
  })
  assert.deepEqual(files, {
    saved: 'completed',
    saveNote: undefined,
    exported: 'completed',
    cancelled: 'cancelled',
    failed: true,
    preserved: true,
  })
  // 실제 생성된 이진 파일을 전달한 경우에만 대화 범위 내 등록과 후속 배치 검증
  if (process.env.TS_MGS_AGENT_GLB) {
    const bytes = await readFile(process.env.TS_MGS_AGENT_GLB)
    const verified = await page.evaluate(async (encoded) => {
      const { createToolSession } = await import('/src/widgets/ai-assistant/model/toolSession.ts')
      const { editor, facility } = window.commandTest
      const original = window.desktop
      const data = Uint8Array.from(atob(encoded), (char) => char.charCodeAt(0)).buffer
      const draft = {
        id: crypto.randomUUID(),
        name: '검증 모델',
        fileName: 'generated.glb',
        bytes: data.byteLength,
        warnings: [],
      }
      const request = new AbortController()
      const turn = {
        drafts: [draft],
        sentImages: [],
        project: editor.projectToken,
        revision: editor.mapRevision,
      }
      let internal = false
      const session = createToolSession(
        turn,
        {
          attachment: {},
          cadAttachment: {},
          drawingSettings: {},
          canReuseTrace: () => false,
          internal: (value) => {
            internal = value
          },
        },
        request,
        { diagnostics: { write: () => {} }, events: {}, applied: () => {}, progress: () => {} },
      )
      // 같은 요청 안에서 지도 조회와 생성 결과 등록 및 배치로 이어지는 실제 런타임 검증
      const { runAgent } = await import('/src/features/ai-assistant/model/agent.ts')
      const seen = []
      /** 도구 반환값을 다음 제안에 사용하고 실행 순서를 검증 */
      const propose = async ({ history }) => {
        const last = history.at(-1)
        const observation = last.role === 'tool' ? JSON.parse(last.content) : undefined
        if (observation) seen.push(observation)
        const next = (name, args) => ({
          role: 'assistant',
          content: '',
          tool_calls: [{ function: { name, arguments: args } }],
        })
        if (!observation) return next('inspect_map', {})
        if (!observation.ok) throw Error(observation.error)
        if (last.tool_name === 'inspect_map') return next('register_asset', { draftId: draft.id })
        if (last.tool_name === 'register_asset')
          return next('place_equipment', { assetId: observation.result.assetId, x: 100, y: 200 })
        return { role: 'assistant', content: '작업 결과 확인' }
      }
      try {
        window.desktop = {
          aiPropose: propose,
          setDirty: () => {},
          glbRead: async (id) => (id === draft.id ? { bytes: data } : undefined),
        }
        await runAgent({
          question: '지도 검사 후 모델 등록 및 배치',
          history: [],
          context: () => ({}),
          execute: session.execute,
          signal: request.signal,
          step: () => {},
          progress: () => {},
          remember: () => {},
          failed: () => {
            throw Error('복합 작업 실패')
          },
        })
        if (seen.map((item) => item.status).join() !== 'observed,changed,changed')
          throw Error(JSON.stringify(seen.map((item) => item.status)))
        const registered = seen[1].result
        const placed = seen[2].result
        const match = facility.document.instances.find((item) => item.id === placed.placed[0].id)
        return {
          registered: registered.documentChanged,
          placed: placed.documentChanged,
          matched: match?.assetId === registered.assetId,
          internal,
        }
      } finally {
        if (original) window.desktop = original
        else delete window.desktop
      }
    }, bytes.toString('base64'))
    assert.deepEqual(verified, { registered: true, placed: true, matched: true, internal: false })
    console.log('PASS GLB registration and placement', verified)
  }
  const waiting = await page.evaluate(() =>
    window.commandTest.call('execute_app_command', { id: 'scene.designer' }),
  )
  assert.equal(waiting.status, 'awaiting_user')
  const sceneCatalog = await catalog()
  // 실제 화면 구성과 레지스트리 비교로 새 버튼의 등록 누락 및 중복 방지
  const ribbonIds = await page.evaluate(async () => {
    const { MGS_RIBBON } = await import('/src/features/map-editor/config/ribbon.ts')
    const { facilityRibbon } = await import('/src/widgets/header/config/ribbon.config.ts')
    return {
      map: MGS_RIBBON.flatMap((menu) =>
        menu.groups.flatMap((group) => group.buttons.map((button) => 'map.ribbon.' + button.id)),
      ),
      scene: Object.values(facilityRibbon).flatMap((groups) =>
        groups.flatMap((group) => group.buttons.map((button) => button.id)),
      ),
    }
  })
  for (const [ids, registered] of [
    [ribbonIds.map, mapCatalog],
    [ribbonIds.scene, sceneCatalog],
  ]) {
    const unique = new Set(registered.map((item) => item.id))
    assert.equal(unique.size, registered.length)
    assert.deepEqual(
      ids.filter((id) => !unique.has(id)),
      [],
    )
  }
  console.log('PASS ribbon coverage', ribbonIds.map.length, new Set(ribbonIds.scene).size)

  const offscreen = await page.evaluate(() =>
    window.commandTest.call('get_app_commands', { scope: 'all', id: 'map.area' }),
  )
  assert.equal(offscreen.command.available, false)
  // 실제 화면을 열기 전에 조회한 명세와 등록된 입력 규격 비교
  assert.deepEqual(
    inactive.command.parameters,
    sceneCatalog.find((command) => command.id === 'scene.wall-create').parameters,
  )
  if (process.env.TS_MGS_COMMAND_REPORT)
    await writeFile(
      process.env.TS_MGS_COMMAND_REPORT,
      JSON.stringify({ mapCatalog, sceneCatalog }, null, 2),
    )
  const categories = state.commands.categories
  assert.deepEqual(errors, [])
  const report = {
    live,
    model,
    passed: true,
    initialCommands: initial.total,
    sceneCommands: state.commands.total,
    categories,
    requests: requests.length,
    actualLightTemperature: state.light.temperature,
    checks: [
      '교육 검색, 관련 근거, 자석 명령 탐색 및 설정 복원',
      '지도 생성 재전송 차단과 문서 변경 및 요청 범위 구분',
      '잘못된 기능과 입력 차단',
      '비활성 상태 재검증',
      '화면 수명과 기능 해제',
      '다단계 UI 채팅 실행과 완료 답변',
      '조명 설정 및 벽 생성',
      '속성 편집과 뷰포트 유지',
      '천장 및 바닥 생성',
      '벽 부착 및 잘못된 부모 참조 차단',
      '분류 검색 보정 및 화면 범위 안내',
      '창 열기와 편집 완료 구분',
      '기존 파일 함수의 저장 추출 및 취소와 실패 보존',
    ],
    errors,
  }
  if (!live) {
    await verifyMarkdownReply(await browser.newPage())
    report.checks.push('채팅 마크다운 구조, 좁은 화면, 웹 링크 새 탭 및 외부 이미지 차단')
    await verifyQuestionCard(await browser.newPage())
    report.checks.push('도면 질문 카드와 입력 검증, 답변 및 작업 재개와 취소')
    await verifyWallDraft(await browser.newPage())
    report.checks.push('도면 외곽 검토와 취소 및 개방 구간 선택과 벽체 일괄 실행 이력')
    await verifyLateReply(await browser.newPage())
    report.checks.push('패널 재개와 지도 교체 및 중단 뒤 지연된 편집 차단')
  }
  console.log(JSON.stringify(report))
  const output = process.argv.find((arg) => arg.startsWith('--output='))?.slice(9)
  if (output) await writeFile(output, JSON.stringify(report, null, 2) + '\n')
} catch (error) {
  const output = process.argv.find((arg) => arg.startsWith('--output='))?.slice(9)
  if (output)
    await writeFile(
      output,
      JSON.stringify({ live, model, passed: false, error: error.message }, null, 2) + '\n',
    )
  throw error
} finally {
  cancelAi('command-test')
  await browser?.close()
  await server.close()
  assert(path.resolve(cacheDir).startsWith(path.resolve(tmpdir()) + path.sep))
  await rm(cacheDir, { recursive: true, force: true })
}
