/**
 * 파일명: check-feedback.mjs
 * 설명: 실제 데스크톱과 웹의 미저장 보호 및 공통 메시지 회귀 검증
 * 작성자: 이희원
 * 작성일자: 2026-12-12
 */
import assert from 'node:assert/strict'
import { clickMapFile } from './ribbon.mjs'
import { execFileSync } from 'node:child_process'
import { mkdtemp, mkdir, writeFile, readdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import { tmpdir } from 'node:os'
import { createServer } from 'vite'
import playwright from './playwright.cjs'

// 설치된 앱과 실제 프로젝트의 파일을 건드리지 않는 독립 실행 환경
const output = await mkdtemp(path.join(tmpdir(), 'mgs-feedback-'))
console.log('Output', output)
const server = await createServer({
  cacheDir: path.join(output, 'cache'),
  server: { host: '127.0.0.1', port: 0, hmr: false, watch: null },
})
await server.listen()
const url = server.resolvedUrls.local[0]
const env = { ...process.env, PUBLIC: output, TS_MGS_DEV_URL: url }
delete env.ELECTRON_RUN_AS_NODE
let app
let browser
let page
const errors = []
const tid = (id) => page.getByTestId(id)
const dialog = () => tid('app-feedback')

/** 실제 편집 트랜잭션으로 새 노드 추가 */
const change = async () =>
  page.evaluate(async () => {
    const editor = (await import('/src/features/map-editor/model/editor.ts')).useEditor()
    editor.commit((map) =>
      map.nodes.push({ id: 1, x: 500, y: 1000, name: 'A', realId: 1, property: 3 }),
    )
    return editor.dirty
  })

/** 동일 창에 연속 종료 요청 전달 */
const close = () =>
  app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows()[0]
    win.close()
    win.close()
  })

/** 종료 요청 결과가 실제 프로세스 종료인지 확인 */
const exited = async () => {
  await app.waitForEvent('close', { timeout: 15000 })
  app = undefined
}

/** 대상 Electron 창에 Windows Alt+F4 시스템 키 메시지 전달 */
const systemClose = async () => {
  const handle = await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0].getNativeWindowHandle().readUInt32LE(),
  )
  assert.ok(Number.isInteger(handle) && handle > 0)
  execFileSync(
    'powershell.exe',
    [
      '-NoProfile',
      '-NonInteractive',
      '-Command',
      `Add-Type -Namespace Native -Name Keys -MemberDefinition '[System.Runtime.InteropServices.DllImport("user32.dll")] public static extern bool PostMessage(System.IntPtr hwnd,uint msg,System.IntPtr w,System.IntPtr l);'; if(![Native.Keys]::PostMessage([IntPtr]${handle},0x104,[IntPtr]0x73,[IntPtr]0x203E0001)){throw 'PostMessage'}`,
    ],
    { windowsHide: true },
  )
}

/** 작업 화면과 공통 팝업의 예외 수집 */
const bind = (allowUnload = false) => {
  page.setDefaultTimeout(10000)
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('dialog', (native) => {
    if (!allowUnload || native.type() !== 'beforeunload') errors.push(native.message())
    void native.dismiss()
  })
}

/** 격리한 프로젝트에서 실제 데스크톱 앱 실행 */
const launch = async (id) => {
  const profile = path.join(output, id)
  const folder = path.join(output, '!BEM_SOFT', '공장', 'RCS', '운반', 'MAP')
  await mkdir(profile, { recursive: true })
  await mkdir(folder, { recursive: true })
  await mkdir(path.join(output, '!BEM_SOFT', '공장', 'GS', '장비', 'SITE', '서울'), {
    recursive: true,
  })
  await writeFile(path.join(profile, 'map-project.json'), JSON.stringify({ folder }))
  app = await playwright._electron.launch({
    executablePath: path.resolve('node_modules/electron/dist/electron.exe'),
    args: [process.cwd(), '--user-data-dir=' + profile],
    env,
  })
  page = await app.firstWindow()
  bind()
  await tid('map-project-dialog').getByText('서울', { exact: true }).waitFor()
  await tid('map-project-dialog').getByRole('button', { name: '팝업 닫기' }).click()
  await tid('map-project-dialog').waitFor({ state: 'hidden' })
  return folder
}

/** 종료창의 선택 안전성 및 확대 환경별 실측 */
const inspect = async (theme, zoom) => {
  await app.evaluate(
    ({ BrowserWindow }, factor) =>
      BrowserWindow.getAllWindows()[0].webContents.setZoomFactor(factor),
    zoom,
  )
  await page.evaluate(async (value) => {
    const editor = (await import('/src/features/map-editor/model/editor.ts')).useEditor()
    if (editor.colorMode !== value) editor.toggleColorMode()
  }, theme)
  await tid('open-system-settings').focus()
  await close()
  await tid('feedback-cancel').click({ trial: true })
  assert.equal(await dialog().count(), 1)
  await page.evaluate(() => window.desktop.replyClose('old', 'approve'))
  await page.waitForTimeout(300)
  const result = await dialog().evaluate((card) => {
    const controls = [...card.querySelectorAll('.v-card-actions button')].map((e) => {
      const r = e.getBoundingClientRect()
      return [e.textContent.trim(), r.x, r.y, r.width, r.height]
    })
    return {
      controls,
      padding: getComputedStyle(card.querySelector('.v-card-text')).padding,
      overflow: card.scrollWidth - card.clientWidth,
      focus: document.activeElement?.getAttribute('data-testid'),
    }
  })
  console.log(theme, zoom, result)
  assert.equal(result.padding, '16px')
  assert.equal(result.overflow, 0)
  assert.equal(result.focus, 'feedback-cancel')
  assert.deepEqual(
    result.controls.map((x) => x[0]),
    ['취소', '저장하지 않고 종료', '저장 후 종료'],
  )
  assert.ok(
    result.controls.every((x) => x[4] >= 31.9 && x[4] <= 36 && x[2] === result.controls[0][2]),
  )
  await page.screenshot({ path: path.join(output, theme + zoom + '.png') })
  await page.keyboard.press(zoom === 1 ? 'Escape' : 'Enter')
  await dialog().waitFor({ state: 'hidden' })
  await page.waitForFunction(
    () => document.activeElement?.getAttribute('data-testid') === 'open-system-settings',
  )
}

try {
  const folder = await launch('save')
  assert.ok(await change())
  for (const theme of ['light', 'dark']) for (const zoom of [1, 1.25]) await inspect(theme, zoom)
  if (process.platform === 'win32') {
    await systemClose()
    await dialog().getByRole('button', { name: '팝업 닫기' }).click()
    await dialog().waitFor({ state: 'hidden' })
    console.log('Alt+F4 system key OK')
  }
  await close()
  await tid('feedback-apply').click()
  await tid('map-project-dialog').getByRole('button', { name: '취소', exact: true }).click()
  await tid('map-project-dialog').waitFor({ state: 'hidden' })
  // 저장 대상 선택 후 유효하지 않은 노드로 저장 실패 확인
  await page.evaluate(async () => {
    const map = (await import('/src/features/map-editor/model/editor.ts')).useEditor()
    map.commit((d) => {
      d.nodes[0].realId = -1
    })
  })
  await close()
  await tid('feedback-apply').click()
  await tid('map-project-apply').click()
  const save = tid('map-save-dialog')
  await save.getByRole('button', { name: '저장', exact: true }).click()
  await save.getByText(/Real ID가 없는/).waitFor()
  await save.getByRole('button', { name: '취소', exact: true }).click()
  await save.waitFor({ state: 'hidden' })
  assert.ok(
    await page.evaluate(async () => {
      const map = (await import('/src/features/map-editor/model/editor.ts')).useEditor()
      const kept = map.dirty && map.document.nodes[0].realId === -1
      map.undo()
      return kept
    }),
  )
  console.log('Picker cancellation and save failure OK')
  await page.evaluate(async () => {
    const scene = (
      await import('/src/features/facility-editor/model/studio.ts')
    ).useFacilityEditor()
    scene.commit((doc) => {
      doc.mapRef.name = '공장'
    })
    if (!scene.dirty) throw Error('3D dirty')
  })
  await close()
  await tid('feedback-apply').click()
  await tid('map-project-apply').click()
  await save.getByRole('button', { name: '저장', exact: true }).click()
  await exited()
  assert.ok((await readdir(folder)).some((file) => file.endsWith('.jmapx')))
  assert.ok((await readdir(path.join(folder, '3D'))).includes('project.map3d.json'))
  console.log('2D + 3D saved OK')
  // 같은 현장의 설계 재저장 시 명시적 승인 전에는 기존 파일 보존
  const manifest = path.join(folder, '3D', 'project.map3d.json')
  const original = await readFile(manifest, 'utf8')
  await launch('overwrite')
  await page.evaluate(async () => {
    const project = await window.desktop.restoreMapProject()
    const map = (await import('/src/features/map-editor/model/editor.ts')).useEditor()
    map.projectToken = project.token
    const scene = (
      await import('/src/features/facility-editor/model/studio.ts')
    ).useFacilityEditor()
    scene.commit((doc) => {
      doc.mapRef.name = '변경된 설계'
    })
  })
  await close()
  await tid('feedback-apply').click()
  await dialog().getByText('파일 덮어쓰기', { exact: true }).waitFor()
  await tid('feedback-cancel').click()
  await dialog().waitFor({ state: 'hidden' })
  assert.equal(await readFile(manifest, 'utf8'), original)
  await close()
  await tid('feedback-apply').click()
  await dialog().getByText('파일 덮어쓰기', { exact: true }).waitFor()
  await tid('feedback-apply').click()
  await exited()
  console.log('3D overwrite cancellation and save OK')
  await launch('discard')
  assert.ok(await change())
  await clickMapFile(page, 'BT_select_project')
  await tid('map-project-apply').click()
  await tid('feedback-cancel').click()
  await dialog().waitFor({ state: 'hidden' })
  await tid('map-project-dialog').getByRole('button', { name: '취소', exact: true }).click()
  await tid('map-project-dialog').waitFor({ state: 'hidden' })
  console.log('Cancel project change OK')
  // 저장 대상 지정 후 편집한 내용을 이전 종료 요청으로 저장하거나 폐기하는 동작 차단
  await close()
  await tid('feedback-apply').click()
  await tid('map-project-apply').click()
  const stale = tid('map-save-dialog')
  await stale.waitFor()
  await page.evaluate(async () => {
    const map = (await import('/src/features/map-editor/model/editor.ts')).useEditor()
    map.commit((doc) => {
      doc.nodes[0].x = 600
    })
  })
  await stale.getByRole('button', { name: '저장', exact: true }).click()
  await stale.waitFor({ state: 'hidden' })
  assert.ok(
    await page.evaluate(async () => {
      const map = (await import('/src/features/map-editor/model/editor.ts')).useEditor()
      return map.dirty && map.document.nodes[0].x === 600
    }),
  )
  console.log('Stale save rejected OK')
  await close()
  await tid('feedback-discard').click()
  await exited()
  console.log('Discard OK')
  await launch('clean')
  await close()
  await exited()
  console.log('Clean close OK')
  browser = await playwright.chromium.launch({ channel: 'msedge' })
  page = await browser.newPage()
  bind(true)
  await page.goto(url, { waitUntil: 'networkidle' })
  const blocked = () =>
    page.evaluate(() => !window.dispatchEvent(new Event('beforeunload', { cancelable: true })))
  assert.equal(await blocked(), false)
  assert.ok(await change())
  assert.equal(await blocked(), true)
  await page.keyboard.press('Control+o')
  await tid('feedback-cancel').click()
  await dialog().waitFor({ state: 'hidden' })
  assert.equal(await blocked(), true)
  const warning = page.waitForEvent('dialog')
  const reload = page.reload().catch((cause) => cause)
  assert.equal((await warning).type(), 'beforeunload')
  await reload
  assert.equal(await blocked(), true)
  console.log('Edge reload beforeunload dismissed OK')
  await page.keyboard.press('Control+z')
  assert.equal(await blocked(), false)
  await page.evaluate(async () => {
    const scene = (
      await import('/src/features/facility-editor/model/studio.ts')
    ).useFacilityEditor()
    scene.commit((doc) => {
      doc.mapRef.name = '3D 단독 변경'
    })
  })
  assert.equal(await blocked(), true)
  await page.evaluate(async () => {
    const scene = (
      await import('/src/features/facility-editor/model/studio.ts')
    ).useFacilityEditor()
    scene.undo()
  })
  assert.equal(await blocked(), false)
  console.log('Web 2D / 3D beforeunload and cancellation OK')
  await page.evaluate(async () => {
    const { ask, feedback, userMessage } = await import('/src/shared/lib/feedback.ts')
    const choice = {
      title: '삭제 확인',
      message: '항목을 삭제하시겠습니까?',
      danger: true,
      action: '삭제',
    }
    const first = ask(choice)
    const previous = feedback.value
    if ((await ask(choice)) !== 'cancel') throw Error('duplicate')
    previous.finish('cancel')
    if ((await first) !== 'cancel') throw Error('wrong choice')
    const second = ask(choice)
    previous.finish('apply')
    if (!feedback.value) throw Error('stale feedback')
    feedback.value.finish('cancel')
    if ((await second) !== 'cancel') throw Error('stale choice')
    for (const raw of [
      '실패 C:/dir/private',
      '실패 전송 https://internal',
      '{"응답":"오류"}',
      '오류\n at x',
      '연결 Bearer token',
    ])
      if (userMessage(raw, '안내') !== '안내') throw Error('sensitive message')
    const safe = 'Ollama 서버 주소를 http:// 또는 https://로 시작하는 호스트 주소로 입력하세요.'
    if (userMessage(safe) !== safe) throw Error('safe message')
  })
  console.log('Overlapping questions and error disclosure OK')
  assert.deepEqual(errors, [])
} catch (e) {
  console.error(errors)
  await page?.screenshot({ path: path.join(output, 'failure.png') }).catch(() => {})
  throw e
} finally {
  if (app)
    await app
      .evaluate(({ app }) => {
        setTimeout(() => app.exit(0), 50)
      })
      .catch(() => {})
  await browser?.close()
  await server.close()
}
