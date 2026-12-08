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
let count=0;global.payloads=[];ipcMain.handle('ai:status',()=>({ready:true,defaultModel:'model-a',models:[{name:'model-a',size:1024,parameterSize:'20B',quantization:'Q4'},{name:'model-b',size:2048,parameterSize:'7B',quantization:'Q8'}]}));ipcMain.on('map:dirty',()=>{});ipcMain.on('ai:cancel',()=>{});
ipcMain.handle('ai:propose',(_event,payload)=>{global.payloads.push(payload);count++;return {role:'assistant',content:payload.prompt.startsWith('layout turn ')?${JSON.stringify(longReply)}:'desktop reply '+count}});
ipcMain.handle('ai:ollama-settings',()=>({address:'http://127.0.0.1:11434',defaultAddress:'http://127.0.0.1:11434'}));
app.whenReady().then(()=>{const w=new BrowserWindow({show:false,webPreferences:{preload:${JSON.stringify(path.join(root, 'electron/preload.cjs'))},contextIsolation:true,nodeIntegration:false,sandbox:true}});w.loadURL(${JSON.stringify(server.resolvedUrls.local[0])})});`,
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
} finally {
  if (app) await app.close()
  await server.close()
  await rm(temp, { recursive: true, force: true })
}
