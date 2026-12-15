/**
 * 파일명: check-design-system.mjs
 * 설명: 실제 편집 화면에서 공통 폼과 컨트롤의 크기 및 접근성 검증
 * 작성자: 이희원
 * 작성일자: 2026-12-12
 */
import assert from 'node:assert/strict'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { createServer } from 'vite'
import playwright from './playwright.cjs'

// 검증 서버에만 공통 예시를 표시하고 운영 진입점은 유지
const output = await mkdtemp(path.join(tmpdir(), 'mgs-design-'))
const server = await createServer({
  cacheDir: path.join(output, 'vite'),
  server: { host: '127.0.0.1', port: 0, watch: null, hmr: false },
  plugins: [
    {
      name: 'design-samples',
      transformIndexHtml: {
        order: 'pre',
        handler: (html) =>
          html.replace(
            '</body>',
            `<script type="module">
        import { createApp } from 'vue'
        import { vuetify } from '/src/app/plugins/vuetify.ts'
        import Samples from '/scripts/DesignSamples.vue'

        window.addEventListener('show-samples', () => {
          const host = document.createElement('div')
          host.style.cssText = 'position:absolute;inset:0;z-index:20;padding:24px;overflow:auto;background:var(--surface-muted)'
          const main = document.querySelector('.workspace-main')
          main.style.position = 'relative'
          main.append(host)
          createApp(Samples).use(vuetify).mount(host)
        }, { once: true })
      </script></body>`,
          ),
      },
    },
  ],
})
const errors = []
const results = []
let browser

try {
  await server.listen()
  console.log(output)
  browser = await playwright.chromium.launch({
    channel: 'msedge',
    args: ['--enable-unsafe-swiftshader'],
  })
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  page.setDefaultTimeout(10000)
  page.on('pageerror', (e) => errors.push(e.message))
  // 외부 추론 서버 없이 채팅 입력창 자체의 표시 상태만 확인
  await page.route('**/api/assistant/status', (route) =>
    route.fulfill({ json: { ready: true, models: [] } }),
  )
  // 편집기 모듈 로드를 보류해 빠른 환경에서도 시작 화면의 표시와 종료를 분리 검증
  const startup = page.getByTestId('startup')
  const editorRequest = '**/src/app/mountStudio.ts*'
  let release
  const pending = new Promise((resolve) => {
    release = resolve
  })
  await page.route(editorRequest, async (route) => {
    await pending
    await route.continue()
  })
  try {
    const loading = page.waitForRequest(editorRequest)
    await page.goto(server.resolvedUrls.local[0], { waitUntil: 'domcontentloaded' })
    await loading
    await startup.getByRole('status').waitFor()
    assert.equal(await page.getByTestId('mgs-workspace').count(), 0)
    await page.screenshot({ path: path.join(output, 'startup.png') })
  } finally {
    release()
  }
  await startup.waitFor({ state: 'detached' })
  await page.unroute(editorRequest)
  await page.getByTestId('mgs-workspace').waitFor()
  console.log('시작 화면 표시 및 편집기 전환 확인')
  // 공통 도움말과 브라우저 기본 툴팁의 중복 표시 방지
  const assistant = page.getByTestId('open-ai')
  const help = page.getByRole('tooltip', { name: 'AI 에이전트' })
  await assistant.hover()
  await help.waitFor()
  assert.equal(await assistant.getAttribute('title'), null)
  await assistant.click()
  await page.mouse.move(0, 0)
  await help.waitFor({ state: 'hidden' })
  const prompt = page.getByTestId('ai-prompt')
  await prompt.waitFor()
  const samples = page.getByTestId('samples')
  /** 현재 테마의 공통 컨트롤 화면과 팝업 캡처 */
  const screenshot = async (name) =>
    page.screenshot({ path: path.join(output, name + '.png'), animations: 'disabled' })
  await page.evaluate(() => window.dispatchEvent(new Event('show-samples')))
  await samples.waitFor()
  for (const theme of ['light', 'dark']) {
    await page.evaluate(async (value) => {
      const editor = (await import('/src/features/map-editor/model/editor.ts')).useEditor()
      if (editor.colorMode !== value) editor.toggleColorMode()
    }, theme)
    await page.waitForFunction((value) => document.documentElement.dataset.theme === value, theme)
    await page.evaluate(() => document.fonts.ready)
    // 화면 너비에 따른 작업 영역과 채팅 입력창의 가로 넘침 확인
    for (const width of [1280, 1920, 2560, 1440]) {
      await page.setViewportSize({ width, height: 900 })
      const chat = await prompt.evaluate((el) => {
        const style = getComputedStyle(el)
        return {
          border: style.borderTopWidth,
          background: style.backgroundColor,
          overflow:
            document.documentElement.scrollWidth > innerWidth ||
            el.getBoundingClientRect().right > innerWidth + 1,
        }
      })
      assert.deepEqual(chat, { border: '0px', background: 'rgba(0, 0, 0, 0)', overflow: false })
      results.push({ theme, width, chat })
    }
    const size = await samples.evaluate((el) => {
      const fields = [...el.querySelectorAll('[data-layout="horizontal"] .v-field')]
      const before = el.querySelector('[data-layout="vertical"]')
      const icons = [...el.querySelectorAll('.studio-icon')]
      const primary = el.querySelector('.v-btn--variant-flat')
      const style = getComputedStyle(icons[0])
      return {
        start: fields.map((f) => f.getBoundingClientRect().left),
        heights: fields.map((f) => f.offsetHeight),
        label:
          before.querySelector('label').getBoundingClientRect().bottom <=
          before.querySelector('.v-field').getBoundingClientRect().top,
        error: el.querySelector('.v-messages__message')?.offsetHeight,
        action: primary.offsetHeight,
        color: getComputedStyle(primary).backgroundColor,
        tools: icons.map((b) => [b.offsetWidth, b.offsetHeight, b.getAttribute('aria-label')]),
        shadow: style.boxShadow,
        border: style.borderTopWidth,
        selected: getComputedStyle(icons[1]).color !== style.color,
        overflow: el.scrollWidth > el.clientWidth + 1,
      }
    })
    results.push({ theme, size })
    console.log(JSON.stringify(size))
    await screenshot(theme + '-samples')
    assert.ok(size.heights.every((v) => v >= 32 && v <= 36) && new Set(size.heights).size === 1)
    assert.ok(Math.max(...size.start) - Math.min(...size.start) <= 1)
    assert.ok(size.label && size.error > 0 && size.selected && !size.overflow)
    assert.ok(size.action >= 30 && size.action <= 32)
    assert.equal(size.color, 'rgb(255, 153, 0)')
    assert.ok(size.tools.every(([w, h, label]) => w === h && w >= 28 && label))
    assert.equal(size.shadow, 'none')
    assert.equal(size.border, '0px')
    const tool = samples.getByRole('button', { name: '목록 검색' })
    await tool.hover()
    await page.getByRole('tooltip', { name: '목록 검색' }).waitFor()
    assert.equal(await tool.getAttribute('title'), null)
    await page.mouse.move(0, 0)
    await samples.locator('label[for="sample-name"]').click()
    assert.ok(await samples.locator('#sample-name').evaluate((el) => document.activeElement === el))
    await page.keyboard.press('Shift+Tab')
    await tool.focus()
    assert.notEqual(await tool.evaluate((el) => getComputedStyle(el).outlineStyle), 'none')
    // 같은 화면 안에서 행 너비만 바꾸어 내부 열의 전환 및 긴 선택값 확인
    const auto = samples.locator('[data-layout="auto"]')
    for (const width of [188, 340]) {
      const bounds = await auto.evaluate((el, w) => {
        el.style.width = w + 'px'
        const field = el.querySelector('.v-field').getBoundingClientRect()
        const label = el.querySelector('label').getBoundingClientRect()
        const arrow = el.querySelector('.v-field__append-inner').getBoundingClientRect()
        const text = el.querySelector('.v-select__selection-text').getBoundingClientRect()
        return {
          above: label.bottom <= field.top + 1,
          inside: arrow.right <= field.right + 1 && text.right <= arrow.left + 1 && text.width > 40,
          overflow: el.scrollWidth > el.clientWidth + 1,
        }
      }, width)
      results.push({ theme, width, bounds })
      assert.deepEqual(bounds, { above: width === 188, inside: true, overflow: false })
    }
    await auto.evaluate((el) => el.style.removeProperty('width'))
    await samples.getByText('설정 열기').click()
    const dialog = page.getByRole('dialog', { name: '이동 거리 설정' })
    await dialog.waitFor()
    await screenshot(theme + '-popup')
    // 제목 드래그 후에도 팝업 내부의 외부 폼 제출 및 오른쪽 버튼 순서 검증
    const title = await dialog.locator('.app-dialog-title').boundingBox()
    const cancel = await dialog.getByRole('button', { name: '취소', exact: true }).boundingBox()
    const apply = dialog.getByRole('button', { name: '적용', exact: true })
    const box = await apply.boundingBox()
    assert.ok(cancel.x + cancel.width <= box.x && Math.abs(cancel.y - box.y) < 1)
    await page.mouse.move(title.x + 10, title.y + 5)
    await page.mouse.down()
    await page.mouse.move(title.x + 50, title.y + 25, { steps: 5 })
    await page.mouse.up()
    const moved = await dialog.locator('.app-dialog-title').boundingBox()
    assert.ok(moved.x - title.x > 30)
    await apply.click()
    await dialog.waitFor({ state: 'hidden' })
    await samples.getByText('적용 횟수 ' + (theme === 'light' ? 1 : 2)).waitFor()
    await page.mouse.move(0, 0)
  }
  assert.deepEqual(errors, [])
  console.log(JSON.stringify({ output, results, errors }))
} finally {
  await browser?.close()
  await server.close()
}
