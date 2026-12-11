/**
 * 파일명: test-project-selection.mjs
 * 설명: 격리된 공용 경로에서 Electron 프로젝트 선택과 생성 및 재실행 검증
 * 작성자: 이희원
 * 작성일자: 2026-12-11
 */
import assert from 'node:assert/strict'
import { access, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import playwright from './playwright.cjs'
import loader from './load-source.cjs'

// 실제 공용 프로젝트와 사용자 설정이 변경되지 않도록 전용 임시 경로 사용
const root = path.resolve(import.meta.dirname, '..')
const temporary = await mkdtemp(path.join(tmpdir(), 'ts-mgs-selection-'))
const data = path.join(temporary, 'profile')
const settings = path.join(data, 'map-project.json')
const base = path.join(temporary, '!BEM_SOFT')
const env = { ...process.env, PUBLIC: temporary }
delete env.ELECTRON_RUN_AS_NODE
delete env.TS_MGS_DEV_URL
let app

/** 실제 데스크톱 앱 실행 후 테스트 전용 경로와 선택 창 확인 */
const launch = async () => {
  app = await playwright._electron.launch({
    executablePath: path.join(root, 'node_modules/electron/dist/electron.exe'),
    args: [root, '--user-data-dir=' + data],
    env,
  })
  const page = await app.firstWindow()
  page.setDefaultTimeout(12000)
  await page.getByTestId('map-project-dialog').waitFor()
  const list = await page.evaluate(() => window.desktop.listMapProjects())
  assert.equal(list.root, base)
  return page
}

/** 테스트 전용 앱 종료를 기다린 후 임시 디렉터리 정리 허용 */
const closeApp = async () => {
  const exited = new Promise((resolve) => app.process().once('exit', resolve))
  await app.evaluate(({ app }) => {
    setTimeout(() => app.exit(0), 100)
  })
  await exited
  app = undefined
}

try {
  const initial = path.join(base, '현장 A', 'RCS', '라인 1', 'MAP')
  const defaults = path.join(base, '!Default_PJT', '!Default_RCS', 'SETTING')
  await Promise.all(
    [initial, defaults, data, path.join(base, '현장 A', 'GS', 'AGV A', 'SITE', 'SITE A')].map(
      (dir) => mkdir(dir, { recursive: true }),
    ),
  )
  await writeFile(settings, JSON.stringify({ folder: initial }))
  await writeFile(path.join(defaults, 'SYSTEM.INI'), 'default')
  const { emptyDocument } = loader.loadSource('src/entities/map/model/map.ts')
  const { serializeLegacy } = loader.loadSource('src/entities/map/model/legacyWriter.ts')
  const content = serializeLegacy(emptyDocument(), null).content
  await writeFile(path.join(initial, '20261101_010101.jmapx'), content)
  await writeFile(path.join(initial, '20261102_010101.jmapx'), content)

  let page = await launch()
  const dialog = page.getByTestId('map-project-dialog')
  await dialog.getByText('현장 A', { exact: true }).waitFor()
  await dialog.getByText('라인 1', { exact: true }).waitFor()
  await dialog.getByText('AGV A', { exact: true }).waitFor()
  await dialog.getByText('SITE A', { exact: true }).waitFor()
  await dialog.getByRole('button', { name: '팝업 닫기' }).click()
  await dialog.waitFor({ state: 'hidden' })
  await page.locator('[data-command="BT_select_project"]').click()
  await page.getByTestId('map-project-apply').click()
  await dialog.waitFor({ state: 'hidden' })
  for (const text of ['현장 A', 'AGV A', '라인 1', '20261102_010101.jmapx'])
    await page.locator('.summary-info-text').filter({ hasText: text }).first().waitFor()
  const restored = await page.evaluate(() => window.desktop.restoreMapProject())
  assert.equal(restored.name, '20261102_010101.jmapx')

  /** 원본의 New 및 Copy 대화상자로 이름을 입력하고 생성 항목 자동 선택 확인 */
  const create = async (key, name, copy = false) => {
    await page.getByTestId((copy ? 'copy-' : 'new-') + key).click()
    const popup = page.getByTestId('map-folder-dialog')
    await popup.getByRole('textbox').fill(name)
    if (copy) page.once('dialog', (confirmation) => confirmation.accept())
    await page.getByTestId('map-folder-create').click()
    await popup.waitFor({ state: 'hidden' })
    await dialog.getByText(name, { exact: true }).waitFor()
  }
  await page.locator('[data-command="BT_select_project"]').click()
  await create('project', '신규 현장')
  await create('agv', '신규 AGV')
  await create('site', '신규 SITE')
  await create('rcs', '라인 B')
  const site = path.join(base, '신규 현장', 'RCS', '라인 B')
  const gs = path.join(base, '신규 현장', 'GS', '신규 AGV')
  for (const child of [
    'DATA/SETTING',
    'SITE/신규 SITE/DATA/CORRECT_RELATIVE',
    'SITE/신규 SITE/DATA/CORRECT_ABSOLUTE',
  ])
    await access(path.join(gs, child))
  for (const child of ['CMD', 'DATA/TRAFFIC', 'MAP', 'SETTING'])
    await access(path.join(site, child))
  const ini = path.join(site, 'SETTING', 'SYSTEM.INI')
  assert.equal(await readFile(ini, 'utf8'), 'default')
  await writeFile(ini, 'custom')
  await create('agv', '복사 AGV', true)
  await create('rcs', '복사 ACS', true)
  await create('project', '복사 현장', true)
  // 프로젝트 변경에 따른 마지막 항목 자동 선택 이후 사용자가 지정한 AGV 복원 검증
  await dialog.getByText('신규 AGV', { exact: true }).click()
  await page.getByRole('option', { name: '복사 AGV', exact: true }).click()
  await dialog.getByText('복사 AGV', { exact: true }).waitFor()
  await access(
    path.join(base, '복사 현장', 'GS', '복사 AGV', 'SITE', '신규 SITE', 'DATA', 'CORRECT_RELATIVE'),
  )
  assert.equal(
    await readFile(
      path.join(base, '복사 현장', 'RCS', '복사 ACS', 'SETTING', 'SYSTEM.INI'),
      'utf8',
    ),
    'custom',
  )
  assert.equal(JSON.parse(await readFile(settings, 'utf8')).folder, initial)
  await page.getByTestId('map-project-apply').click()
  await dialog.waitFor({ state: 'hidden' })
  const saved = JSON.parse(await readFile(settings, 'utf8'))
  assert.equal(saved.agv, '복사 AGV')
  assert.equal(saved.site, '신규 SITE')
  assert.equal(path.basename(path.dirname(path.dirname(path.dirname(saved.folder)))), '복사 현장')
  await closeApp()

  // 다시 실행 시 명시적으로 선택하기 전 지도 자동 열기 방지
  page = await launch()
  const reopened = page.getByTestId('map-project-dialog')
  for (const name of [
    '복사 현장',
    saved.agv,
    saved.site,
    path.basename(path.dirname(saved.folder)),
  ])
    await reopened.getByText(name, { exact: true }).waitFor()
  await page.getByTestId('map-project-apply').click()
  await reopened.waitFor({ state: 'hidden' })
  assert.equal(await readFile(ini, 'utf8'), 'custom')
  await assert.rejects(
    page.evaluate(() => window.desktop.createMapFolder({ kind: 'project', name: '현장 A' })),
    /이미 있습니다/,
  )
  for (const project of ['..', 'A/B', 'CON', '!LOG', 'C:\\temp']) {
    await assert.rejects(
      page.evaluate(
        (project) => window.desktop.createMapFolder({ kind: 'project', name: project }),
        project,
      ),
      /폴더 이름/,
    )
  }
  console.log(
    'Project selection, restart, cancellation, latest map, creation, template preservation and path validation OK',
  )
} finally {
  if (app) await closeApp()
  if (
    path.dirname(temporary) === path.resolve(tmpdir()) &&
    path.basename(temporary).startsWith('ts-mgs-selection-')
  )
    await rm(temporary, { recursive: true, force: true, maxRetries: 3 })
}
