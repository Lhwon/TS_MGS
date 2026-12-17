/**
 * 파일명: useSelectionDraft.ts
 * 설명: 선택 편집 범위와 입력 초안의 수명 및 트랜잭션 실행 관리
 * 작성자: 이희원
 * 작성일자: 2026-12-12
 */
import { userMessage } from '@/shared/lib/feedback.ts'
import { computed, reactive, ref, watch, type Ref } from 'vue'
import { nextPortUid } from './portDraft.ts'
import { MAX_PORTS } from '@/entities/map/model/map.ts'
import { repairPortGroups } from '@/entities/map/model/repairReferences.ts'
import type { useEditor } from './editor.ts'
import {
  selectionFields,
  fieldValue,
  patchSelection,
  hasMixedValues,
  type Field,
  type FieldAction,
  type Side,
  type Mode,
} from './selectionFields.ts'
export const tabs = {
  node: ['Node Setting', 'Node Shift'],
  path: ['Main', 'Advanced', 'ODS Field'],
  port: ['Main', 'Shape', 'Setting', 'Bay'],
}

/**
 * 편집을 시작한 지도와 선택 범위 안에서만 적용할 입력 세션 구성
 * @param editor 현재 지도 편집기
 * @param mode 대화상자에서 선택한 편집 종류
 * @param groupId 그룹 편집창에서 한정한 포트 그룹 식별자
 */
export const useSelectionDraft = (
  editor: ReturnType<typeof useEditor>,
  mode: Ref<Mode | null>,
  groupId?: string,
) => {
  const tab = ref('')
  const side = ref<Side>('all')
  const portSetting = ref('Basic')
  const message = ref('')
  const error = ref('')
  const values = reactive<Record<string, string | number | null>>({})
  const shift = reactive({ x: 0, y: 0, target: '', clear: false })
  const portCreate = reactive({ prefix: '', suffix: 'number', start: 1 })
  const excluded = ref(new Set<string>())
  const members = computed(
    () => new Set(editor.document.portGroups?.find((item) => item.id === groupId)?.portIds),
  )
  const selected = computed(() => {
    if (groupId === undefined) return new Set(editor.selectedNodeIds)
    return new Set(
      editor.document.ports
        .filter((port) => members.value.has(port.id) && !excluded.value.has(port.id))
        .map((port) => port.nodeId),
    )
  })
  const nodes = computed(() => editor.document.nodes.filter((node) => selected.value.has(node.id)))
  const realIds = computed(
    () => new Map(editor.document.nodes.map((node) => [node.id, node.realId])),
  )
  const edges = computed(() => editor.selectedEdges)
  const ports = computed(() =>
    editor.document.ports.filter(
      (port) =>
        !excluded.value.has(port.id) &&
        (groupId !== undefined
          ? members.value.has(port.id)
          : selected.value.has(port.nodeId) || port.id === editor.selectedPortId),
    ),
  )
  const portGroups = computed(() => {
    const ids = new Set(ports.value.map((port) => port.id))
    return (editor.document.portGroups ?? []).filter((group) =>
      group.portIds.some((id) => ids.has(id)),
    )
  })
  const rows = computed(() =>
    mode.value === 'node'
      ? nodes.value.map((node) => ({
          id: String(node.id),
          nodeId: node.id,
          label: `N${node.id} · Real ID ${node.realId ?? '—'}`,
        }))
      : mode.value === 'path'
        ? edges.value.map((edge) => ({
            id: edge.id,
            nodeId: edge.from,
            label: `N${edge.from} ${edge.direction === 1 ? '↔' : '→'} N${edge.to} · Real ID ${realIds.value.get(edge.from) ?? '—'} / ${realIds.value.get(edge.to) ?? '—'}`,
          }))
        : ports.value.map((port) => ({
            id: port.id,
            nodeId: port.nodeId,
            label: port.name ? `${port.id} · ${port.name}` : port.id,
          })),
  )

  let current: (() => boolean) | undefined
  const fields = computed(() =>
    mode.value ? selectionFields(mode.value, tab.value, portSetting.value) : [],
  )
  const keys = computed(() => new Set(rows.value.map((row) => row.id)))
  const mixed = computed(
    () =>
      new Set(
        fields.value
          .filter(
            (f) =>
              mode.value &&
              hasMixedValues(editor.document, mode.value, keys.value, side.value, f.key),
          )
          .map((f) => f.key),
      ),
  )
  /** 대상 전환 시 기존 입력값이 새 선택 범위에 적용되지 않도록 초안 초기화 */
  const reset = () => {
    Object.keys(values).forEach((key) => delete values[key])
    Object.assign(shift, { x: 0, y: 0, target: '', clear: false })
    Object.assign(portCreate, { prefix: '', suffix: 'number', start: 1 })
  }
  const speedMetres = computed(() =>
    values.controlSpeed == null || values.controlSpeed === ''
      ? ''
      : Math.round(Number(values.controlSpeed) * 0.6),
  )
  /** 원본 속도 입력의 미터 분당 값을 센티미터 초당 정수로 변환 */
  const assignSpeedMetres = (value: string) => {
    values.controlSpeed = value.trim() ? Math.trunc((Number(value) * 100) / 60) : ''
  }
  /** 검증을 통과한 작업만 한 번의 편집 이력으로 기록하는 실행 */
  const run = (action: () => void, detail: string, hasTarget = rows.value.length > 0) => {
    error.value = message.value = ''
    try {
      if (!current?.()) throw new Error('편집 중 지도가 변경되었습니다. 대상을 다시 선택하세요.')
      editor.requireEditable()
      if (!hasTarget) throw new Error('지도에서 편집할 대상을 선택하세요.')
      const before = editor.document
      action()
      current = editor.captureMapContext()
      message.value = editor.message =
        before === editor.document ? '변경할 내용이 없습니다.' : detail
    } catch (cause) {
      error.value = userMessage(
        cause,
        '선택 항목을 변경할 수 없습니다. 대상과 입력값을 확인해 주세요.',
      )
    }
  }

  /** 하나의 필드 적용을 한 번의 편집 이력으로 처리 */
  const apply = (field: Field, action: FieldAction = 'set') =>
    run(() => {
      const kind = mode.value
      if (!kind) return
      const value = action === 'clear' ? '' : fieldValue(field, values[field.key])
      const patch = { mode: kind, keys: keys.value, side: side.value, action, field, value }
      editor.commit((map) => patchSelection(map, patch))
    }, field.label + ' · 선택 항목에 적용')
  /** 선택 노드를 동일 거리 또는 한 축의 고정 좌표로 이동 */
  const move = (axis?: 'x' | 'y') =>
    run(() => {
      const ids = nodes.value.map((node) => node.id)
      if (!axis) editor.moveNodes(ids, Number(shift.x), Number(shift.y))
      else {
        if (!String(shift.target).trim() || !Number.isSafeInteger(Number(shift.target)))
          throw new Error('맞출 좌표를 정수로 입력하세요.')
        editor.alignNodes(ids, axis, Number(shift.target))
      }
      if (shift.clear) editor.clearSelection()
    }, '선택 노드 이동 완료')
  /** 선택 노드에 접두사와 원본 식별자 규칙을 적용하는 포트 추가 */
  /** 중복 번호와 크기 검사 후 전체 포트 일괄 생성 */
  const addPorts = () =>
    run(
      () => {
        const prefix = portCreate.prefix.trim()
        if (!prefix || /[\t\r\n]/.test(prefix)) throw new Error('Port ID 접두사를 입력하세요.')
        const count = nodes.value.length
        if (editor.document.ports.length + count > MAX_PORTS)
          throw new Error('원본 포트 개수 제한을 초과합니다.')
        const start = Number(portCreate.start)
        if (portCreate.suffix === 'number' && (!Number.isSafeInteger(start) || start < 0))
          throw new Error('시작 번호는 0 이상의 정수로 입력하세요.')
        const firstUid = nextPortUid(editor.document, editor.legacySource?.content)
        const byId = new Map(nodes.value.map((node) => [node.id, node]))
        const portIds = new Set(editor.document.ports.map((port) => port.id))
        /** 입력값이 없는 포트 좌표에 기존 위치 적용 */
        const portPosition = (key: string, fallback: number) => {
          const field = { key, label: key }
          return values[key] === undefined ? fallback : Number(fieldValue(field, values[key]))
        }
        const x = portPosition('offsetX', 0)
        const y = portPosition('offsetY', 1000)
        const width = portPosition('width', 1000)
        const height = portPosition('height', 1000)
        if (width < 0 || height < 0) throw new Error('포트 크기는 0 이상이어야 합니다.')
        const additions = [...selected.value].map((id, index) => {
          const node = byId.get(id)
          if (!node) throw new Error('선택한 노드를 찾을 수 없습니다.')
          const uid = firstUid + index
          const suffix =
            portCreate.suffix === 'uid'
              ? uid
              : portCreate.suffix === 'real'
                ? node.realId
                : start + index
          if (!Number.isSafeInteger(suffix) || suffix === undefined || suffix < 0)
            throw new Error(`N${id}의 접미 번호를 확인하세요.`)
          const portId = `${prefix}_${suffix}`
          if (portIds.has(portId)) throw new Error(`중복 Port ID ${portId}`)
          portIds.add(portId)
          return {
            id: portId,
            uid,
            nodeId: id,
            name: String(values.name ?? ''),
            x: node.x + x,
            y: node.y + y,
            width,
            height,
            floor: portPosition('floor', 1),
            fontSize: 40,
            nameDistance: 100,
            namePosition: 0,
            nameDirection: 0,
          }
        })
        editor.commit((map) => {
          map.ports.push(...additions)
          if (groupId !== undefined) {
            const owner = map.portGroups?.find((item) => item.id === groupId)
            if (!owner) throw new Error('편집 중인 그룹이 없습니다.')
            owner.portIds.push(...additions.map((port) => port.id))
          }
        })
      },
      `포트 ${nodes.value.length}개 추가 완료`,
      nodes.value.length > 0,
    )
  /** 확인이 끝난 선택 항목 삭제 */
  const deleteRows = () => {
    run(() => {
      if (mode.value === 'node') {
        editor.applyNodeSelectionEdit(
          nodes.value.map((node) => node.id),
          { operation: 'delete' },
        )
        return
      }
      editor.commit((map) => {
        if (mode.value !== 'port') return
        const ids = new Set(ports.value.map((port) => port.id))
        map.ports = map.ports.filter((port) => !ids.has(port.id))
        repairPortGroups(map)
      })
    }, '선택 항목 삭제 완료')
  }

  /** 선택 포트의 그룹 참조 제거 */
  const deleteGroups = () => {
    const groups = new Set(portGroups.value.map((group) => group.id))
    run(
      () =>
        editor.commit((map) => {
          map.portGroups = (map.portGroups ?? []).filter((group) => !groups.has(group.id))
        }),
      `포트 그룹 ${groups.size}개 삭제 완료`,
    )
  }
  /** 지도에서 선택한 노드와 포트를 함께 초기화하는 목록 비우기 */
  const clear = () => {
    if (groupId !== undefined) {
      excluded.value = new Set(members.value)
      return
    }
    editor.clearSelection()
    if (mode.value === 'port') editor.selectedPortId = null
    excluded.value = new Set()
  }

  watch(
    [() => editor.projectToken, () => editor.mapRevision, () => editor.document],
    ([token, revision], [lastToken, lastRevision]) => {
      if (!mode.value || current?.()) return
      if (token !== lastToken || revision !== lastRevision) {
        mode.value = null
        editor.message = '지도가 변경되어 이전 선택 편집을 닫았습니다.'
        return
      }
      // 같은 지도 내 외부 편집과 실행 취소에서는 팝업을 유지하고 입력만 폐기
      reset()
      excluded.value = new Set()
      current = editor.captureMapContext()
      error.value = ''
      message.value = '지도 변경으로 입력값을 초기화했습니다.'
    },
  )
  watch(
    () =>
      mode.value
        ? JSON.stringify([editor.selectedNodeIds, editor.selectedEdge?.id, editor.selectedPortId])
        : '',
    reset,
  )
  watch(
    mode,
    (value) => {
      reset()
      current = value ? editor.captureMapContext() : undefined
      if (!value) return

      tab.value = tabs[value][0]
      side.value = 'all'
      portSetting.value = 'Basic'
      excluded.value = new Set()

      message.value = error.value = ''
    },
    { immediate: true },
  )

  return {
    tab,
    side,
    portSetting,
    message,
    error,
    values,
    shift,
    portCreate,
    excluded,
    selected,
    nodes,
    portGroups,
    rows,
    fields,
    speedMetres,
    assignSpeedMetres,
    apply,
    move,
    addPorts,
    deleteRows,
    deleteGroups,
    clear,
    mixed,
  }
}
