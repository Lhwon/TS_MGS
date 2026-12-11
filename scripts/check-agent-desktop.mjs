/**
  ● 파일명: check-agent-desktop.mjs
  ● 설명: 실제 Electron 격리 브리지에서 반응형 대화 이력과 도구 응답의 연속 전송 검증
  ● 작성자: 이희원
  ● 작성일자: 2026-11-17
 */
import assert from 'node:assert/strict'
import { mkdtemp, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import { createServer } from 'vite'
const require = createRequire(import.meta.url)
const { _electron } = require('./playwright.cjs')
const root = path.resolve(import.meta.dirname, '..')
const temp = await mkdtemp(path.join(tmpdir(), 'ts-mgs-ipc-'))
const server = await createServer({
  root,
  cacheDir: path.join(temp, 'vite-cache'),
  server: { host: '127.0.0.1', port: 0, watch: null, hmr: false },
})
let app
const longReply = Array.from(
  { length: 12 },
  (_, index) => `응답 문단 ${index + 1}. 긴 대화에서 채팅 목록과 작업 화면의 스크롤을 확인합니다.`,
).join('\n\n')

try {
  await server.listen()
  const main = path.join(temp, 'main.cjs')
  await writeFile(
    main,
    `const {app,BrowserWindow,ipcMain}=require('electron');
let count=0;global.payloads=[];global.glbPayloads=[];ipcMain.handle('ai:status',()=>({ready:true,glbAvailable:true,defaultModel:'model-a',models:[{name:'model-a',size:1024,parameterSize:'20B',quantization:'Q4'},{name:'model-b',size:2048,parameterSize:'7B',quantization:'Q8'}]}));ipcMain.on('map:dirty',()=>{});ipcMain.on('ai:cancel',()=>{});
ipcMain.handle('ai:glb-turn',(_event,payload)=>{
  global.glbPayloads.push(payload);
  if(!payload.prompt.includes('GLB로 만들어')) throw Error('테스트에서 맵 요청이 GLB 분기로 전달됨');
  return {id:payload.id,name:'산업용 작업대',fileName:'test.glb',description:'테스트',assumptions:[],warnings:[],dimensions:{width:1,depth:1,height:1},bytes:100,objects:1,polygons:12};
});
ipcMain.handle('ai:propose',(_event,payload)=>{
  global.payloads.push(payload);
  count++;
  if(payload.prompt.includes('노드 두 개와 경로를 만들어')) {
    if(payload.history.at(-1).role==='tool') return {role:'assistant',content:'테스트 맵 생성 완료'};
    return {role:'assistant',content:'',tool_calls:[{function:{name:'edit_map',arguments:{operations:[
      {entity:'node',operation:'create',id:'91001',value:{x:100,y:100}},
      {entity:'node',operation:'create',id:'91002',value:{x:1100,y:100}},
      {entity:'edge',operation:'create',value:{from:91001,to:91002}},
    ]}}}]};
  }
  return {role:'assistant',content:payload.prompt.startsWith('layout turn ')?${JSON.stringify(longReply)}:'desktop reply '+count};
});
ipcMain.handle('ai:ollama-settings',()=>({address:'http://127.0.0.1:11434',defaultAddress:'http://127.0.0.1:11434'}));
app.whenReady().then(()=>{const w=new BrowserWindow({show:false,webPreferences:{preload:${JSON.stringify(path.join(root, 'dist-electron/preload.cjs'))},contextIsolation:true,nodeIntegration:false,sandbox:true}});w.loadURL(${JSON.stringify(server.resolvedUrls.local[0])})});`,
  )
  const env = { ...process.env }
  delete env.ELECTRON_RUN_AS_NODE
  app = await _electron.launch({
    executablePath: path.join(root, 'node_modules/electron/dist/electron.exe'),
    args: [main],
    env,
  })
  const page = await app.firstWindow()
  await page.waitForLoadState('domcontentloaded')
  assert.equal(await page.evaluate(() => window.desktop?.apiVersion), 2)
  await page.getByTestId('open-ai').click()
  await page.getByTestId('ai-settings').click()
  await page.getByRole('button', { name: 'AI 모델', exact: true }).click()
  await page.locator('[data-model="model-b"]').click()
  await page
    .getByTestId('ai-settings-dialog')
    .getByRole('button', { name: '취소', exact: true })
    .click()
  assert.equal((await page.getByTestId('ai-selected-model').textContent()).trim(), 'model-a')
  await page.getByTestId('ai-settings').click()
  await page.getByRole('button', { name: 'AI 모델', exact: true }).click()
  await page.locator('[data-model="model-b"]').click()
  await page.getByTestId('ai-settings-apply').click()
  assert.equal(
    await page
      .getByTestId('ai-selected-model')
      .textContent()
      .then((text) => text.trim()),
    'model-b',
  )
  assert.equal(await page.getByRole('button', { name: '재연결', exact: true }).count(), 0)
  assert.equal(await page.getByTestId('ai-send').locator('svg path').count(), 1)
  for (let turn = 1; turn <= 3; turn++) {
    await page.getByTestId('ai-prompt').fill('message ' + turn)
    await page.getByTestId('ai-send').click()
    await page.waitForFunction(() => !document.querySelector('[data-testid="ai-cancel"]'))
    assert.equal(
      await page.getByTestId('ai-error').count(),
      0,
      await page.locator('[data-testid="ai-error"]').allTextContents(),
    )
    assert.equal(await page.getByTestId('ai-answer').last().textContent(), 'desktop reply ' + turn)
  }
  const payloads = await app.evaluate(() => global.payloads)
  assert.equal(payloads.length, 3)
  assert.ok(payloads.every((payload) => payload.model === 'model-b'))
  assert.equal(payloads[2].history.filter((item) => item.role === 'user').length, 3)
  assert.equal(payloads[2].history.filter((item) => item.role === 'assistant').length, 2)
  // 중첩된 도구 인수에도 반응형 프록시를 사용하는 동일 통신 경계 검증
  const nested = await page.evaluate(async () => {
    const { reactive } = await import('/node_modules/vue/dist/vue.runtime.esm-bundler.js')
    const { requestProposal } = await import('/src/features/ai-assistant/model/transport.ts')
    const history = reactive([
      { role: 'user', content: 'nested' },
      {
        role: 'assistant',
        content: '',
        tool_calls: [
          {
            function: {
              name: 'ask_user',
              arguments: {
                question: 'Target',
                fields: [
                  {
                    id: 'port',
                    label: 'Port',
                    type: 'select',
                    options: [{ id: 'P1', label: 'Port 1' }],
                  },
                ],
              },
            },
          },
        ],
      },
      { role: 'tool', tool_name: 'ask_user', content: '{"ok":true}' },
    ])
    return await requestProposal('nested', '{}', history, new AbortController().signal)
  })
  assert.equal(nested.content, 'desktop reply 4')

  // 긴 응답이 누적되어도 앱 화면과 입력창을 유지하고 대화 목록만 스크롤되는지 검증
  for (let turn = 1; turn <= 8; turn++) {
    await page.getByTestId('ai-prompt').fill('layout turn ' + turn)
    await page.getByTestId('ai-send').click()
    await page.waitForFunction(() => !document.querySelector('[data-testid="ai-cancel"]'))
    assert.equal(await page.getByTestId('ai-answer').last().textContent(), longReply)
  }
  assert.equal(await page.getByTestId('ai-answer').count(), 11)
  const conversation = page.getByRole('log', { name: 'AI 대화 내용' })
  for (const viewport of [
    { width: 1366, height: 768 },
    { width: 1024, height: 600 },
  ]) {
    await page.setViewportSize(viewport)
    await page.getByRole('button', { name: 'AI 대화 닫기' }).click()
    await page.getByTestId('open-ai').click()
    const layout = await conversation.evaluate((list) => ({
      viewport: window.innerHeight,
      document: document.documentElement.scrollHeight,
      workspace: document.querySelector('.workspace-main').getBoundingClientRect().bottom,
      input: document.querySelector('[data-testid="ai-prompt"]').getBoundingClientRect().bottom,
      scrollRange: list.scrollHeight - list.clientHeight,
      scrollTop: list.scrollTop,
    }))
    assert.equal(layout.document, layout.viewport, 'The document must fit the viewport.')
    assert.ok(
      Math.abs(layout.workspace - layout.viewport) <= 1,
      'The workspace must fill the viewport.',
    )
    assert.ok(layout.input <= layout.viewport, 'The chat input must stay visible.')
    assert.ok(layout.scrollRange > 0, 'The long conversation must scroll within the panel.')
    assert.ok(
      Math.abs(layout.scrollTop - layout.scrollRange) <= 1,
      'Reopening must show the latest reply.',
    )
  }
  console.log('Desktop IPC: chat history, nested tool data and long conversation layout OK')

  // GLB 참조 사진은 맵 첨부로 연결되지 않으며 이후 맵 생성은 GLB 분기를 생략
  await page.locator('input[type=file][multiple]').setInputFiles({
    name: 'asset-photo.png',
    mimeType: 'image/png',
    buffer: Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jP1sAAAAASUVORK5CYII=',
      'base64',
    ),
  })
  await page.getByTestId('drawing-attachment').waitFor()
  await page.getByTestId('ai-prompt').fill('맵에 사용할 산업용 작업대를 GLB로 만들어 줘.')
  await page.getByTestId('ai-send').click()
  await page.getByText('GLB 모델을 생성했습니다.', { exact: true }).waitFor()
  await page.getByTestId('ai-prompt').fill('현재 맵에 노드 두 개와 경로를 만들어 줘.')
  await page.getByTestId('ai-send').click()
  await page.getByText('테스트 맵 생성 완료', { exact: true }).waitFor()
  const routing = await app.evaluate(() => ({
    glb: global.glbPayloads,
    map: global.payloads.filter(({ prompt }) => prompt.includes('노드 두 개와 경로를 만들어')),
  }))
  assert.equal(routing.glb.length, 1)
  assert.equal(routing.glb[0].images[0].name, 'asset-photo.png')
  assert.equal(routing.map.length, 2)
  const beforeMap = JSON.parse(routing.map[0].context)
  const afterMap = JSON.parse(routing.map[1].context)
  assert.equal(beforeMap.attachment, null)
  assert.equal(afterMap.map.nodes, beforeMap.map.nodes + 2)
  assert.equal(afterMap.map.edges, beforeMap.map.edges + 1)
  assert.equal(await page.getByTestId('ai-error').count(), 0)
  console.log('Desktop IPC: map generation without GLB routing and isolated GLB photos OK')

  // 원본 픽셀로 표시된 교차로를 추출하고 추론 서버 호출 없이 편집 맵으로 반영
  const markedImage = await page.evaluate(async () => {
    const { useEditor } = await import('/src/features/map-editor/model/editor.ts')
    const { emptyDocument } = await import('/src/entities/map/model/map.ts')
    const editor = useEditor()
    editor.load(JSON.stringify(emptyDocument()), 'blank.json')
    const canvas = document.createElement('canvas')
    canvas.width = 320
    canvas.height = 200
    const context = canvas.getContext('2d')
    context.fillStyle = 'white'
    context.fillRect(0, 0, 320, 200)
    context.fillStyle = '#00e800'
    context.fillRect(20, 93, 280, 14)
    context.fillRect(153, 20, 14, 160)
    return canvas.toDataURL().split(',')[1]
  })
  await page.getByTestId('drawing-file').setInputFiles({
    name: 'marked-map.png',
    mimeType: 'image/png',
    buffer: Buffer.from(markedImage, 'base64'),
  })
  await page.getByTestId('drawing-attachment').waitFor()
  await page.getByTestId('ai-prompt').fill('맵 생성해줘')
  await page.getByTestId('ai-send').click()
  await page
    .getByTestId('ai-answer')
    .last()
    .getByText(/도면 경로 생성 완료/)
    .waitFor()
  const draft = await page.evaluate(async () => {
    const { useEditor } = await import('/src/features/map-editor/model/editor.ts')
    const { mapDrawingBackdrop, pickMgsNode } =
      await import('/src/entities/map/model/interaction.ts')
    const { mapDraftSymbolScale } = await import('/src/entities/map/model/view.ts')
    const map = useEditor().document
    const { width, height } = mapDrawingBackdrop(map)
    return {
      color: map.drawing.routeColor,
      units: map.units,
      edges: map.edges.length,
      background: [width, height],
      symbolScale: mapDraftSymbolScale(map),
      backgroundPick: pickMgsNode(map.nodes, { x: 0, y: 0 }, 'left', 1, map.units).node,
    }
  })
  assert.equal(draft.color, 'green')
  assert.equal(draft.units, 'px')
  assert.ok(draft.edges >= 4)
  assert.deepEqual(draft.background, [320, 200])
  assert.ok(draft.symbolScale < 1)
  assert.equal(draft.backgroundPick, undefined)
  assert.equal(
    await app.evaluate(() => global.payloads.some(({ prompt }) => prompt === '맵 생성해줘')),
    false,
  )
  assert.equal(await app.evaluate(() => global.glbPayloads.length), 1)
  console.log('Desktop IPC: marked map traced in image coordinates without LLM calls')

  // 첨부 파일 재전송 없이 전체 도면 치수와 임시 포트를 순차 반영하고 중복 호출 검사
  const proposalCount = await app.evaluate(() => global.payloads.length)
  /** 후속 요청의 최종 응답 대기 */
  const sendDrawingRequest = async (question, expected) => {
    const replies = page.getByTestId('ai-answer').or(page.getByTestId('ai-error'))
    const next = await replies.count()
    await page.getByTestId('ai-prompt').fill(question)
    await page.getByTestId('ai-send').click()
    await replies.nth(next).getByText(expected).waitFor()
  }
  await sendDrawingRequest(
    '가로 160,000mm, 세로 100,000mm 사이즈의 맵 생성해줘',
    /160,000 × 100,000 mm/,
  )
  await sendDrawingRequest('맵 그려달라고 노드와 포트, 경로 만들어주면된다.', /임시 포트/)
  await sendDrawingRequest('노드, 경로, 포트 만들어줘', /포트 4개/)
  await sendDrawingRequest('가로 160m 세로 90m 맵 생성해줘', /비율이 다릅니다/)

  const updated = await page.evaluate(async () => {
    const { useEditor } = await import('/src/features/map-editor/model/editor.ts')
    const { mapDrawingBackdrop } = await import('/src/entities/map/model/interaction.ts')
    const editor = useEditor()
    const map = editor.document
    const { width, height } = mapDrawingBackdrop(map)
    const terminals = map.nodes.filter(
      ({ id }) => map.edges.filter(({ from, to }) => from === id || to === id).length === 1,
    )
    const connected = terminals.every(({ id, x, y }) =>
      map.ports.some((port) => port.nodeId === id && port.x === x && port.y === y),
    )
    editor.undo()
    const portsAfterUndo = editor.document.ports.length
    editor.undo()
    return {
      width,
      height,
      connected,
      edges: map.edges.length,
      ports: map.ports.length,
      portsAfterUndo,
      unitsAfterUndo: editor.document.units,
    }
  })
  assert.deepEqual(updated, {
    width: 160000,
    height: 100000,
    connected: true,
    edges: draft.edges,
    ports: 4,
    portsAfterUndo: 0,
    unitsAfterUndo: 'px',
  })

  // 새 문서에서 분석과 생성을 같이 요청해도 질문만 반환하지 않고 경로 생성
  await page.evaluate(async () => {
    const { useEditor } = await import('/src/features/map-editor/model/editor.ts')
    useEditor().newMap()
  })
  await page.getByTestId('drawing-file').setInputFiles({
    name: 'marked-map.png',
    mimeType: 'image/png',
    buffer: Buffer.from(markedImage, 'base64'),
  })
  await page.getByTestId('drawing-attachment').waitFor()
  await sendDrawingRequest('도면 이미지 분석해서 맵 생성해줘.', /도면 경로 생성 완료/)
  assert.equal(await app.evaluate(() => global.payloads.length), proposalCount)
  assert.equal(await app.evaluate(() => global.glbPayloads.length), 1)
  console.log('Desktop IPC: drawing dimensions, terminal ports, duplicate requests and undo OK')
} finally {
  if (app) await app.close()
  await server.close()
  await rm(temp, { recursive: true, force: true })
}
