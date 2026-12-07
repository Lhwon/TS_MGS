/**
  ● 파일명: playwright.cjs
  ● 설명: 로컬 테스트와 실행 환경에서 공통으로 사용하는 Playwright 로딩
  ● 작성자: 이희원
  ● 작성일자: 2026-12-03
 */
const { homedir } = require('node:os')
const path = require('node:path')

// 실행 환경에서 지정한 Playwright 경로 우선 적용
const override = process.env.MGS_PLAYWRIGHT
if (override) {
  module.exports = require(override)
} else {
  // 프로젝트 설치 패키지 우선 조회
  let modulePath
  try {
    modulePath = require.resolve('playwright')
  } catch (cause) {
    if (cause.code !== 'MODULE_NOT_FOUND') throw cause
    modulePath = path.join(
      homedir(),
      '.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright',
    )
  }
  module.exports = require(modulePath)
}
