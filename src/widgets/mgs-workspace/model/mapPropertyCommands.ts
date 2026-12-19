/**
 * 파일명: mapPropertyCommands.ts
 * 설명: 영역 및 선택 속성 편집기의 검증과 적용을 공통 명령에 연결
 * 작성자: 이희원
 * 작성일자: 2026-12-13
 */
import { confirmAction } from '@/shared/lib/feedback.ts'
import { createGrid } from '@/features/map-editor/model/grid.ts'
import { findNearbyNodes } from '@/features/map-editor/model/nearby.ts'
import { assignRealIds } from '@/features/map-editor/model/realIds.ts'
import {
  applyAutomaticControls,
  MAP_CONTROL_ACTIONS,
} from '@/features/map-editor/model/automaticControls.ts'
import { createPortGroup, syncPortGroup } from '@/entities/map/model/editing.ts'
import { emptyAreas } from '@/entities/map/model/areas.ts'
import { areaFields, commitAreas, patchAreaRow } from '@/features/map-editor/model/areaEditing.ts'
import type { useEditor } from '@/features/map-editor/model/editor.ts'
import {
  selectionFields,
  fieldValue,
  patchSelection,
  type Mode,
} from '@/features/map-editor/model/selectionFields.ts'
import { defineAppCommand, type AppCommand } from '@/shared/lib/input/commands.ts'

// 실제 속성 편집기의 탭별 필드와 같은 키만 제공
const modes = { type: 'string', enum: ['node', 'path', 'port'] } as const
const numbers = { type: 'array', items: { type: 'number' }, maxItems: 200 } as const
const tabs = {
  node: ['Main'],
  path: ['Main', 'ODS Field', 'Other'],
  port: ['Main', 'Shape', 'Bay'],
}

/**
 * 편집 대상별 속성과 방향 적용 범위를 확인하기 위한 목록 구성
 * @param mode 지도 객체 분류
 * @returns 화면과 동일한 입력 정의
 */
const fieldsFor = (mode: Mode) => {
  const fields = tabs[mode].flatMap((tab) => selectionFields(mode, tab, ''))
  if (mode === 'port')
    for (const setting of ['Height', 'Depth', 'CMD', 'Other'])
      fields.push(...selectionFields(mode, 'Settings', setting))
  // 연결 방향과 후진은 대상 범위 검사 및 사전 조회가 있는 전용 명령으로만 편집
  return fields.filter((field) => !['direction', 'drivingType', 'reverse'].includes(field.key))
}

/**
 * 작업 시점의 편집 가능 조건과 도움말을 포함한 공통 명령 구성
 * @param editor 현재 지도 편집기
 * @param busy 파일 작업 여부
 * @returns 속성 조회 및 변경 명령
 */
export const mapPropertyCommands = (
  editor: ReturnType<typeof useEditor>,
  busy: boolean,
): AppCommand[] => {
  const reason = busy ? '파일 작업 진행 중' : editor.editBlockReason
  const access = {
    category: '2D/Data',
    effect: 'edit',
    available: !reason,
    unavailableReason: reason || undefined,
  } as const

  /**
   * 일괄 변경 승인 중 원본 지도 교체와 권한 변경 방지
   * @param message 사용자에게 확인할 변경 범위
   * @returns 원본 문서에 대한 승인 여부
   */
  const approveBatch = async (message: string) => {
    const current = editor.captureMapContext()
    if (!(await confirmAction({ title: '지도 일괄 변경', message, action: '적용', danger: true })))
      return false
    if (!current()) throw Error('지도가 변경되었습니다. 적용 대상을 다시 확인하세요.')
    editor.requireEditable()
    return true
  }

  return [
    defineAppCommand({
      ...access,
      id: 'map.grid',
      label: '격자 노드 생성',
      description:
        '기존 지도에 행, 열과 X/Y 간격 및 시작 좌표(mm)로 직교 격자 추가. 중복 좌표와 개수 제한 검사',
      resolves: ['map.ribbon.BT_make_grid'],
      parameters: {
        rows: { type: 'number', minimum: 1 },
        columns: { type: 'number', minimum: 1 },
        spacingX: { type: 'number', minimum: 1, description: '가로 간격(mm)' },
        spacingY: { type: 'number', minimum: 1, description: '세로 간격(mm)' },
        x: { type: 'number' },
        y: { type: 'number' },
      },
      required: ['rows', 'columns', 'spacingX', 'spacingY', 'x', 'y'],
      /** 창에서 사용하는 생성 및 중복 검사 결과를 단일 이력으로 반영 */
      run: (options) => {
        editor.requireEditable()
        const before = editor.document
        if (before.units !== 'mm') throw Error('실측 지도에서만 격자를 추가할 수 있습니다.')
        const grid = createGrid(before, options)
        editor.commit((map) => Object.assign(map, grid))
        return {
          nodesAdded: editor.document.nodes.length - before.nodes.length,
          edgesAdded: editor.document.edges.length - before.edges.length,
        }
      },
    }),
    defineAppCommand({
      id: 'map.nearby',
      label: '근접 노드 검사',
      category: '2D/Data',
      effect: 'view',
      description:
        '지정한 반경(mm) 이내의 노드 쌍 수와 가장 가까운 상대 노드 및 거리 조회. 선택 상태 유지',
      resolves: ['map.ribbon.BT_check_closer_node'],
      parameters: { radius: { type: 'number', minimum: 0, maximum: 1e8 } },
      required: ['radius'],
      /** 대량 조회로 대화 기록이 넘치지 않도록 전체 건수와 일부 상세 정보 구분 */
      run: ({ radius }) => {
        const { nodes, pairs } = findNearbyNodes(editor.document, radius)
        return { pairs, total: nodes.length, nodes: nodes.slice(0, 200) }
      },
    }),
    defineAppCommand({
      ...access,
      id: 'map.real-ids',
      label: '노드 Real ID 일괄 지정',
      description:
        '지정한 실제 노드를 정렬해 Real ID 지정. insert가 참이면 범위 밖의 번호도 이동 가능. 승인 필요',
      resolves: ['map.ribbon.BT_set_real_id_in_area'],
      parameters: {
        nodeIds: numbers,
        start: { type: 'number', minimum: 1 },
        step: { type: 'number', minimum: 1 },
        order: { type: 'string', enum: ['id', 'xy', 'yx'] },
        insert: { type: 'boolean' },
      },
      required: ['nodeIds', 'start', 'step', 'order', 'insert'],
      /** 누락된 대상에 대한 부분 채번을 차단하고 기존 오프셋 동기화 규칙 적용 */
      run: async ({ nodeIds, ...options }, commit) => {
        const actual = new Set(
          editor.document.nodes
            .filter((node) => !node.virtual && !node.curve)
            .map((node) => node.id),
        )
        if (new Set(nodeIds).size !== nodeIds.length || nodeIds.some((id) => !actual.has(id)))
          throw Error('중복 없는 실제 노드 목록이 필요합니다.')
        const output = assignRealIds(editor.document, nodeIds, options)
        const changes = output.map.nodes.filter(
          (node, index) => node.realId !== editor.document.nodes[index]?.realId,
        ).length
        if (!changes) return { commandStatus: 'noop' }
        if (
          !(await approveBatch(
            '노드 ' +
              changes +
              '개의 Real ID를 변경합니다.' +
              (options.insert ? ' 기존 번호 밀기 포함' : ''),
          ))
        )
          return { commandStatus: 'cancelled' }
        commit(() => editor.commit((map) => Object.assign(map, output.map)))
        return { changed: changes }
      },
    }),
    defineAppCommand({
      ...access,
      id: 'map.automatic-controls',
      label: 'Control Map Data 적용',
      description: '전체 지도 회전 및 목표 전송과 명령 유지 설정. 승인 후 선택 작업 하나를 적용',
      resolves: ['map.ribbon.BT_control_map_data'],
      parameters: {
        action: { type: 'string', enum: MAP_CONTROL_ACTIONS.map((item) => item.value) },
      },
      required: ['action'],
      /** 편집기와 동일한 자동 제어 목록 및 원본 지도 참조 사용 */
      run: async ({ action }, commit) => {
        const selected = MAP_CONTROL_ACTIONS.find((item) => item.value === action)
        if (!selected) throw Error('적용할 제어 항목을 확인하세요.')
        if (!(await approveBatch('전체 지도에 다음 설정을 적용합니다. ' + selected.title)))
          return { commandStatus: 'cancelled' }
        const before = editor.document
        commit(() =>
          editor.commit((map) =>
            Object.assign(map, applyAutomaticControls(map, action, editor.legacySource)),
          ),
        )
        return { commandStatus: before === editor.document ? 'noop' : 'completed', action }
      },
    }),
    defineAppCommand({
      id: 'map.fields',
      label: '편집 속성 조회',
      category: '2D/Data',
      effect: 'view',
      description:
        '노드 경로 포트의 속성 key, 단위, 입력 유형 조회. 방향 변경은 set_path_direction, 포트 진입 후진은 port_approach 사용',
      parameters: { mode: modes, query: { type: 'string' } },
      required: ['mode'],
      run: ({ mode, query }) =>
        fieldsFor(mode).filter(
          (field) =>
            !query || (field.key + ' ' + field.label).toLowerCase().includes(query.toLowerCase()),
        ),
    }),
    defineAppCommand({
      ...access,
      id: 'map.set-field',
      label: '노드 경로 포트 속성 적용',
      description:
        'map.fields로 조회한 속성 하나를 지정한 객체 ID 목록에 적용. 경로 제어값은 side 필수. 값은 문자열이며 플래그는 0 또는 1, Bay는 쉼표로 구분',
      parameters: {
        mode: modes,
        ids: { type: 'array', items: { type: 'string' }, maxItems: 200 },
        key: { type: 'string' },
        value: { type: 'string' },
        side: { type: 'string', enum: ['forward', 'backward', 'all'] },
      },
      required: ['mode', 'ids', 'key', 'value'],
      run: ({ mode, ids, key, value, side }) => {
        const map = editor.document
        const keys = new Set(ids)
        const rows = mode === 'node' ? map.nodes : mode === 'path' ? map.edges : map.ports
        const selected = rows.filter((row) => keys.has(String(row.id)))
        if (!ids.length || selected.length !== ids.length)
          throw new Error('대상 ID의 중복이나 누락을 확인하세요.')
        if (mode === 'path' && key !== 'bays' && !side)
          throw new Error('제어값 적용 방향을 지정하세요.')
        if (mode !== 'path' && side)
          throw new Error('경로 이외의 객체에는 방향을 지정할 수 없습니다.')
        if (
          side === 'backward' &&
          map.edges.some((edge) => keys.has(edge.id) && edge.direction !== 1)
        )
          throw new Error('역방향 제어를 지원하지 않는 경로입니다.')
        const field = fieldsFor(mode).find((item) => item.key === key)
        if (!field) throw new Error('map.fields에서 편집 가능한 속성을 확인하세요.')
        const checked = fieldValue(field, value)
        if (
          key === 'bays' &&
          value.trim() &&
          value.split(',').some((id) => !map.areas?.bays[Number(id) - 1])
        )
          throw new Error('연결할 Bay 번호를 확인하세요.')
        if (key === 'limit_ports_idx' && checked !== 0 && !map.areas?.limits[Number(checked) - 1])
          throw new Error('Port Limit 번호를 확인하세요.')
        const changed = editor.commit((doc) =>
          patchSelection(doc, {
            mode,
            keys,
            field,
            action: 'set',
            side: side ?? 'all',
            value: checked,
          }),
        )
        return { commandStatus: changed ? 'completed' : 'noop', changed, ids, key, side }
      },
    }),
    defineAppCommand({
      ...access,
      id: 'map.port-group',
      label: '포트 그룹 작성 및 수정',
      description:
        '생성 시 기준 nodeId와 소속 portIds 필수. 수정 시 기존 그룹 id 지정. offsetX와 offsetY는 기준 노드 상대 위치',
      parameters: {
        id: { type: 'string' },
        nodeId: { type: 'number' },
        portIds: { type: 'array', items: { type: 'string' }, maxItems: 200 },
        offsetX: { type: 'number' },
        offsetY: { type: 'number' },
        width: { type: 'number', minimum: 0 },
        height: { type: 'number', minimum: 0 },
      },
      run: ({ id, ...patch }) => {
        if (id === undefined && (patch.nodeId === undefined || !patch.portIds?.length))
          throw new Error('새 그룹의 기준 노드와 포트 목록을 지정하세요.')
        if (!Object.keys(patch).length) throw new Error('수정할 속성을 지정하세요.')
        let groupId = id
        const changed = editor.commit((map) => {
          const groups = (map.portGroups ??= [])
          const group =
            id === undefined && patch.nodeId !== undefined
              ? createPortGroup(map, patch.nodeId)
              : groups.find((item) => item.id === id)
          if (!group) throw new Error('편집할 포트 그룹을 확인하세요.')
          Object.assign(group, patch)
          const members = new Set(group.portIds)
          const matched = map.ports.filter(
            (port) => members.has(port.id) && port.nodeId === group.nodeId,
          )
          if (
            !members.size ||
            matched.length !== group.portIds.length ||
            groups.some((item) => item !== group && item.portIds.some((key) => members.has(key)))
          )
            throw new Error('포트의 기준 노드와 중복 소속을 확인하세요.')
          syncPortGroup(map, group, patch)
          if (id === undefined) groups.push(group)
          groupId = group.id
        })
        return {
          commandStatus: changed ? 'completed' : 'noop',
          changed,
          group: editor.document.portGroups?.find((item) => item.id === groupId),
        }
      },
    }),
    defineAppCommand({
      ...access,
      id: 'map.area',
      label: 'Bay, Bay Group, Zone, Offset, Port Limit 작성 및 수정',
      description:
        '새 행은 이름과 분류별 모든 속성 필요. 기존 행 수정 시 get_map_context에서 확인한 1부터 시작하는 number와 currentName 필수. 소속 참조는 번호 배열',
      parameters: {
        category: { type: 'string', enum: ['bays', 'groups', 'zones', 'offsets', 'limits'] },
        number: { type: 'number', minimum: 1 },
        currentName: { type: 'string' },
        name: { type: 'string' },
        zone: { type: 'string' },
        loadLimit: { type: 'number' },
        unloadLimit: { type: 'number' },
        agvType: { type: 'number', minimum: 0, maximum: 9 },
        realId: { type: 'number' },
        offset: { type: 'number' },
        bays: numbers,
        groups: numbers,
      },
      required: ['category'],
      run: ({ category, number, currentName, ...patch }) => {
        if (editor.areaEditorOpen)
          throw new Error('열린 영역 편집창에서 수정 중인 내용을 먼저 적용하거나 닫아 주세요.')
        const data = structuredClone(editor.document.areas ?? emptyAreas())
        const columns = areaFields[category]
        const rows: Record<string, unknown>[] = data[category]
        if (
          !Object.keys(patch).length ||
          Object.keys(patch).some((key) => !Object.hasOwn(columns, key))
        )
          throw new Error('분류에 맞는 입력값을 확인하세요. ' + Object.keys(columns).join(', '))
        if (number === undefined) {
          if (
            currentName !== undefined ||
            Object.keys(columns).some((key) => !Object.hasOwn(patch, key))
          )
            throw new Error('새 행에 필요한 속성 ' + Object.keys(columns).join(', '))
          rows.push(patch)
        } else {
          const row = rows[number - 1]
          if (!Number.isInteger(number) || !row || !currentName || row.name !== currentName)
            throw new Error('영역 번호와 기존 이름을 다시 확인하세요.')
          patchAreaRow(data, category, row, patch)
        }
        const { changed, checked } = commitAreas(editor, data)
        const index = number ?? rows.length
        return {
          commandStatus: changed ? 'completed' : 'noop',
          changed,
          category,
          number: index,
          row: checked[category][index - 1],
        }
      },
    }),
  ]
}
