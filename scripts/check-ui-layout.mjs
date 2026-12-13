/**
 * 파일명: check-ui-layout.mjs
 * 설명: 테마와 화면 크기별 리본 및 대화상자의 정렬과 텍스트 잘림 검증
 * 작성자: hwlee
 * 작성일자: 2026-11-27
 */
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import { createServer } from 'vite'

const require = createRequire(import.meta.url)
const { chromium } = require('./playwright.cjs')
const output = await fs.mkdtemp(path.join(os.tmpdir(), 'ts-mgs-layout-'))
const server = await createServer({
  cacheDir: path.join(output, 'vite'),
  server: { host: '127.0.0.1', port: 0, hmr: false, watch: null },
})
const reports = []
const issues = []
const errors = []
let browser
try {
  await server.listen()
  browser = await chromium.launch({
    headless: true,
    channel: 'msedge',
    args: ['--enable-unsafe-swiftshader'],
  })
  const page = await browser.newPage({ viewport: { width: 1366, height: 900 } })
  page.on('pageerror', (error) => errors.push(error.message))
  await page.goto(server.resolvedUrls.local[0], { waitUntil: 'networkidle' })
  await page.getByTestId('mode-facility').waitFor()
  await page.evaluate(() => document.fonts.ready)

  // 동적 콘텐츠 주입과 공통 닫기 동작 검증
  await page.keyboard.press('?')
  const shortcutHelp = page.getByRole('dialog', { name: '편집 단축키' })
  await shortcutHelp.locator('kbd').first().waitFor()
  assert.equal(await shortcutHelp.locator('.v-overlay__scrim').count(), 0)
  const dialogPadding = await shortcutHelp
    .locator('.v-card-text')
    .evaluate((body) => getComputedStyle(body).padding)
  assert.equal(dialogPadding, '16px')
  await page.mouse.click(2, 2)
  assert.equal(await shortcutHelp.isVisible(), true)
  await shortcutHelp.getByRole('button', { name: '도움말 닫기' }).click()
  await shortcutHelp.waitFor({ state: 'hidden' })
  await page.keyboard.press('?')
  await shortcutHelp.waitFor()
  await page.waitForFunction(() =>
    document.querySelector('.v-dialog.v-overlay--active')?.contains(document.activeElement),
  )
  await page.keyboard.press('Escape')
  await shortcutHelp.waitFor({ state: 'hidden' })

  // Vuetify와 기본 선택 요소의 라벨 배치 및 연결 검증
  await page.evaluate(async () => {
    const { useEditor } = await import('/src/features/map-editor/model/editor.ts')
    useEditor().curveSettingsOpen = true
  })
  const curveDialog = page.getByTestId('curve-settings')
  for (const field of [
    curveDialog.getByRole('spinbutton', { name: 'Radius (mm)', exact: true }),
    curveDialog.getByRole('combobox', { name: 'Direction', exact: true }),
  ]) {
    const aligned = await field.evaluate((input) => {
      const row = input.closest('.app-form-field')
      const label = row.querySelector('.app-form-field-label')
      return label.getBoundingClientRect().right <= input.getBoundingClientRect().left
    })
    assert.equal(aligned, true)
  }
  // 일반 입력과 기본 선택 요소의 양 끝 및 높이 일치 검증
  await curveDialog.getByRole('button', { name: '팝업 닫기' }).click({ trial: true })
  const columns = await curveDialog
    .locator('.app-form-field :is(.v-field, select)')
    .evaluateAll((fields) =>
      fields.map((field) => {
        const { left, right, height } = field.getBoundingClientRect()
        return [left, right, height]
      }),
    )
  assert.equal(columns.length, 4)
  assert.equal(columns[0][2], 36)
  for (const column of columns) assert.deepEqual(column, columns[0])
  await curveDialog.getByRole('button', { name: '팝업 닫기' }).click()
  await curveDialog.waitFor({ state: 'hidden' })

  /** 레이아웃 반영 이후 버튼 안의 실제 텍스트와 아이콘 위치 측정 */
  const audit = async (scope) => {
    await page.evaluate(
      () =>
        new Promise((resolve) => {
          requestAnimationFrame(() => requestAnimationFrame(resolve))
        }),
    )
    const result = await page.evaluate(() => {
      const clipping = []
      const icons = []
      for (const button of document.querySelectorAll(
        '.studio-menu .v-btn, .studio-header .v-btn, .studio-ribbon .v-btn, .studio-rail .v-btn',
      )) {
        const box = button.getBoundingClientRect()
        if (!box.width || !box.height || getComputedStyle(button).visibility === 'hidden') continue
        // 활성 표시와 구분선에 따른 클릭 영역 및 아이콘 중심 이동 검증
        const rail = button.closest('.studio-rail')?.getBoundingClientRect()
        if (rail) {
          const icon = button.querySelector('svg')?.getBoundingClientRect()
          const center = (rect) => rect.left + rect.width / 2
          if (
            rail.width !== 44 ||
            box.width !== 36 ||
            box.height !== 36 ||
            !icon ||
            icon.width !== 20 ||
            icon.height !== 20 ||
            Math.abs(center(box) - center(rail)) > 0.5 ||
            Math.abs(center(icon) - center(box)) > 0.5 ||
            Math.abs(icon.top + icon.height / 2 - box.top - box.height / 2) > 0.5
          )
            icons.push({ label: button.getAttribute('aria-label'), rail, box, icon })
        }
        const walker = document.createTreeWalker(
          button.querySelector('.v-btn__content') ?? button,
          NodeFilter.SHOW_TEXT,
        )
        let text
        while ((text = walker.nextNode())) {
          if (!text.textContent.trim()) continue
          const range = document.createRange()
          range.selectNodeContents(text)
          for (const rect of range.getClientRects())
            if (
              rect.top < box.top - 1 ||
              rect.bottom > box.bottom + 1 ||
              rect.left < box.left - 1 ||
              rect.right > box.right + 1
            )
              clipping.push({
                label: button.textContent.trim(),
                width: box.width,
                height: box.height,
                textTop: rect.top - box.top,
                textBottom: rect.bottom - box.top,
              })
        }
      }
      for (const group of document.querySelectorAll('.ribbon-strip, .studio-controls')) {
        const positions = [...group.querySelectorAll('.v-btn svg')]
          .map((svg) => ({ svg, rect: svg.getBoundingClientRect() }))
          .filter(({ rect }) => rect.width && rect.height)
        if (positions.length < 2) continue
        const delta =
          Math.max(...positions.map(({ rect }) => rect.top)) -
          Math.min(...positions.map(({ rect }) => rect.top))
        if (delta > 1)
          icons.push({
            delta,
            labels: positions.map(({ svg }) => svg.closest('button').textContent.trim()),
          })
      }
      return {
        clipping,
        icons,
        pageOverflow: document.documentElement.scrollWidth > innerWidth + 1,
      }
    })
    reports.push({ scope, ...result })
    if (result.clipping.length || result.icons.length || result.pageOverflow)
      issues.push({ scope, ...result })
  }
  // 리본 정의와 새 메뉴의 실제 명령 순서 대조
  const commands = await page.evaluate(async () =>
    (await import('/src/features/map-editor/config/ribbon.ts')).MGS_RIBBON.map((tab) =>
      tab.groups.flatMap((group) => group.buttons.map((button) => button.id)),
    ),
  )
  const tabs = page.getByRole('tablist', { name: '3D 작업 메뉴' })
  for (const theme of ['light', 'dark']) {
    await page.evaluate(async (value) => {
      const map = (await import('/src/features/map-editor/index.ts')).useEditor()
      if (map.colorMode !== value) map.toggleColorMode()
    }, theme)
    for (const width of [1920, 1366, 1024, 768]) {
      const height = width <= 1024 ? 768 : 900
      await page.setViewportSize({ width, height })
      await page.getByTestId('mode-facility').click()
      if (width < 960) await page.getByTestId('context-toggle').click()
      for (const name of ['File', 'View', 'Facility', 'Building', 'Lighting', 'Tools', 'Help']) {
        await tabs.getByRole('tab', { name, exact: true }).click()
        if (name === 'Building')
          await page.evaluate(async () =>
            (await import('/src/shared/lib/input/index.ts')).executeAppCommand('scene.workspace', {
              mode: 'building',
            }),
          )
        if (name === 'Facility')
          await page.evaluate(async () =>
            (await import('/src/shared/lib/input/index.ts')).executeAppCommand('scene.workspace', {
              mode: 'equipment',
            }),
          )
        // 현재 작업에서 실행 가능한 설계 명령과 비활성 상태의 동기화 검증
        if (width === 1920) {
          /** 화면에서 접근 가능한 명령 수집 */
          const readCommands = async (selector) =>
            page
              .locator(
                selector + (selector === '#facility-ribbon' ? ' [data-tool]' : ' [data-command]'),
              )
              .evaluateAll((items) =>
                items.map((item) => [item.dataset.command ?? item.dataset.tool, item.disabled]),
              )
          const compact = await readCommands('#facility-ribbon')
          assert.ok(compact.length > 0)
          await page.getByTestId('app-menu').click()
          await page.locator('.menu-commands').waitFor()
          assert.deepEqual(await readCommands('.menu-commands'), compact)
          await page.keyboard.press('Escape')
          await page.locator('.menu-commands').waitFor({ state: 'hidden' })
        }
        await audit(`${theme}-${width}-3d-${name}`)
        if (width === 1366 && name === 'File')
          await page.screenshot({ path: path.join(output, `${theme}-file.png`) })
      }
      await page.getByTestId('scene-tutorial').click()
      const chooser = page.getByTestId('tutorial-chooser')
      await chooser.waitFor()
      await page.evaluate(
        () =>
          new Promise((resolve) => {
            requestAnimationFrame(() => requestAnimationFrame(resolve))
          }),
      )
      await page.evaluate(() =>
        Promise.allSettled(
          document
            .getAnimations()
            .filter((animation) => animation.effect?.getComputedTiming().endTime !== Infinity)
            .map((animation) => animation.finished),
        ),
      )
      const dialog = await chooser.evaluate((card) => {
        const rect = card.getBoundingClientRect()
        const buttons = [...card.querySelectorAll('[data-testid^="tutorial-start-"]')].map(
          (button) => {
            const title = button.querySelector('strong')
            const description = title.nextElementSibling
            const box = button.getBoundingClientRect()
            const first = title.getBoundingClientRect()
            const second = description.getBoundingClientRect()
            return {
              left: box.left,
              top: box.top,
              right: box.right,
              bottom: box.bottom,
              titleLeft: first.left,
              descriptionLeft: second.left,
              titleTop: first.top,
              descriptionTop: second.top,
              descriptionBottom: second.bottom,
            }
          },
        )
        const active = document.activeElement
        const title = card.querySelector('.v-card-title').getBoundingClientRect()
        const close = card.querySelector('.popup-drag-handle button').getBoundingClientRect()
        return {
          buttons,
          titleLeft: title.left,
          titleRight: title.right,
          closeLeft: close.left,
          closeRight: close.right,
          width: rect.width,
          left: rect.left,
          right: rect.right,
          top: rect.top,
          bottom: rect.bottom,
          active: active?.className,
          outline: getComputedStyle(active).outlineStyle,
        }
      })
      reports.push({ scope: `${theme}-${width}-tutorial`, ...dialog })
      if (dialog.left < 0 || dialog.right > width || dialog.top < 0 || dialog.bottom > height)
        issues.push({ scope: `${theme}-${width}-dialog-overflow`, dialog })
      if (
        dialog.buttons.some(
          (button) =>
            Math.abs(button.titleLeft - button.descriptionLeft) > 1 ||
            button.titleLeft - button.left > 24 ||
            button.descriptionBottom > button.bottom - 8,
        )
      )
        issues.push({ scope: `${theme}-${width}-tutorial-alignment`, dialog })
      if (dialog.active.includes('v-card') && dialog.outline !== 'none')
        issues.push({ scope: `${theme}-${width}-dialog-focus`, dialog })
      if (
        dialog.titleLeft < dialog.left ||
        dialog.titleRight > dialog.closeLeft ||
        dialog.closeRight > dialog.right
      )
        issues.push({ scope: `${theme}-${width}-dialog-heading`, dialog })
      if (width === 1366)
        await page.screenshot({
          path: path.join(output, `${theme}-tutorial.png`),
          animations: 'disabled',
        })
      await page.keyboard.press('Tab')
      const focus = await page.evaluate(() => ({
        tag: document.activeElement.tagName,
        outline: getComputedStyle(document.activeElement).outlineStyle,
      }))
      if (focus.tag === 'BUTTON' && focus.outline === 'none')
        issues.push({ scope: `${theme}-${width}-keyboard-focus`, focus })
      // 팝업 바깥 클릭 시 유지하고 제목 표시줄의 닫기 버튼으로 종료 검증
      await page.mouse.click(2, 2)
      assert.equal(await chooser.isVisible(), true)
      await chooser.getByRole('button', { name: '팝업 닫기', exact: true }).click()
      if (width === 1366) {
        await tabs.getByRole('tab', { name: 'Facility', exact: true }).click()
        await page.evaluate(async () => {
          const studio = (
            await import('/src/features/facility-editor/index.ts')
          ).useFacilityEditor()
          const { executeAppCommand } = await import('/src/shared/lib/input/index.ts')
          await executeAppCommand('scene.workspace', { mode: 'equipment' })
          if (!studio.document.assets.some(({ id }) => id === 'layout-fixture')) {
            studio.setAsset(
              {
                id: 'layout-fixture',
                name: '정렬 검증 설비',
                kind: 'equipment',
                parts: [
                  {
                    id: 'body',
                    name: '본체',
                    shape: 'box',
                    position: { x: 0, y: 0, z: 400 },
                    size: { x: 1000, y: 800, z: 800 },
                    rotation: 0,
                    color: '#638c9f',
                  },
                ],
              },
              { name: '', geometryKey: '' },
            )
            studio.place(0, 0)
          }
          studio.selectedId = studio.document.instances.find(
            ({ assetId }) => assetId === 'layout-fixture',
          ).id
        })
        await page.getByTestId('instance-x').waitFor()
        const fields = await page.locator('.facility-fields:visible').evaluateAll((rows) =>
          rows.map((row) => {
            const inputs = [...row.querySelectorAll('.v-field input')]
            return {
              widths: inputs.map(
                (input) => input.closest('.v-field').getBoundingClientRect().width,
              ),
              heights: inputs.map(
                (input) => input.closest('.v-field').getBoundingClientRect().height,
              ),
              borders: inputs.map((input) => getComputedStyle(input).borderTopWidth),
            }
          }),
        )
        reports.push({ scope: `${theme}-inspector`, fields })
        if (
          fields.some(
            ({ widths, heights, borders }) =>
              (widths.length > 1 && Math.max(...widths) - Math.min(...widths) > 1) ||
              (heights.length > 1 && Math.max(...heights) - Math.min(...heights) > 1) ||
              borders.some((border) => border !== '0px'),
          )
        )
          issues.push({ scope: `${theme}-inspector-alignment`, fields })

        // 패널 최소 및 최대 너비에서 주요 입력창의 좌우 잘림 검사
        const panelFields = [
          {
            name: '작업 설정 너비',
            testId: 'placement-port',
            panel: '.facility-context',
            field: 'select',
          },
          {
            name: '속성 패널 너비',
            testId: 'instance-size-x',
            panel: '.facility-inspector',
            field: '.v-field',
          },
        ]
        for (const { name, testId, panel, field } of panelFields) {
          const separator = page.getByRole('separator', { name, exact: true })
          const originalSize = Number(await separator.getAttribute('aria-valuenow'))
          for (const key of ['Home', 'End']) {
            await separator.press(key)
            const measured = await page.getByTestId(testId).evaluate(
              (element, { panel, field }) => {
                const control = element.matches(field) ? element : element.querySelector(field)
                const container = element.closest(panel)
                const label = element
                  .closest('.app-form-field')
                  ?.querySelector('.app-form-field-label')
                const bounds = control.getBoundingClientRect()
                const panelBounds = container.getBoundingClientRect()
                return {
                  width: panelBounds.width,
                  fieldWidth: bounds.width,
                  labelAbove: !!label && label.getBoundingClientRect().bottom <= bounds.top + 1,
                  clipped:
                    bounds.width === 0 ||
                    bounds.left < panelBounds.left ||
                    bounds.right > panelBounds.right + 1,
                }
              },
              { panel, field },
            )
            const scope = `${theme}-${testId}-${key}`
            reports.push({ scope, ...measured })
            if (measured.clipped || (key === 'Home' && !measured.labelAbove))
              issues.push({ scope, ...measured })
          }
          const currentSize = Number(await separator.getAttribute('aria-valuenow'))
          const { x, y, width, height } = await separator.boundingBox()
          const startX = x + width / 2
          const startY = y + height / 2
          const sign = testId === 'placement-port' ? 1 : -1
          await page.mouse.move(startX, startY)
          await page.mouse.down()
          await page.mouse.move(startX + sign * (originalSize - currentSize), startY)
          await page.mouse.up()
        }
        await page.screenshot({
          path: path.join(output, `${theme}-inspector.png`),
          animations: 'disabled',
        })
        await page.getByTestId('new-model').click()
        const designer = page.getByTestId('model-designer')
        await designer.waitFor()
        const cancel = await designer.getByTestId('designer-close').boundingBox()
        const apply = await designer.getByTestId('model-apply').boundingBox()
        assert.ok(cancel.x + cancel.width <= apply.x)
        const designerBox = await designer.boundingBox()
        if (
          designerBox.x < 0 ||
          designerBox.y < 0 ||
          designerBox.x + designerBox.width > width + 1 ||
          designerBox.y + designerBox.height > height + 1
        )
          issues.push({ scope: `${theme}-designer-overflow`, designerBox })
        await page.screenshot({
          path: path.join(output, `${theme}-designer.png`),
          animations: 'disabled',
        })
        // 세 축의 개별 부품 입력이 실제 편집 열에서 잘리지 않는지 검증
        await page.getByTestId('part-box').click()
        const axes = designer.locator('.designer-numbers .v-field')
        await axes.first().waitFor()
        const layout = await axes.evaluateAll((fields) =>
          fields.map((field) => {
            const row = field.closest('.designer-numbers').getBoundingClientRect()
            const input = field.querySelector('input').getBoundingClientRect()
            return input.width > 40 && input.left >= row.left && input.right <= row.right + 1
          }),
        )
        assert.ok(layout.length >= 3 && layout.every(Boolean))
        await designer.getByTestId('part-surface').scrollIntoViewIfNeeded()
        await page.screenshot({
          path: path.join(output, theme + '-parts.png'),
          animations: 'disabled',
        })
        await page.getByTestId('designer-close').click()
        await page.getByTestId('feedback-apply').click()
        await page.getByTestId('default-catalog').click()
        await page.getByTestId('model-catalog').waitFor()
        await page.screenshot({
          path: path.join(output, `${theme}-catalog.png`),
          animations: 'disabled',
        })
        await page.getByTestId('glb-import').click()
        const glb = page.getByTestId('glb-import-dialog')
        await glb.waitFor()
        await page.evaluate(
          () =>
            new Promise((resolve) => {
              requestAnimationFrame(() => requestAnimationFrame(resolve))
            }),
        )
        await page.evaluate(() =>
          Promise.allSettled(
            document
              .getAnimations()
              .filter((animation) => animation.effect?.getComputedTiming().endTime !== Infinity)
              .map((animation) => animation.finished),
          ),
        )
        // 등록 전 비활성 버튼과 캔버스 마운트 영역의 실제 크기 확인
        const preview = await glb.locator('.glb-preview-stage').boundingBox()
        assert.ok(preview.width > 400 && preview.height >= 190)
        const register = glb.getByTestId('glb-register')
        assert.ok(await register.isDisabled())
        assert.ok(await register.evaluate((el) => Number(getComputedStyle(el).opacity) < 1))
        const glbBox = await glb.boundingBox()
        if (
          glbBox.x < 0 ||
          glbBox.y < 0 ||
          glbBox.x + glbBox.width > width + 1 ||
          glbBox.y + glbBox.height > height + 1
        )
          issues.push({ scope: `${theme}-glb-dialog-overflow`, glbBox })
        await page.screenshot({
          path: path.join(output, `${theme}-glb.png`),
          animations: 'disabled',
        })
        await glb
          .getByTestId('glb-file')
          .setInputFiles(path.resolve('public/models/default-equipment/robot.glb'))
        const canvas = glb.getByTestId('glb-preview-canvas')
        await canvas.waitFor()
        const bounds = await canvas.boundingBox()
        assert.ok(
          Math.abs(bounds.width - preview.width) <= 1 &&
            Math.abs(bounds.height - preview.height) <= 1,
        )
        assert.match(await glb.getByTestId('glb-preview-size').textContent(), /mm/)
        await page.screenshot({
          path: path.join(output, theme + '-preview.png'),
          animations: 'disabled',
        })
        await glb.getByRole('button', { name: '취소', exact: true }).click()
        await page.getByTestId('catalog-close').click()
      }
      await page.getByTestId('mode-map').click()
      await page.getByTestId('app-menu').click()
      const mapTabs = page.getByRole('tablist', { name: 'MGS 작업 메뉴' })
      await mapTabs.waitFor()
      const count = await mapTabs.getByRole('tab').count()
      assert.equal(count, 8)
      for (let index = 0; index < count; index++) {
        await mapTabs.getByRole('tab').nth(index).click()
        assert.deepEqual(
          await page
            .locator('.menu-commands [data-command]')
            .evaluateAll((items) => items.map((item) => item.dataset.command)),
          commands[index],
        )
        await audit(`${theme}-${width}-2d-${index}`)
      }
      await page.keyboard.press('Escape')
      await mapTabs.waitFor({ state: 'hidden' })
    }
  }
  await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(reports, null, 2))
  console.log(
    JSON.stringify({
      output,
      screens: reports.length,
      issues,
      dialogs: reports.filter((row) => row.buttons).length,
      errors,
    }),
  )
  if (!process.argv.includes('--report-only')) {
    assert.deepEqual(issues, [])
    assert.deepEqual(errors, [])
  }
} finally {
  await browser?.close()
  await server.close()
}
