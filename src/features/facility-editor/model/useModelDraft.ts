/**
 * 파일명: useModelDraft.ts
 * 설명: 모델 제작 세션의 부품 편집과 선택 이력, 저장 전 검증
 * 작성자: 이희원
 * 작성일자: 2026-12-12
 */

import { userMessage } from '@/shared/lib/userMessage.ts'
import { computed, reactive, ref, shallowRef, watch } from 'vue'
import {
  designConveyor,
  designRack,
  emptyFacilityDocument,
  parseFacilityDocument,
  surfaceMaterials,
  type FacilityAsset,
  type FacilityPart,
  type SurfaceMaterial,
} from '@bem/map3d'
import { createInteriorModel, type InteriorModel } from '@/entities/facility/interiorModels.ts'

/**
 * 기존 모델과 분리된 제작 세션 시작
 * @param asset 원본 모델 또는 신규 제작 상태
 * @param fit 부품 생성 후 화면 맞춤 요청
 * @returns 초안과 부품 편집 및 검사 명령
 */
export const useModelDraft = (asset: FacilityAsset | null, fit: () => void) => {
  const draft = reactive({
    name: asset?.name ?? '새 모델',
    catalogCategory: asset?.catalogCategory,
    parts: (asset?.parts ?? []).map((part) => ({
      ...part,
      position: { ...part.position },
      size: { ...part.size },
    })),
  })
  const selectedId = ref<string | null>(draft.parts[0]?.id ?? null)
  const batchIds = ref<string[]>([])
  const selected = computed(() => draft.parts.find((part) => part.id === selectedId.value))
  const initial = JSON.stringify(draft)
  const dirty = computed(() => JSON.stringify(draft) !== initial)
  const error = ref('')
  const search = ref('')
  const filtered = computed(() =>
    draft.parts.filter((part) => part.name.toLowerCase().includes(search.value.toLowerCase())),
  )
  const array = reactive({ count: 3, x: 1000, y: 0, z: 0 })
  const batch = reactive<{
    mode: 'set' | 'offset'
    enabled: Record<'x' | 'y' | 'z', boolean>
    values: Record<'x' | 'y' | 'z', string>
  }>({
    mode: 'offset',
    enabled: { x: true, y: false, z: false },
    values: { x: '0', y: '0', z: '0' },
  })
  const batchSelection = computed(() => new Set(batchIds.value))
  const batchParts = computed(() => draft.parts.filter((part) => batchSelection.value.has(part.id)))
  const batchResult = ref('')
  const past = shallowRef<string[]>([])
  const future = shallowRef<string[]>([])
  let historyKey = ''
  let gesture = 0

  /**
   * 부품과 선택 상태를 함께 보관하는 제작 이력 스냅샷 생성
   * @returns 현재 모델과 선택 부품의 직렬화 스냅샷
   */
  const snapshot = () =>
    JSON.stringify({ ...draft, selectedId: selectedId.value, batchIds: batchIds.value })
  /**
   * 연속 입력과 핸들 조작을 하나로 병합하며 변경 전 상태를 보관하는 제작 명령
   * @param action 제작 초안에 적용할 변경 함수
   * @param key 같은 입력 필드 또는 핸들 조작을 구분하는 이력 키
   */
  const change = (action: () => void, key: string = crypto.randomUUID()) => {
    const previous = snapshot()
    action()
    if (snapshot() === previous) return
    if (!key || historyKey !== key) past.value = [...past.value.slice(-19), previous]
    historyKey = key
    future.value = []
    error.value = ''
  }
  /**
   * 복원한 모델과 선택 상태를 초안에 적용하는 제작 이력 복원
   * @param value 직렬화한 제작 이력
   */
  const restore = (value: string) => {
    const state: {
      name: string
      catalogCategory?: FacilityAsset['catalogCategory']
      parts: FacilityPart[]
      selectedId: string | null
      batchIds: string[]
    } = JSON.parse(value)
    draft.name = state.name
    draft.catalogCategory = state.catalogCategory
    draft.parts = state.parts
    selectedId.value = state.selectedId
    batchIds.value = state.batchIds ?? []
    batchResult.value = ''
    historyKey = ''
    error.value = ''
  }
  /**
   * 직전 제작 명령을 취소하고 현재 상태를 다시 실행 목록에 보관하는 실행 취소
   */
  const undo = () => {
    const previous = past.value.at(-1)
    if (!previous) return
    future.value = [...future.value, snapshot()]
    past.value = past.value.slice(0, -1)
    restore(previous)
  }
  /**
   * 취소한 제작 명령을 복원하는 다시 실행
   */
  const redo = () => {
    const next = future.value.at(-1)
    if (!next) return
    past.value = [...past.value, snapshot()]
    future.value = future.value.slice(0, -1)
    restore(next)
  }
  /**
   * 선택 부품을 변경하고 입력 병합 구간을 종료하는 제작 대상 전환
   * @param id 제작 화면 또는 목록에서 선택한 부품 식별자
   */
  const select = (id: string | null) => {
    selectedId.value = id
    historyKey = ''
  }
  /**
   * 개별 부품의 일괄 편집 체크 상태를 전환하는 대상 선택
   * @param id 체크를 변경할 부품 식별자
   */
  const toggleBatch = (id: string) => {
    batchIds.value = batchIds.value.includes(id)
      ? batchIds.value.filter((value) => value !== id)
      : [...batchIds.value, id]
  }
  /**
   * 검색 결과에 해당하는 부품을 기존 일괄 편집 대상에 추가하는 목록 전체 선택
   */
  const selectFiltered = () => {
    batchIds.value = [...new Set([...batchIds.value, ...filtered.value.map((part) => part.id)])]
  }
  /**
   * 현재 개별 선택한 부품을 일괄 편집 대상에 추가하는 화면 선택 연계
   */
  const selectCurrent = () => {
    if (selectedId.value && !batchIds.value.includes(selectedId.value))
      batchIds.value = [...batchIds.value, selectedId.value]
  }
  /**
   * 체크한 부품의 지정 축 좌표를 일괄 지정하거나 동일 거리만큼 이동하는 좌표 편집
   * 모든 결과 좌표를 먼저 검증하여 일부 부품만 변경되는 상태를 방지하는 원자적 반영
   */
  const applyBatchPosition = () => {
    try {
      if (!batchParts.value.length) throw new Error('일괄 편집할 부품을 체크하세요.')
      const axes = (['x', 'y', 'z'] as const).filter((axis) => batch.enabled[axis])
      if (!axes.length) throw new Error('변경할 좌표 축을 선택하세요.')
      const values = { x: 0, y: 0, z: 0 }
      for (const axis of axes) {
        const raw = String(batch.values[axis]).trim()
        const value = Number(raw)
        if (!raw || !Number.isFinite(value) || Math.abs(value) > 1e9)
          throw new Error(`${axis.toUpperCase()} 좌표는 ±1,000,000,000mm 이내의 숫자여야 합니다.`)
        values[axis] = value
      }
      const updates = batchParts.value.map((part) => {
        const position = { ...part.position }
        for (const axis of axes)
          position[axis] = batch.mode === 'set' ? values[axis] : part.position[axis] + values[axis]
        if (
          Object.values(position).some((value) => !Number.isFinite(value) || Math.abs(value) > 1e9)
        )
          throw new Error(`${part.name || '이름 없는 부품'}의 결과 좌표가 허용 범위를 벗어납니다.`)
        return { part, position }
      })
      error.value = ''
      change(() => {
        for (const { part, position } of updates) part.position = position
      })
      batchResult.value = `${updates.length}개 부품의 ${axes.map((axis) => axis.toUpperCase()).join(' · ')} 좌표에 ${batch.mode === 'set' ? '값 지정' : '상대 이동'}을 적용했습니다.`
    } catch (cause) {
      error.value = userMessage(cause, '부품의 위치와 선택한 좌표 축을 확인해 주세요.')
      batchResult.value = ''
    }
  }
  /**
   * 새 부품을 추가하고 첫 부품인 경우 제작 화면에 맞추는 부품 생성
   * @param shape 추가할 기본 도형 종류
   * @param geometry 스케치에서 계산한 치수와 배치
   */
  const addPart = (
    shape: FacilityPart['shape'],
    geometry?: Pick<FacilityPart, 'size' | 'position' | 'rotation' | 'tiltX' | 'tiltY'>,
  ) => {
    if (draft.parts.length >= 10000) {
      error.value = '모델 부품은 10,000개 이하여야 합니다.'
      return
    }
    const first = !draft.parts.length
    const size = shape === 'box' ? { x: 1000, y: 800, z: 500 } : { x: 500, y: 500, z: 500 }
    const part: FacilityPart = {
      id: crypto.randomUUID(),
      name: `${shape === 'box' ? '박스' : '원통'} ${draft.parts.length + 1}`,
      shape,
      size,
      position: {
        x: selected.value ? selected.value.position.x + selected.value.size.x + 200 : 0,
        y: 0,
        z: size.z / 2,
      },
      rotation: 0,
      tiltX: 0,
      tiltY: 0,
      color: selected.value?.color ?? '#416e9d',
      ...geometry,
    }
    change(() => {
      draft.parts.push(part)
      selectedId.value = part.id
    })
    if (first) fit()
    return part.id
  }
  /**
   * 선택 부품을 제거하며 빈 모델을 다시 구성할 수 있도록 허용하는 부품 삭제
   */
  const removePart = () => {
    if (!selected.value) return
    change(() => {
      draft.parts = draft.parts.filter((part) => part.id !== selectedId.value)
      selectedId.value = draft.parts[0]?.id ?? null
    })
  }
  /**
   * 선택 부품의 형상을 유지하며 지정 간격의 복사본을 생성하는 반복 배치
   * @param count 추가할 복사본 개수
   */
  const duplicate = (count = 1) => {
    const part = selected.value
    if (!part) return
    if (
      !Number.isInteger(count) ||
      count < 1 ||
      count > 100 ||
      draft.parts.length + count > 10000 ||
      [array.x, array.y, array.z].some((value) => !Number.isFinite(Number(value)))
    ) {
      error.value = '복사 개수는 1~100개이며 간격은 유효한 숫자여야 합니다.'
      return
    }
    change(() => {
      for (let index = 1; index <= count; index++) {
        const copy = { ...part, size: { ...part.size } }
        copy.id = crypto.randomUUID()
        copy.name = `${part.name.slice(0, 280)} 복사 ${index}`
        copy.position = {
          x: part.position.x + Number(array.x) * index,
          y: part.position.y + Number(array.y) * index,
          z: part.position.z + Number(array.z) * index,
        }
        draft.parts.push(copy)
        selectedId.value = copy.id
      }
    })
  }
  /**
   * 기존 설비 형상을 자유 편집 가능한 부품으로 불러오는 시작 도면 구성
   * @param kind 처음 구성할 설비 형상
   */
  const starter = (kind: 'rack' | 'shelf' | 'conveyor' | InteriorModel) => {
    const design = {
      width: kind === 'conveyor' ? 3000 : 2400,
      depth: 1000,
      height: kind === 'conveyor' ? 800 : 3000,
      bays: 2,
      levels: 4,
      frame: 60,
      color: '#416e9d',
    }
    const asset =
      kind === 'conveyor'
        ? designConveyor(crypto.randomUUID(), '컨베이어', design)
        : kind === 'rack' || kind === 'shelf'
          ? designRack(crypto.randomUUID(), kind === 'rack' ? '랙' : '선반', kind, design)
          : createInteriorModel(kind)
    change(() => {
      draft.name = asset.name
      draft.catalogCategory = asset.catalogCategory
      draft.parts = asset.parts
      selectedId.value = asset.parts[0]?.id ?? null
    })
    fit()
  }
  /**
   * 제작 화면 핸들의 변경을 해당 부품의 속성에 반영하는 부품 패치
   * @param id 변경할 부품 식별자
   * @param patch 위치와 크기 및 회전의 변경 정보
   */
  const patchPart = (id: string, patch: Partial<FacilityPart>) => {
    const part = draft.parts.find((item) => item.id === id)
    if (part) change(() => Object.assign(part, patch), `gesture:${gesture}`)
  }
  /**
   * 숫자 입력을 위치와 치수 또는 회전 속성에 반영하는 부품 수치 편집
   * @param group 편집할 벡터 또는 회전 속성
   * @param axis 벡터를 구성하는 축
   * @param value 입력한 숫자 문자열
   */
  const numberPart = (
    group: 'position' | 'size' | 'angles',
    axis: 'x' | 'y' | 'z',
    value: unknown,
  ) => {
    const part = selected.value
    if (!part) return
    const number = value === '' || value === null ? Number.NaN : Number(value)
    change(() => {
      if (group === 'angles')
        part[axis === 'x' ? 'tiltX' : axis === 'y' ? 'tiltY' : 'rotation'] = number
      else part[group][axis] = number
    }, `${part.id}:${group}:${axis}`)
  }
  /**
   * 모델 이름과 선택 부품의 이름 및 색상을 반영하는 문자열 편집
   * @param field 현재 편집할 표시 속성
   * @param value 입력한 문자열
   */
  const textValue = (field: 'model' | 'part' | 'color', value: unknown) => {
    change(() => {
      if (field === 'model') draft.name = String(value ?? '')
      else if (selected.value)
        selected.value[field === 'part' ? 'name' : 'color'] = String(value ?? '')
    }, `${selectedId.value}:${field}`)
  }

  /** 선택 부품의 재질을 변경하거나 기본 재질로 복원 */
  const setPartSurface = (value: string) => {
    const part = selected.value
    if (!part || (value && !Object.hasOwn(surfaceMaterials, value))) return
    change(() => {
      if (value) part.surface = value as SurfaceMaterial
      else delete part.surface
    })
  }

  /** 투명도 변경을 동일한 입력 이력에 누적 */
  const setPartTransparency = (percent: number) => {
    const part = selected.value
    if (!part) return
    const opacity = (100 - percent) / 100
    change(() => {
      if (opacity === 1) delete part.opacity
      else part.opacity = opacity
    }, `${part.id}:opacity`)
  }

  /** 배치별 벽 투명도에 포함할 사용자 제작 부품 지정 */
  const setWallPart = (value: boolean | null) => {
    const part = selected.value
    if (!part) return
    change(() => {
      if (value) part.wall = true
      else delete part.wall
    })
  }

  /** 연속 조작에서 누적할 이력 키 갱신 */
  const endEdit = () => {
    historyKey = ''
  }
  /** 단일 핸들 동작의 이력 경계 생성 */
  const beginGesture = () => {
    gesture++
    endEdit()
  }
  /**
   * @param copy 기존 모델과 분리된 식별자 필요 여부
   * @returns 문서 및 부품 계약을 통과한 설비 모델
   * @throws 이름, 부품 또는 치수의 유효성 검사 실패
   */
  const readAsset = (copy: boolean) => {
    if (!draft.name.trim()) throw new Error('모델 이름을 입력하세요.')
    const doc = emptyFacilityDocument()
    doc.assets = [
      {
        id: !copy && asset ? asset.id : crypto.randomUUID(),
        name: draft.name.trim(),
        kind: asset?.kind ?? 'equipment',
        catalogCategory: draft.catalogCategory,
        parts: draft.parts,
      },
    ]
    const checked = parseFacilityDocument(JSON.stringify(doc))

    const result = checked.assets[0]
    if (!result) throw Error('저장할 모델이 없습니다.')
    return result
  }
  watch(batchIds, () => {
    batchResult.value = ''
  })
  watch(
    () => draft.parts.map((part) => part.id),
    (ids) => {
      const valid = new Set(ids)
      if (batchIds.value.some((id) => !valid.has(id)))
        batchIds.value = batchIds.value.filter((id) => valid.has(id))
    },
  )
  return {
    draft,
    selectedId,
    batchIds,
    selected,
    dirty,
    error,
    search,
    filtered,
    array,
    batch,
    batchSelection,
    batchParts,
    batchResult,
    past,
    future,
    undo,
    redo,
    select,
    toggleBatch,
    selectFiltered,
    selectCurrent,
    applyBatchPosition,
    addPart,
    removePart,
    duplicate,
    starter,
    patchPart,
    numberPart,
    textValue,
    setPartSurface,
    setPartTransparency,
    setWallPart,
    readAsset,
    beginGesture,
    endEdit,
  }
}
