/**
 * 파일명: useAesReview.ts
 * 설명: 차량 설정 입력과 AES 충돌 검토 및 파일 생성
 * 작성자: 이희원
 * 작성일자: 2026-12-12
 */
import { confirmAction, userMessage } from '@/shared/lib/feedback.ts'
import { computed, reactive, ref, shallowRef, watch, type Ref } from 'vue'
import type { RunOperation } from './useMapOperations.ts'
import { useEditor } from '@/features/map-editor/model/editor.ts'
import { downloadJson } from '@/shared/lib/files/fileDialogs.ts'
import {
  DEFAULT_AES_VEHICLE,
  makeAesData,
  editAesReference,
  nearAesPaths,
  aesFootprints,
  readAesVehicle,
} from '@/features/map-editor/model/aes.ts'

/** 검토와 내보내기에 동일한 지도 및 차량 치수 적용 */
export const useAesReview = (run: RunOperation, error: Ref<string>, result: Ref<string>) => {
  const editor = useEditor()
  // 차량 설정 파일 입력값
  const vehicleFile = shallowRef<File | File[] | null>(null)
  const aesVehicle = reactive({ ...DEFAULT_AES_VEHICLE })
  const aesReview = shallowRef<ReturnType<typeof makeAesData>>()
  const aesIndex = ref(1)
  const aesPhase = ref(2)
  const aesRow = computed(() => aesReview.value?.review[Number(aesIndex.value) - 1])

  const reference = ref<number>()
  const manual = ref(false)
  const nearby = computed(() =>
    aesReview.value && aesRow.value
      ? nearAesPaths(aesReview.value.review, aesRow.value, aesPhase.value, Number(aesVehicle.width))
      : [],
  )
  const footprints = computed(() =>
    aesRow.value
      ? aesFootprints(
          aesVehicle,
          aesRow.value,
          aesPhase.value,
          aesReview.value?.review[(reference.value ?? 0) - 1],
        )
      : null,
  )
  const canRemove = computed(
    () => !!reference.value && !!aesRow.value?.paths[aesPhase.value].includes(reference.value),
  )

  /** 지도 저장용 자동 계산과 별도로 작업 중인 AESX 검토본만 변경 */
  const editReference = (add: boolean) =>
    run(() => {
      editor.requireEditable()
      if (!aesReview.value || !aesRow.value || !reference.value)
        throw Error('충돌 경로를 선택하세요.')
      aesReview.value = editAesReference(
        aesReview.value.review,
        aesRow.value.index,
        aesPhase.value,
        reference.value,
        add,
        Number(aesVehicle.width),
      )
      manual.value = true
      reference.value = undefined
      return 'AES 검토본 변경 · 적용 시 별도 파일로 저장합니다.'
    })

  /** 입력한 차량 치수의 숫자 변환 및 현재 문서의 충돌 정보 계산 */
  const calculate = () => {
    const vehicle = { ...aesVehicle }
    for (const key of Object.keys(vehicle) as (keyof typeof vehicle)[])
      vehicle[key] = Number(vehicle[key])
    return makeAesData(editor.document, vehicle, editor.legacySource)
  }
  /** 현재 지도와 차량 설정으로 충돌 목록을 다시 계산하는 검토 실행 */
  const reviewAes = () =>
    run(() => {
      const data = calculate()
      manual.value = false
      aesReview.value = data
      aesIndex.value = 1
      return `계획 경로 ${data.paths}개 · 충돌 참조 ${data.collisions}개`
    })
  /** 선택 AES 경로와 충돌 노드를 지도 선택으로 표시 */
  const selectAesNodes = () => {
    const row = aesRow.value
    if (!row) return
    editor.selectedId = row.head
    editor.selectedIds = [...new Set([row.head, row.target, ...row.nodes[aesPhase.value]])]
    editor.operationsOpen = false
  }
  /**
   * 차량 설정 파일에서 첫 번째 AGV의 AES 생성 치수 로드
   *
   * @param value 파일 입력 컴포넌트에서 선택한 파일
   */
  const importVehicle = async (value: File | File[] | null | undefined) => {
    // 단일 파일 및 배열 형태의 선택값 처리
    const file = Array.isArray(value) ? value[0] : value
    vehicleFile.value = value ?? null

    if (!file) return
    const current = editor.captureMapContext()
    /** 현재 검사 대상 여부 판정 */
    const active = () =>
      current() &&
      vehicleFile.value === value &&
      editor.operationsOpen &&
      editor.operationTab === 'aes'
    try {
      if (file.size > 1024 * 1024) throw new Error('차량 설정 파일은 일 MB 이하여야 합니다.')
      const text = await file.text()
      if (!active()) return
      Object.assign(aesVehicle, readAesVehicle(text))
      error.value = ''
      result.value = `${file.name} · AGV_TYPE_01 적용`
    } catch (cause) {
      if (!active()) return
      error.value = userMessage(
        cause,
        'AES 데이터를 생성할 수 없습니다. 차량 설정을 확인해 주세요.',
      )
    } finally {
      // 동일한 차량 설정 파일을 다시 선택할 수 있도록 입력값 초기화
      if (vehicleFile.value === value) vehicleFile.value = null
    }
  }
  /** 현재 저장 대상의 계획 경로 순서로 충돌 인덱스를 계산하는 AES 파일 추출 */
  const exportAes = async () => {
    const reviewed = aesReview.value
    const current = editor.captureMapContext()
    if (manual.value) {
      const approved = await confirmAction({
        title: 'AES 검토본 저장',
        message: '수동 변경한 충돌 참조를 별도 AESX 파일로 저장하시겠습니까?',
        detail: '지도 저장 마법사에서는 충돌 참조를 다시 계산합니다.',
        action: '파일 저장',
      })
      if (
        !approved ||
        !current() ||
        reviewed !== aesReview.value ||
        !editor.operationsOpen ||
        editor.operationTab !== 'aes'
      )
        return
    }
    run(() => {
      const data = reviewed ?? calculate()
      downloadJson(
        data.content,
        editor.sourceName.replace(/\.(jmapx|tsmgs\.json|json)$/i, '') + '.aesx',
      )
      return `AES 생성 · 계획 경로 ${data.paths}개 · 충돌 참조 ${data.collisions}개`
    })
  }
  watch([aesRow, aesPhase], () => {
    reference.value = undefined
  })
  watch(
    () => editor.vehicleIni,
    (value) => Object.assign(aesVehicle, value ? readAesVehicle(value) : DEFAULT_AES_VEHICLE),
    { immediate: true },
  )
  watch([() => editor.document, aesVehicle], () => {
    manual.value = false
    aesReview.value = undefined
  })

  watch(
    () => [editor.operationsOpen, editor.operationTab],
    () => {
      vehicleFile.value = null
    },
  )
  return {
    vehicleFile,
    aesVehicle,
    aesReview,
    aesIndex,
    aesPhase,
    aesRow,
    reference,
    manual,
    nearby,
    canRemove,
    footprints,
    editReference,
    reviewAes,
    selectAesNodes,
    importVehicle,
    exportAes,
  }
}
