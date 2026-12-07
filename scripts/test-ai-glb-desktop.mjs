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
const project = path.join(data, '현장', 'MAP')
const originalServer = createServer((_request, response) => {
  response.setHeader('content-type', 'application/json')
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
const server = createServer(async (request, response) => {
  const chunks = []
  for await (const chunk of request) chunks.push(chunk)
  const body = chunks.length ? JSON.parse(Buffer.concat(chunks)) : {}
  const output =
    request.url === '/api/tags'
      ? { models: [{ name: 'test-model' }] }
      : request.url === '/api/show'
        ? { capabilities: ['completion'] }
        : {
            done: true,
            message: {
              content: JSON.stringify(
                body.format.properties.action
                  ? { action: 'create', request: '산업용 작업대 생성' }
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
  await writeFile(path.join(data, 'map-project.json'), JSON.stringify({ folder: project }))
  await Promise.all(
    [server, originalServer].map(
      (entry) => new Promise((resolve) => entry.listen(0, '127.0.0.1', resolve)),
    ),
  )
  const originalAddress = `http://127.0.0.1:${originalServer.address().port}`
  const targetAddress = `http://127.0.0.1:${server.address().port}`
  const env = { ...process.env, TS_MGS_AI_URL: originalAddress }
  delete env.ELECTRON_RUN_AS_NODE
  const useSource = process.argv.includes('--source')
  const executablePath = useSource
    ? path.join(root, 'node_modules/electron/dist/electron.exe')
    : process.env.TS_MGS_PACKAGED_EXE ||
      path.join(root, 'artifacts/electron/win-unpacked/TS_MGS.exe')
  const args = useSource ? [root, `--user-data-dir=${data}`] : [`--user-data-dir=${data}`]
  const launch = () => _electron.launch({ executablePath, args, env })
  app = await launch()
  let page = await app.firstWindow({ timeout: 20000 })
  await page.getByTestId('open-ai').click()
  await page.getByTestId('ai-settings').click()
  const address = page.getByRole('textbox', { name: '서버 주소' })
  await page.waitForFunction(
    (value) =>
      document.querySelector('input[placeholder="http://192.168.1.50:11434"]')?.value === value,
    originalAddress,
  )
  await address.fill('file:///example')
  await page.getByRole('button', { name: '연결 확인' }).click()
  await page
    .getByText('Ollama 서버 주소를 http:// 또는 https://로 시작하는 호스트 주소로 입력하세요.')
    .waitFor()
  await address.fill(targetAddress)
  await page.getByRole('button', { name: '연결 확인' }).click()
  await page.getByText('연결 확인 완료 · 설치 모델 1개').waitFor()
  await page.getByTestId('ai-settings-apply').click()
  await page.getByText('서버 주소 적용 완료 · 설치 모델 1개').waitFor()
  assert.equal((await page.getByTestId('ai-selected-model').textContent()).trim(), 'test-model')
  console.log('Ollama 서버 주소와 모델 목록 전환 통과')
  const exited = new Promise((resolve) => app.process().once('exit', resolve))
  await app.evaluate(({ app }) => {
    setTimeout(() => app.exit(0), 100)
  })
  await exited

  // 앱 재실행 후 저장 주소로 연결되고 기존 환경 주소로 복귀할 수 있는지 확인
  app = await launch()
  await app.evaluate(({ dialog }, filePath) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath })
    dialog.showMessageBoxSync = () => 1
  }, exportPath)
  page = await app.firstWindow({ timeout: 20000 })
  page.setDefaultTimeout(20000)
  await page.getByTestId('open-ai').click()
  await page.getByTestId('ai-settings').click()
  const restoredAddress = page.getByRole('textbox', { name: '서버 주소' })
  await page.getByRole('button', { name: '환경 기본 주소' }).click()
  assert.equal(await restoredAddress.inputValue(), originalAddress)
  assert.equal(
    JSON.parse(await readFile(path.join(data, 'ollama.json'), 'utf8')).address,
    targetAddress,
  )
  await page.getByRole('button', { name: 'Blender', exact: true }).click()
  await page.getByRole('button', { name: '연동 테스트' }).click()
  await page.getByText('GLB 생성 및 검증을 완료했습니다.').waitFor({ timeout: 45000 })
  console.log('Electron Blender 연동 통과')
  await page.getByRole('button', { name: '취소', exact: true }).click()
  await page.getByRole('dialog').waitFor({ state: 'hidden' })
  const composition = page.getByTestId('ai-prompt')
  await composition.fill('Create a standalone workbench GLB.')
  await page.getByTestId('ai-send').click()
  const preview = page.getByRole('button', { name: '3D 미리보기', exact: true })
  await preview.waitFor({ timeout: 90000 })
  await preview.click()
  await page.getByTestId('glb-preview-canvas').waitFor({ timeout: 30000 })
  await page.getByRole('button', { name: '격자', exact: true }).click()
  await page.getByRole('button', { name: '좌표축', exact: true }).click()
  await page.getByRole('button', { name: '닫기', exact: true }).click()
  await page.getByTestId('glb-preview-canvas').waitFor({ state: 'detached' })
  await page.getByRole('button', { name: 'GLB 파일 저장', exact: true }).click()
  await page.waitForTimeout(750)
  assert.equal((await readFile(exportPath)).toString('ascii', 0, 4), 'glTF')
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
  await page.getByText('현재 프로젝트에 저장했습니다.', { exact: false }).first().waitFor()
  const sceneDirectory = path.join(project, '3D')
  const scene = JSON.parse(await readFile(path.join(sceneDirectory, 'project.map3d.json'), 'utf8'))
  assert.equal(scene.instances.length, 1)
  const asset = scene.assets.find(({ id }) => id === scene.instances[0].assetId)
  const projectAsset = await readFile(path.join(sceneDirectory, asset.glb.uri))
  assert.deepEqual(projectAsset, await readFile(exportPath))
  console.log('Electron 설정·GLB 생성·3D 미리보기·파일 저장·등록 승인·맵 배치·현장 폴더 저장 통과')
} catch (cause) {
  console.error(cause)
  throw cause
} finally {
  await app?.close()
  await Promise.all(
    [server, originalServer].map((entry) => new Promise((resolve) => entry.close(resolve))),
  )
  await rm(data, { recursive: true, force: true, maxRetries: 3 })
}
