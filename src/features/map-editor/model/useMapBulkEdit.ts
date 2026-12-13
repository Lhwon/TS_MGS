/**
 * 파일명: useMapBulkEdit.ts
 * 설명: 지도 편집 범위에 따른 속성, 위치 및 연결 구조 일괄 변경
 * 작성자: 이희원
 * 작성일자: 2026-12-12
 */
import { reactive, ref, type Ref } from 'vue'
import type { RunOperation } from './useMapOperations.ts'
import { useEditor } from '@/features/map-editor/model/editor.ts'
import { NODE_FLAGS } from '@/entities/map/model/controls.ts'
import { createGrid } from '@/features/map-editor/model/grid.ts'
import { assignRealIds } from '@/features/map-editor/model/realIds.ts'
import { applyAutomaticControls } from '@/features/map-editor/model/automaticControls.ts'

/** 현재 작업의 대상 ID와 공통 실행 정책을 사용하는 일괄 변경 명령 구성 */
export const useMapBulkEdit = (
  scope: Ref<string>,
  ids: Readonly<Ref<number[]>>,
  run: RunOperation,
  confirmDelete: (count: number) => Promise<boolean>,
) => {
  const editor = useEditor()
  const flags = reactive<Record<string, number>>({})
  const numbers = reactive<Record<string, string>>({})
  const control = ref('manualDegree')
  const controlValue = ref(0)
  const realIds = reactive<{
    start: number
    step: number
    order: 'id' | 'xy' | 'yx'
    insert: boolean
  }>({ start: 1, step: 1, order: 'id', insert: false })
  const automaticAction = ref('spin-junction')
  const grid = editor.gridOptions
  const spacing = ref(1000)
  const dx = ref(0)
  const dy = ref(0)
  /** 원본 Control Map Data의 선택 명령을 전체 지도에 하나의 이력으로 반영하는 자동 설정 */
  const applyAutomatic = () =>
    run(() => {
      editor.commit((map) =>
        Object.assign(map, applyAutomaticControls(map, automaticAction.value, editor.legacySource)),
      )
      return '전체 지도 자동 제어 설정 적용'
    })
  /** 선택한 속성만 일괄 적용하여 서로 다른 기존 값을 유지하는 노드 편집 */
  const applyNodes = () =>
    run(() => {
      if (!ids.value.length) throw new Error('노드를 선택하세요.')
      const target = new Set(ids.value)
      editor.commit((map) => {
        for (const node of map.nodes)
          if (target.has(node.id)) {
            for (const field of NODE_FLAGS)
              if (flags[field.key] !== undefined && flags[field.key] !== -1)
                node[field.key] = flags[field.key] === 1
            for (const key of [
              'property',
              'addressType',
              'safetyDistance',
              'safetyViewDistance',
            ] as const)
              if (numbers[key]?.trim()) {
                const value = Number(numbers[key])
                if (!Number.isSafeInteger(value) || value < 0)
                  throw new Error('속성은 영 이상의 정수로 입력하세요.')
                node[key] = value
              }
          }
      })
      return `${target.size}개 노드 속성 적용`
    })
  /** 노드와 연결 포트의 상대 위치를 유지하는 이동 */
  const move = () =>
    run(() => {
      if (!ids.value.length) throw new Error('노드를 선택하세요.')
      editor.moveNodes(ids.value, Number(dx.value), Number(dy.value))
      return `${ids.value.length}개 노드 이동`
    })
  /** 지정 범위에서 끝점과 분기를 보존하는 직선 간격 적용 */
  const subdivide = () =>
    run(() => {
      if (scope.value === 'selection' && !ids.value.length) throw new Error('노드를 선택하세요.')
      const output = editor.applyPathSpacing(
        Number(spacing.value),
        scope.value === 'all' || editor.selectedEdge ? undefined : ids.value,
        scope.value === 'selection' && editor.selectedEdge ? [editor.selectedEdge.id] : undefined,
      )
      return `노드 ${output.added}개 추가 · 직선 ${output.changed}개 분할 · 곡선 원형 유지`
    })
  /** 선택 노드 사이의 경로에 방향별 운행 제어값을 일괄 적용하는 경로 편집 */
  const applyControls = () =>
    run(() => {
      const target = new Set(ids.value)
      const edgeId = scope.value === 'selection' ? editor.selectedEdge?.id : undefined
      let count = 0
      const value = Number(controlValue.value)
      if (!Number.isSafeInteger(value)) throw new Error('제어값은 정수로 입력하세요.')
      editor.commit((map) => {
        for (const edge of map.edges)
          if (
            edgeId !== undefined ? edge.id === edgeId : target.has(edge.from) && target.has(edge.to)
          ) {
            edge.controls ??= {}
            for (const direction of ['forward', 'backward'] as const) {
              if (direction === 'backward' && (edge.direction ?? 1) === 0) continue
              edge.controls[direction] ??= {}
              edge.controls[direction][control.value] = value
            }
            count++
          }
      })
      return `경로 ${count}개 제어값 적용`
    })
  /** 입력한 행과 열 및 간격으로 직교 노드를 생성하는 격자 적용 */
  const generateGrid = () =>
    run(() => {
      const map = createGrid(
        editor.document,
        Object.fromEntries(
          Object.entries(grid).map(([key, value]) => [key, Number(value)]),
        ) as typeof grid,
      )
      editor.commit((document) => Object.assign(document, map))
      return '격자 생성 완료'
    })
  /** 선택 범위의 Real ID를 순서와 삽입 옵션에 따라 지정하는 실제 식별자 적용 */
  const applyRealIds = () =>
    run(() => {
      const output = assignRealIds(editor.document, ids.value, {
        start: Number(realIds.start),
        step: Number(realIds.step),
        order: realIds.order,
        insert: realIds.insert,
      })
      editor.commit((map) => Object.assign(map, output.map))
      return `실제 노드 ${output.changed}개 Real ID 적용`
    })
  /** 선택한 연결 구조를 보존하는 복제와 종속 참조를 함께 정리하는 삭제 */
  const editSelection = async (operation: 'duplicate' | 'delete') => {
    const selected = ids.value
    const current = editor.captureMapContext()
    if (
      operation === 'delete' &&
      selected.length &&
      (!(await confirmDelete(selected.length)) || !current() || ids.value !== selected)
    )
      return run(() => undefined)
    return run(() => {
      if (!ids.value.length) throw new Error('노드를 선택하세요.')
      editor.applyNodeSelectionEdit(ids.value, {
        operation,
        dx: Number(dx.value),
        dy: Number(dy.value),
      })
      return operation === 'delete' ? '선택 노드 삭제 완료' : '선택 연결 구조 복제 완료'
    })
  }

  return {
    flags,
    numbers,
    control,
    controlValue,
    realIds,
    automaticAction,
    grid,
    spacing,
    dx,
    dy,
    applyAutomatic,
    applyNodes,
    move,
    subdivide,
    applyControls,
    generateGrid,
    applyRealIds,
    editSelection,
  }
}
