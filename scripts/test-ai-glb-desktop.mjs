/**
 * 파일명: test-ai-glb-desktop.mjs
 * 설명: 배포 앱의 Blender IPC 및 결과 승인과 맵 배치 검증
 * 작성자: 이희원
 * 작성일자: 2026-12-07
 */
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const { _electron } = require('./playwright.cjs')
const root = path.resolve(import.meta.dirname, '..')
const data = await mkdtemp(path.join(tmpdir(), 'ts-mgs-ai-glb-desktop-'))
const exportPath = path.join(data, '작업대 export.glb')
const project = path.join(data, '!BEM_SOFT', '현장', 'RCS', '라인', 'MAP')
const originalServer = createServer((request, response) => {
  response.setHeader('content-type', 'application/json')
  if (request.url === '/api/show') {
    response.writeHead(404).end(JSON.stringify({ error: 'model details unavailable' }))
    return
  }
  response.end(JSON.stringify({ models: [{ name: 'original-model' }] }))
})
const specification = {
  schemaVersion: 1,
  name: 'AI 작업대',
  description: '생성한 작업대',
  unit: 'meter',
  coordinateSystem: 'Z_UP',
  assumptions: [],
  expectedDimensions: { width: 1.2, depth: 0.75, height: 0.9 },
  materials: [],
  objects: [
    { id: 'top', type: 'box', dimensions: [1.2, 0.75, 0.05], position: [0, 0, 0.875] },
    {
      id: 'feet',
      type: 'box',
      dimensions: [0.06, 0.06, 0.85],
      position: [-0.5, -0.3, 0.425],
      modifiers: [
        { type: 'array', count: 2, offset: [1, 0, 0] },
        { type: 'array', count: 2, offset: [0, 0.6, 0] },
      ],
    },
  ],
}
const observations = []
const plans = []
const revisions = []
let failRegeneration = false
let targetModels = [{ name: 'test-model' }, { name: 'test-embed' }]
const server = createServer(async (request, response) => {
  const chunks = []
  for await (const chunk of request) chunks.push(chunk)
  const body = chunks.length ? JSON.parse(Buffer.concat(chunks)) : {}
  const properties = body.format?.properties
  if (properties?.subject) observations.push(body.messages.find((message) => message.images))
  if (properties?.schemaVersion) plans.push(body.messages)
  if (properties?.removeObjects) revisions.push(body.messages)
  const output =
    request.url === '/api/tags'
      ? { models: targetModels }
      : request.url === '/api/show'
        ? body.model === 'test-embed'
          ? { capabilities: ['embedding'] }
          : {
              capabilities: ['completion', 'vision', 'tools', 'thinking'],
              model_info: { 'fixture.context_length': 32768 },
            }
        : {
            done: true,
            message: {
              content: JSON.stringify(
                properties?.goal
                  ? {
                      target: 'create_asset',
                      goal: '첨부한 다각도 사진의 작업대를 GLB로 만들어 줘.',
                      source: 'attached',
                    }
                  : failRegeneration && properties?.schemaVersion
                    ? { ...specification, objects: [] }
                    : properties?.action
                      ? {
                          action: 'create',
                          request: '산업용 작업대 생성',
                        }
                      : properties?.subject
                        ? {
                            subject: '작업대',
                            parts: [
                              { name: '상판', count: 1, cue: '수평 판' },
                              { name: '다리', count: 4, cue: '모서리에 위치한 지지대' },
                            ],
                            hasOpenSpace: true,
                            silhouette: '얇은 직사각형 상판과 네 모서리 지지대',
                          }
                        : properties?.parts
                          ? {
                              parts: [
                                {
                                  id: 'top',
                                  intent: '수평 판',
                                  construction: 'box',
                                  operations: [],
                                },
                              ],
                            }
                          : properties?.review
                            ? { review: '형상 검토 완료', issues: [] }
                            : properties?.removeObjects
                              ? { objects: [{ id: 'top', cornerRadius: 0.015 }] }
                              : body.messages?.some(({ content }) =>
                                    content.includes('Prior validation'),
                                  )
                                ? {
                                    ...specification,
                                    objects: [
                                      { ...specification.objects[0], cornerRadius: 0.015 },
                                      specification.objects[1],
                                    ],
                                  }
                                : specification,
              ),
            },
          }
  response.setHeader('content-type', 'application/json')
  response.end(JSON.stringify(output))
})
let app
try {
  await mkdir(project, { recursive: true })
  await mkdir(path.join(data, '!BEM_SOFT', '현장', 'GS', '장비', 'SITE', '사업장'), {
    recursive: true,
  })
  await writeFile(path.join(data, 'map-project.json'), JSON.stringify({ folder: project }))
  const obsoleteSettings = JSON.stringify({ mode: 'legacy-image', quality: 'fast' })
  await writeFile(path.join(data, 'image3d.json'), obsoleteSettings)
  await Promise.all(
    [server, originalServer].map(
      (entry) =>
        new Promise((resolve) => {
          entry.listen(0, '127.0.0.1', resolve)
        }),
    ),
  )
  const originalAddress = `http://localhost:${originalServer.address().port}`
  const targetAddress = `http://localhost:${server.address().port}`
  const env = { ...process.env, PUBLIC: data, TS_MGS_AI_URL: originalAddress }
  delete env.ELECTRON_RUN_AS_NODE
  const useSource = process.argv.includes('--source')
  const executablePath = useSource
    ? path.join(root, 'node_modules/electron/dist/electron.exe')
    : process.env.TS_MGS_PACKAGED_EXE ||
      path.join(root, 'artifacts/electron/win-unpacked/TS_MGS.exe')
  const args = useSource ? [root, `--user-data-dir=${data}`] : [`--user-data-dir=${data}`]
  /** 격리된 앱 실행 */
  const launch = () => _electron.launch({ executablePath, args, env })
  app = await launch()
  let page = await app.firstWindow({ timeout: 20000 })
  await page.getByTestId('map-project-dialog').getByText('사업장', { exact: true }).waitFor()
  await page.getByTestId('map-project-apply').click()
  await page.getByTestId('map-project-dialog').waitFor({ state: 'hidden' })

  if (useSource) {
    /** 메인 창에 단축키를 입력하고 개발자 도구의 열림 또는 닫힘 이벤트 확인 */
    const pressDevToolsKey = (input) =>
      app.evaluate(({ BrowserWindow }, keyboardInput) => {
        const window = BrowserWindow.getAllWindows()[0]
        const contents = window.webContents
        const event = contents.isDevToolsOpened() ? 'devtools-closed' : 'devtools-opened'

        window.focus()
        contents.focus()
        return new Promise((resolve, reject) => {
          const timeout = setTimeout(
            () => reject(new Error(event + ' 이벤트가 발생하지 않았습니다.')),
            8000,
          )
          contents.once(event, () => {
            clearTimeout(timeout)
            resolve(contents.isDevToolsOpened())
          })
          contents.sendInputEvent({ ...keyboardInput, type: 'keyDown' })
          contents.sendInputEvent({ ...keyboardInput, type: 'keyUp' })
        })
      }, input)

    assert.equal(await pressDevToolsKey({ keyCode: 'F12' }), true)
    assert.equal(await pressDevToolsKey({ keyCode: 'I', modifiers: ['control', 'shift'] }), false)
    assert.equal(await pressDevToolsKey({ keyCode: 'I', modifiers: ['control', 'shift'] }), true)
    assert.equal(await pressDevToolsKey({ keyCode: 'F12' }), false)
    console.log('개발 실행의 F12 및 Ctrl+Shift+I 개발자 도구 전환 통과')
  }

  await page.keyboard.press('?')
  const shortcutHelp = page.getByRole('dialog', { name: '편집 단축키' })
  const redoKeys = shortcutHelp.locator('.v-list-item').filter({ hasText: '다시 실행' })
  await redoKeys.locator('.v-hotkey kbd').filter({ hasText: /^Y$/ }).waitFor()
  await shortcutHelp
    .locator('.v-hotkey kbd')
    .filter({ hasText: /^Space$/ })
    .waitFor()
  await shortcutHelp.getByText('마우스 휠', { exact: true }).waitFor()
  await shortcutHelp.getByRole('button', { name: '도움말 닫기' }).click()
  await shortcutHelp.waitFor({ state: 'hidden' })

  await page.getByTestId('mode-facility').click()
  await page.getByRole('button', { name: '단축키 도움말 (?)', exact: true }).click()
  const copyKeys = shortcutHelp.locator('.v-list-item').filter({ hasText: '시설·바닥 복사' })
  await copyKeys.locator('.v-hotkey kbd').filter({ hasText: /^C$/ }).waitFor()
  await shortcutHelp.getByText('오른쪽 드래그', { exact: true }).waitFor()
  await shortcutHelp.getByRole('button', { name: '도움말 닫기' }).click()
  await shortcutHelp.waitFor({ state: 'hidden' })
  await page.getByTestId('mode-map').click()
  console.log('2D·3D 단축키 도움말의 Vuetify 키 표기와 마우스 조작 안내 통과')

  await page.getByTestId('open-ai').click()
  await page.getByTestId('ai-settings').click()
  const settings = page.getByTestId('ai-settings-dialog')
  assert.equal(await page.getByRole('button', { name: 'GLB 생성', exact: true }).count(), 0)
  assert.equal(await page.evaluate(() => 'image3dSettings' in window.desktop), false)
  /** 실행 중인 창에서 주소 입력과 모델 및 적용 버튼 조회 */
  const port = () => page.getByRole('textbox', { name: '포트', exact: true })
  const host = () => page.getByRole('textbox', { name: 'IP / 도메인', exact: true })
  const applySettings = () => page.getByTestId('ai-settings-apply')
  const originalModel = () => page.locator('[data-model="original-model"]')
  const targetModel = () => page.locator('[data-model="test-model"]')
  await originalModel().click()
  await originalModel().getByText('기능 정보 없음', { exact: true }).waitFor()
  assert.equal(await settings.getByRole('combobox', { name: '주소 유형' }).count(), 0)
  assert.equal(
    await settings
      .locator('.v-chip')
      .filter({ hasText: /^Ollama$/ })
      .count(),
    0,
  )

  const rows = await settings
    .locator('label')
    .filter({ hasText: /^(프로토콜|IP \/ 도메인|포트)$/ })
    .evaluateAll((labels) =>
      labels.map((label) => ({
        label: label.getBoundingClientRect().toJSON(),
        input: label.nextElementSibling.getBoundingClientRect().toJSON(),
      })),
    )
  assert.equal(rows.length, 3)
  for (const [index, row] of rows.entries()) {
    assert.ok(row.label.right < row.input.left)
    assert.equal(row.input.left, rows[0].input.left)
    if (index) assert.ok(rows[index - 1].input.bottom <= row.input.top)
  }
  const heading = await settings
    .getByRole('heading', { name: 'AI 모델', exact: true })
    .boundingBox()
  const modelCount = await settings.getByText('1개 설치됨', { exact: true }).boundingBox()
  assert.ok(heading && modelCount)
  assert.ok(modelCount.x > heading.x + heading.width && Math.abs(modelCount.y - heading.y) <= 4)

  await applySettings().click()
  await page.getByTestId('ai-settings').click()
  await page.getByText(`현재 적용 주소 ${originalAddress}`, { exact: true }).waitFor()
  assert.equal(await host().inputValue(), 'localhost')
  for (const invalidHost of [
    '256.0.0.1',
    'localhost/api',
    'http://localhost',
    'localhost:11434',
    '[::1]:11434',
  ]) {
    await host().fill(invalidHost)
    await page.getByText('올바른 IP 주소 또는 도메인을 입력해 주세요.').waitFor()
    assert.equal(await applySettings().isDisabled(), true)
  }
  await host().fill('127.0.0.1')
  await port().fill('11434')
  const portField = settings.locator('.v-number-input--stacked')
  const increase = portField.getByTestId('increment')
  const decrease = portField.getByTestId('decrement')
  const [portBox, up, down] = await Promise.all(
    [port(), increase, decrease].map((field) => field.boundingBox()),
  )
  assert.ok(portBox && up && down && up.y < down.y && up.x >= portBox.x + portBox.width)
  await increase.click()
  await page.waitForFunction(
    () => document.querySelector('.v-number-input input')?.value === '11435',
  )
  await decrease.click()
  await page.waitForFunction(
    () => document.querySelector('.v-number-input input')?.value === '11434',
  )
  await port().fill('12e3')
  assert.equal(await port().inputValue(), '11434')
  await port().pressSequentially('a.-+')
  assert.equal(await port().inputValue(), '11434')
  await port().fill('65536')
  assert.equal(await port().inputValue(), '11434')
  await page.getByText('포트는 1부터 65535까지 입력해 주세요.').waitFor()
  assert.equal(await applySettings().isDisabled(), true)
  const protocol = page.getByRole('combobox', { name: '프로토콜' })
  const protocolField = settings.locator('.v-select').filter({ has: protocol }).locator('.v-field')
  await protocolField.click()
  await page.getByRole('option', { name: 'HTTPS', exact: true }).click()
  await settings
    .locator('.v-select__selection-text')
    .filter({ hasText: /^HTTPS$/ })
    .waitFor()
  await protocol.press('ArrowDown')
  await page.getByRole('option', { name: 'HTTP', exact: true }).click()
  await settings
    .locator('.v-select__selection-text')
    .filter({ hasText: /^HTTP$/ })
    .waitFor()
  await port().fill(new URL(targetAddress).port)
  await targetModel().click()
  for (const label of ['대화', '이미지 분석', '도구 호출', '추론 모드', '최대 문맥 32,768 토큰']) {
    await targetModel().getByText(label, { exact: true }).waitFor()
  }
  await page
    .locator('[data-model="test-embed"]')
    .getByText('임베딩 전용', { exact: true })
    .waitFor()
  assert.equal(await originalModel().count(), 0)
  await page.getByRole('button', { name: '취소', exact: true }).click()
  assert.equal(await page.evaluate(() => localStorage.getItem('mgs-ai-model')), 'original-model')
  assert.equal(
    await page.evaluate(async () => (await window.desktop.ollamaSettings()).address),
    originalAddress,
  )

  // 같은 화면에 표시된 후보가 서버에서 사라졌을 때 저장된 주소 보존 검증
  await page.getByTestId('ai-settings').click()
  await port().fill(new URL(targetAddress).port)
  await targetModel().click()
  targetModels = []
  await applySettings().click()
  await page
    .getByText('선택한 모델이 이 서버에 없습니다. 설치 모델 목록을 다시 확인해 주세요.')
    .waitFor()
  assert.equal(
    await page.evaluate(async () => (await window.desktop.ollamaSettings()).address),
    originalAddress,
  )
  await assert.rejects(readFile(path.join(data, 'ollama.json'), 'utf8'), { code: 'ENOENT' })
  targetModels = [{ name: 'test-model' }]
  await page.getByRole('button', { name: '연결 확인' }).click()
  await targetModel().click()
  await applySettings().click()
  await page.getByTestId('ai-settings-dialog').waitFor({ state: 'hidden' })
  assert.equal(await page.evaluate(() => localStorage.getItem('mgs-ai-model')), 'test-model')
  console.log(
    'Ollama 미적용 주소 목록 조회, 취소, 변경된 모델 목록 검증 및 주소와 모델 동시 적용 통과',
  )
  const exited = new Promise((resolve) => {
    app.process().once('exit', resolve)
  })
  await app.evaluate(({ app }) => {
    setTimeout(() => app.exit(0), 100)
  })
  await exited

  // 앱 재실행 후 저장 주소로 연결되고 기존 환경 주소로 복귀할 수 있는지 확인
  app = await launch()
  await app.evaluate(({ dialog }, filePath) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath })
  }, exportPath)
  page = await app.firstWindow({ timeout: 20000 })
  page.setDefaultTimeout(20000)
  await page.getByTestId('map-project-dialog').getByText('사업장', { exact: true }).waitFor()
  await page.getByTestId('map-project-apply').click()
  await page.getByTestId('map-project-dialog').waitFor({ state: 'hidden' })
  await page.getByTestId('open-ai').click()
  await page.getByTestId('ai-settings').click()
  await targetModel().waitFor()
  assert.equal(await targetModel().getAttribute('aria-pressed'), 'true')
  targetModels = [{ name: 'available-model' }]
  await page.getByRole('button', { name: '연결 확인' }).click()
  await page.getByText('선택한 모델이 이 서버에 없습니다. 사용할 모델을 선택해 주세요.').waitFor()
  await page.locator('[data-model="available-model"]').waitFor()
  targetModels = [{ name: 'test-model' }]
  await page.getByRole('button', { name: '연결 확인' }).click()
  await targetModel().waitFor()
  await page.getByRole('button', { name: '환경 기본 주소' }).click()
  assert.equal(await port().inputValue(), new URL(originalAddress).port)
  assert.equal(
    JSON.parse(await readFile(path.join(data, 'ollama.json'), 'utf8')).address,
    targetAddress,
  )
  await originalModel().waitFor()
  await page.getByRole('button', { name: 'Blender', exact: true }).click()
  await page.getByRole('button', { name: '연동 테스트' }).click()
  await page.getByText('GLB 생성 및 검증을 완료했습니다.').waitFor({ timeout: 45000 })
  console.log('Electron Blender 연동 통과')
  await page.getByRole('button', { name: '취소', exact: true }).click()
  await page.getByRole('dialog').waitFor({ state: 'hidden' })
  // 파일 선택과 개별 삭제를 거친 여덟 시점이 한 요청에 유지되는지 검증
  const names = [
    '정면.png',
    '후면.png',
    '좌측.png',
    '우측.png',
    '상단.png',
    '하단.png',
    '사시도.png',
    '전면-측면.png',
  ]
  const photographs = await page.evaluate(
    (count) =>
      Array.from({ length: count }, (_, index) => {
        const canvas = document.createElement('canvas')
        canvas.width = 32
        canvas.height = 24
        const context = canvas.getContext('2d')
        context.fillStyle = `hsl(${index * 45}, 70%, 45%)`
        context.fillRect(0, 0, canvas.width, canvas.height)
        return canvas.toDataURL('image/png').split(',')[1]
      }),
    names.length,
  )
  const photos = names.map((name, index) => ({
    name,
    mimeType: 'image/png',
    buffer: Buffer.from(photographs[index], 'base64'),
  }))
  const input = page.getByTestId('drawing-file')
  assert.equal(await input.getAttribute('multiple'), '')
  await input.setInputFiles(photos)
  await page.getByText(names.at(-1), { exact: true }).waitFor()
  assert.equal(await page.getByTestId('drawing-attachment').count(), 8)
  await input.setInputFiles(photos[0])
  await page.getByText('사진은 최대 8장까지 첨부할 수 있습니다.').waitFor()
  assert.equal(await page.getByTestId('drawing-attachment').count(), 8)
  await page.getByRole('button', { name: '전면-측면.png 첨부 제거' }).click()
  assert.equal(await page.getByTestId('drawing-attachment').count(), 7)
  await input.setInputFiles(photos.at(-1))
  await page.getByText(names.at(-1), { exact: true }).waitFor()

  const composition = page.getByTestId('ai-prompt')
  await composition.fill('첨부한 다각도 사진의 작업대를 GLB로 만들어 줘.')
  await page.getByTestId('ai-send').click()
  const preview = page.getByRole('button', { name: '3D 미리보기', exact: true })
  await preview.waitFor({ timeout: 90000 })
  assert.equal(await page.getByTestId('sent-ai-image').count(), 8)
  assert.equal(await page.getByTestId('drawing-attachment').count(), 0)
  assert.equal(observations.length, 1)
  assert.ok(observations[0].content.includes(JSON.stringify(names)))
  assert.equal(observations[0].images.length, 4)
  assert.equal(new Set(observations[0].images).size, 4)
  assert.equal(plans.length, 1)
  assert.ok(plans[0].some(({ images }) => images?.length === 3))
  console.log('사진 8장 선택·한도·개별 제거·Ollama 다각도 관찰 통과')
  await page.getByRole('button', { name: '원본 이미지 비교' }).click()
  const comparison = page.getByRole('dialog')
  await comparison.getByRole('combobox', { name: '참조 사진' }).press('Space')
  await page.getByRole('option', { name: '사시도.png', exact: true }).click()
  await comparison.getByRole('button', { name: '무재질 보기', exact: true }).click()
  assert.equal(
    await comparison
      .getByRole('button', { name: '재질 보기', exact: true })
      .getAttribute('aria-pressed'),
    'true',
  )
  await comparison.getByRole('button', { name: '닫기', exact: true }).click()
  await comparison.waitFor({ state: 'hidden' })
  await preview.click()
  await page.getByTestId('glb-preview-canvas').waitFor({ timeout: 30000 })
  await page.getByRole('button', { name: '격자', exact: true }).click()
  await page.getByRole('button', { name: '좌표축', exact: true }).click()
  await page.getByRole('button', { name: '닫기', exact: true }).click()
  await page.getByTestId('glb-preview-canvas').waitFor({ state: 'detached' })
  await page.getByRole('button', { name: 'GLB 파일 저장', exact: true }).click()
  await page.waitForTimeout(750)
  assert.equal((await readFile(exportPath)).toString('ascii', 0, 4), 'glTF')
  assert.equal(
    await page.getByRole('checkbox', { name: '시각 품질 경고를 확인하고 사용' }).count(),
    0,
  )
  await page.getByRole('button', { name: '등록 후 맵 중앙에 배치' }).click()
  await page.getByTestId('glb-import-dialog').waitFor()
  await page.getByTestId('glb-register').click({ timeout: 30000 })
  await page.getByTestId('glb-import-dialog').waitFor({ state: 'hidden' })
  await page.getByTestId('direct-transform').waitFor()
  assert.equal(await page.getByTestId('ai-error').count(), 0)
  await page
    .getByRole('tablist', { name: '3D 작업 메뉴' })
    .getByRole('tab', { name: 'File', exact: true })
    .click()
  await page.getByTestId('scene-save').click()
  await page.getByText('설계를 저장했습니다.', { exact: false }).first().waitFor()
  const sceneDirectory = path.join(project, '3D')
  const scene = JSON.parse(await readFile(path.join(sceneDirectory, 'project.map3d.json'), 'utf8'))
  assert.equal(scene.instances.length, 1)
  const asset = scene.assets.find(({ id }) => id === scene.instances[0].assetId)
  const projectAsset = await readFile(path.join(sceneDirectory, asset.glb.uri))
  assert.deepEqual(projectAsset, await readFile(exportPath))
  console.log('Electron 설정·GLB 생성·3D 미리보기·파일 저장·등록 승인·맵 배치·현장 폴더 저장 통과')
  await page.getByRole('button', { name: '다시 생성', exact: true }).click()
  assert.equal(await page.getByRole('dialog').count(), 0)
  await preview.nth(1).waitFor({ timeout: 90000 })
  const rebuilt = plans.find((messages) =>
    messages.some(({ content }) => content.includes('Prior validation')),
  )
  assert.ok(rebuilt?.some(({ images }) => images?.length === 3))
  assert.ok(
    !revisions.some((messages) =>
      messages.some(({ content }) => content.includes('Prior validation')),
    ),
  )
  assert.equal(await readFile(path.join(data, 'image3d.json'), 'utf8'), obsoleteSettings)
  console.log('기존 옵션 설정 무시 및 별도 팝업 없는 재생성 통과')
  failRegeneration = true
  await page.getByRole('button', { name: '다시 생성', exact: true }).last().click()
  await page
    .getByText(/새 결과가 생성되지 않아 기존 모델을 보존했습니다/)
    .waitFor({ timeout: 90000 })
  assert.equal(await preview.count(), 2)
  console.log('재생성 실패 후 이전 결과 보존 및 생성 완료 중복 표시 방지 통과')
} catch (cause) {
  console.error(cause)
  throw cause
} finally {
  await app?.close()
  await Promise.all(
    [server, originalServer].map(
      (entry) =>
        new Promise((resolve) => {
          entry.close(resolve)
        }),
    ),
  )
  await rm(data, { recursive: true, force: true, maxRetries: 3 })
}
