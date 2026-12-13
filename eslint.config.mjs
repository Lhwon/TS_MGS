/**
 * 파일명: eslint.config.mjs
 * 설명: 렌더러와 Electron 및 검증 스크립트의 타입과 실행 오류 검사
 * 작성자: 이희원
 * 작성일자: 2026-12-12
 */
import ts from 'typescript-eslint'
import vue from 'eslint-plugin-vue'
import vueParser from 'vue-eslint-parser'

// 실제 실행되는 소스만 대상으로 지정하여 배포본과 생성된 캐시의 중복 검사 방지
const typed = [
  'src/**/*.ts',
  'electron/**/*.cts',
  'packages/map3d/**/*.ts',
  'packages/map3d/**/*.cts',
  'vite.config.ts',
]
const components = ['src/**/*.vue', 'scripts/**/*.vue']
const scripts = ['scripts/**/*.{cjs,mjs}', 'packages/map3d/**/*.{cjs,mjs}', 'eslint.config.mjs']

// TypeScript의 선언과 Vue 템플릿 참조를 함께 인식하는 검사
const unused = [
  'error',
  { ignoreRestSiblings: true, args: 'after-used', argsIgnorePattern: '^_', caughtErrors: 'none' },
]
const parserOptions = {
  project: ['./tsconfig.json', './tsconfig.electron.json'],
  tsconfigRootDir: import.meta.dirname,
  extraFileExtensions: ['.vue'],
}

export default [
  {
    files: [...scripts, ...typed, ...components, 'packages/map3d/**/*.mts'],
    rules: {
      'no-debugger': 'error',
      'no-dupe-keys': 'error',
      'no-unreachable': 'error',
      'no-async-promise-executor': 'error',
      'no-unsafe-finally': 'error',
      'no-self-assign': 'error',
      'no-dupe-else-if': 'error',
      'no-constant-binary-expression': 'error',
      'no-fallthrough': 'error',
      'no-unsafe-optional-chaining': 'error',
      'no-promise-executor-return': ['error', { allowVoid: true }],
    },
  },
  { files: scripts, rules: { 'no-unused-vars': unused } },
  {
    files: [...typed, ...components, 'packages/map3d/**/*.mts'],
    plugins: { '@typescript-eslint': ts.plugin },
    languageOptions: { parser: ts.parser },
    rules: {
      '@typescript-eslint/no-unused-vars': unused,
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/no-non-null-asserted-optional-chain': 'error',
      '@typescript-eslint/no-extra-non-null-assertion': 'error',
      '@typescript-eslint/no-duplicate-type-constituents': 'error',
    },
  },
  {
    files: [...typed, ...components, 'packages/map3d/**/*.mts'],
    languageOptions: { parserOptions },
    rules: {
      '@typescript-eslint/await-thenable': 'error',
      '@typescript-eslint/no-misused-promises': ['error', { checksVoidReturn: false }],
      '@typescript-eslint/no-unnecessary-type-assertion': 'error',
    },
  },
  {
    files: components,
    plugins: { vue },
    languageOptions: { parser: vueParser, parserOptions: { ...parserOptions, parser: ts.parser } },
    rules: {
      'vue/no-duplicate-attributes': 'error',
      'vue/no-unused-vars': 'error',
      'vue/valid-v-for': 'error',
      'vue/valid-v-model': 'error',
      'vue/no-side-effects-in-computed-properties': 'error',
      'vue/no-mutating-props': 'error',
      'vue/no-parsing-error': 'error',
    },
  },
]
