/**
 * 파일명: check-agent-lifecycle.cjs
 * 설명: AI 실행 결과와 응답 중단 및 모델 경계 회귀 검증
 * 작성자: 이희원
 * 작성일자: 2026-12-12
 */

const assert = require('node:assert/strict')
const { loadSource } = require('./load-source.cjs')
const { runAgent } = loadSource('src/features/ai-assistant/model/agent.ts')
const { requestGlbTurn } = loadSource('src/features/ai-assistant/api/glbApi.ts')
const { readChatStream } = require('../dist-electron/ai/chatStream.cjs')
const { describeModel } = require('../dist-electron/ai/capabilities.cjs')
const { requestJson } = require('../dist-electron/ai/ollama.cjs')
/** 외부 효과 없이 호출 계약 유지 */
const noop = () => {}
/** 명령 실행 결과를 실제 오케스트레이터와 연결하여 이력 및 상태 반환 */
const run = async (ids, execute, controller = new AbortController(), recovery = []) => {
  const steps = []
  let history = []
  let failed = false
  const tool_calls = ids.map((id) => ({
    function: { name: 'execute_app_command', arguments: { id } },
  }))
  const queue = [
    { role: 'assistant', content: '', tool_calls },
    ...recovery.map(({ name, id }) => ({
      role: 'assistant',
      content: '',
      tool_calls: [{ function: { name, arguments: { id } } }],
    })),
    { role: 'assistant', content: '모두 완료했습니다.' },
  ]
  global.window = { desktop: { aiPropose: async () => queue.shift() } }
  const text = await runAgent({
    question: '선택 작업 실행',
    history: [],
    context: () => ({}),
    signal: controller.signal,
    execute,
    ask: async () => {
      throw Error('예상하지 않은 질문')
    },
    failed: () => {
      failed = true
    },
    progress: noop,
    step: (_name, state) => steps.push(state),
    remember: (value) => {
      history = value
    },
  })
  return { text, steps, failed, history }
}
/** 한글 다중 바이트 문자와 행 경계를 나눠 전송하는 추론 응답 */
const stream = (payload) =>
  new Response(
    new ReadableStream({
      start(controller) {
        for (const byte of new TextEncoder().encode(payload))
          controller.enqueue(Uint8Array.of(byte))
        controller.close()
      },
    }),
  )
/** 실제 변경과 모델의 완료 답변 불일치 및 통신 오류 검증 */
const check = async () => {
  const ids = ['first', 'second', 'third']
  const result = await run(ids, async (call) => {
    if (call.function.arguments.id === 'first') return { status: 'completed' }
    throw Error('후속 실행 실패')
  })
  assert.deepEqual(result.steps, ['running', 'done', 'running', 'error'])
  assert(result.failed)
  assert.match(result.text, /완료한 작업 1건.*후속 실행 실패.*미실행 1건/)
  assert(result.history.some((item) => item.role === 'tool' && JSON.parse(item.content).deferred))
  for (const status of ['COMMAND_REJECTED', 'error', 'rejected']) {
    const failure = await run(['edit'], async () => ({ status, message: '읽기 전용' }))
    assert.match(failure.text, /실행 실패.*읽기 전용/)
    assert(failure.failed)
  }
  const failed = await run(['retry'], async () => {
    throw Error('작업 실패')
  })
  assert.match(failed.text, /실행 실패/)
  assert(!failed.text.includes('모두 완료'))
  // 미등록 명령은 현재 화면 재조회 이후에만 모델이 선택한 새 명령 실행 허용
  const missing = () =>
    Object.assign(Error('미등록'), { code: 'COMMAND_REJECTED', missingCommand: true })
  const lookup = { name: 'get_app_commands', id: 'fresh' }
  const corrected = { name: 'execute_app_command', id: 'fresh' }
  const attempts = []
  const retry = async ({ function: fn }) => {
    attempts.push(fn.name)
    if (fn.arguments.id === 'unknown') throw missing()
    return { status: 'completed' }
  }
  const fresh = await run(['unknown'], retry, undefined, [lookup, corrected])
  assert(!fresh.failed)
  assert.deepEqual(attempts, ['execute_app_command', 'get_app_commands', 'execute_app_command'])
  assert((await run(['unknown'], retry, undefined, [corrected])).failed)
  assert(
    (
      await run(
        ['unknown'],
        async () => {
          throw missing()
        },
        undefined,
        [lookup, corrected],
      )
    ).failed,
  )
  assert.match((await run(['same'], async () => ({ status: 'noop' }))).text, /변경할 내용이 없/)
  const controller = new AbortController()
  await assert.rejects(
    run(
      ids,
      async () => {
        controller.abort()
        return { status: 'completed' }
      },
      controller,
    ),
    { name: 'AbortError' },
  )
  console.log(
    'PASS partial result, deferred history, rejected/error/noop, false success, cancelled',
  )
  const chunks = []
  const data = JSON.stringify({ message: { content: '검증' }, done: false }) + '\n'
  const output = await readChatStream(
    stream(data + JSON.stringify({ message: { content: ' 완료' }, done: true })),
    (s) => chunks.push(s),
  )
  assert.equal(output.message.content, '검증 완료')
  assert.deepEqual(chunks, ['검증', ' 완료'])
  await assert.rejects(readChatStream(stream(data), noop), /중단/)
  await assert.rejects(readChatStream(stream(data + '{broken'), noop), SyntaxError)
  assert.equal(describeModel({}).vision, undefined)
  assert.equal(describeModel({ capabilities: ['completion'] }).tools, false)
  assert.equal(
    describeModel({ capabilities: ['vision'], model_info: { 'test.context_length': 4096 } })
      .context,
    4096,
  )
  console.log('PASS UTF-8 streaming, truncated stream, invalid JSON and model capabilities')
  const { verifyGlb } = require('../dist-electron/ai/glb/validation.cjs')
  const fs = require('node:fs/promises')
  const path = require('node:path')
  const temp = await fs.mkdtemp(path.join(require('node:os').tmpdir(), 'ts-mgs-corrupt-'))
  try {
    const file = path.join(temp, 'invalid.glb')
    await fs.writeFile(file, Buffer.alloc(100))
    await assert.rejects(verifyGlb(file, { expectedDimensions: {} }), /GLB 이진 형식/)
  } finally {
    await fs.rm(temp, { recursive: true, force: true })
  }
  const { aiAnalyzeDrawing, aiPropose } = require('../dist-electron/ai-service.cjs')
  const fetch = global.fetch
  try {
    const request = { id: 'check', model: 'test', image: 'data:image/png;base64,AA==' }
    global.fetch = async () => Response.json({ capabilities: ['completion'] })
    await assert.rejects(aiAnalyzeDrawing(request), /Vision을 지원하지/)
    global.fetch = async () => Response.json({})
    await assert.rejects(aiAnalyzeDrawing(request), /Vision 지원 여부를 확인/)
    let count = 0
    global.fetch = async (url) => {
      if (String(url).endsWith('/api/chat')) count++
      return String(url).endsWith('/api/show')
        ? Response.json({ capabilities: ['completion', 'tools'] })
        : Response.json({
            done: true,
            message: {
              content: 'edit_map ' + String.fromCharCode(96).repeat(3) + 'json {}',
              tool_calls: [],
            },
          })
    }
    const answer = await aiPropose({
      id: 'example',
      model: 'test',
      prompt: '지도 편집',
      history: [],
      context: '{}',
    })
    assert.equal(count, 2)
    assert.deepEqual(answer.tool_calls, [])
    assert.match(answer.content, /실행된 작업이 없습니다/)
    console.log(
      'PASS corrupt GLB, unsupported and unknown Vision, bounded retry without executing text',
    )
    global.fetch = async () => {
      throw new TypeError('fetch failed')
    }
    await assert.rejects(requestJson('/api/tags'), /연결할 수 없/)
    global.fetch = async () => {
      throw new DOMException('timeout', 'TimeoutError')
    }
    await assert.rejects(requestJson('/api/tags'), /시간이 초과/)
  } finally {
    global.fetch = fetch
  }
  let removed = false
  global.window = {
    desktop: {
      glbTurn: async () => ({
        id: 'x',
        fileName: 'x.glb',
        dimensions: { width: 1, depth: 1, height: 1 },
        warnings: [],
        vertices: 0,
        objects: 1,
        polygons: 0,
        bytes: 0,
      }),
      onGlbProgress: () => () => {
        removed = true
      },
    },
  }
  await assert.rejects(requestGlbTurn({}, new AbortController().signal, noop), /메시/)
  assert(removed)
  console.log('PASS network, timeout, invalid model metadata and IPC listener release')
}
const originalWindow = global.window
check()
  .finally(() => {
    global.window = originalWindow
  })
  .catch((error) => {
    console.error(error)
    process.exitCode = 1
  })
