/**
 * 파일명: test-project-selection.mjs
 * 설명: 격리된 공용 경로에서 Electron 프로젝트 선택과 생성 및 재실행 검증
 * 작성자: 이희원
 * 작성일자: 2026-12-11
 */
import assert from 'node:assert/strict'
import { access, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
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
  // 배포본과 개발본에 동일한 프로젝트 선택 및 저장 시나리오 적용
  const packaged = process.env.TS_MGS_TEST_EXECUTABLE
  app = await playwright._electron.launch({
    executablePath: packaged ?? path.join(root, 'node_modules/electron/dist/electron.exe'),
    args: [...(packaged ? [] : [root]), '--user-data-dir=' + data],
    env,
  })
  const page = await app.firstWindow()
  page.setDefaultTimeout(12000)
  await page.getByTestId('map-project-dialog').waitFor()
  await page.getByTestId('startup').waitFor({ state: 'detached' })
  assert.ok(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isVisible()))
  const list = await page.evaluate(() => window.desktop.listMapProjects())
  assert.equal(list.root, base)
  return page
}

/** 테스트 전용 앱 종료를 기다린 후 임시 디렉터리 정리 허용 */
const closeApp = async () => {
  const exited = new Promise((resolve) => {
    app.process().once('exit', resolve)
  })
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
  const map = emptyDocument()
  map.nodes = [1, 2, 3].map((id) => ({ id, uid: id + 100, x: 1000 * id, y: 0, name: 'N' + id }))
  map.edges = [1, 2].map((from) => ({ from, to: from + 1, direction: 1, id: 'E' + from }))
  const content = serializeLegacy(map, null).content
  await writeFile(path.join(initial, '20261101_010101.jmapx'), content)
  await writeFile(path.join(initial, '20261102_010101.jmapx'), content)

  let page = await launch()
  const dialog = page.getByTestId('map-project-dialog')
  await dialog.getByText('현장 A', { exact: true }).waitFor()
  await dialog.getByText('라인 1', { exact: true }).waitFor()
  await dialog.getByText('AGV A', { exact: true }).waitFor()
  await dialog.getByText('SITE A', { exact: true }).waitFor()

  // 복사 기능의 유무와 관계없이 입력 열과 도구 정렬 검증
  await dialog.getByRole('button', { name: '팝업 닫기' }).click({ trial: true })
  const fields = await dialog.locator('.app-form-field .v-field').evaluateAll((controls) =>
    controls.map((field) => {
      const { left, right, height, top } = field.getBoundingClientRect()
      const buttons = [...field.closest('.app-form-field').querySelectorAll('button')]
      return {
        left,
        right,
        height,
        tools: buttons.map((button) => {
          const rect = button.getBoundingClientRect()
          return [
            rect.left - right,
            rect.top - top,
            rect.width,
            rect.height,
            !!button.getAttribute('aria-label'),
          ]
        }),
      }
    }),
  )
  assert.equal(fields.length, 4)
  for (const [index, field] of fields.entries()) {
    assert.equal(field.left, fields[0].left)
    assert.equal(field.right, fields[0].right)
    assert.equal(field.height, 36)
    const tools = [
      [8, 2, 32, 32, true],
      [48, 2, 32, 32, true],
    ]
    assert.deepEqual(field.tools, index === 2 ? tools.slice(0, 1) : tools)
  }
  assert.equal(await dialog.getByTestId('copy-site').count(), 0)
  await dialog
    .locator('.v-card-actions')
    .getByRole('button', { name: '열기', exact: true })
    .waitFor()

  await dialog.getByRole('button', { name: '팝업 닫기' }).click()
  await dialog.waitFor({ state: 'hidden' })
  // 시작 창 취소 후 저장은 프로젝트 선택으로 돌아가며 저장 전 취소하면 파일 유지
  await page.keyboard.press('Control+s')
  await dialog.getByRole('button', { name: '저장 위치 선택', exact: true }).click()
  const wizard = page.getByTestId('map-save-dialog')
  await wizard.getByRole('button', { name: '팝업 닫기' }).click()
  await wizard.waitFor({ state: 'hidden' })
  assert.equal((await readdir(initial)).length, 2)
  assert.equal(JSON.parse(await readFile(settings, 'utf8')).folder, initial)
  await page.getByTestId('app-menu').click()
  await page.locator('[data-command="BT_select_project"]').click()
  await page.getByTestId('map-project-apply').click()
  await dialog.waitFor({ state: 'hidden' })
  await page.getByRole('button', { name: '프로젝트 정보', exact: true }).click()
  for (const text of ['현장 A', 'AGV A', '라인 1', '20261102_010101.jmapx'])
    await page.locator('.summary-info-text').filter({ hasText: text }).first().waitFor()
  const restored = await page.evaluate(() => window.desktop.restoreMapProject())
  assert.equal(restored.name, '20261102_010101.jmapx')

  // 실제 Preload 경유 프로젝트 자료 저장 경로와 동일 자료 변경 충돌 및 임의 경로 거부 검증
  const traffic = '0\t\n\r\n'
  for (const [kind, target] of [
    ['vla', path.join(initial, '../DATA/20261102_010101.vla')],
    ['ods', path.join(base, '현장 A/GS/AGV A/DATA/ods_field_area.bem')],
  ]) {
    const record = { token: restored.token, name: restored.name, kind, body: traffic }
    /** 현재 문서의 허용 형식만 쓰도록 제한한 데스크톱 경로 호출 */
    const write = ({ token, name, kind, body }) =>
      window.desktop.writeMapData(token, name, kind, body, null)
    const version = await page.evaluate(write, record)
    assert.equal(await readFile(target, 'utf8'), traffic)
    assert.deepEqual(
      await page.evaluate(
        ({ token, name, kind }) => window.desktop.readMapData(token, name, kind),
        record,
      ),
      { content: traffic, version },
    )
    await assert.rejects(page.evaluate(write, record), /파일이 변경/)
    await assert.rejects(page.evaluate(write, { ...record, name: '../outside.jmapx' }))
    await assert.rejects(page.evaluate(write, { ...record, token: 'invalid' }))
  }
  console.log('RCS and AGV project IPC, stale writes and path checks OK')

  /** 원본의 New 및 Copy 대화상자로 이름을 입력하고 생성 항목 자동 선택 확인 */
  const create = async (key, name, copy = false) => {
    await page.getByTestId((copy ? 'copy-' : 'new-') + key).click()
    const popup = page.getByTestId('map-folder-dialog')
    await popup.getByRole('textbox').fill(name)
    await page.getByTestId('map-folder-create').click()
    if (copy) await page.getByTestId('feedback-apply').click()
    await popup.waitFor({ state: 'hidden' })
    await dialog.getByText(name, { exact: true }).waitFor()
  }
  await page.getByTestId('app-menu').click()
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
  // 다른 현장 저장 시 대상의 기존 지도를 불러오지 않고 편집 문서 유지
  await page.keyboard.press('Control+Shift+s')
  await reopened.getByText('복사 현장', { exact: true }).click()
  await page.getByRole('option', { name: '현장 A', exact: true }).click()
  await reopened.getByText('라인 1', { exact: true }).waitFor()
  await page.getByTestId('map-project-apply').click()
  const saveDialog = page.getByTestId('map-save-dialog')
  await saveDialog.getByText('Order Shift', { exact: true }).click()
  await saveDialog.getByRole('button', { name: '저장', exact: true }).click()
  await saveDialog.waitFor({ state: 'hidden' })
  const remembered = JSON.parse(await readFile(settings, 'utf8'))
  assert.equal(remembered.folder, initial)
  assert.equal(remembered.agv, 'AGV A')
  assert.equal(remembered.site, 'SITE A')
  const next = (await readdir(initial)).find((file) => !file.startsWith('202611'))
  assert.ok(next)
  assert.equal(
    await readFile(path.join(initial, next), 'utf8'),
    serializeLegacy(emptyDocument(), null).content,
  )
  const dir = path.dirname(initial)
  const version = path.parse(next).name
  const archive = path.join(dir, '!COMPRESSED', version + '.zip')
  const items = execFileSync('tar.exe', ['-tf', archive], { encoding: 'utf8' })
    .trim()
    .split(/\r?\n/)
  assert.deepEqual(
    items.sort(),
    [
      'MAP/' + next,
      'SETTING/TEMP.INI',
      'DATA/scmd_group.dat',
      'DATA/' + version + '.fmd',
      'DATA/' + version + '.blk',
      'DATA/TRAFFIC/' + version + '.pof',
      ...['bay', 'bay_group', 'bay_offset', 'zone', 'limit_ports', 'port_group', 'path_around'].map(
        (suffix) => 'DATA/' + version + '_' + suffix + '.bem',
      ),
    ].sort(),
  )
  assert.match(await readFile(path.join(dir, 'SETTING', 'SYSTEM.INI'), 'utf8'), /use_order_shift=1/)
  assert.equal((await readdir(saved.folder)).length, 0)
  const info = page.getByRole('button', { name: '프로젝트 정보', exact: true })
  if ((await info.getAttribute('aria-pressed')) !== 'true') await info.click()
  await page.locator('.summary-info-text').filter({ hasText: next }).first().waitFor()
  const before = await readdir(dir, { recursive: true })
  await page.getByTestId('app-menu').click()
  await page.locator('[data-command="BT_save_jmapx"]').click()
  await page
    .locator('.summary-info-text')
    .filter({ hasText: next })
    .first()
    .waitFor({ state: 'hidden' })
  const after = await readdir(dir, { recursive: true })
  const added = after.filter((file) => !before.includes(file))
  assert.equal(added.length, 1)
  assert.equal(path.dirname(added[0]), 'MAP')
  assert.equal(path.extname(added[0]), '.jmapx')
  assert.equal(await readFile(path.join(initial, '20261102_010101.jmapx'), 'utf8'), content)
  console.log(
    'Project selection on save, cancellation, Save As, archive, operation settings and map-only OK',
  )
  // 전용 임시 프로젝트에 연속 양방향 노드를 저장하고 구간과 선점 방향 확인
  const token = (await page.evaluate(() => window.desktop.restoreMapProject())).token
  /** 저장 후 파일 상태 검증 */
  const save = (options) =>
    page.evaluate(
      ({ content, options }) => window.desktop.saveMap(content, 'Untitled.jmapx', options),
      { content, options },
    )
  const result = await save({ token })
  const key = path.parse(result.name).name
  const dataFolder = path.join(dir, 'DATA')
  const fmd = await readFile(path.join(dataFolder, key + '.fmd'), 'utf8')
  assert.match(fmd, /^3\t\r\n1\t3\t2\t2000\t1\t2\t/)
  const blk = await readFile(path.join(dataFolder, key + '.blk'), 'utf8')
  assert.match(blk, /\t3\t101\t102\t103\t\r\n$/)
  const pof = await readFile(path.join(dataFolder, 'TRAFFIC', key + '.pof'), 'utf8')
  assert.equal(pof, '1\t\n0\t4\t102\t101\t101\t102\t103\t102\t102\t103\t\n\r\n')
  const parts = { fmd: true, blk: false, pof: false, commands: false, portGroups: false }
  const partial = await save({ token, parts })
  const partialKey = path.parse(partial.name).name
  const entries = execFileSync(
    'tar.exe',
    ['-tf', path.join(dir, '!COMPRESSED', partialKey + '.zip')],
    { encoding: 'utf8' },
  )
  assert.deepEqual(entries.trim().split(/\r?\n/).sort(), [
    'DATA/' + partialKey + '.fmd',
    'MAP/' + partial.name,
    'SETTING/TEMP.INI',
  ])
  const unchanged = await readdir(dir, { recursive: true })
  await assert.rejects(save({ token: 'invalid' }), /저장 대상/)
  await assert.rejects(save({ token, operation: { use_order_shift: 'bad' } }), /ACS/)
  assert.deepEqual(await readdir(dir, { recursive: true }), unchanged)
  console.log('Feature Map, Blocking, Preoccupation, partial backup and invalid requests OK')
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
