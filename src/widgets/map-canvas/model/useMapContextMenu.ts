/**
 * 파일명: useMapContextMenu.ts
 * 설명: 우클릭 대상 판정과 키보드 메뉴 및 기존 편집 명령 연결
 * 작성자: 이희원
 * 작성일자: 2026-12-12
 */
import { confirmAction, confirmDelete } from '@/shared/lib/feedback.ts'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch, type Ref } from 'vue'
import { hitShape } from '@/entities/map/lib/mapPicking.ts'
import type { useEditor } from '@/features/map-editor/model/editor.ts'
import type { PortTarget } from '@/features/map-editor/model/portDraft.ts'
import type PortEditor from '@/features/map-editor/ui/PortEditor.vue'
import type { MapPicking } from './useMapPicking.ts'
import type { MapDrafts } from './useMapDrafts.ts'

/** 도구별 우클릭 대상과 현재 열린 메뉴의 수명 관리 */
export const useMapContextMenu = (
  editor: ReturnType<typeof useEditor>,
  host: Ref<HTMLElement | undefined>,
  picking: MapPicking,
  drafts: MapDrafts,
) => {
  const { nearestPort, nodesById, routes, repeatRoutes, nearestRoute, hasIncoming } = picking
  const { attempt, repeat, repeatError } = drafts
  const portTarget = ref<PortTarget>()
  const portEditor = ref<InstanceType<typeof PortEditor>>()
  const portMenu = ref<{
    id: string | null
    groupId: string | null
    nodeId: number | null
    left: number
    top: number
  }>()

  const shapeMenu = ref<{ id: number | null; left: number; top: number }>()
  const shapeMove = ref<{ isCurrent: () => boolean; id: number; x: number; y: number }>()
  const menu = ref<{
    id: number | null
    x: number
    y: number
    left: number
    top: number
    distance: number
    connection: number | null
    tolerance: number
    addDistance: number
    connectDistance: number
    candidates: number[]
  }>()

  const contextData = ref<{ nodeId: number } | { portId: string }>()
  const menuElement = ref<HTMLElement>()
  const menuGap = 10

  /**
   * 실제 메뉴 크기를 반영하여 지도 안에서 커브를 가장 적게 가리는 위치 선택
   * @param anchor 클릭 지점 오른쪽 아래의 기본 메뉴 위치
   */
  const positionMenu = (anchor: { left: number; top: number }) => {
    const element = menuElement.value
    if (!element || !host.value) return
    const { clientWidth, clientHeight } = host.value
    const { offsetWidth, offsetHeight } = element
    const opposite = anchor.left - offsetWidth - 2 * menuGap
    const below = Math.max(0, Math.min(anchor.top, clientHeight - offsetHeight))
    const above = Math.max(0, anchor.top - offsetHeight - 2 * menuGap)
    const sides = [anchor.left, opposite].filter(
      (left) => left >= 0 && left + offsetWidth <= clientWidth,
    )
    if (!sides.length) sides.push(Math.max(0, Math.min(anchor.left, clientWidth - offsetWidth)))

    const points = drafts.curveScreenPoints()
    let best = { left: sides[0], top: below }
    let covered = Infinity
    for (const top of [below, above]) {
      for (const left of sides) {
        const count = points.filter(
          ({ x, y }) => x >= left && x <= left + offsetWidth && y >= top && y <= top + offsetHeight,
        ).length
        if (count < covered) {
          best = { left, top }
          covered = count
        }
      }
    }
    element.style.left = best.left + 'px'
    element.style.top = best.top + 'px'
    element.focus({ preventScroll: true })
  }

  /** 가까운 노드의 우클릭과 빈 위치의 추가 동작 구분 */
  const canAdd = computed(() => {
    const target = menu.value
    if (!target || editor.editBlockReason || target.candidates.length > 1) return false
    if (target.id !== null && nodesById.value.get(target.id)?.curve) return false
    return (
      !editor.vehiclePreviewMode && (target.id === null || target.distance >= target.addDistance)
    )
  })

  /**
   * 겹친 노드 목록에서 실행할 대상만 확정하고 기존 연결 기준점 유지
   * @param id 사용자가 지정한 실제 노드 번호
   */
  const chooseNode = (id: number) => {
    const target = menu.value
    if (!target?.candidates.includes(id) || !nodesById.value.has(id)) return
    target.id = id
    target.candidates = []
    target.distance = 0
    void nextTick(() => positionMenu(target))
  }

  const insertTarget = computed(() => {
    const target = menu.value
    if (!target) return
    const point = editor.snapPoint(target.x, target.y, null)
    return nearestRoute(point, target.tolerance)
  })
  const canFit = computed(() => {
    const target = menu.value
    if (
      !!editor.editBlockReason ||
      !target ||
      target.id === null ||
      target.connection === null ||
      target.id === target.connection
    )
      return false
    return [target.id, target.connection].every((id) => {
      const node = nodesById.value.get(id)
      return node && !node.curve && !node.virtual
    })
  })
  /**
   * 현재 우클릭 메뉴의 대상과 위치를 제거하는 메뉴 닫기
   */
  const closeMenu = () => {
    menu.value = undefined
    portMenu.value = undefined
    shapeMenu.value = undefined
  }
  /** 우클릭 대상이 선택된 상태로 기존 객체 편집창 열기 */
  const openObjectEditor = (
    category: NonNullable<typeof editor.objectEditor>,
    target: NonNullable<typeof editor.objectEditorTarget>,
  ) => {
    editor.objectEditorTarget = target
    editor.objectEditor = category
  }
  /** 선택 도형의 좌표 이동과 편집 및 삭제를 처리 */
  const shapeAction = async (action: 'edit' | 'move' | 'delete') => {
    const current = editor.captureMapContext()
    const id = shapeMenu.value?.id
    if (id == null) return
    const shape = editor.document.shapes?.find((item) => item.id === id)
    if (!shape) return
    if (action === 'edit') openObjectEditor('shapes', { id: String(id) })
    else if (!editor.editBlockReason && action === 'move') {
      shapeMove.value = {
        isCurrent: editor.captureMapContext(),
        id,
        x: shape.type === 6 ? shape.x1 : (shape.x1 + shape.x2) / 2,
        y: shape.type === 6 ? shape.y1 : (shape.y1 + shape.y2) / 2,
      }
      editor.message = '도형을 배치할 위치를 클릭하세요. Esc로 취소할 수 있습니다.'
    } else if (!editor.editBlockReason && (await confirmDelete('도형 ' + id)) && current()) {
      attempt(() =>
        editor.commit((map) => {
          map.shapes = map.shapes?.filter((item) => item.id !== id)
        }),
      )
    }
    closeMenu()
  }
  /**
   * 원본 포트 메뉴의 추가와 편집 및 정렬 명령을 편집 이력에 연결하는 포트 작업
   * @param action 원본 포트 메뉴의 명령 이름
   */
  const portAction = async (
    action:
      | 'add'
      | 'edit'
      | 'delete'
      | 'front'
      | 'back'
      | 'forward'
      | 'backward'
      | 'addGroup'
      | 'editGroup'
      | 'deleteGroup'
      | 'schedule',
  ) => {
    const target = portMenu.value
    if (!target) return
    if (action === 'delete' || action === 'deleteGroup') {
      const current = editor.captureMapContext()
      closeMenu()
      if (
        editor.editBlockReason ||
        !(await confirmDelete(
          action === 'deleteGroup' ? '포트 그룹 ' + target.groupId : '포트 ' + target.id,
        )) ||
        !current()
      )
        return
    }
    attempt(() => {
      if (
        !!editor.editBlockReason &&
        action !== 'edit' &&
        action !== 'editGroup' &&
        action !== 'schedule'
      )
        return
      if (action === 'addGroup' && target.nodeId !== null) {
        portTarget.value = { group: true, nodeId: target.nodeId }
      } else if (action === 'editGroup' && target.groupId !== null) {
        if (target.nodeId === null) throw new Error('포트 그룹의 기준 노드를 확인하세요.')
        portTarget.value = { group: true, nodeId: target.nodeId, id: target.groupId }
      } else if (action === 'deleteGroup' && target.groupId !== null) {
        editor.commit((map) => {
          map.portGroups = map.portGroups?.filter((group) => group.id !== target.groupId)
        })
      } else if (action === 'add') {
        const node = editor.document.nodes.find((item) => item.id === target.nodeId)
        if (!node) throw new Error('포트를 연결할 노드를 먼저 선택하세요.')
        portTarget.value = { group: false, nodeId: node.id }
      } else if (target.id) {
        editor.selectedPortId = target.id
        if (action === 'edit' && target.nodeId !== null)
          portTarget.value = { group: false, nodeId: target.nodeId, id: target.id }
        else if (action === 'schedule') contextData.value = { portId: target.id }
        else if (action === 'delete') {
          editor.removePort(target.id)
        } else if (
          action === 'front' ||
          action === 'back' ||
          action === 'forward' ||
          action === 'backward'
        )
          editor.orderPort(target.id, action)
      }
    })
    closeMenu()
  }
  /**
   * 메뉴 바깥 영역의 입력을 감지하여 열린 메뉴를 정리하는 외부 클릭 처리
   *
   * @param event 브라우저 또는 데스크톱에서 전달한 입력 이벤트
   */
  const outsideMenu = (event: PointerEvent) => {
    if (!menuElement.value?.contains(event.target instanceof Node ? event.target : null))
      closeMenu()
  }
  /**
   * 원본 노드 종류와 거리 및 읽기 전용 상태를 확인한 뒤 메뉴 명령을 실행하는 노드 메뉴 처리
   *
   * @param action 검증 범위 안에서 실행할 편집 명령
   */
  const menuAction = async (
    action:
      | 'add'
      | 'edit'
      | 'delete'
      | 'connect'
      | 'path'
      | 'pathSetting'
      | 'insert'
      | 'repeat'
      | 'fitCurrent'
      | 'fitTarget',
  ) => {
    const target = menu.value
    if (!target || editor.vehiclePreviewMode || target.candidates.length > 1) return
    const current = editor.captureMapContext()
    if (action === 'pathSetting' && target.id !== null && hasIncoming(target.id)) {
      contextData.value = { nodeId: target.id }
      closeMenu()
      return
    }
    if (action === 'path') {
      const route = routes.value.find(
        ({ from, to }) => from.id === target.id || to.id === target.id,
      )
      if (route && target.id !== null)
        openObjectEditor('edges', { id: route.edge.id, nodeId: target.id })
      closeMenu()
      return
    }
    if (target.id !== null && nodesById.value.get(target.id)?.curve) {
      closeMenu()
      return
    }
    if (action === 'insert' && !editor.editBlockReason && insertTarget.value) {
      const { edgeId, startId, offset } = insertTarget.value
      closeMenu()
      if (
        (await confirmAction({
          title: 'Insert (1)',
          message: '경로에 노드 한 개를 삽입하시겠습니까?',
          action: '삽입',
        })) &&
        current() &&
        !editor.editBlockReason
      )
        attempt(() => editor.insertPathNodes(edgeId, startId, [offset]))
      return
    }
    if (action === 'repeat' && !editor.editBlockReason && target.id !== null) {
      const route = repeatRoutes(target.id)[0]
      if (route) {
        repeatError.value = ''
        repeat.value = {
          nodeId: target.id,
          edgeId: route.edge.id,
          spacing: 1000,
          origin: 'start',
          repeat: true,
        }
      }
    }
    if (
      (action === 'fitCurrent' || action === 'fitTarget') &&
      canFit.value &&
      target.id !== null &&
      target.connection !== null
    ) {
      const { id, connection } = target
      attempt(() => editor.fitAndConnect(connection, id, target, action === 'fitCurrent', true))
    }
    if (action === 'add' && canAdd.value) {
      attempt(() => drafts.openDraft(target))
    } else if (target.id !== null) {
      if (action === 'edit') {
        editor.selectedId = target.id
        editor.nodeEditorOpen = true
        void nextTick(() =>
          document
            .querySelector<HTMLInputElement>('[role="dialog"] [data-testid="node-x"] input')
            ?.focus(),
        )
      }
      if (action === 'delete' && !editor.editBlockReason) {
        if (
          (await confirmDelete('노드 ' + target.id, '연결된 경로와 포트도 함께 삭제됩니다.')) &&
          current()
        ) {
          editor.selectedId = target.id
          attempt(() => editor.removeSelected())
        }
      }
      if (
        action === 'connect' &&
        !editor.editBlockReason &&
        target.connection !== null &&
        target.id !== target.connection &&
        target.distance < target.connectDistance
      ) {
        const { id, connection } = target
        if (
          (await confirmAction({
            title: '노드 연결',
            message: id + '번 노드에서 ' + connection + '번 노드로 경로를 연결하시겠습니까?',
            action: '연결',
          })) &&
          current()
        )
          attempt(() => editor.connect(id, connection))
      }
    }
    closeMenu()
  }
  /**
   * 포트 모드와 도형 및 노드 우선순위에 따른 우클릭 메뉴 선택과 화면 배치
   *
   * @param nodeId 포인터 아래 노드 식별자
   * @param worldX 지도 가로 좌표
   * @param worldY 지도 세로 좌표
   * @param screenX 화면 가로 위치
   * @param screenY 화면 세로 위치
   * @param distance 노드에서 클릭 위치까지의 거리
   * @param unitsPerPixel 화면 픽셀당 지도 단위
   */
  const handleMapContextMenu = (
    nodeId: number | null,
    worldX: number,
    worldY: number,
    screenX: number,
    screenY: number,
    distance: number,
    unitsPerPixel: number,
  ) => {
    closeMenu()
    if (!host.value || editor.nodeEditorOpen || portEditor.value?.pickNode(nodeId)) return
    const position = { left: screenX + menuGap, top: screenY + menuGap }
    if (shapeMove.value) {
      shapeMove.value = undefined
      return
    }
    if (editor.pathPlanOpen) {
      const [start] = editor.pathPlanTargets
      if (start === undefined) return
      const { group, port } = nearestPort(worldX, worldY, distance, unitsPerPixel)
      const goal = group ? group.nodeId : port ? port.nodeId : nodeId
      if (goal != null && nodesById.value.has(goal)) editor.pathPlanTargets = [start, goal]
      return
    }
    if (editor.vehiclePreviewMode) {
      editor.selectedId = nodeId
      menu.value = {
        ...position,
        id: nodeId,
        x: worldX,
        y: worldY,
        distance,
        connection: null,
        tolerance: unitsPerPixel * 12,
        addDistance: 0,
        connectDistance: 0,
        candidates: [],
      }
    } else if (editor.portMode) {
      const { group, port } = nearestPort(worldX, worldY, distance, unitsPerPixel)
      const portId = port?.id ?? null
      if (contextData.value && 'portId' in contextData.value) {
        const selected = portId ?? group?.portIds[0]
        if (selected) contextData.value = { portId: selected }
        return
      }
      const anchor = group ? (group.nodeId ?? null) : (port?.nodeId ?? nodeId)
      if (anchor === null || !nodesById.value.has(anchor)) {
        if (port || group) editor.message = '포트의 기준 노드를 찾을 수 없습니다.'
        return
      }
      editor.clearSelection()
      if (portId !== null) editor.selectedPortId = portId
      else if (!group) editor.selectedId = anchor
      portMenu.value = {
        ...position,
        id: portId,
        groupId: group?.id ?? null,
        nodeId: anchor,
      }
    } else {
      const shape = [...(editor.visibleDocument.shapes ?? [])]
        .reverse()
        .find((item) => hitShape(item, worldX, worldY, unitsPerPixel * 5))
      if (editor.shapeTool !== null || (shape && nodeId === null))
        shapeMenu.value = { ...position, id: shape?.id ?? null }
      else {
        // 원본의 우클릭 반경은 지도 단위와 무관한 화면 20픽셀 기준
        const candidates: number[] = []
        if (editor.drawingOptions.pickOverlaps && nodeId !== null) {
          for (const node of nodesById.value.values()) {
            if (node.virtual || node.curve) continue
            if (Math.hypot(node.x - worldX, node.y - worldY) <= unitsPerPixel * 20)
              candidates.push(node.id)
          }
        }
        editor.selectedIds = []
        menu.value = {
          candidates,
          ...position,
          id: nodeId,
          x: worldX,
          y: worldY,
          distance,
          connection: editor.selectedId,
          tolerance: unitsPerPixel * 12,
          // 원본 MGS의 추가 및 연결 판정 기준을 화면 픽셀에서 지도 거리로 변환
          addDistance: unitsPerPixel * 10,
          connectDistance: unitsPerPixel * 5,
        }
      }
    }
    void nextTick(() => positionMenu(position))
  }

  // 우클릭 메뉴가 열린 동안 실제 추가할 위치에 미리보기 고정
  watch(
    () => (canAdd.value ? menu.value : undefined),
    (target) => {
      drafts.contextPoint.value = target
    },
  )

  onMounted(() => document.addEventListener('pointerdown', outsideMenu, true))
  onBeforeUnmount(() => document.removeEventListener('pointerdown', outsideMenu, true))
  return {
    menu,
    menuElement,
    portTarget,
    portEditor,
    portMenu,
    shapeMenu,
    shapeMove,
    contextData,
    insertTarget,
    canFit,
    canAdd,
    chooseNode,
    closeMenu,
    shapeAction,
    portAction,
    menuAction,
    handleMapContextMenu,
  }
}
export type MapContextMenu = ReturnType<typeof useMapContextMenu>
