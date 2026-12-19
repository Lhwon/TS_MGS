/**
 * 파일명: ribbon.mjs
 * 설명: 상단 리본과 화면 너비에 따라 이동하는 더보기 명령의 공통 조작
 * 작성자: 이희원
 * 작성일자: 2026-12-19
 */

/** 탭 전환 후 너비에 따른 명령 재배치 대기 */
const settle = (page) =>
  page.evaluate(
    () =>
      new Promise((done) => {
        requestAnimationFrame(() => requestAnimationFrame(done))
      }),
  )

/** 지도 파일 탭에서 화면에 표시되거나 더보기로 이동한 명령 실행 */
export const clickMapFile = async (page, id) => {
  await page.locator('[data-ribbon-tab="File"]').click()
  await settle(page)

  const command = page.locator('[data-tool="' + id + '"]:visible')
  if (!(await command.isVisible())) await page.getByTestId('ribbon-overflow').click()
  await command.click()
}

/** 리본 본문과 더보기에서 명령 식별자 및 실행 제한 상태 수집 */
export const readRibbon = async (page) => {
  await settle(page)
  const overflow = page.getByTestId('ribbon-overflow')
  const more = await overflow.isVisible()
  const list = page.locator('.v-list:visible').filter({ has: page.locator('[data-tool]') })

  if (more) {
    await overflow.click()
    await list.waitFor()
  }

  const items = await page
    .locator('.ribbon-body [data-tool]:visible, .v-list [data-tool]:visible')
    .evaluateAll((buttons) =>
      buttons.map((item) => ({
        id: item.dataset.tool,
        disabled: item.matches(':disabled, .v-list-item--disabled, [aria-disabled="true"]'),
      })),
    )

  if (more) {
    await page.keyboard.press('Escape')
    await list.waitFor({ state: 'hidden' })
  }
  return items
}
