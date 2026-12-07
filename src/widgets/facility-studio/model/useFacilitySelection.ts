/**
 * 파일명: useFacilitySelection.ts
 * 설명: 설계 문서의 선택과 구조 참조 및 일괄 편집 상태 관리
 * 작성자: 이희원
 * 작성일자: 2026-12-07
 */
import { computed, reactive, ref, shallowRef, watch, type Ref } from 'vue'
import { selectionResizeTargets } from '@/features/facility-editor/model/selectionResize.ts'
import { resolveFacilityInstance, facilityCutawayRole, wallBody } from '@bem/map3d'
import type {
  FacilityTool,
  FacilityEditor,
  FacilityMapEditor,
  FacilityAttempt,
} from './facilityWorkspaceTypes.ts'

type SelectionContext = {
  studio: FacilityEditor
  map: FacilityMapEditor
  tool: Ref<FacilityTool>
  attempt: FacilityAttempt
}

/** 설계 문서의 선택과 구조 참조 및 일괄 편집 상태 관리 */
export const useFacilitySelection = ({ studio, map, tool, attempt }: SelectionContext) => {
  const assetById = computed(
    () => new Map(studio.document.assets.map((asset) => [asset.id, asset])),
  )

  const structures = computed(() =>
    studio.document.instances.flatMap((instance) => {
      const asset = assetById.value.get(instance.assetId)
      if (!asset) return []
      const role = facilityCutawayRole(instance, asset)
      return role ? [{ instance, asset, role }] : []
    }),
  )

  const wallTargets = computed(() =>
    structures.value.filter(({ role, asset }) => role === 'wall' && wallBody(asset)),
  )

  const ceilingTargets = computed(() => structures.value.filter(({ role }) => role === 'ceiling'))

  const structureIds = computed(() => new Set(structures.value.map(({ instance }) => instance.id)))

  const independentInstances = computed(() =>
    studio.document.instances.filter(({ id }) => !structureIds.value.has(id)),
  )

  // 선택 모델 참조
  const selectedModel = computed(() => {
    const id = studio.selected?.assetId
    return id ? assetById.value.get(id) : undefined
  })

  const selectedStructureRole = computed(
    () => studio.selected && facilityCutawayRole(studio.selected, selectedModel.value),
  )

  const selectedWall = computed(() => wallBody(selectedModel.value))

  // 컷어웨이 역할 옵션
  const attachmentTargets = computed(() => {
    const options = [{ title: '부착 안 함', value: '' }]

    for (const { instance, role } of structures.value) {
      if (instance.id === studio.selectedId) continue

      const { x, y } = resolveFacilityInstance(instance, map.document.ports).position

      options.push({
        value: instance.id,
        title: `${role === 'wall' ? '벽' : '천장'} · ${instance.name} (${Math.round(x)}, ${Math.round(y)} mm)`,
      })
    }

    return options
  })

  // 화면 전환과 독립적으로 현재 선택한 개구부의 식별자
  const focusedOpening = ref('')

  // 선택한 벽에서 포커스와 일치하는 개구부 조회
  const selectedOpening = computed(() =>
    studio.selected?.wallDoors?.find((opening) => opening.id === focusedOpening.value),
  )

  const selectedIds = computed(() => new Set(studio.selectedIds))

  const multiSelected = computed(() => studio.selectedIds.length > 1)

  // 선택한 부착물의 기준 구조물이 포함되어 일괄 크기 조절이 가능한 상태
  const canResizeSelection = computed(
    () =>
      !!selectionResizeTargets(
        studio.document.instances,
        studio.document.assets,
        studio.selectedIds,
      ),
  )

  const batchOffset = reactive({ x: 0, y: 0 })

  const attachedWall = computed(
    () =>
      wallTargets.value.find(({ instance }) => instance.id === studio.selected?.attachedTo)
        ?.instance,
  )

  /** 선택된 모델과 함께 편집할 벽 개구부 조회 */
  const linkedWallOpening = computed(() => {
    const wall = attachedWall.value
    const opening = wall?.wallDoors?.find(({ modelId }) => modelId === studio.selected?.id)
    if (wall && opening)
      return { wallId: wall.id, openingId: opening.id, kind: opening.kind ?? 'door' }
  })

  // 뷰포트에서 경첩 구조를 확인한 GLB 모델 식별자 목록
  const doorSwingAssets = shallowRef<ReadonlySet<string>>(new Set())

  // 벽에 연결된 문 개구부와 모델의 실제 경첩 구조를 모두 확인한 경우에만 조작 허용
  const canSwingLinkedDoor = computed(
    () =>
      linkedWallOpening.value?.kind === 'door' &&
      !!studio.selected &&
      doorSwingAssets.value.has(studio.selected.assetId),
  )

  const canAttachSelection = computed(
    () =>
      studio.selectedIds.length > 0 &&
      studio.selectedIds.every((id) => !structureIds.value.has(id)),
  )

  /**
   * 작업 화면을 유지하며 클릭과 드래그로 선택한 객체 반영
   *
   * @param ids 새로 선택하거나 기존 선택에 추가할 객체 식별자
   * @param operation 교체, 추가 또는 개별 선택 전환 방식
   */
  const selectInstances = (ids: string[], operation: 'replace' | 'add' | 'toggle' = 'replace') => {
    if (operation !== 'replace' && !ids.length) return
    const next = new Set(operation === 'replace' ? [] : studio.selectedIds)
    for (const id of ids) {
      if (operation === 'toggle' && next.has(id)) next.delete(id)
      else next.add(id)
    }
    // 일반 객체 선택 시 이전 개구부의 빠른 편집 상태 해제
    focusedOpening.value = ''
    studio.selectedIds = [...next]
    tool.value = 'select'
  }

  /** 선택 객체의 상대 배치를 유지하며 입력한 X와 Y 이동량을 한 번에 적용 */
  const applyBatchOffset = () => {
    attempt(() => {
      studio.moveSelectionXY(Number(batchOffset.x), Number(batchOffset.y), map.document.ports)
      Object.assign(batchOffset, { x: 0, y: 0 })
    })
  }

  /** 선택 변경 시 일괄 편집 초안 초기화 */
  watch(
    () => studio.selectedIds,
    () => Object.assign(batchOffset, { x: 0, y: 0 }),
  )

  return {
    selectedModel,
    attachmentTargets,
    assetById,
    structures,
    wallTargets,
    ceilingTargets,
    structureIds,
    independentInstances,
    selectedStructureRole,
    selectedWall,
    focusedOpening,
    selectedOpening,
    selectedIds,
    multiSelected,
    canResizeSelection,
    batchOffset,
    selectInstances,
    applyBatchOffset,
    attachedWall,
    linkedWallOpening,
    doorSwingAssets,
    canSwingLinkedDoor,
    canAttachSelection,
  }
}
