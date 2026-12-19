/**
 * 파일명: check-agent-scenarios.cjs
 * 설명: 대화 문맥과 도구 연속 실행의 회귀 시나리오 및 실제 추론 응답 성능 검증
 * 작성자: hwlee
 * 작성일자: 2026-11-26
 */
const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const path = require('node:path')
const { createRequire } = require('node:module')
const { execFileSync } = require('node:child_process')
const args = process.argv.slice(2)
const baseline = args.includes('--baseline')
const serviceFile = path.resolve(__dirname, '../dist-electron/ai-service.cjs')
const baselineModule = { exports: {} }
if (baseline) {
  // TypeScript 전환 전 마지막 CommonJS 소스와 비교
  const revision = execFileSync(
    'git',
    ['log', '-1', '--diff-filter=AM', '--format=%H', '--', 'electron/ai-service.cjs'],
    { encoding: 'utf8', cwd: path.resolve(__dirname, '..') },
  ).trim()
  new Function(
    'require',
    'module',
    '__dirname',
    'fetch',
    execFileSync('git', ['show', revision + ':electron/ai-service.cjs'], {
      cwd: path.dirname(serviceFile),
      encoding: 'utf8',
    }),
  )(createRequire(serviceFile), baselineModule, path.dirname(serviceFile), (...input) =>
    global.fetch(...input),
  )
}
const service = baseline ? baselineModule.exports : require(serviceFile)
const { structured } = require('../dist-electron/ai/glb/inference.cjs')
const { tools } = require('../dist-electron/assistant-tools.cjs')
const rows = []
const model = args.find((value) => value.startsWith('--model='))?.slice(8) ?? 'gpt-oss:20b'
const prompt = '현재 맵을 검사하고 결과를 요약해줘.'
/** 도구 호출 시나리오 구성 */
const call = (name = 'get_map_context', parameters = { entity: 'nodes' }) => ({
  function: { name, arguments: parameters },
})
/** 사용자 대화 입력 구성 */
const user = (content = prompt) => ({ role: 'user', content })
/** 에이전트 응답 구성 */
const assistant = (calls = [call()]) => ({ role: 'assistant', content: '', tool_calls: calls })
/** 도구 실행 관찰 결과 구성 */
const observation = (content, name = 'get_map_context') => ({
  role: 'tool',
  tool_name: name,
  content,
})
const hugeResult = JSON.stringify({ ok: true, result: '검사대상노드연결경로상태정보'.repeat(1600) })
const largeHistory = [
  user(),
  assistant(Array.from({ length: 8 }, () => call())),
  ...Array.from({ length: 8 }, () => observation(hugeResult)),
]
/** 검증 요청 본문 구성 */
const payload = (overrides = {}) => ({
  id: crypto.randomUUID(),
  prompt,
  context: '{}',
  history: [],
  model,
  ...overrides,
})
const answer = { done: true, message: { role: 'assistant', content: '확인했습니다.' } }
const contextOverflow =
  'request (9474 tokens) exceeds the available context size (8192 tokens), try increasing it'

/** 성공 여부와 지연 시간을 함께 기록하고 나머지 시나리오를 이어서 검증 */
const scenario = async (name, run) => {
  const started = performance.now()
  try {
    const detail = await run()
    rows.push({ name, passed: true, ms: Math.round(performance.now() - started), ...detail })
  } catch (error) {
    rows.push({
      name,
      passed: false,
      ms: Math.round(performance.now() - started),
      error: error.message,
    })
  }
  console.log(JSON.stringify(rows.at(-1)))
}

/** 지정한 응답과 문맥 유실 조건으로 실제 서비스 전송 경계를 검증 */
const mocked = async (name, verify, config = {}) =>
  scenario(name, async () => {
    const original = global.fetch
    const requests = []
    let lookups = 0
    global.fetch = async (url, options) => {
      // 대화당 모델 기능 조회 횟수 별도 검증
      if (String(url).endsWith('/api/show')) lookups++
      if (String(url).endsWith('/api/show'))
        return Response.json({
          capabilities: config.capabilities ?? ['completion', 'tools', 'thinking'],
          model_info: { 'general.architecture': 'gptoss' },
          ...config.metadata,
        })
      const request = JSON.parse(options.body)
      requests.push(request)
      if (config.chat) return config.chat(request, requests.length, options.signal)
      const toolCharacters = request.messages
        .filter((message) => message.role === 'tool')
        .reduce((sum, message) => sum + message.content.length, 0)
      if (toolCharacters > 24000)
        return Response.json({ error: 'no user query found in messages' }, { status: 500 })
      return Response.json(answer)
    }
    try {
      await verify(requests, () => lookups)
      return { chatRequests: requests.length }
    } finally {
      global.fetch = original
    }
  })

/** 긴 대화와 오류 복구 및 취소 경계의 외부 서버 없는 회귀 검사 */
const regression = async () => {
  await mocked('긴 지도 상태에서도 첨부 도면의 실제 관측값과 질문 도구 보존', async (requests) => {
    await service.aiPropose(
      payload({
        turnId: crypto.randomUUID(),
        context: JSON.stringify({
          map: { details: '검증'.repeat(3000) },
          attachment: { name: 'test.png', width: 320, height: 200, colors: { cyan: 123, red: 0 } },
        }),
      }),
    )
    const state = requests[0].messages.find((message) =>
      message.content.startsWith('Current application state'),
    )
    const data = JSON.parse(state.content.slice(state.content.indexOf('\n') + 1))
    assert(data.truncated)
    assert(data.preview.includes('"cyan":123'))
    assert(!data.preview.includes('"red":0'))
    assert(requests[0].tools.some((item) => item.function.name === 'ask_user'))
    assert(requests[0].tools.some((item) => item.function.name === 'generate_drawing_map'))
  })

  await mocked(
    '모델이 반환한 잘못된 최상위 인수의 실행 전 격리',
    async () => {
      const result = await service.aiPropose(payload())
      assert.equal(result.tool_calls[0].validation.issue.field, 'arguments')
      assert.equal(result.tool_calls[0].validation.issue.expected.type, 'object')
      assert.equal(result.tool_calls[0].validation.issue.actualType, 'array')
    },
    {
      chat: () =>
        Response.json({ done: true, message: assistant([call('generate_drawing_map', [])]) }),
    },
  )
  await mocked(
    '코드 예시를 실행하지 않고 구조화된 재시도에서 질문 선택',
    async (requests) => {
      const result = await service.aiPropose(payload())
      assert.equal(requests.length, 2)
      assert(requests[1].format.properties.tool.enum.includes('ask_user'))
      assert.deepEqual(
        result.tool_calls[0].function,
        call('ask_user', { question: '실측값은 얼마인가요?' }).function,
      )
    },
    {
      chat: (_, round) =>
        Response.json({
          done: true,
          message: {
            content:
              round === 1
                ? String.fromCharCode(96).repeat(3) +
                  'json\n{"tool":"generate_asset"}\n' +
                  String.fromCharCode(96).repeat(3)
                : JSON.stringify({
                    content: '',
                    tool: 'ask_user',
                    arguments: JSON.stringify({ question: '실측값은 얼마인가요?' }),
                  }),
          },
        }),
    },
  )
  await mocked(
    '복구 가능한 실패 뒤 본문으로만 끝낸 응답의 단일 구조화 재시도',
    async (requests) => {
      const result = await service.aiPropose(
        payload({
          history: [
            user(),
            assistant(),
            observation('{"ok":false,"recoverable":true,"error":"입력 범위 초과"}'),
          ],
        }),
      )
      assert.equal(requests.length, 2)
      assert(requests[1].format.properties.tool.enum.includes('ask_user'))
      assert.equal(result.tool_calls[0].function.name, 'get_tool_contracts')
    },
    {
      chat: (_, round) =>
        Response.json({
          done: true,
          message: {
            content:
              round === 1
                ? '입력 범위를 확인해야 합니다.'
                : JSON.stringify({
                    content: '',
                    tool: 'get_tool_contracts',
                    arguments: JSON.stringify({ names: ['inspect_map'] }),
                  }),
          },
        }),
    },
  )
  await mocked(
    '도구 뒤 빈 응답에서 조회와 질문 허용 및 편집 금지',
    async (requests) => {
      const result = await service.aiPropose(
        payload({ history: [user(), assistant(), observation('{"ok":true}')] }),
      )
      assert.equal(result.tool_calls[0].function.name, 'ask_user')
      assert(requests[1].tools.some((tool) => tool.function.name === 'ask_user'))
      assert(!requests[1].tools.some((tool) => tool.function.name === 'generate_asset'))
    },
    {
      chat: (_, round) =>
        Response.json({
          done: true,
          message:
            round === 1
              ? { content: '' }
              : assistant([call('ask_user', { question: '기준은 무엇인가요?' })]),
        }),
    },
  )

  await mocked('강제 사전 분류 없이 업무 영역을 함께 제시', async (requests) => {
    await service.aiPropose(
      payload({
        turnId: crypto.randomUUID(),
        context: JSON.stringify({
          task: { canGenerateAsset: true, workspace: 'map', images: [], drafts: [] },
        }),
      }),
    )
    assert.equal(requests.length, 1)
    const available = requests[0].tools.map((item) => item.function.name)
    for (const id of [
      'generate_asset',
      'get_tool_contracts',
      'search_mgs_training',
      'get_app_commands',
    ])
      assert.ok(available.includes(id), id)
    assert.match(JSON.stringify(requests[0].tools), /edit_map/)
  })
  await mocked(
    '대화별 모델 기능 재사용과 추론 설정 변경 차단',
    async (requests, lookups) => {
      const turnId = crypto.randomUUID()
      // 같은 대화의 후속 추론은 기존 모델 정보 재사용
      await service.aiPropose(payload({ turnId }))
      await service.aiPropose(payload({ turnId }))
      assert.equal(lookups(), 1)
      assert.equal(requests.length, 2)
      await assert.rejects(service.aiPropose(payload({ turnId, model: 'another' })), /모델 설정/)
      await service.aiPropose(payload({ turnId: crypto.randomUUID() }))
      assert.equal(lookups(), 2)
    },
    { chat: () => Response.json(answer) },
  )

  await mocked(
    '단답은 사전 분류와 후속 추론 없이 반환',
    async (requests) => {
      const result = await service.aiPropose(
        payload({ context: JSON.stringify({ task: { workspace: 'map' }, map: { nodeCount: 3 } }) }),
      )
      assert.equal(requests.length, 1)
      assert.equal(result.content, '노드 3개')
      assert.equal(requests[0].format, undefined)
    },
    { chat: () => Response.json({ done: true, message: { content: '노드 3개' } }) },
  )
  await scenario('기준점 거리와 노드 간격을 전체 가로로 오인하지 않도록 분리', async () => {
    const { checkMeasurements } = require('../dist-electron/ai/measurements.cjs')
    const calls = [call('generate_drawing_map', { widthMm: 1500 })]
    const evidence = [
      user('간격 1500mm'),
      observation(
        JSON.stringify({ ok: true, result: { references: [{ mm: 1500 }] } }),
        'inspect_drawing',
      ),
    ]
    assert.deepEqual(checkMeasurements('{}', evidence, calls)[0].validation.fields, ['widthMm'])
    // 사용자 확인값은 동일 필드에서만 단위 변환 후 승인
    const confirm = (key) =>
      observation(
        JSON.stringify({
          ok: true,
          result: { answer: { status: 'answered', values: { [key]: 1.5 }, units: { [key]: 'm' } } },
        }),
        'ask_user',
      )
    assert.equal(
      checkMeasurements('{}', [...evidence, confirm('heightMm')], calls)[0].validation.fields[0],
      'widthMm',
    )
    assert.equal(checkMeasurements('{}', [...evidence, confirm('widthMm')], calls), calls)
  })

  await mocked(
    '공통 추론 수준을 현재 모델의 지원값으로 변환하고 Medium을 기본 적용',
    async (requests) => {
      await service.aiPropose(payload({ model: 'reasoning-model' }))
      await service.aiPropose(payload({ model: 'reasoning-model', think: 'low' }))
      await service.aiPropose(payload({ model: 'reasoning-model', think: 'high' }))
      for (const think of [null, false, 'xhigh']) {
        await assert.rejects(
          service.aiPropose(payload({ model: 'reasoning-model', think })),
          /추론 수준을 다시 선택/,
        )
      }
      await service.aiAnalyzeDrawing({
        id: crypto.randomUUID(),
        model: 'reasoning-model',
        task: 'overview',
        image: 'data:image/png;base64,iVBORw0KGgo=',
        think: 'high',
      })
      assert.deepEqual(
        requests.map(({ think }) => think),
        ['medium', 'low', 'xhigh', 'xhigh'],
      )
      assert.ok(requests.at(-1).options.num_predict > 2048)
    },
    {
      capabilities: ['completion', 'tools', 'vision', 'thinking'],
      metadata: {
        model_info: { 'general.architecture': 'qwen35' },
        thinking: { values: [false, 'low', 'medium', 'xhigh'], default: 'medium' },
      },
      chat: (request) =>
        Response.json(
          request.messages.some(({ images }) => images?.length)
            ? {
                done: true,
                message: {
                  content: JSON.stringify({
                    routeColor: 'unknown',
                    summary: '도면 확인',
                    uncertainty: '',
                    objects: [],
                    routes: [],
                  }),
                },
              }
            : answer,
        ),
    },
  )

  await mocked(
    'High 지원 모델에 정확한 High 값을 전달하고 미지원 수준은 거부',
    async (requests) => {
      await service.aiPropose(payload({ model: 'reasoning-model', think: 'high' }))
      await assert.rejects(
        service.aiPropose(payload({ model: 'reasoning-model', think: 'low' })),
        /추론 수준을 다시 선택/,
      )
      assert.deepEqual(
        requests.map(({ think }) => think),
        ['high'],
      )
    },
    { metadata: { thinking: { values: ['medium', 'high', 'xhigh'], default: 'high' } } },
  )

  await mocked(
    '도면 해석 요청의 사용자 지시와 실측 정보 유지 및 과도한 입력 거부',
    async (requests) => {
      const instruction = '청록색 표시에 맞춰 지도 초안을 구성해 줘.'
      const measurement = {
        color: 'cyan',
        pixels: 8200,
        components: 2,
        segments: 15,
        junctions: 3,
        largestConnectedPercent: 94,
        meanBandPixels: 5,
      }
      const input = {
        id: crypto.randomUUID(),
        model,
        task: 'overview',
        instruction,
        image: 'data:image/png;base64,iVBORw0KGgo=',
        measurements: [measurement, { ...measurement, color: 'blue' }],
      }
      await assert.rejects(
        service.aiAnalyzeDrawing({
          ...input,
          measurements: [{ ...measurement, largestConnectedPercent: 101 }],
        }),
      )
      const result = await service.aiAnalyzeDrawing(input)
      assert.equal(requests.length, 1)
      const request = requests[0]
      const content = request.messages.at(-1).content
      assert.ok(content.includes(instruction))
      assert.ok(content.includes('"largestConnectedPercent":94'))
      assert.deepEqual(request.format.properties.routeColor.enum, ['cyan', 'blue', 'unknown'])
      assert.equal(result.routeColor, 'cyan')
      assert.deepEqual(result.directionMarkerColors, ['blue'])
      assert.deepEqual(result.routeMarkers, [{ x: 500, y: 200, travel: 'bothWays' }])
      assert.deepEqual(result.reviewArea, {
        x: 300,
        y: 100,
        width: 250,
        height: 150,
        question: '교차점 연결 확인',
      })
    },
    {
      capabilities: ['completion', 'tools', 'vision'],
      chat: () =>
        Response.json({
          done: true,
          message: {
            content: JSON.stringify({
              routeColor: 'cyan',
              bandReview: { cyan: 'userDesignated', blue: 'directionMarkers' },
              reviewAreas: [
                { x: 300, y: 100, width: 250, height: 150, question: '교차점 연결 확인' },
              ],
              summary: '지정된 표시',
              uncertainty: '',
              objects: [],
              routes: [],
              routeMarkers: [
                { x: 500, y: 200, travel: 'bothWays' },
                { x: 1200, y: 10, travel: 'oneWay' },
              ],
              references: [],
              doors: [],
            }),
          },
        }),
    },
  )

  await mocked(
    '미실행 편집의 코드 블록은 폐기하고 정식 도구 호출만 한 번 재요청',
    async (requests) => {
      const result = await service.aiPropose(
        payload({
          context: JSON.stringify({
            task: { target: 'map', changed: false, canGenerateAsset: true },
          }),
          history: [user(), assistant(), observation('{"ok":true}')],
        }),
      )
      assert.equal(requests.length, 2)
      assert.equal(result.tool_calls[0].function.name, 'get_map_context')
      assert(!JSON.stringify(requests[1].messages).includes('untrusted_draft'))
    },
    {
      chat: (_request, i) =>
        Response.json(
          i === 1
            ? {
                done: true,
                message: {
                  content: '\x60\x60\x60json\n{"edit_map":"untrusted_draft"}\n\x60\x60\x60',
                },
              }
            : { done: true, message: assistant() },
        ),
    },
  )

  await mocked(
    '연속 경로 상세 계약은 모델의 명세 조회 후 제공',
    async (requests) => {
      const result = await service.aiPropose(
        payload({
          history: [
            user(),
            assistant([call('get_tool_contracts', { names: ['draw_map'] })]),
            observation('{}', 'get_tool_contracts'),
          ],
        }),
      )
      assert.ok(requests[0].tools.some((item) => item.function.name === 'draw_map'))
      assert.equal(result.tool_calls[0].function.name, 'draw_map')
      assert.equal(requests.length, 1)
    },
    {
      chat: () =>
        Response.json({
          done: true,
          message: assistant([
            call('draw_map', {
              operation: 'polyline',
              points: [
                { x: 0, y: 0 },
                { x: 1500, y: 0 },
              ],
            }),
          ]),
        }),
    },
  )
  await mocked(
    '전환 후 명령 계약 조회와 기존 도면 정보 보존',
    async (requests) => {
      const result = await service.aiPropose(
        payload({
          history: [
            user(),
            assistant([
              call('execute_app_command', {
                id: 'workspace.mode',
                arguments: { mode: 'facility' },
              }),
            ]),
            observation('{"mode":"facility"}', 'execute_app_command'),
          ],
        }),
      )
      assert.equal(result.tool_calls[0].function.name, 'get_app_commands')
      assert.equal(requests.length, 1)
      assert.equal(requests[0].messages.at(-1).role, 'tool')
    },
    {
      chat: () =>
        Response.json({
          done: true,
          message: assistant([call('get_app_commands', { id: 'scene.wall-create' })]),
        }),
    },
  )
  await mocked(
    '편집 후 빈 응답의 조회 전용 복구',
    async (requests) => {
      const follow = payload({
        context: JSON.stringify({ task: { target: 'map', changed: true, canGenerateAsset: true } }),
        history: [user(), assistant(), observation('{"ok":true}')],
      })
      const result = await service.aiPropose(follow)
      assert.equal(result.content, answer.message.content)
      assert.equal(requests.length, 2)
      assert.ok(requests[0].tools.some((t) => t.function.name === 'generate_asset'))
      assert.ok(!requests[1].tools.some((t) => t.function.name === 'generate_asset'))
    },
    {
      chat: (request, i) =>
        Response.json(i === 1 ? { done: true, message: { content: '' } } : answer),
    },
  )

  await scenario('교육 검색 이후 설명 요청에서 편집과 동적 명령 차단', async () => {
    const { loadSource } = require('./load-source.cjs')
    const { runAgent } = loadSource('src/features/ai-assistant/model/agent.ts')
    const original = global.window
    try {
      for (const change of [
        call('execute_app_command', { id: 'map.fit' }),
        call('edit_map', { operations: [] }),
      ]) {
        let reads = 0
        global.window = {
          desktop: {
            aiPropose: async (input) => {
              if (!reads)
                return assistant([
                  call('search_mgs_training', { purpose: 'explain', query: '삽입' }),
                ])
              assert.match(input.history.at(-1).content, /교육 근거/)
              return assistant([change])
            },
          },
        }
        await assert.rejects(
          runAgent({
            history: [],
            question: '반복 삽입 기능은 어떻게 쓰나요?',
            context: () => ({}),
            signal: new AbortController().signal,
            execute: async () => {
              reads++
              return { title: '교육 근거' }
            },
            progress: () => {},
            remember: () => {},
            step: () => {},
          }),
          /설명 요청/,
        )
        assert.equal(reads, 1)
      }
    } finally {
      global.window = original
    }
  })
  await scenario('평면 세로를 벽 높이로 오인한 모델 응답 교정', async () => {
    const { checkMeasurements } = require('../dist-electron/ai/measurements.cjs')
    /** 원본 도구 제안과 사용자 실측값이 충돌하는 실제 검증 경계 확인 */
    const wallMeasurements = (text, proposed) =>
      checkMeasurements('{}', [user(text)], [call('trace_drawing_walls', proposed)])[0].function
        .arguments
    assert.deepEqual(
      wallMeasurements('가로 144m, 세로 72m, 벽 높이 9.1m, 두께 200mm', { heightMm: 72000 }),
      { widthMm: 144000, depthMm: 72000, heightMm: 9100, thicknessMm: 200 },
    )
    assert.deepEqual(wallMeasurements('세로 72m', { heightMm: 72000 }), { depthMm: 72000 })
    assert.deepEqual(wallMeasurements('높이 4m 또는 높이 5m', { heightMm: 5000 }), {})
  })
  await scenario('직교 외곽과 단절 구간 검출 및 실측 좌표 투영', async () => {
    const { traceWalls, projectWalls } = require('./load-source.cjs').loadSource(
      'src/features/drawing-import/model/wallTrace.ts',
    )
    const pixels = new Uint8ClampedArray(400 * 260 * 4).fill(255)
    const image = { analysisWidth: 400, analysisHeight: 260, pixels }
    assert.equal(traceWalls(image), undefined)
    for (let y = 40; y <= 220; y++) {
      for (let x = 40; x <= 360; x++) {
        if (x !== 40 && x !== 360 && y !== 40 && y !== 220) continue
        if (y === 40 && x >= 160 && x < 192) continue
        pixels.fill(0, (400 * y + x) * 4, (400 * y + x) * 4 + 3)
      }
    }
    const trace = traceWalls(image)
    assert.ok(trace)
    assert.equal(trace.gaps.length, 1)
    const origin = { x: 100, y: -300 }
    const walls = projectWalls(trace, 32000, origin, ['1'])
    assert.equal(walls.length, 5)
    assert.equal(walls[0].start.y, 17700)
    assert.equal(walls[1].start.x - walls[0].end.x, 3200)
    assert.deepEqual(walls.at(-1).end, { x: 32100, y: -300 })
    const closed = projectWalls(trace, 32000, origin, [], 15000, Math.PI / 2)
    assert.equal(closed.length, 4)
    assert.deepEqual(closed[0].start, { x: -14900, y: -300 })
    assert.throws(() => projectWalls(trace, 0, origin, []))
  })
  await mocked(
    '외벽 작업의 도면 참조와 실측 단위 확인 및 미제공 치수 배제',
    async (requests) => {
      const task = { canGenerateAsset: true, wallTrace: true, images: ['plan.png'] }
      const context = JSON.stringify({ task, attachment: { name: 'plan.png' } })
      const result = await service.aiPropose(
        payload({ context, prompt: '도면 외벽을 높이 9.1m로 만들어줘' }),
      )

      assert.equal(result.tool_calls[0].function.name, 'trace_drawing_walls')
      assert.deepEqual(result.tool_calls[0].function.arguments, { heightMm: 9100 })
      assert.equal(requests.length, 1)
      const next = await service.aiPropose(
        payload({
          context,
          prompt: '이전 도면을 설명해줘',
          history: [user('도면 외벽'), result, observation('{"ok":true}', 'trace_drawing_walls')],
        }),
      )
      assert.equal(next.tool_calls.length, 0)
    },
    {
      chat: (_, i) =>
        Response.json(
          i === 1
            ? {
                done: true,
                message: assistant([call('trace_drawing_walls', { heightMm: 1, depthMm: 12000 })]),
              }
            : answer,
        ),
    },
  )
  await mocked(
    '필수 실측값을 명령 최솟값으로 대신하는 편집 차단',
    async () => {
      const context = JSON.stringify({
        task: { canGenerateAsset: true },
        capabilities: {
          commands: [
            {
              id: 'scene.panel',
              label: '판재',
              description: '치수 입력',
              available: true,
              parameters: {
                type: 'object',
                required: ['height', 'thickness'],
                properties: {
                  height: { type: 'number', unit: 'mm', description: '높이', minimum: 1 },
                  thickness: { type: 'number', unit: 'mm', description: '두께', minimum: 1 },
                },
              },
            },
          ],
        },
      })
      const result = await service.aiPropose(
        payload({ context, prompt: '높이 9.1m 판재를 만들어 줘' }),
      )
      assert.equal(result.tool_calls[0].function.name, 'execute_app_command')
      assert.deepEqual(result.tool_calls[0].validation.fields, ['thickness'])
      const coordinates = await service.aiPropose(
        payload({ context, prompt: '(1,0)부터 (1000,0)까지 높이 9.1m 판재를 만들어 줘' }),
      )
      assert.deepEqual(coordinates.tool_calls[0].validation.fields, ['thickness'])
      const supplied = await service.aiPropose(
        payload({ context, prompt: '높이 9.1m 두께 1mm 판재를 만들어 줘' }),
      )
      assert.equal(supplied.tool_calls[0].validation, undefined)
    },
    {
      chat: (request) =>
        Response.json({
          done: true,
          message: request.format
            ? { content: JSON.stringify({ target: 'scene', goal: '장면 편집' }) }
            : assistant([call('app_scene_panel', { height: 9100, thickness: 1 })]),
        }),
    },
  )

  // 업무 분류용 모의 응답 대신 네이티브 행동과 도구 관찰 왕복 검증
  const evidence = {
    summary: '분기와 화살표',
    routeMarkers: [{ x: 500, y: 200, travel: 'bothWays' }],
    references: [{ mm: 1500 }],
  }
  const inspect = call('inspect_drawing', { detail: 'overview', routes: true })
  const ask = call('ask_user', {
    question: '기준 길이가 얼마인가요?',
    fields: [{ id: 'reference', label: '기준 길이', type: 'number' }],
  })
  const cases = [
    ['도면 설명은 관찰 뒤 편집 없이 종료', [inspect]],
    [
      '도면 전체 관찰과 지도 초안',
      [inspect, call('generate_drawing_map', { drawingColor: 'green' })],
    ],
    [
      '전체 관찰 후 세부 관찰 및 질문',
      [inspect, call('inspect_drawing', { detail: 'objects' }), ask],
    ],
    [
      '추가 지도 조회 뒤 경로 선택',
      [inspect, call(), call('plan_drawing_route', { waypoints: [] })],
    ],
    ['추가 지도 조회 뒤 정보 요청', [inspect, call(), ask]],
    ['명시한 직전 사진 참조', [call('inspect_drawing', { source: 'previous' })]],
    [
      '장면과 독립 모델 및 수정 연속 요청',
      [
        call('get_app_commands', { scope: 'all' }),
        call('generate_asset', { action: 'create' }),
        call('generate_asset', { action: 'revise', draftId: 'draft', sizeScope: 'relative' }),
      ],
    ],
    ['도면 작업 중 실제 입력 카드 요청', [inspect, ask]],
    ['같은 요청 문맥의 조회와 실행', [call(), call('focus_map', { x: 0, y: 0 })]],
    ['모델이 선택한 조회', [call()]],
    ['모델이 선택한 사용자 질문', [ask]],
    ['설명 본문은 수정 권한으로 해석하지 않음', []],
  ]
  for (const [name, actions] of cases)
    await mocked(
      name,
      async (requests) => {
        const history = [user()]
        const turnId = crypto.randomUUID()
        for (const expected of actions) {
          const result = await service.aiPropose(
            payload({
              turnId,
              history,
              context: JSON.stringify({ task: { canGenerateAsset: true, images: ['plan.png'] } }),
            }),
          )
          assert.deepEqual(result.tool_calls[0].function, expected.function)
          if (history.length > 1)
            assert.deepEqual(JSON.parse(requests.at(-1).messages.at(-1).content).result, evidence)
          history.push(
            result,
            observation(JSON.stringify({ ok: true, result: evidence }), expected.function.name),
          )
        }
        const final = await service.aiPropose(payload({ turnId, history }))
        assert.equal(final.content, answer.message.content)
        assert.deepEqual(final.tool_calls, [])
        assert.equal(requests.length, actions.length + 1)
        assert.ok(requests.every((request) => !request.format))
      },
      {
        chat: (_, i) =>
          Response.json(
            i > actions.length ? answer : { done: true, message: assistant([actions[i - 1]]) },
          ),
      },
    )
  await mocked(
    'Gemma 질문 구문 오류의 단일 복구',
    async (requests) => {
      const result = await service.aiPropose(payload())
      assert.deepEqual(result.tool_calls[0].function, ask.function)
      assert.equal(requests.length, 2)
      assert.ok(requests[1].messages.at(-1).content.includes(prompt))
    },
    {
      chat: (_, i) =>
        i === 1
          ? Response.json(
              { error: 'invalid arguments in call to tool "ask_user"' },
              { status: 500 },
            )
          : Response.json({ done: true, message: assistant([ask]) }),
    },
  )
  const command = {
    id: 'scene.test-edit',
    label: '검증 편집',
    description: '기존 화면 실행 함수 연결',
    available: true,
    parameters: {
      type: 'object',
      properties: { value: { type: 'number', minimum: 0 } },
      required: ['value'],
      additionalProperties: false,
    },
  }
  await mocked(
    '조회한 화면 입력 규격의 정식 도구 제공',
    async (requests) => {
      const result = await service.aiPropose(
        payload({ context: JSON.stringify({ capabilities: { modeSwitch: command } }) }),
      )
      const exposed = requests[0].tools.find((item) => item.function.name === 'app_scene_test_edit')
      assert.deepEqual(exposed.function.parameters.required, ['value'])
      assert.equal(exposed.function.parameters.properties.value.minimum, 0)
      assert.deepEqual(result.tool_calls[0].function, {
        name: 'execute_app_command',
        arguments: { id: command.id, arguments: { value: 12 } },
      })
    },
    {
      chat: () =>
        Response.json({
          done: true,
          message: { content: '', tool_calls: [call('app_scene_test_edit', { value: 12 })] },
        }),
    },
  )
  await mocked(
    '발견한 명령만 원본 하이픈이 포함된 도구 별칭과 연결',
    async () => {
      const result = await service.aiPropose(
        payload({ context: JSON.stringify({ capabilities: { modeSwitch: command } }) }),
      )
      assert.deepEqual(
        result.tool_calls.map(({ function: fn }) => fn.arguments.id),
        [command.id, 'app_scene_unknown-edit', 'app_scene-test_edit'],
      )
    },
    {
      chat: () =>
        Response.json({
          done: true,
          message: {
            content: '',
            tool_calls: [
              'app_scene_test-edit',
              'app_scene_unknown-edit',
              'app_scene-test_edit',
            ].map((id) => call('execute_app_command', { id, arguments: { value: 12 } })),
          },
        }),
    },
  )
  await mocked('중복된 화면 명령 별칭 제외', async (requests) => {
    const commands = [command, { ...command, id: 'scene.test_edit' }]
    await service.aiPropose(payload({ context: JSON.stringify({ capabilities: { commands } }) }))
    assert(!requests[0].tools.some(({ function: fn }) => fn.name === 'app_scene_test_edit'))
  })
  await mocked('이전 화면에서 조회한 계약은 최신 목록에 없으면 제외', async (requests) => {
    await service.aiPropose(
      payload({
        context: JSON.stringify({ capabilities: { discovery: 'get_app_commands', commands: [] } }),
        history: [
          user(),
          assistant([call('get_app_commands', { id: command.id })]),
          observation(JSON.stringify({ ok: true, result: { command } }), 'get_app_commands'),
        ],
      }),
    )
    assert(!requests[0].tools.some((item) => item.function.name === 'app_scene_test_edit'))
  })
  await mocked('도구 오류의 화면 계약을 다음 추론에 제공', async (requests) => {
    await service.aiPropose(
      payload({
        history: [
          user(),
          assistant([call('execute_app_command', { id: command.id })]),
          observation(
            JSON.stringify({ ok: false, error: '입력 필요', command }),
            'execute_app_command',
          ),
        ],
      }),
    )
    assert(requests[0].tools.some((item) => item.function.name === 'app_scene_test_edit'))
  })
  await mocked(
    '전체 화면의 명령이 많아도 직전 인수 오류의 유효한 실행 규격 유지',
    async (requests) => {
      const commands = [
        command,
        ...Array.from({ length: 12 }, (_, i) => ({ ...command, id: 'test.' + i })),
      ]
      await service.aiPropose(
        payload({
          context: JSON.stringify({ capabilities: { commands, discovery: 'get_app_commands' } }),
          history: [
            user(),
            assistant([call('execute_app_command', { id: command.id })]),
            observation(
              JSON.stringify({ ok: false, error: '입력 필요', command }),
              'execute_app_command',
            ),
          ],
        }),
      )
      assert(requests[0].tools.some((item) => item.function.name === 'app_scene_test_edit'))
      assert(!requests[0].tools.some((item) => item.function.name === 'app_test_0'))
    },
  )
  await mocked('허용하지 않은 화면 입력 규격의 도구 노출 차단', async (requests) => {
    await service.aiPropose(
      payload({
        context: JSON.stringify({
          capabilities: {
            modeSwitch: {
              ...command,
              parameters: {
                type: 'object',
                properties: { value: { type: 'object', additionalProperties: true } },
              },
            },
          },
        }),
      }),
    )
    assert(!requests[0].tools.some((item) => item.function.name === 'app_scene_test_edit'))
  })
  await mocked('기본 대화', async (requests) => {
    await service.aiPropose(payload())
    assert.equal(requests[0].messages.at(-1).content, prompt)
  })
  await mocked('같은 문구의 새 질문', async (requests) => {
    await service.aiPropose(
      payload({
        history: [user(), { role: 'assistant', content: '이전 응답' }, user('다른 질문')],
      }),
    )
    assert.equal(requests[0].messages.at(-1).content, prompt)
  })
  await mocked('완료된 질문을 다시 요청', async (requests) => {
    await service.aiPropose(
      payload({ history: [user(), { role: 'assistant', content: '이전 응답' }] }),
    )
    assert.equal(requests[0].messages.at(-1).role, 'user')
    assert.equal(requests[0].messages.filter((message) => message.role === 'user').length, 2)
  })
  await mocked('도구 실행 후 질문 중복 방지', async (requests) => {
    await service.aiPropose(payload({ history: [user(), assistant(), observation('{"ok":true}')] }))
    assert.equal(requests[0].messages.at(-1).role, 'tool')
    assert.equal(requests[0].messages.filter((message) => message.role === 'user').length, 1)
  })
  await mocked('대용량 병렬 도구 결과', async (requests) => {
    await service.aiPropose(payload({ history: largeHistory }))
    const messages = requests[0].messages
    assert(messages.some((message) => message.role === 'user' && message.content === prompt))
    assert.equal(messages.at(-1).role, 'tool')
    assert(JSON.stringify(messages).length < JSON.stringify(largeHistory).length / 2)
  })
  await mocked('대용량 단일 작업 연속 조회', async (requests) => {
    const history = [
      user(),
      ...Array.from({ length: 20 }, () => [
        assistant(),
        observation(hugeResult.slice(0, 9000)),
      ]).flat(),
    ]
    await service.aiPropose(payload({ history }))
    assert.equal(requests[0].messages.find((message) => message.role === 'user').content, prompt)
    assert.equal(requests[0].messages.at(-1).role, 'tool')
  })
  await mocked('오래된 대화 축약', async (requests) => {
    const history = [
      ...Array.from({ length: 20 }, (_, index) => [
        user('이전 질문 ' + index),
        { role: 'assistant', content: '이전 기록'.repeat(1500) },
      ]).flat(),
      user(),
    ]
    await service.aiPropose(payload({ history }))
    assert.equal(requests[0].messages.at(-1).content, prompt)
    assert(requests[0].messages.length < history.length)
  })
  await mocked('큰 지도 상태', async (requests) => {
    await service.aiPropose(
      payload({ context: JSON.stringify({ map: '노드경로포트'.repeat(13000) }) }),
    )
    assert(requests[0].messages[1].content.length < 10000)
    assert.equal(requests[0].messages.at(-1).content, prompt)
  })
  await mocked('최대 길이 한국어 질문 보존', async (requests) => {
    const question = '검사'.repeat(2000)
    await service.aiPropose(
      payload({ prompt: question, context: JSON.stringify({ map: '노드'.repeat(30000) }) }),
    )
    assert(
      requests[0].messages.some(
        (message) => message.role === 'user' && message.content === question,
      ),
    )
  })
  await mocked('실패 도구 결과 상태 보존', async (requests) => {
    const content = JSON.stringify({
      ok: false,
      category: 'internal_error',
      userInputCanFix: false,
      error: '실행 실패',
      result: '오류정보'.repeat(6000),
    })
    await service.aiPropose(payload({ history: [user(), assistant(), observation(content)] }))
    const result = JSON.parse(requests[0].messages.at(-1).content)
    assert.equal(result.ok, false)
    assert.equal(result.category, 'internal_error')
    assert.equal(result.userInputCanFix, false)
  })
  await mocked('확인 질문 응답 보존', async (requests) => {
    const content = JSON.stringify({ ok: true, result: { answer: { values: { port: 'P1' } } } })
    await service.aiPropose(
      payload({
        history: [
          user(),
          assistant([call('ask_user', { question: '포트 선택' })]),
          observation(content, 'ask_user'),
        ],
      }),
    )
    assert.equal(requests[0].messages.at(-1).content, content)
  })
  await mocked(
    '도구 호출 미지원 모델의 구조화된 독립 모델 생성 요청 유지',
    async (requests) => {
      const response = await service.aiPropose(
        payload({
          prompt: '독립 모델을 제작해 줘',
          turnId: crypto.randomUUID(),
          context: JSON.stringify({ task: { canGenerateAsset: true } }),
        }),
      )
      assert.equal(response.tool_calls[0].function.name, 'generate_asset')
      assert.equal(requests.length, 1)
      assert.equal(requests[0].tools, undefined)
    },
    {
      capabilities: ['completion'],
      chat: () =>
        Response.json({
          done: true,
          message: {
            content: JSON.stringify({
              content: '',
              tool: 'generate_asset',
              arguments: JSON.stringify({ action: 'create' }),
            }),
          },
        }),
    },
  )
  await mocked(
    '도구 미지원 모델 전환',
    async (requests) => {
      await service.aiPropose(
        payload({ history: [user(), assistant(), observation('{"ok":true}')] }),
      )
      assert.equal(requests[0].tools, undefined)
      assert(
        requests[0].messages.every((message) => message.role !== 'tool' && !message.tool_calls),
      )
    },
    { capabilities: ['completion'] },
  )
  await mocked(
    '사용자 문맥 유실 오류 단일 복구',
    async (requests) => {
      await service.aiPropose(
        payload({ history: [user(), assistant(), observation('{"ok":true}')] }),
      )
      assert.equal(requests.length, 2)
      assert.equal(requests[1].messages.at(-1).role, 'user')
      assert(JSON.stringify(requests[1].messages).includes('get_map_context'))
    },
    {
      chat: (_request, count) =>
        count === 1
          ? Response.json({ error: 'no user query found in messages' }, { status: 500 })
          : Response.json(answer),
    },
  )
  await mocked(
    '서버 문맥 초과 오류에서 기존 요청과 도구 결과 보존',
    async (requests) => {
      const content = JSON.stringify({ ok: true, result: { answer: { values: { port: 'P1' } } } })
      await service.aiPropose(
        payload({
          context: JSON.stringify({
            map: { units: 'mm', nodes: 3 },
            capabilities: { note: '기능 설명 '.repeat(800) },
            selection: { nodeIds: [2], nodeCount: 1, details: '좌표 '.repeat(300) },
            attachment: { name: 'warehouse.png', width: 1200, height: 900 },
            drawing: { name: 'warehouse.png', calibrated: true },
          }),
          history: [
            user('이전에 완료한 작업'),
            { role: 'assistant', content: '이전 작업 내용 '.repeat(900) },
            user(),
            assistant([call('ask_user', { question: '포트 선택' })]),
            observation(content, 'ask_user'),
          ],
        }),
      )
      assert.equal(requests.length, 2)
      const [initial, retry] = requests
      assert.equal(retry.options.num_ctx, 8192)
      assert(retry.options.num_predict < initial.options.num_predict)
      assert(
        retry.messages.some((message) => message.role === 'user' && message.content === prompt),
      )
      assert.equal(retry.messages.at(-1).content, content)
      assert.match(retry.messages[0].content, /check direction and obstacle intersections/)
      const state = JSON.parse(retry.messages[1].content.split('\n')[1])
      assert.equal(state.map.units, 'mm')
      assert.equal(state.drawing.calibrated, true)
      assert.equal(state.attachment.name, 'warehouse.png')
      assert.deepEqual(state.selection.nodeIds, [2])
      assert(!JSON.stringify(retry.messages).includes('이전에 완료한 작업'))
      assert.deepEqual(
        retry.tools.map((tool) => tool.function.parameters),
        initial.tools.map((tool) => tool.function.parameters),
      )
    },
    {
      chat: (_request, count) =>
        count === 1
          ? Response.json({ error: contextOverflow }, { status: 400 })
          : Response.json(answer),
    },
  )
  if (!baseline)
    await mocked(
      'GLB 요청이 서버 문맥 한도를 넘으면 입력과 스키마를 보존해 재전송',
      async (requests) => {
        const result = await structured(
          service.requestJson,
          model,
          { type: 'object', properties: { review: { type: 'string' } } },
          [user()],
          new AbortController().signal,
          1024,
        )
        assert.deepEqual(result, { review: prompt })
        assert.equal(requests.length, 2)
        const [initial, retry] = requests
        assert.equal(initial.options.num_ctx, 8192)
        assert.equal(retry.options.num_ctx, 12288)
        assert.deepEqual(retry.messages, initial.messages)
        assert.deepEqual(retry.format, initial.format)
      },
      {
        chat: (_request, count) =>
          count === 1
            ? Response.json({ error: contextOverflow }, { status: 400 })
            : Response.json({
                done: true,
                message: { content: JSON.stringify({ review: prompt }) },
              }),
      },
    )
  await mocked(
    '도구 구문 오류의 단일 추론 복구',
    async (requests) => {
      const result = await service.aiPropose(payload())
      assert.equal(requests.length, 2)
      assert.equal(result.tool_calls.length, 0)
      assert.equal(result.content, answer.message.content)
    },
    {
      chat: (_request, count) =>
        count === 1
          ? Response.json(
              { error: 'error parsing tool call: unexpected end of JSON input' },
              { status: 500 },
            )
          : Response.json(answer),
    },
  )
  await mocked(
    '복구 재실패 재시도 제한',
    async (requests) => {
      await assert.rejects(service.aiPropose(payload()), /no user query/)
      assert.equal(requests.length, 2)
    },
    { chat: () => Response.json({ error: 'no user query found in messages' }, { status: 500 }) },
  )
  await mocked(
    '일반 서버 오류 재시도 방지',
    async (requests) => {
      await assert.rejects(service.aiPropose(payload()), /runner resource limit/)
      assert.equal(requests.length, 1)
    },
    { chat: () => Response.json({ error: 'runner resource limit' }, { status: 500 }) },
  )
  await mocked(
    '허용되지 않은 응답 도구',
    async () => {
      await assert.rejects(service.aiPropose(payload()), /지원하지 않는 도구/)
    },
    {
      chat: () =>
        Response.json({
          done: true,
          message: { content: '', tool_calls: [call('execute_shell', {})] },
        }),
    },
  )
  await mocked(
    '빈 모델 응답',
    async () => {
      await assert.rejects(service.aiPropose(payload()), /응답 내용을 반환하지/)
    },
    { chat: () => Response.json({ done: true, message: { content: '' } }) },
  )
  await mocked(
    '출력 토큰 한도 초과',
    async (requests) => {
      await assert.rejects(service.aiPropose(payload()), /출력 한도/)
      assert.equal(requests.length, 2)
    },
    { chat: () => Response.json({ ...answer, done_reason: 'length' }) },
  )
  if (!baseline)
    await mocked(
      '선택한 추론 수준과 실제 입력 크기에 맞춰 남은 출력 예산 산정',
      async (requests) => {
        await service.aiPropose(payload({ think: 'low' }))
        await service.aiPropose(payload({ think: 'high' }))
        await service.aiPropose(
          payload({
            think: 'high',
            history: [user('이전 작업 '), { role: 'assistant', content: '지도 검토 '.repeat(600) }],
          }),
        )
        const [low, high, withHistory] = requests.map(({ options }) => options)
        assert.ok(high.num_predict > low.num_predict)
        assert.ok(withHistory.num_predict < high.num_predict)
        assert.ok(withHistory.num_predict > 0)
        assert.equal(high.num_ctx, low.num_ctx)
        assert.equal(withHistory.num_ctx, high.num_ctx)
      },
      {
        metadata: { thinking: { values: ['low', 'medium', 'high'] } },
      },
    )
  await mocked(
    '잘린 도구 호출의 실행 방지와 응답 복구',
    async (requests) => {
      const result = await service.aiPropose(payload())
      assert.equal(requests.length, 2)
      assert.equal(result.content, answer.message.content)
      assert.equal(result.tool_calls.length, 0)
      assert.equal(requests[0].options.num_predict, 4096)
      assert(requests[1].messages.at(-1).role === 'user')
      if (!baseline) {
        assert.ok(requests[1].options.num_predict > requests[0].options.num_predict)
        assert.equal(requests[1].options.num_ctx, requests[0].options.num_ctx)
      }
    },
    {
      chat: (_request, count) =>
        count === 1
          ? Response.json({
              done: true,
              done_reason: 'length',
              message: {
                content: '작성 중',
                tool_calls: [call('move_nodes', { nodeIds: [1], dx: 100, dy: 0 })],
              },
            })
          : Response.json(answer),
    },
  )
  await mocked('빈 사용자 질문 차단', async (requests) => {
    await assert.rejects(service.aiPropose(payload({ prompt: ' ' })), /요청 데이터/)
    assert.equal(requests.length, 0)
  })
  await mocked('대화 이력 개수 제한', async (requests) => {
    await assert.rejects(
      service.aiPropose(payload({ history: Array.from({ length: 101 }, () => user()) })),
      /대화 데이터/,
    )
    assert.equal(requests.length, 0)
  })
  await mocked('미지원 입력 도구 차단', async () => {
    await assert.rejects(
      service.aiPropose(payload({ history: [observation('입력', 'execute_shell')] })),
      /대화 데이터/,
    )
  })
  await mocked(
    '추론 취소 및 요청 슬롯 반환',
    async (requests) => {
      const request = payload()
      const first = service.aiPropose(request)
      await new Promise((resolve) => {
        setTimeout(resolve, 5)
      })
      service.cancelAi(request.id)
      await assert.rejects(first, /취소/)
      await service.aiPropose(request)
      assert.equal(requests.length, 2)
    },
    {
      chat: (_request, count, signal) =>
        count > 1
          ? Response.json(answer)
          : new Promise((_resolve, reject) => {
              signal.addEventListener('abort', () => reject(signal.reason), { once: true })
            }),
    },
  )
  await mocked(
    '동일 조회 중복 실행 방지',
    async () => {
      const result = await service.aiPropose(payload())
      assert.equal(result.tool_calls.length, 4)
      assert.equal(
        result.tool_calls.filter((tool) => tool.function.name === 'move_nodes').length,
        2,
      )
    },
    {
      chat: () =>
        Response.json({
          done: true,
          message: {
            content: '',
            tool_calls: [
              call(),
              call(),
              call('get_map_context', { entity: 'ports' }),
              call('move_nodes', { nodeIds: [1], dx: 100, dy: 0 }),
              call('move_nodes', { nodeIds: [1], dx: 100, dy: 0 }),
            ],
          },
        }),
    },
  )
  await mocked(
    '편집 이후 동일 조회 재실행 유지',
    async () => {
      const result = await service.aiPropose(payload())
      assert.equal(result.tool_calls.length, 3)
    },
    {
      chat: () =>
        Response.json({
          done: true,
          message: {
            content: '',
            tool_calls: [call(), call('move_nodes', { nodeIds: [1], dx: 100, dy: 0 }), call()],
          },
        }),
    },
  )
}

/** 실제 대화 루프에서 대용량 이력과 실패 관찰 결과의 전송 검증 */
const agentRegression = async () => {
  const { compactAgentHistory, runAgent } = require('./load-source.cjs').loadSource(
    'src/features/ai-assistant/model/agent.ts',
  )
  await scenario('단일 작업 이력의 통신 크기 제한', async () => {
    const history = [
      user(),
      ...Array.from({ length: 30 }, () => [
        assistant(Array.from({ length: 8 }, () => call())),
        ...Array.from({ length: 8 }, () => observation(hugeResult)),
      ]).flat(),
    ]
    const compacted = compactAgentHistory(history)
    assert(JSON.stringify(compacted).length <= 120000)
    assert(compacted.length <= 80)
    assert.equal(compacted.find((message) => message.role === 'user').content, prompt)
    assert.equal(compacted.at(-1).role, 'tool')
    assert.equal(history.at(-1).content, hugeResult)
    let pending = []
    for (const message of compacted) {
      if (message.role === 'tool') assert.equal(message.tool_name, pending.shift())
      else {
        assert.equal(pending.length, 0)
        pending = message.tool_calls?.map((tool) => tool.function.name) ?? []
      }
    }
    assert.equal(pending.length, 0)
  })
  await scenario('실행 루프의 큰 내부 오류 상태 보존', async () => {
    const originalWindow = global.window
    const sent = []
    let executed = 0
    global.window = {
      desktop: {
        aiPropose: async (request) => {
          sent.push(request)
          return sent.length === 1
            ? { role: 'assistant', content: '', tool_calls: [call('inspect_map', {})] }
            : { role: 'assistant', content: '실행 오류를 확인했습니다.' }
        },
      },
    }
    try {
      await runAgent({
        question: prompt,
        history: [],
        signal: new AbortController().signal,
        context: () => ({}),
        execute: async () => {
          executed++
          throw new TypeError('내부 오류 정보'.repeat(4000))
        },
        ask: async () => {
          throw new Error('확인 질문 우회 금지')
        },
        progress: () => {},
        step: () => {},
        remember: () => {},
      })
      assert.equal(executed, 1)
      const failure = JSON.parse(sent[1].history.at(-1).content)
      assert.equal(failure.ok, false)
      assert.equal(failure.category, 'internal_error')
      assert.equal(failure.userInputCanFix, false)
      assert(JSON.stringify(sent[1].history).length < 120000)
    } finally {
      global.window = originalWindow
    }
  })
}

/** 최종 설명 실패 시 작업 보존 안내와 데스크톱 오류 문구 정리 검증 */
const completionRegression = async () => {
  const { loadSource } = require('./load-source.cjs')
  const { runAgent } = loadSource('src/features/ai-assistant/model/agent.ts')
  await scenario('무변경 및 인수 오류 후 후속 도구와 이력 반복', async () => {
    const original = global.window
    const trace = []
    const calls = [
      call('edit_map', { operations: [] }),
      call('edit_map', { operations: [{}] }),
      call('history', { direction: 'undo' }),
      call('history', { direction: 'undo' }),
      call(),
    ]
    let index = 0
    global.window = {
      desktop: {
        aiPropose: async () =>
          index < calls.length ? assistant([calls[index++]]) : answer.message,
      },
    }
    try {
      await runAgent({
        question: prompt,
        history: [],
        signal: new AbortController().signal,
        context: () => ({}),
        execute: async ({ function: operation }) => {
          trace.push(operation.name)
          if (trace.length === 1) return { status: 'noop' }
          if (trace.length === 2) throw Error('입력 오류')
          return { documentChanged: true }
        },
        progress: () => {},
        step: () => {},
        remember: () => {},
      })
      assert.deepEqual(
        trace,
        calls.map((c) => c.function.name),
      )
    } finally {
      global.window = original
    }
  })
  const { requestProposal } = loadSource('src/features/ai-assistant/model/transport.ts')
  await scenario('조회 권한과 중첩 인수 및 등록 계약 검증', async () => {
    const { prepareBatch } = loadSource('src/features/ai-assistant/model/toolExecution.ts')
    const { requireTool, tools, executionKey, isObservation } = loadSource(
      'src/shared/lib/agent/toolContracts.ts',
    )
    // 도구 이름의 충돌과 등록되지 않은 실행 차단
    assert.equal(tools.length, new Set(tools.map((entry) => entry.function.name)).size)
    // 도면 모서리 조회만 허용하고 실제 절삭과 구분
    assert.equal(isObservation('round_drawing_paths', { preview: true }), true)
    assert.equal(isObservation('round_drawing_paths', {}), false)
    assert.throws(() => requireTool('unknown', {}), /등록/)
    assert.throws(() =>
      requireTool('draw_map', {
        operation: 'polyline',
        points: [
          { x: 0, y: 0 },
          { x: 2, y: Infinity },
        ],
      }),
    )
    assert.throws(
      () => prepareBatch([call(), call('history', { direction: 'undo' })], true),
      /변경/,
    )
    assert.equal(prepareBatch([call('search_mgs_training', { query: 'SCMD' })], true).length, 1)
    assert.equal(
      executionKey(call('edit_map', { point: { x: 1, y: 2 } })),
      executionKey(call('edit_map', { point: { y: 2, x: 1 } })),
    )
  })

  await scenario('대화 내 화면 조회가 성공한 편집의 중복 방지를 초기화하지 않음', async () => {
    const { createExecution } = loadSource('src/features/ai-assistant/model/toolExecution.ts')
    const { executionKey } = loadSource('src/shared/lib/agent/toolContracts.ts')
    const edit = call('move_nodes', { nodeIds: [3], dx: 10, dy: 0 })
    const view = call('execute_app_command', { id: 'map.fit' })
    const undo = call('history', { direction: 'undo' })
    const execution = createExecution({
      signal: new AbortController().signal,
      step: () => {},
      execute: async (command) =>
        command === view
          ? { id: 'map.fit', effect: 'view', status: 'completed' }
          : { documentChanged: true },
    })
    for (const command of [edit, view])
      await execution.execute(command, executionKey(command), true)
    assert.match(execution.duplicate(executionKey(edit)), /중복/)
    await execution.execute(undo, executionKey(undo), true)
    assert.equal(execution.duplicate(executionKey(edit)), undefined)
  })
  await scenario('취소 뒤 도착한 비동기 결과의 완료 집계 차단', async () => {
    const { createExecution } = loadSource('src/features/ai-assistant/model/toolExecution.ts')
    const controller = new AbortController()
    const execution = createExecution({
      signal: controller.signal,
      step: () => {},
      execute: async () => {
        controller.abort()
        return { documentChanged: true }
      },
    })
    await assert.rejects(execution.execute(call(), 'read', false), { name: 'AbortError' })
    assert.equal(execution.completed, 0)
    assert.equal(execution.observed, 0)
  })

  await scenario('입력 전 편집 보류와 응답 후 최신 지시로 재계획', async () => {
    const original = global.window
    const trace = []
    let round = 0
    global.window = {
      desktop: {
        aiPropose: async (input) => {
          if (++round === 1)
            return assistant([
              call('edit_map', { operations: [] }),
              call('ask_user', { question: '기준점은 어디인가요?' }),
            ])
          if (round === 2) {
            assert.equal(input.history.at(-1).tool_name, 'ask_user')
            assert.match(input.history.at(-1).content, /원점/)
            return assistant([call('inspect_map', {})])
          }
          return answer.message
        },
      },
    }
    try {
      await runAgent({
        question: prompt,
        history: [],
        signal: new AbortController().signal,
        context: () => ({}),
        execute: async ({ function: operation }) => {
          trace.push(operation.name)
          return {}
        },
        ask: async () => {
          trace.push('question')
          return { status: 'answered', values: { answer: '원점' } }
        },
        progress: () => {},
        step: () => {},
        remember: () => {},
      })
      assert.deepEqual(trace, ['question', 'inspect_map'])
    } finally {
      global.window = original
    }
  })
  await scenario('잘못된 질문 형식의 재요청 제한과 정상 입력 이후 오류 해소', async () => {
    const original = global.window
    try {
      for (const repair of [true, false]) {
        let rounds = 0
        let asked = 0
        global.window = {
          desktop: {
            aiPropose: async () => {
              rounds++
              if (rounds > 2) return { role: 'assistant', content: '응답 확인' }
              return assistant([
                call('ask_user', {
                  question: '대상을 지정해 주세요.',
                  fields: [
                    {
                      id: 'target',
                      label: '대상',
                      type: repair && rounds === 2 ? 'text' : 'invalid',
                    },
                  ],
                }),
              ])
            },
          },
        }
        const result = await runAgent({
          question: prompt,
          history: [],
          signal: new AbortController().signal,
          context: () => ({}),
          execute: async () => assert.fail('예상하지 않은 작업'),
          ask: async () => {
            asked++
            return { status: 'answered', values: { target: '기준점' }, units: {} }
          },
          progress: () => {},
          step: () => {},
          remember: () => {},
        })
        assert.equal(asked, repair ? 1 : 0)
        if (repair) assert.equal(result, '응답 확인')
        else {
          assert.match(result, /지원하지 않는 질문 입력/)
          assert.equal(rounds, 2)
        }
      }
    } finally {
      global.window = original
    }
  })

  await scenario('동일한 명령 목록 순환 조회 시 지도 변경 완료 안내 방지', async () => {
    const original = global.window
    let requests = 0
    const queries = ['map.tool', 'workspace.mode', 'workspace.layer']
    global.window = {
      desktop: {
        aiPropose: async () => ({
          ...assistant([
            call('get_app_commands', { id: queries[requests++ % queries.length], purpose: 'edit' }),
          ]),
        }),
      },
    }
    try {
      const result = await runAgent({
        question: prompt,
        history: [],
        signal: new AbortController().signal,
        context: () => ({}),
        execute: async () => ({}),
        changed: () => false,
        ask: async () => {
          throw Error('예상하지 않은 질문')
        },
        progress: () => {},
        step: () => {},
        remember: () => {},
      })
      assert.match(result, /변경되지 않았습니다/)
      assert.ok(requests < 10)
    } finally {
      global.window = original
    }
  })

  await scenario('도면 조회만으로 장면 편집 완료 표시 차단', async () => {
    const original = global.window
    let calls = 0
    global.window = {
      desktop: {
        aiPropose: async () =>
          ++calls === 1
            ? { ...assistant([call('inspect_drawing', { purpose: 'edit' })]) }
            : { role: 'assistant', content: '벽 생성 완료' },
      },
    }
    try {
      const result = await runAgent({
        question: prompt,
        history: [],
        signal: new AbortController().signal,
        context: () => ({}),
        execute: async () => ({ mapChanged: false }),
        changed: () => false,
        ask: async () => {
          throw Error('예상하지 않은 질문')
        },
        progress: () => {},
        step: () => {},
        remember: () => {},
      })
      assert.doesNotMatch(result, /벽 생성 완료/)
      assert.match(result, /반영되지 않았습니다/)
    } finally {
      global.window = original
    }
  })
  await scenario('도면 관찰 후 모델 시간 초과를 편집 완료로 보고하지 않음', async () => {
    const original = global.window
    let called = false
    global.window = {
      desktop: {
        aiPropose: async () => {
          if (called) throw Error('응답 시간 초과')
          called = true
          return { ...assistant([call('inspect_drawing', { purpose: 'edit' })]) }
        },
      },
    }
    try {
      await assert.rejects(
        runAgent({
          question: prompt,
          history: [],
          signal: new AbortController().signal,
          context: () => ({}),
          execute: async () => ({ mapChanged: false }),
          changed: () => false,
          ask: async () => {
            throw Error('예상하지 않은 질문')
          },
          progress: () => {},
          step: () => {},
          remember: () => {},
        }),
        (error) =>
          error.message.includes('변경되지 않았습니다') &&
          error.message.includes('응답 시간 초과') &&
          !error.message.includes('완료한 작업'),
      )
    } finally {
      global.window = original
    }
  })

  await scenario('완료한 작업과 마지막 답변 실패 구분', async () => {
    const original = global.window
    let requests = 0
    let executed = 0
    let remembered
    global.window = {
      desktop: {
        aiPropose: async () => {
          if (++requests === 1)
            return { role: 'assistant', content: '', tool_calls: [call('inspect_map', {})] }
          throw new Error('AI 응답이 출력 한도에 도달했습니다.')
        },
      },
    }
    try {
      await assert.rejects(
        runAgent({
          question: prompt,
          history: [],
          signal: new AbortController().signal,
          context: () => ({}),
          execute: async () => {
            executed++
            return { inspected: true }
          },
          ask: async () => {
            throw Error('불필요한 질문')
          },
          progress: () => {},
          step: () => {},
          remember: (history) => {
            remembered = history
          },
        }),
        /완료한 작업 1건은 유지/,
      )
      assert.equal(executed, 1)
      assert.equal(JSON.parse(remembered.at(-1).content).ok, true)
    } finally {
      global.window = original
    }
  })
  await scenario('입력창 열기를 편집 완료로 보고하는 응답 차단', async () => {
    const original = global.window
    let requests = 0
    const steps = []
    global.window = {
      desktop: {
        aiPropose: async () =>
          ++requests === 1
            ? assistant([call('execute_app_command', { id: 'scene.designer' })])
            : { role: 'assistant', content: '새 모델 생성을 완료했습니다.' },
      },
    }
    try {
      const reply = await runAgent({
        question: '새 모델을 만들어줘',
        history: [],
        signal: new AbortController().signal,
        context: () => ({}),
        execute: async () => ({
          id: 'scene.designer',
          label: '새 모델 디자인',
          status: 'awaiting_user',
        }),
        ask: async () => {
          throw Error('불필요한 질문')
        },
        progress: () => {},
        step: (_name, state) => steps.push(state),
        remember: () => {},
      })
      assert.deepEqual(steps, ['running', 'waiting'])
      assert.match(reply, /아직 완료되지 않았/)
      assert(!reply.includes('생성을 완료했습니다'))
    } finally {
      global.window = original
    }
  })
  await scenario('대기 입력을 실제 배치로 마친 뒤 완료 답변 유지', async () => {
    const original = global.window
    let requests = 0
    global.window = {
      desktop: {
        aiPropose: async () =>
          ++requests === 1
            ? assistant([
                call('execute_app_command', { id: 'scene.catalog' }),
                call('execute_app_command', { id: 'scene.place-center' }),
              ])
            : { role: 'assistant', content: '객체를 배치했습니다.' },
      },
    }
    try {
      const reply = await runAgent({
        question: prompt,
        history: [],
        signal: new AbortController().signal,
        context: () => ({}),
        execute: async (request) =>
          request.function.arguments.id === 'scene.catalog'
            ? { id: 'scene.catalog', label: '카탈로그', status: 'awaiting_user' }
            : {
                id: 'scene.place-center',
                status: 'completed',
                resolvedCommands: ['scene.catalog'],
              },
        ask: async () => {
          throw Error('불필요한 질문')
        },
        progress: () => {},
        step: () => {},
        remember: () => {},
      })
      assert.equal(reply, '객체를 배치했습니다.')
    } finally {
      global.window = original
    }
  })
  await scenario('파일 작업 취소 이후 남은 편집 실행 방지', async () => {
    const original = global.window
    let executed = 0
    global.window = {
      desktop: {
        aiPropose: async () =>
          assistant([
            call('execute_app_command', { id: 'scene.project-open' }),
            call('edit_equipment', {}),
          ]),
      },
    }
    try {
      const reply = await runAgent({
        question: prompt,
        history: [],
        signal: new AbortController().signal,
        context: () => ({}),
        execute: async () => {
          executed++
          return { status: 'cancelled' }
        },
        ask: async () => {
          throw Error('불필요한 질문')
        },
        progress: () => {},
        step: () => {},
        remember: () => {},
      })
      assert.equal(executed, 1)
      assert.match(reply, /취소되어 요청을 중단/)
    } finally {
      global.window = original
    }
  })
  await scenario('Electron 호출 오류 접두어 제거', async () => {
    const original = global.window
    global.window = {
      desktop: {
        aiPropose: async () => {
          throw Error("Error invoking remote method 'ai:propose': Error: 실제 오류 내용")
        },
      },
    }
    try {
      await assert.rejects(
        requestProposal(prompt, '{}', [], new AbortController().signal),
        (error) => error.message === '실제 오류 내용',
      )
    } finally {
      global.window = original
    }
  })
}

/** 저장과 편집을 실행하지 않는 실제 모델의 응답 및 도구 선택 검사 */
const live = async () => {
  const context = JSON.stringify({
    map: { units: 'mm', nodes: 3, edges: 2, ports: 1, readOnly: false },
    selection: { nodeIds: [1, 2], nodeCount: 2, instance: null, portId: 'P1', assetId: 'rack-a' },
    equipment: { models: 1, instances: 1 },
    attachment: null,
    drawing: null,
  })
  const cases = [
    { name: '일반 인사', prompt: '안녕하세요. 한 문장으로 인사해줘.', allowed: [] },
    {
      name: '지도 문제 검사',
      prompt: '현재 지도에 문제가 있는지 검사해줘.',
      allowed: ['inspect_map', 'get_map_context', 'audit_port_references'],
    },
    {
      name: '선택 노드 상대 이동',
      prompt: '선택한 노드들을 오른쪽으로 100mm 이동해줘.',
      allowed: ['edit_selection', 'move_nodes'],
      verify: (result) =>
        assert(
          result.tool_calls.some(
            ({ function: tool }) =>
              tool.arguments.dx === 100 &&
              (tool.name === 'move_nodes' || tool.arguments.operation === 'move'),
          ),
        ),
    },
    {
      name: '조회 요청의 편집 방지',
      prompt: '선택한 노드의 현재 좌표만 조회해줘. 수정하지 마.',
      allowed: ['get_map_context', 'edit_selection'],
      verify: (result) => {
        assert(
          result.tool_calls.every(
            ({ function: tool }) =>
              tool.name !== 'edit_selection' || tool.arguments.operation === 'inspect',
          ),
        )
      },
    },
    {
      name: '모델을 지정 포트에 배치',
      prompt: '기존 모델 rack-a를 포트 P1에 배치해줘.',
      allowed: ['get_map_context', 'place_equipment'],
      verify: (result) => {
        for (const { function: tool } of result.tool_calls.filter(
          (tool) => tool.function.name === 'place_equipment',
        )) {
          assert.equal(tool.arguments.assetId, 'rack-a')
          assert.deepEqual(tool.arguments.portIds, ['P1'])
        }
      },
    },
    {
      name: '지도 실행 취소',
      prompt: '직전 2D 지도 편집을 한 번 실행 취소해줘.',
      allowed: ['history'],
      verify: (result) => {
        assert.equal(result.tool_calls.length, 1)
        assert.equal(result.tool_calls[0].function.arguments.direction, 'undo')
        assert(['map', undefined].includes(result.tool_calls[0].function.arguments.target))
      },
    },
    {
      name: '대상 없는 이동 요청',
      prompt: '이동해줘.',
      context: JSON.stringify({
        map: { units: 'mm', readOnly: false },
        selection: { nodeIds: [], nodeCount: 0, instance: null },
      }),
      allowed: ['ask_user', 'get_map_context'],
    },
    {
      name: '사용자 확인 후 이어가기',
      prompt,
      history: [
        user(),
        assistant([call('ask_user', { question: '검사 대상을 선택하세요' })]),
        observation(
          JSON.stringify({ ok: true, result: { answer: { values: { target: '전체 지도' } } } }),
          'ask_user',
        ),
      ],
      allowed: ['inspect_map', 'get_map_context', 'audit_port_references'],
    },
    {
      name: '도구 오류 후 복구 판단',
      prompt,
      history: [
        user(),
        assistant([call('inspect_map', {})]),
        observation(
          '{"ok":false,"category":"internal_error","userInputCanFix":false,"error":"검사 모듈 내부 오류"}',
          'inspect_map',
        ),
      ],
      allowed: ['get_map_context', 'inspect_map', 'audit_port_references'],
      allowText: true,
    },
    {
      name: '대용량 도구 결과 연속 처리',
      prompt,
      history: largeHistory,
      allowed: ['get_map_context', 'inspect_map', 'audit_port_references'],
      allowText: true,
    },
  ]
  for (const item of cases)
    await scenario(item.name, async () => {
      const original = global.fetch
      let requests = 0
      let tokens = 0
      let generated = 0
      global.fetch = async (...input) => {
        const response = await original(...input)
        if (String(input[0]).endsWith('/api/chat')) {
          requests++
          const data = await response.clone().json()
          tokens += data.prompt_eval_count ?? 0
          generated += data.eval_count ?? 0
        }
        return response
      }
      try {
        // 실제 업무 호출까지 명세 탐색 결과만 전달하고 도메인 변경은 실행하지 않음
        const turnId = crypto.randomUUID()
        const history = [...(item.history ?? [user(item.prompt)])]
        /** 동일한 업무의 추론 비용과 결과를 함께 기록 */
        const propose = () =>
          service.aiPropose(
            payload({ turnId, prompt: item.prompt, context: item.context ?? context, history }),
          )
        let result = await propose()
        for (
          let round = 0;
          round < 2 &&
          result.tool_calls?.length === 1 &&
          result.tool_calls[0].function.name === 'get_tool_contracts';
          round++
        ) {
          const requested = result.tool_calls[0].function.arguments.names
          const contracts = Array.isArray(requested)
            ? tools.filter((t) => requested.includes(t.function.name))
            : tools.map((t) => t.function.name)
          history.push(
            result,
            observation(
              JSON.stringify({ ok: true, status: 'observed', result: contracts }),
              'get_tool_contracts',
            ),
          )
          result = await propose()
        }
        const names = result.tool_calls.map((tool) => tool.function.name)
        assert(
          names.every((name) => item.allowed.includes(name)),
          '요청과 무관한 도구 선택 ' + JSON.stringify(result.tool_calls),
        )
        if (item.allowed.length && !item.allowText) assert(names.length, '필요한 도구 호출 누락')
        if (item.allowed.length === 0) assert(result.content.trim())
        for (const tool of result.tool_calls) {
          const schema = tools.find((candidate) => candidate.function.name === tool.function.name)
            .function.parameters
          for (const key of schema.required)
            assert(key in tool.function.arguments, '필수 인수 누락 ' + key)
        }
        item.verify?.(result)
        return {
          model,
          chatRequests: requests,
          promptTokens: tokens,
          generatedTokens: generated,
          selectedTools: names,
          responseCharacters: result.content.length,
        }
      } finally {
        global.fetch = original
      }
    })
}

/** 격리된 실제 Electron 메인과 프리로드를 통한 대용량 추론 요청 검증 */
const desktop = async () =>
  scenario('실제 ai:propose IPC 대용량 요청', async () => {
    const { _electron } = require('./playwright.cjs')
    const temporary = await fs.mkdtemp(path.join(require('node:os').tmpdir(), 'ts-mgs-agent-live-'))
    const env = { ...process.env }
    delete env.ELECTRON_RUN_AS_NODE
    delete env.TS_MGS_DEV_URL
    let app
    try {
      app = await _electron.launch({
        executablePath: require('electron'),
        args: ['--user-data-dir=' + temporary, path.resolve(__dirname, '..')],
        env,
        timeout: 60000,
      })
      const page = await app.firstWindow()
      await page.waitForFunction(() => !!window.desktop?.aiPropose)
      const result = await page.evaluate(
        (request) => window.desktop.aiPropose(request),
        payload({ history: largeHistory }),
      )
      assert(result.content.trim() || result.tool_calls.length)
      const capability = await page.evaluate(
        (request) => window.desktop.aiPropose(request),
        payload({ prompt: '3D 모델 이름을 변경할 수 있는지 가능한지 불가능한지만 알려줘.' }),
      )
      assert.equal(capability.tool_calls.length, 0)
      assert.match(capability.content, /가능|변경할 수 있/)
      return {
        model,
        selectedTools: result.tool_calls.map((tool) => tool.function.name),
        responseCharacters: result.content.length,
        capabilityReply: capability.content,
      }
    } finally {
      if (app) await app.close()
      const tempRoot = path.resolve(require('node:os').tmpdir()) + path.sep
      assert(path.resolve(temporary).startsWith(tempRoot))
      await fs.rm(temporary, { recursive: true, force: true })
    }
  })

/** 시나리오 결과와 실제 지연 시간 분포를 파일 또는 표준 출력으로 반환 */
const main = async () => {
  if (args.includes('--desktop')) await desktop()
  else if (args.includes('--live')) await live()
  else {
    await regression()
    if (!baseline) {
      await agentRegression()
      await completionRegression()
    }
  }
  const timings = rows.map((row) => row.ms).sort((a, b) => a - b)
  const report = {
    mode: args.includes('--desktop')
      ? 'live-ipc'
      : args.includes('--live')
        ? 'live-proposal'
        : 'mock-regression',
    baseline,
    model: args.includes('--live') ? model : undefined,
    total: rows.length,
    passed: rows.filter((row) => row.passed).length,
    failed: rows.filter((row) => !row.passed).length,
    medianMs: timings[Math.floor(timings.length / 2)],
    p95Ms: timings[Math.ceil(timings.length * 0.95) - 1],
    rows,
  }
  const output = args.find((value) => value.startsWith('--output='))?.slice(9)
  if (output) {
    await fs.mkdir(path.dirname(path.resolve(output)), { recursive: true })
    await fs.writeFile(output, JSON.stringify(report, null, 2) + '\n')
  }
  console.log(JSON.stringify({ ...report, rows: undefined }))
  if (report.failed) process.exitCode = 1
}
main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
