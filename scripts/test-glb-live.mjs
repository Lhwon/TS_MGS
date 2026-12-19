/**
 * 파일명: test-glb-live.mjs
 * 설명: 실제 Ollama와 Blender를 사용하는 Electron 사용자 흐름 검증
 * 작성자: 이희원
 * 작성일자: 2026-12-07
 */
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'

const require = createRequire(import.meta.url)
const { _electron } = require('./playwright.cjs')
const root = path.resolve(import.meta.dirname, '..')
const options = process.argv.slice(2)
const files = options.filter((arg) => !arg.startsWith('--')).map((file) => path.resolve(file))
assert.ok(files.length <= 8, 'Pass up to eight image files with meaningful view names.')
const data = await mkdtemp(path.join(tmpdir(), 'ts-mgs-glb-live-ui-'))
const project = path.join(data, 'GLB 생성 테스트', 'MAP')
const output = path.resolve(
  process.env.TS_MGS_TEST_GLB_OUTPUT ?? path.join(root, 'artifacts/universal-glb/electron.glb'),
)
const executablePath =
  process.env.TS_MGS_TEST_ELECTRON_EXE ??
  (options.includes('--packaged')
    ? path.join(root, 'artifacts/electron/win-unpacked/TS_MGS.exe')
    : path.join(root, 'node_modules/electron/dist/electron.exe'))
const env = { ...process.env, TS_MGS_AI_URL: process.env.TS_MGS_AI_URL ?? 'http://127.0.0.1:11434' }
delete env.ELECTRON_RUN_AS_NODE
let app
let failure
try {
  await mkdir(project, { recursive: true })
  await mkdir(path.dirname(output), { recursive: true })
  try {
    await readFile(output)
    throw Error('Choose a new TS_MGS_TEST_GLB_OUTPUT path.')
  } catch (cause) {
    if (cause.code !== 'ENOENT') throw cause
  }
  await writeFile(path.join(data, 'map-project.json'), JSON.stringify({ folder: project }))
  app = await _electron.launch({
    executablePath,
    env,
    args: [...(options.includes('--packaged') ? [] : [root]), '--user-data-dir=' + data],
  })
  // 실서버 검증 실패 시 파일 경로나 모델 응답 원문 없이 진단만 출력
  app.process().stderr?.on('data', (chunk) => {
    const message = String(chunk)
    const diagnostic = message.match(/GLB (?:명세|부품 계획) 복구 실패:[\s\S]*?\n\}/)
    if (diagnostic) console.error(diagnostic[0])
  })
  await app.evaluate(({ dialog }, file) => {
    // 실제 요청의 본문이나 파일을 남기지 않고 통신 횟수만 계측
    const send = globalThis.fetch
    globalThis.inference = { start: Date.now(), calls: 0, failed: 0 }
    globalThis.fetch = async (...args) => {
      const chat = String(args[0]).endsWith('/api/chat')
      if (chat) globalThis.inference.calls++
      const result = await send(...args)
      if (chat && !result.ok) globalThis.inference.failed++
      return result
    }
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: file })
  }, output)
  const page = await app.firstWindow({ timeout: 25000 })
  page.setDefaultTimeout(25000)
  await page.getByTestId('map-project-recent').click()
  await page.getByTestId('map-project-dialog').waitFor({ state: 'hidden' })
  await page.getByTestId('open-ai').click()
  const model = process.env.TS_MGS_TEST_LLM
  await page.getByTestId('ai-settings').click()
  const settings = page.getByTestId('ai-settings-dialog')
  if (model) {
    await settings.getByRole('textbox', { name: '모델 검색' }).fill(model)
    await settings.getByText(model, { exact: true }).click()
    await settings.getByTestId('ai-settings-apply').click()
    assert.equal(await page.evaluate(() => localStorage.getItem('mgs-ai-model')), model)
    console.log('추론 모델', model)
  } else {
    const selected = settings.locator('[data-model][aria-pressed="true"]')
    console.log('추론 모델', await selected.getAttribute('data-model'))
    await settings.getByRole('button', { name: '취소', exact: true }).click()
  }
  await settings.waitFor({ state: 'hidden' })
  if (files.length) {
    await page.getByTestId('drawing-file').setInputFiles(files)
    await page.getByTestId('drawing-attachment').last().waitFor()
    assert.equal(await page.getByTestId('drawing-attachment').count(), files.length)
  }
  await page
    .getByTestId('ai-prompt')
    .fill(
      process.env.TS_MGS_TEST_PROMPT ??
        (files.length
          ? '첨부 사진의 물체를 GLB로 만들어 줘.'
          : '가로 1200mm, 깊이 700mm, 높이 750mm인 목재 책상을 GLB로 만들어 줘.'),
    )
  await page.getByTestId('ai-send').click()
  const preview = page.getByRole('button', { name: '3D 미리보기', exact: true })
  const interrupted = page.getByTestId('ai-error')
  await Promise.race([
    preview.waitFor({ timeout: 420000 }),
    interrupted.waitFor({ timeout: 420000 }).then(async () => {
      throw Error(await interrupted.innerText())
    }),
  ])
  if (files.length) {
    await page.getByRole('button', { name: '원본 이미지 비교' }).click()
    const comparison = page.getByRole('dialog')
    await comparison.getByText('원본과 GLB 비교', { exact: true }).waitFor()
    if (options.includes('--check-comparison')) {
      await comparison.getByText(/윤곽 겹침/).waitFor()
      await comparison.getByText(/가로세로 비율 차이/).waitFor()
      await comparison.getByText(/내부 경계 분포 차이/).waitFor()
    }
    await comparison.screenshot({
      path: output.replace(/\.glb$/i, '') + '-comparison.png',
      animations: 'disabled',
    })
    await page.getByRole('button', { name: '닫기', exact: true }).click()
  }
  await preview.click()
  await page.getByTestId('glb-preview-canvas').waitFor({ timeout: 45000 })
  await page
    .getByRole('dialog')
    .screenshot({ path: output.replace(/\.glb$/i, '') + '-preview.png', animations: 'disabled' })
  await page.getByRole('button', { name: '닫기', exact: true }).click()
  await page.getByRole('button', { name: 'GLB 파일 저장', exact: true }).click()
  let bytes
  for (let attempt = 0; attempt < 20; attempt++) {
    bytes = await readFile(output).catch(() => undefined)
    if (bytes?.length) break
    await new Promise((resolve) => {
      setTimeout(resolve, 250)
    })
  }
  assert.equal(bytes?.toString('ascii', 0, 4), 'glTF')
  const approval = page.getByRole('checkbox', { name: '시각 품질 경고를 확인하고 사용' })
  const place = page.getByRole('button', { name: '등록 후 맵 중앙에 배치' })
  if (await approval.isVisible()) {
    assert.equal(await place.isDisabled(), true)
    await approval.check()
  }
  // 모델 생성 뒤 후속 추론 중에는 문서 변경 버튼이 잠기므로 실제 활성화까지 대기
  await place.click({ timeout: 180000 })
  await page.getByTestId('glb-import-dialog').waitFor()
  await page.getByTestId('glb-register').click()
  await page.getByTestId('direct-transform').waitFor()
  console.log('Ollama·Blender 자동 생성, Three.js 미리보기, GLB 저장 및 맵 배치 통과')
} catch (cause) {
  failure = cause
  throw cause
} finally {
  if (app)
    console.log(
      '실제 통신',
      await app
        .evaluate(() => ({
          ...globalThis.inference,
          elapsed: Date.now() - globalThis.inference.start,
        }))
        .catch(() => undefined),
    )
  if (app)
    await app
      .evaluate(({ app }) => {
        setTimeout(() => app.exit(0), 50)
      })
      .catch(() => {})
  await rm(data, { recursive: true, force: true, maxRetries: 10, retryDelay: 250 }).catch(
    (cause) => {
      if (!failure) throw cause
      console.warn('테스트 임시 프로필 정리 실패', cause.code)
    },
  )
}
