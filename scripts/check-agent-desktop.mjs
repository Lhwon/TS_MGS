/**
 * 파일명: check-agent-desktop.mjs
 * 설명: 실제 Electron 격리 브리지에서 반응형 대화 이력과 도구 응답의 연속 전송 검증
 * 작성자: 이희원
 * 작성일자: 2026-11-17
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
  plugins: [
    {
      name: 'desktop-facility-projection',
      enforce: 'pre',
      transform: (source, id) =>
        id.endsWith('/facility-studio/lib/FacilityScene.ts')
          ? source.replace(
              /  resizeViewport\(\)\r?\n  return \{/,
              `  resizeViewport()
    window.projectFixture=()=>{
      const point=new THREE.Vector3(0.4,0.1,1).project(camera)
      const r=renderer.domElement.getBoundingClientRect()
      const x=r.left+(1+point.x)*r.width/2
      const y=r.top+(1-point.y)*r.height/2
      return {x,y,target:document.elementFromPoint(x,y)?.tagName,visible:models.visible,loaded:instanceBounds.has('hit')}
    }
    return {`,
            )
          : undefined,
    },
  ],
  cacheDir: path.join(temp, 'vite-cache'),
  server: { host: '127.0.0.1', port: 0, watch: null, hmr: false },
})
let app
const lessonUrl = 'https://youtu.be/V6LayDRDOIw?t=141'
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
const {createBridge}=require(${JSON.stringify(path.join(root, 'dist-electron/ipc/bridge.cjs'))});
const {registerAssistantWindow}=require(${JSON.stringify(path.join(root, 'dist-electron/ipc/assistantWindow.cjs'))});
app.setPath('userData',${JSON.stringify(temp)});
global.openedAssistantLinks=[];
ipcMain.handle('map:list-projects',()=>({root:app.getPath('temp'),projects:[]}));
let count=0;global.payloads=[];global.glbPayloads=[];global.statusQueries=[];
ipcMain.handle('ai:status',(_event,detail)=>{
  global.statusQueries.push(detail);
  const reasoning = (name) => (detail===true || detail===name) ? {thinking:true,thinkingLevels:['low','medium','high']} : undefined;
  return {ready:true,glbAvailable:true,defaultModel:'model-a',models:[
    {name:'model-a',size:1024,parameterSize:'20B',quantization:'Q4',features:reasoning('model-a')},
    {name:'model-b',size:2048,parameterSize:'7B',quantization:'Q8',features:reasoning('model-b')},
  ]};
});
ipcMain.on('map:dirty',()=>{});ipcMain.on('ai:cancel',()=>{});
ipcMain.handle('ai:glb-turn',(_event,payload)=>{
  global.glbPayloads.push(payload);
  if(!payload.prompt.includes('GLB로 만들어')) throw Error('테스트에서 맵 요청이 GLB 분기로 전달됨');
  return {id:payload.id,name:'산업용 작업대',fileName:'test.glb',description:'테스트',assumptions:[],warnings:[],dimensions:{width:1,depth:1,height:1},bytes:100,vertices:8,materials:1,objects:1,polygons:12};
});
const drawingOptions=[{},{widthMm:160000,heightMm:100000},{terminalPorts:true},{terminalPorts:true},{widthMm:160000,heightMm:90000}];
ipcMain.handle('ai:propose',(_event,payload)=>{
  global.payloads.push(payload);
  count++;
  if(payload.prompt==='분리 중에도 응답을 이어갈 수 있나요?')
    return new Promise(resolve=>{ global.releaseAssistantReply=()=>resolve({role:'assistant',content:${JSON.stringify('분리하기 전 요청에 대한 응답\n\n[교육 영상](' + lessonUrl + ')')}}); });
  if(payload.prompt==='분리 창에서 노드를 하나 추가해줘.') {
    if(payload.history.at(-1).role==='tool') return {role:'assistant',content:'메인 지도에 노드 추가 완료'};
    return {role:'assistant',target:'map',content:'',tool_calls:[{function:{name:'edit_map',arguments:{operations:[
      {entity:'node',operation:'create',value:{x:4200,y:1800}},
    ]}}}]};
  }
  if (JSON.parse(payload.context).attachment?.colors?.green) {
    const last = payload.history.at(-1);
    if (last?.tool_name === 'generate_drawing_map')
      return {role:'assistant',content:JSON.parse(last.content).result?.message??JSON.parse(last.content).error};
    return {role:'assistant',target:'map',content:'',tool_calls:[{function:{name:'generate_drawing_map',arguments:{drawingColor:'green',...drawingOptions.shift()}}}]};
  }
  if(payload.prompt.includes('GLB로 만들어')&&payload.history.at(-1).tool_name==='generate_asset')return {role:'assistant',content:JSON.parse(payload.history.at(-1).content).result.message}
  if(payload.prompt.includes('GLB로 만들어'))return {role:'assistant',content:'',tool_calls:[{function:{name:'generate_asset',arguments:{action:'create'}}}]};
  if(payload.prompt.includes('노드 두 개와 경로를 만들어')) {
    if(payload.history.at(-1).role==='tool') return {role:'assistant',content:'테스트 맵 생성 완료'};
    return {role:'assistant',target:'map',content:'',tool_calls:[{function:{name:'edit_map',arguments:{operations:[
      {entity:'node',operation:'create',id:'91001',value:{x:100,y:100}},
      {entity:'node',operation:'create',id:'91002',value:{x:1100,y:100}},
      {entity:'edge',operation:'create',value:{from:91001,to:91002}},
    ]}}}]};
  }
  return {role:'assistant',content:payload.prompt.startsWith('layout turn ')?${JSON.stringify(longReply)}:'desktop reply '+count};
});
ipcMain.handle('ai:ollama-settings',()=>({address:'http://127.0.0.1:11434',defaultAddress:'http://127.0.0.1:11434'}));
app.whenReady().then(()=>{
  const url=${JSON.stringify(server.resolvedUrls.local[0])};
  const w=new BrowserWindow({show:false,webPreferences:{preload:${JSON.stringify(path.join(root, 'dist-electron/preload.cjs'))},contextIsolation:true,nodeIntegration:false,sandbox:true}});
  registerAssistantWindow(createBridge(ipcMain,w,url),w,async(address)=>{global.openedAssistantLinks.push(address)});
  w.loadURL(url);
});`,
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
  await page.getByTestId('project-picker').waitFor()
  assert.equal(await page.locator('.studio-header').count(), 1)
  assert.equal(
    await page
      .getByTestId('project-picker')
      .evaluate((el) => getComputedStyle(el).getPropertyValue('-webkit-app-region') === 'drag'),
    false,
  )
  await page.getByTestId('open-ai').click()
  const thinking = page.getByTestId('ai-thinking-menu')
  const levels = page.getByTestId('ai-thinking-options')
  const settings = page.getByTestId('ai-settings-dialog')
  const closeSettings = settings.getByRole('button', { name: '취소', exact: true })
  assert.equal((await thinking.textContent()).trim(), 'Medium')
  assert.equal(await page.getByRole('button', { name: 'AI 모델 설정', exact: true }).count(), 0)
  await thinking.click()
  assert.deepEqual(await levels.locator('.v-list-item-title').allTextContents(), [
    'Low',
    'Medium',
    'High',
  ])
  await levels.getByText('Low', { exact: true }).click()
  assert.equal((await thinking.textContent()).trim(), 'Low')
  assert.ok((await app.evaluate(() => global.statusQueries)).includes('model-a'))
  await page.getByTestId('ai-settings').click()
  await page.locator('[data-model="model-b"]').click()
  await closeSettings.click()
  assert.equal((await thinking.textContent()).trim(), 'Low')
  await page.getByTestId('ai-settings').click()
  await settings.locator('[data-model="model-a"][aria-pressed="true"]').waitFor()
  await page.locator('[data-model="model-b"]').click()
  await page.getByTestId('ai-settings-apply').click()
  assert.equal((await thinking.textContent()).trim(), 'Medium')
  assert.equal(await page.getByRole('button', { name: '재연결', exact: true }).count(), 0)
  assert.equal(await page.getByTestId('ai-send').locator('svg path').count(), 1)
  for (const [index, level] of ['Medium', 'High', 'Low'].entries()) {
    const turn = index + 1
    if (index > 0) {
      await thinking.click()
      await levels.getByText(level, { exact: true }).click()
    }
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
  assert.deepEqual(await app.evaluate(() => global.payloads.map(({ think }) => think)), [
    'medium',
    'high',
    'low',
  ])
  // 긴 대화 검사와 동일한 창에서 두 테마와 Chromium 확대 시 입력창 및 작업 영역 검증
  const captures = await mkdtemp(path.join(tmpdir(), 'mgs-desktop-theme-'))
  const originalSize = await app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows()[0]
    const size = win.getContentSize()
    win.setContentSize(1440, 900)
    return size
  })
  const initial = await page.evaluate(() => document.documentElement.dataset.theme)
  for (const theme of ['light', 'dark']) {
    await page.evaluate(async (mode) => {
      const editor = (await import('/src/features/map-editor/model/editor.ts')).useEditor()
      if (editor.colorMode !== mode) editor.toggleColorMode()
    }, theme)
    await page.waitForFunction((mode) => document.documentElement.dataset.theme === mode, theme)
    for (const zoom of [1, 1.25]) {
      await app.evaluate(({ BrowserWindow }, factor) => {
        BrowserWindow.getAllWindows()[0].webContents.setZoomFactor(factor)
      }, zoom)
      await page.waitForFunction((factor) => Math.abs(innerWidth * factor - 1440) < 3, zoom)
      // 숨겨진 창의 크기 관찰과 테마 전환이 실제 합성 프레임에 반영될 때까지 대기
      await page.evaluate(async () => {
        /** 다음 렌더 프레임 대기 */
        const frame = () =>
          new Promise((resolve) => {
            requestAnimationFrame(resolve)
          })
        await frame()
        await frame()
        await Promise.allSettled(
          document
            .getAnimations()
            .filter((animation) => animation.effect?.getComputedTiming().iterations === 1)
            .map((animation) => animation.finished),
        )
        await frame()
      })
      const valid = await page.getByTestId('ai-prompt').evaluate((input) => {
        const style = getComputedStyle(input)
        const box = input.getBoundingClientRect()
        return (
          style.borderTopWidth === '0px' &&
          style.backgroundColor === 'rgba(0, 0, 0, 0)' &&
          box.width > 0 &&
          box.right <= innerWidth + 1 &&
          box.bottom <= innerHeight + 1 &&
          document.documentElement.scrollWidth <= innerWidth + 1
        )
      })
      assert.ok(valid)
      // 숨긴 테스트 창의 Chromium 프레임을 Electron에서 직접 캡처
      const pixels = await app.evaluate(async ({ BrowserWindow }) => {
        const win = BrowserWindow.getAllWindows()[0]
        const image = await win.capturePage(undefined, { stayHidden: true, stayAwake: true })
        return image.toPNG().toString('base64')
      })
      assert.ok(pixels.length > 0)
      await writeFile(
        path.join(captures, theme + '-' + zoom + '.png'),
        Buffer.from(pixels, 'base64'),
      )
    }
  }
  // 데스크톱 확대 시 좌표계 중복 보정을 검출하는 캔버스 중심 밖 노드 선택
  await page.evaluate(async () => {
    const { useEditor } = await import('/src/features/map-editor/model/editor.ts')
    const { emptyDocument } = await import('/src/entities/map/model/map.ts')
    const editor = useEditor()
    const map = emptyDocument()
    map.nodes = [
      { id: 1, x: -2000, y: -900, name: 'A' },
      { id: 2, x: 2000, y: 900, name: 'B' },
    ]
    editor.load(JSON.stringify(map), 'zoom.json')
    editor.tool = 'select'
    editor.viewTurns = 0
    editor.portMode = false
  })
  for (const zoom of [1, 1.25]) {
    await app.evaluate(
      ({ BrowserWindow }, factor) =>
        BrowserWindow.getAllWindows()[0].webContents.setZoomFactor(factor),
      zoom,
    )
    await page.waitForFunction((factor) => Math.abs(innerWidth * factor - 1440) < 3, zoom)
    const target = await page.evaluate(async () => {
      const { useEditor } = await import('/src/features/map-editor/model/editor.ts')
      const { mgsFit } = await import('/src/entities/map/model/interaction.ts')
      const editor = useEditor()
      editor.clearSelection()
      /** 다음 렌더 프레임 대기 */
      const frame = () =>
        new Promise((resolve) => {
          requestAnimationFrame(resolve)
        })
      await frame()
      await frame()
      document.querySelector('[data-testid=fit-map]').click()
      await frame()
      const canvas = document.querySelector('.map-viewport canvas')
      const rect = canvas.getBoundingClientRect()
      const { scale } = mgsFit(editor.document, canvas.clientWidth, canvas.clientHeight)
      return {
        x: rect.left + rect.width / 2 - 200 * scale,
        y: rect.top + rect.height / 2 + 90 * scale,
      }
    })
    await page.mouse.click(target.x, target.y)
    const id = await page.evaluate(
      async () => (await import('/src/features/map-editor/model/editor.ts')).useEditor().selectedId,
    )
    console.log('Desktop map hit', zoom, target, id)
    assert.equal(id, 1)
  }
  // 동일한 작업 화면과 카메라에서 브라우저 확대 후 실제 캔버스 선택 검증
  const picker = page.getByTestId('map-project-dialog')
  if (await picker.isVisible()) {
    await picker.getByRole('button', { name: '팝업 닫기' }).click()
    await picker.waitFor({ state: 'hidden' })
  }
  await page.getByTestId('mode-facility').click()
  await page.evaluate(async () => {
    const studio = (
      await import('/src/features/facility-editor/model/studio.ts')
    ).useFacilityEditor()
    const asset = {
      id: 'zoom',
      kind: 'equipment',
      name: 'zoom',
      parts: [
        {
          id: 'body',
          name: 'body',
          shape: 'box',
          color: '#336699',
          size: { x: 2200, y: 2000, z: 1000 },
          rotation: 0,
          position: { x: 0, y: 0, z: 500 },
        },
      ],
    }
    studio.loadDocument(
      {
        ...studio.document,
        assets: [asset],
        instances: [
          { id: 'hit', name: 'hit', assetId: 'zoom', position: { x: 0, y: 0, z: 0 }, rotation: 0 },
        ],
      },
      'zoom.map3d.json',
    )
  })
  for (const zoom of [1, 1.25]) {
    await app.evaluate(
      ({ BrowserWindow }, factor) =>
        BrowserWindow.getAllWindows()[0].webContents.setZoomFactor(factor),
      zoom,
    )
    await page.waitForFunction((factor) => Math.abs(innerWidth * factor - 1440) < 3, zoom)
    await page.evaluate(async () => {
      ;(
        await import('/src/features/facility-editor/model/studio.ts')
      ).useFacilityEditor().selectedId = null
    })
    await page.getByRole('button', { name: '위에서 보기', exact: true }).click()

    await page.evaluate(
      () =>
        new Promise((resolve) => {
          requestAnimationFrame(() => requestAnimationFrame(resolve))
        }),
    )
    const hit = await page.evaluate(() => window.projectFixture())
    console.log('Facility projection', hit)
    assert.equal(hit.target, 'CANVAS')
    assert.ok(hit.loaded && hit.visible)
    await page.mouse.click(hit.x, hit.y)
    const id = await page.evaluate(
      async () =>
        (await import('/src/features/facility-editor/model/studio.ts')).useFacilityEditor()
          .selectedId,
    )
    console.log('Desktop facility hit', zoom, id)
    assert.equal(id, 'hit')
  }
  await page.evaluate(async () => {
    ;(await import('/src/features/facility-editor/model/studio.ts'))
      .useFacilityEditor()
      .resetForProject()
  })
  await page.getByTestId('mode-map').click()
  await page.evaluate(async () =>
    (await import('/src/features/map-editor/model/editor.ts')).useEditor().newMap(),
  )
  await app.evaluate(({ BrowserWindow }, size) => {
    const win = BrowserWindow.getAllWindows()[0]
    win.webContents.setZoomFactor(1)
    win.setContentSize(...size)
  }, originalSize)
  await page.evaluate(async (mode) => {
    const editor = (await import('/src/features/map-editor/model/editor.ts')).useEditor()
    if (editor.colorMode !== mode) editor.toggleColorMode()
  }, initial)
  console.log('Desktop themes', captures)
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
    const paragraphs = page.getByTestId('ai-answer').last().locator('p')
    await paragraphs.first().waitFor()
    assert.deepEqual(await paragraphs.allTextContents(), longReply.split('\n\n'))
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
  assert.equal(routing.glb[0].plan.action, 'create')
  assert.ok(
    await app.evaluate(() =>
      global.payloads.some(
        ({ prompt, context }) =>
          prompt.includes('GLB로 만들어') && JSON.parse(context).task.canGenerateAsset,
      ),
    ),
  )
  assert.equal(routing.map.length, 2)
  const beforeMap = JSON.parse(routing.map[0].context)
  const afterMap = JSON.parse(routing.map[1].context)
  assert.equal(beforeMap.attachment, null)
  assert.deepEqual(afterMap.task.changes, ['map'])
  assert.equal(afterMap.map.nodes, beforeMap.map.nodes + 2)
  assert.equal(afterMap.map.edges, beforeMap.map.edges + 1)
  assert.equal(await page.getByTestId('ai-error').count(), 0)
  console.log('Desktop IPC: map generation without GLB routing and isolated GLB photos OK')

  // 모델의 도구 선택 이후에만 교차로를 추출하고 후속 추론에 결과 전달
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
  const traceTurns = await app.evaluate(() =>
    global.payloads.filter(({ prompt }) => prompt === '맵 생성해줘'),
  )
  assert.equal(traceTurns.length, 2)
  assert.equal(JSON.parse(traceTurns[0].context).map.nodes, 0)
  assert.equal(traceTurns[1].history.at(-1).tool_name, 'generate_drawing_map')
  assert.equal(JSON.parse(traceTurns[1].context).map.edges, draft.edges)
  const review = JSON.parse(traceTurns[1].history.at(-1).content).result.review
  assert.equal(review.current.edges, draft.edges)
  assert.equal(review.delta.edges, draft.edges)
  assert.equal(review.check.unscaled, true)
  assert.equal(await app.evaluate(() => global.glbPayloads.length), 1)
  console.log(
    'Desktop IPC: marked map traced in image coordinates after model proposal and before review',
  )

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
  // 무변경과 비율 검증 실패도 실제 관찰을 전달한 뒤 모델이 후속 동작 결정
  const turns = await app.evaluate(
    (_electron, start) => global.payloads.slice(start).map((payload) => payload.history.at(-1)),
    proposalCount,
  )
  assert.equal(turns.length, 10)
  const observations = turns.filter((message) => message.role === 'tool')
  assert.equal(observations.length, 5)
  assert.ok(observations.every((message) => message.tool_name === 'generate_drawing_map'))
  assert.ok(observations.some((message) => JSON.parse(message.content).status === 'noop'))
  assert.ok(observations.some((message) => !JSON.parse(message.content).ok))
  assert.equal(await app.evaluate(() => global.glbPayloads.length), 1)
  console.log('Desktop IPC: drawing dimensions, terminal ports, duplicate requests and undo OK')

  await page.evaluate(async () => {
    const { useEditor } = await import('/src/features/map-editor/model/editor.ts')
    useEditor().newMap()
  })
  const detach = page.getByTestId('ai-detach')
  const windowErrors = []
  page.on('pageerror', (error) => windowErrors.push(error.message))
  assert.equal(
    await detach.evaluate((button) => button.nextElementSibling?.getAttribute('aria-label')),
    'AI 대화 닫기',
  )
  assert.equal(await page.evaluate(() => window.open('about:blank', 'unrequested') === null), true)
  await page.getByTestId('ai-prompt').fill('분리 중에도 응답을 이어갈 수 있나요?')
  await page.getByTestId('ai-send').click()
  await page.getByTestId('ai-cancel').waitFor()

  // 진행 중에 콘솔을 열어도 시작부터 확인하고 민감한 값과 다른 요청은 제외
  await page.getByTestId('ai-console-toggle').click()
  const log = page.getByTestId('ai-console-log')
  await page.evaluate(() => console.warn('수신 확인', { authorization: 'sensitive-test-value' }))
  await app.evaluate(({ BrowserWindow }) => {
    const web = BrowserWindow.getAllWindows()[0].webContents
    web.send('ai:diagnostic', { id: 'other', message: 'foreign-event' })
    web.send('ai:diagnostic', { id: global.payloads.at(-1).id, message: 'active-event' })
  })
  await log.getByText(/active-event/).waitFor()
  assert.match(await log.innerText(), /수신 확인/)
  assert.doesNotMatch(await log.innerText(), /sensitive-test-value|foreign-event/)
  const opening = app.waitForEvent('window')
  await detach.click()
  const popup = await opening
  popup.on('pageerror', (error) => windowErrors.push(error.message))
  await popup.getByTestId('ai-prompt').waitFor()
  await page.getByTestId('ai-assistant').waitFor({ state: 'hidden' })
  await popup.getByTestId('ai-cancel').waitFor()
  assert.match(await popup.getByTestId('ai-console-log').innerText(), /active-event/)
  const layout = await popup.getByTestId('ai-assistant').evaluate((panel) => {
    const style = getComputedStyle(panel)
    return {
      fillsWindow: Math.abs(panel.getBoundingClientRect().width - window.innerWidth) <= 1,
      surfaceColor: Boolean(style.getPropertyValue('--surface').trim()),
    }
  })
  assert.deepEqual(layout, { fillsWindow: true, surfaceColor: true })
  await app.evaluate(() => global.releaseAssistantReply())
  await popup.getByText('분리하기 전 요청에 대한 응답', { exact: true }).waitFor()
  await popup.getByRole('link', { name: '교육 영상', exact: true }).click()
  assert.deepEqual(await app.evaluate(() => global.openedAssistantLinks), [lessonUrl])
  assert.equal(popup.url(), 'about:blank')

  await popup.getByTestId('ai-settings').click()
  const popupSettings = popup.getByTestId('ai-settings-dialog')
  await popupSettings.waitFor()
  await popupSettings.getByRole('combobox', { name: '프로토콜' }).press('Enter')
  await popup.getByRole('option', { name: 'HTTPS', exact: true }).click()
  await popupSettings.getByRole('button', { name: '취소', exact: true }).click()
  await popupSettings.waitFor({ state: 'hidden' })

  await popup.getByTestId('ai-prompt').fill('분리 창에서 노드를 하나 추가해줘.')
  await popup.getByTestId('ai-send').click()
  await popup.getByText('메인 지도에 노드 추가 완료', { exact: true }).waitFor()
  const detachedLog = popup.getByTestId('ai-console-log')
  const captured = await detachedLog.innerText()
  assert.match(captured, /\[호출\]\s+edit_map/)
  assert.match(captured, /\[반영\]\s+edit_map/)
  assert.match(captured, /\[응답 종료\]/)
  await page.evaluate(() => console.warn('after-stop'))
  assert.doesNotMatch(await detachedLog.innerText(), /after-stop/)
  await popup.getByTestId('ai-console-clear').click()
  assert.doesNotMatch(await detachedLog.innerText(), /edit_map/)
  await popup.getByTestId('ai-console-toggle').click()
  assert.equal(
    await page.evaluate(async () => {
      const { useEditor } = await import('/src/features/map-editor/model/editor.ts')
      return useEditor().document.nodes.some(({ x, y }) => x === 4200 && y === 1800)
    }),
    true,
  )
  await popup.getByTestId('ai-prompt').fill('창 전환 중에도 유지할 입력')
  await popup.getByTestId('drawing-file').setInputFiles({
    name: 'window-reference.png',
    mimeType: 'image/png',
    buffer: Buffer.from(markedImage, 'base64'),
  })
  await popup.getByTestId('drawing-attachment').getByAltText('window-reference.png').waitFor()
  const returned = popup.waitForEvent('close')
  await popup.getByTestId('ai-detach').click()
  await returned
  await page.getByTestId('ai-prompt').waitFor()
  assert.equal(await page.getByTestId('ai-prompt').inputValue(), '창 전환 중에도 유지할 입력')
  await page.getByTestId('drawing-attachment').getByAltText('window-reference.png').waitFor()
  await page.getByText('메인 지도에 노드 추가 완료', { exact: true }).waitFor()
  await page.getByRole('link', { name: '교육 영상', exact: true }).press('Enter')
  assert.deepEqual(await app.evaluate(() => global.openedAssistantLinks), [lessonUrl, lessonUrl])
  await assert.rejects(
    page.evaluate(() => window.desktop.openAssistantLink('file:///C:/manual.txt')),
    /웹 링크의 주소를 확인/,
  )

  const reopening = app.waitForEvent('window')
  await detach.click()
  const reopened = await reopening
  reopened.on('pageerror', (error) => windowErrors.push(error.message))
  await reopened.getByTestId('ai-prompt').waitFor()
  const nativeClose = reopened.waitForEvent('close')
  await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()
      .find((window) => window.webContents.getURL() === 'about:blank')
      ?.close(),
  )
  await nativeClose
  await page.getByTestId('ai-prompt').waitFor()
  assert.equal(await page.getByTestId('ai-prompt').inputValue(), '창 전환 중에도 유지할 입력')
  assert.deepEqual(windowErrors, [])
  console.log('Desktop IPC: detached chat, active reply, settings, map command and redock OK')
} finally {
  if (app) await app.close()
  await server.close()
  await rm(temp, { recursive: true, force: true })
}
