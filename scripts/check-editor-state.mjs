/**
 * 파일명: check-editor-state.mjs
 * 설명: 지도 편집 세션과 이력의 일관성 및 대규모 편집 비용 검증
 * 작성자: 이희원
 * 작성일자: 2026-12-12
 */

import assert from 'node:assert/strict'
import { createPinia, setActivePinia } from 'pinia'
import { createSSRApp, isProxy, watch } from 'vue'
import { renderToString } from 'vue/server-renderer'
import { createServer } from 'vite'

// 실제 앱과 같은 경로 해석으로 화면 없이 편집기 실행
const server = await createServer({
  server: { middlewareMode: true, watch: null, hmr: false },
  optimizeDeps: { noDiscovery: true },
})

/** 동일한 간격의 단방향 경로를 갖는 성능 측정 문서 반환 */
const fixture = (size) =>
  JSON.stringify({
    format: 'ts-mgs',
    version: 1,
    name: 'history',
    units: 'mm',
    ports: [],
    nodes: Array.from({ length: size }, (_, i) => ({
      id: i + 1,
      x: i * 500,
      y: 0,
      name: 'N' + (i + 1),
    })),
    edges: Array.from({ length: size - 1 }, (_, i) => ({
      id: 'E' + i,
      from: i + 1,
      to: i + 2,
      direction: 0,
    })),
  })

/** 독립 연산과 실제 편집 명령을 구분하여 중앙 실행 시간과 힙 사용량 측정 */
const measure = (editor, parseDocument) => {
  const input = fixture(8000)
  editor.load(input, 'perf.json')
  const times = {}
  const updates = { document: 0, visible: 0 }
  const stops = Object.keys(updates).map((key) =>
    watch(
      () => (key === 'document' ? editor.document : editor.visibleDocument),
      () => {
        updates[key]++
      },
      { flush: 'sync' },
    ),
  )
  /** 워밍업 이후 호출별 경과 시간 기록 */
  const timed = (key, run) => {
    const started = performance.now()
    const value = run()
    ;(times[key] ??= []).push(performance.now() - started)
    return value
  }
  const rounds = 15
  global.gc?.()
  const start = process.memoryUsage().heapUsed
  let peak = start
  for (let i = 0; i < rounds + 3; i++) {
    const source = editor.document
    const copy = timed('clone', () => structuredClone(source))
    copy.nodes[0].x -= 1
    const encoded = timed('encode', () => JSON.stringify(copy))
    timed('validate', () => parseDocument(encoded))
    assert.equal(
      timed('compare', () => JSON.stringify(source) === encoded),
      false,
    )
    timed('noop', () =>
      assert.equal(
        editor.commit(() => {}),
        false,
      ),
    )
    timed('edit', () => editor.updateNode(1, { x: copy.nodes[0].x }))
    timed('undo', () => editor.undo())
    assert.equal(editor.document, source)
    timed('redo', () => editor.redo())
    assert.equal(editor.document.nodes[0].x, copy.nodes[0].x)
    peak = Math.max(peak, process.memoryUsage().heapUsed)
  }
  stops.forEach((stop) => stop())
  assert.equal(updates.document, 3 * (rounds + 3))
  assert.equal(updates.visible, updates.document)
  global.gc?.()
  const retained = process.memoryUsage().heapUsed
  const medianMs = Object.fromEntries(
    Object.entries(times).map(([key, values]) => [key, values.slice(3).sort((a, b) => a - b)[7]]),
  )
  console.log(
    JSON.stringify({
      rounds,
      medianMs,
      updates,
      gc: !!global.gc,
      peakBytes: peak - start,
      retainedBytes: retained - start,
    }),
  )
}

try {
  const { useEditor } = await server.ssrLoadModule('/src/features/map-editor/model/editor.ts')
  const { parseDocument } = await server.ssrLoadModule('/src/entities/map/model/map.ts')
  const pinia = createPinia()
  setActivePinia(pinia)
  const editor = useEditor(pinia)
  assert.equal(useEditor(pinia), editor)
  if (process.argv.includes('--measure')) measure(editor, parseDocument)

  // 실패한 사례도 모두 수집하여 서로 독립적인 상태 전환 검증
  const failures = []
  /** 새 문서에서 검증을 시작하고 실패 원인 기록 */
  const check = async (name, run) => {
    editor.load(fixture(3), 'before.json')
    try {
      await run()
      console.log('PASS', name)
    } catch (error) {
      failures.push(name)
      console.error(name, error.message)
    }
  }
  await check('선택과 이력 분리', () => {
    assert.equal(isProxy(editor.document), false)
    editor.selectEdge('E1')
    assert.deepEqual(editor.selectedNodeIds, [])
    editor.selectedIds = [1, 2, 3]
    assert.equal(editor.selectedEdges.length, 2)
    editor.clearSelection()
    assert.ok(!editor.dirty && !editor.canUndo)
    editor.updateNode(1, { x: 10 })
    editor.undo()
    const original = editor.document
    assert.throws(() =>
      editor.commit((map) => {
        map.edges[0].to = 999
      }),
    )
    assert.equal(editor.document, original)
    assert.equal(
      editor.commit(() => {}),
      false,
    )
    assert.ok(editor.canRedo && !editor.dirty)
    editor.updateNode(1, { x: 5 })
    assert.ok(!editor.canRedo && editor.canUndo)
    editor.selectEdge('E1')
    editor.load(fixture(3), 'next.json')
    assert.ok(!editor.selectedEdge && !editor.dirty && !editor.canUndo && !editor.canRedo)
  })
  await check('저장 기준과 다른 이름 저장', () => {
    editor.projectToken = 'old'
    editor.updateNode(2, { x: 510 })
    editor.projectToken = 'new'
    editor.markSaved(editor.document, 'saved.json')
    assert.equal(editor.dirty, false)
    editor.undo()
    assert.ok(editor.dirty)
    assert.equal(editor.sourceName, 'saved.json')
    assert.equal(editor.projectToken, 'new')
    editor.redo()
    assert.equal(editor.dirty, false)
    editor.updateNode(1, { x: 20 })
    editor.undo()
    assert.equal(editor.dirty, false)
  })
  await check('생성 초안 경계', () => {
    const original = editor.document
    editor.importGeneratedMap({ ...original, name: 'draft' })
    editor.selectEdge('E0')
    assert.ok(editor.dirty)
    editor.undo()
    assert.equal(editor.document, original)
    assert.ok(!editor.dirty && !editor.selectedEdge)
    editor.redo()
    assert.equal(editor.sourceName, 'draft.jmapx')
    assert.ok(editor.dirty)
  })
  await check('오래된 저장 기준 거부', () => {
    const stale = editor.document
    editor.updateNode(2, { x: 700 })
    editor.markSaved(stale, 'stale.json')
    assert.equal(editor.sourceName, 'before.json')
    assert.ok(editor.dirty)
  })
  await check('중첩 변경 원자성', () => {
    const before = editor.document
    assert.throws(() => editor.commit(() => editor.updateNode(1, { x: 22 })))
    assert.equal(editor.document, before)
    assert.ok(!editor.canUndo && !editor.dirty)
  })
  await check('재채번 후 동일 노드 선택 유지', () => {
    const map = JSON.parse(fixture(3))
    map.nodes[2].id = 8
    map.edges[1].to = 8
    editor.load(JSON.stringify(map), 'gap.json')
    editor.selectedId = 8
    editor.selectedIds = [1, 8]
    editor.renumberNodeIds()
    assert.deepEqual(editor.selectedNodeIds, [1, 3])
    editor.undo()
    assert.equal(editor.selectedId, 8)
    assert.deepEqual(editor.selectedNodeIds, [1, 8])
    editor.redo()
    assert.deepEqual(editor.selectedNodeIds, [1, 3])
  })
  await check('선택한 빈 번호 범위만 정리하고 다른 공백과 참조 보존', () => {
    const map = JSON.parse(fixture(3))
    map.nodes[1].id = 4
    map.nodes[2].id = 9
    map.edges[0].to = 4
    map.edges[1].from = 4
    map.edges[1].to = 9
    editor.load(JSON.stringify(map), 'gap.json')
    editor.selectedId = 9
    editor.renumberNodeIds({ start: 6, end: 7 })
    assert.deepEqual(
      editor.document.nodes.map((node) => node.id),
      [1, 4, 7],
    )
    assert.equal(editor.selectedId, 7)
    assert.equal(editor.document.edges[1].to, 7)
    assert.throws(() => editor.renumberNodeIds({ start: 2, end: 5 }))
    assert.throws(() => editor.renumberNodeIds({ start: 8, end: 9 }))
    editor.undo()
    assert.equal(editor.selectedId, 9)
    editor.redo()
    assert.equal(editor.selectedId, 7)
  })
  await check('동일 이름의 다른 초안으로 전환', () => {
    const context = editor.captureMapContext()
    const draft = { ...editor.document, name: 'same' }
    editor.importGeneratedMap(draft)
    editor.importGeneratedMap(draft)
    const isCurrent = editor.captureMapContext()
    const revision = editor.mapRevision
    editor.undo()
    assert.equal(context(), false)
    assert.equal(isCurrent(), false)
    assert.ok(editor.mapRevision > revision)
    editor.redo()
    assert.equal(isCurrent(), false)
  })
  await check('경로 분할 및 노드 삭제의 원자성', () => {
    editor.insertPathNodes('E0', 1, [100, 300])
    assert.equal(editor.document.nodes.length, 5)
    assert.equal(editor.selectedId, 4)
    editor.undo()
    assert.equal(editor.document.nodes.length, 3)
    assert.ok(!editor.canUndo)
    editor.selectedId = 2
    editor.drawingOptions.autoConnectDelete = true
    editor.removeSelected()
    assert.equal(editor.document.edges.length, 1)
    assert.deepEqual(
      editor.document.edges.map(({ from, to }) => [from, to]),
      [[1, 3]],
    )
    editor.undo()
    assert.equal(editor.document.edges.length, 2)
    editor.drawingOptions.autoConnectDelete = false
  })
  await check('이력 한도', () => {
    for (let i = 1; i <= 52; i++) editor.updateNode(1, { x: i })
    for (let i = 0; i < 51; i++) editor.undo()
    assert.equal(editor.document.nodes[0].x, 2)
    assert.equal(editor.canUndo, false)
  })
  // 운영체제 대화상자를 대기 상태로 두고 실제 파일 Composable의 결과 수락 조건 검증
  const { useMapFiles } = await server.ssrLoadModule(
    '/src/features/map-editor/model/useMapFiles.ts',
  )
  const { feedback } = await server.ssrLoadModule('/src/shared/lib/feedback.ts')
  globalThis.document = { title: '' }
  globalThis.window = { desktop: { apiVersion: 2 } }
  let files
  const app = createSSRApp({
    setup() {
      files = useMapFiles()
      return () => null
    },
  })
  app.use(pinia)
  await renderToString(app)
  await check('새 지도에서 활성 프로젝트 유지', async () => {
    editor.projectToken = 'P'
    editor.projectSelection = { token: 'P', project: 'test' }
    const creation = files.create()
    assert.equal(feedback.value.title, '지도 초기화')
    feedback.value.finish('apply')
    await creation
    assert.equal(editor.activeProject?.token, 'P')
    assert.ok(!editor.dirty && !editor.canUndo)
  })
  await check('비동기 파일 열기 결과 격리', async () => {
    const pending = Promise.withResolvers()
    window.desktop.openMap = () => pending.promise
    const opening = files.open()
    feedback.value.finish('apply')
    await new Promise((resolve) => {
      setImmediate(resolve)
    })
    assert.equal(editor.fileBusy, true)
    editor.load(fixture(3), 'another.json')
    pending.resolve({ name: 'stale.json', content: fixture(1) })
    await opening
    assert.equal(editor.sourceName, 'another.json')
    assert.equal(editor.document.nodes.length, 3)
  })
  await check('지도 부속 파일 형식 오류 시 원본과 세션 유지', async () => {
    const snapshot = editor.document
    const token = editor.projectToken
    window.desktop.openMap = async () => ({
      name: 'invalid.json',
      content: fixture(1),
      token: 'other',
      areaFiles: { Bay: 123 },
    })
    const opening = files.open()
    feedback.value.finish('apply')
    await opening
    assert.equal(feedback.value.kind, 'error')
    feedback.value.finish('apply')
    assert.equal(editor.document, snapshot)
    assert.equal(editor.projectToken, token)
    assert.match(editor.message, /부속 파일 형식/)
  })
  await check('저장 취소 시 기존 상태 유지', async () => {
    window.desktop.saveMap = async () => undefined
    editor.updateNode(1, { x: 10 })
    const snapshot = editor.document
    assert.notEqual(await files.save(), true)
    assert.ok(editor.dirty && editor.canUndo && !editor.fileBusy)
    assert.equal(editor.document, snapshot)
  })
  await check('저장 대기 중 토큰 교체', async () => {
    const pending = Promise.withResolvers()
    window.desktop.saveMap = () => pending.promise
    editor.projectToken = 'A'
    editor.updateNode(1, { x: 22 })
    const result = files.save()
    assert.ok(editor.fileBusy)
    editor.projectToken = 'B'
    pending.resolve({ token: 'A', name: 'old.json' })
    assert.notEqual(await result, true)
    assert.equal(editor.projectToken, 'B')
    assert.ok(editor.dirty && !editor.fileBusy)
  })
  await check('프로젝트 열기 대기 중 지도 교체', async () => {
    const pending = Promise.withResolvers()
    window.desktop.openMapFolder = () => pending.promise
    const result = files.chooseProject()
    await new Promise((resolve) => {
      setImmediate(resolve)
    })
    assert.equal(editor.fileBusy, true)
    editor.newMap()
    const next = editor.document
    pending.resolve({ token: 'A', project: 'stale' })
    assert.equal(await result, false)
    assert.equal(editor.document, next)
  })
  assert.deepEqual(failures, [])
} finally {
  await server.close()
}
