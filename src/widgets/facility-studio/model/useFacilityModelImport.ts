/**
 * 파일명: useFacilityModelImport.ts
 * 설명: 모델 가져오기와 광원 설정
 * 작성자: hwlee
 * 작성일자: 2026-12-02
 */
import { notify, userMessage } from '@/shared/lib/feedback.ts'
import { computed, ref, shallowRef, watch, type Ref } from 'vue'
import { GlbModelCache, glbModelSize } from '@bem/map3d/glb'
import {
  defaultFacilityLightAngles,
  facilityLight,
  legacyFacilityLight,
  MAX_GLB_BYTES,
  resolveFacilityLightAngles,
  type FacilityAsset,
  type FacilityDocument,
  type FacilityLight,
  type FloorArea,
} from '@bem/map3d'
import type { useFacilityEditor } from '@/features/facility-editor/model/studio.ts'
import {
  updateCatalogLight,
  validateCatalogLight,
} from '@/features/facility-editor/model/catalogLighting.ts'
import { stageGlbModel } from '@/features/facility-editor/api/stageGlbModel.ts'
import { fitModelToFloor } from '@/entities/facility/model/floorPlacement.ts'
import { createGlbImportPreview } from '@/entities/facility/lib/glbImportPreview.ts'

interface ModelImportOptions {
  studio: ReturnType<typeof useFacilityEditor>
  catalogCategory: Ref<NonNullable<FacilityAsset['catalogCategory']>>
  catalogLoading: Ref<boolean>
  catalogAssets: () => readonly FacilityAsset[]
  floorAreas: () => readonly FloorArea[]
  selectedFloor: () => FloorArea | undefined
  reference: Ref<FacilityDocument['mapRef']>
  isDark: () => boolean
  attempt: (action: () => void) => boolean
  placementPoint: () => { x: number; y: number }
  onPlace: (id: string) => void
  onSuccess: () => void
}

/** 파일 선택과 모델 미리보기 및 카탈로그 등록 수명 관리 */
export const useFacilityModelImport = ({
  studio,
  catalogCategory,
  catalogLoading,
  catalogAssets,
  floorAreas,
  selectedFloor,
  reference,
  isDark,
  attempt,
  placementPoint,
  onPlace,
  onSuccess,
}: ModelImportOptions) => {
  // GLB 모델
  const glbImportOpen = ref(false)
  const glbFile = shallowRef<File>()

  // 바닥 파일 등록에서 선택한 영역의 대상 식별자 관리
  const glbFloorTarget = ref('')
  let placeAfterRegistration = false
  const glbDraft = shallowRef<{
    file: File
    bytes: ArrayBuffer
    model: Awaited<ReturnType<GlbModelCache['load']>>
  }>()
  const glbPreviewHost = ref<HTMLElement>()
  const glbPreviewLoading = ref(false)
  const glbPreviewError = ref('')
  let glbPreview: ReturnType<typeof createGlbImportPreview> | undefined
  const glbName = ref('')
  const glbUnits = ref<'m' | 'mm'>('m')
  const glbCategory = ref<NonNullable<FacilityAsset['catalogCategory']>>('equipment')

  // 조명 모델
  const lightEditId = ref('')
  const lightKind = ref<FacilityLight['kind']>('spot')
  const lightTemperature = ref('4000')

  // 카탈로그에 저장할 조명 모델의 기본 방향과 배광 설정 관리
  const lightAngles = ref({ ...defaultFacilityLightAngles })
  const lightSettings = computed<FacilityLight>(() => ({
    kind: lightKind.value,
    temperature: Number(lightTemperature.value),
    ...lightAngles.value,
  }))
  const lightError = computed(() => {
    try {
      validateCatalogLight(lightSettings.value)
      return ''
    } catch (cause) {
      return userMessage(cause, '모델 설정을 확인해 주세요.')
    }
  })

  // GLB 모델 상태
  const glbImportError = ref('')
  const glbDimensions = computed(
    () => glbDraft.value && glbModelSize(glbDraft.value.model, glbUnits.value),
  )
  const glbDimensionLabel = computed(
    () =>
      glbDimensions.value &&
      [glbDimensions.value.x, glbDimensions.value.y, glbDimensions.value.z]
        .map((value) => value.toLocaleString('ko-KR', { maximumFractionDigits: 3 }))
        .join(' × '),
  )

  const editingLight = computed(() =>
    studio.document.assets.find((asset) => asset.id === lightEditId.value),
  )

  // 대소문자와 유니코드 표기 차이를 정규화한 모델명 중복 비교
  /** 표시용 모델 이름 정규화 */
  const normalizeModelName = (name: string) => name.trim().normalize('NFC').toLowerCase()

  const glbNameError = computed(() => {
    const name = glbName.value.trim()
    if (!name) return '모델 이름을 입력하세요.'
    if (name.length > 300) return '모델 이름은 300자까지 입력할 수 있습니다.'
    if (
      catalogAssets().some((asset) => normalizeModelName(asset.name) === normalizeModelName(name))
    )
      return '같은 이름의 모델이 이미 있습니다.'
    return ''
  })

  /** 새 파일과 모델명을 지정하는 등록 팝업 초기화 */
  const openGlbImport = () => {
    glbFloorTarget.value = ''
    placeAfterRegistration = false
    glbFile.value = undefined
    glbName.value = ''
    glbImportError.value = ''
    glbCategory.value = catalogCategory.value
    lightKind.value = 'spot'
    lightTemperature.value = '4000'
    lightAngles.value = { ...defaultFacilityLightAngles }
    glbImportOpen.value = true
  }

  /** 선택한 GLB의 크기와 확장자를 확인하고 파일명을 등록 이름으로 제안 */
  const handleGlbFile = (event: Event) => {
    const input = event.target
    if (!(input instanceof HTMLInputElement)) return
    const file = input.files?.[0]
    input.value = ''
    if (!file) return
    selectGlbFile(file)
  }

  /** 파일 선택기와 바닥 등록에서 공통 GLB 검증 및 미리보기 적용 */
  const selectGlbFile = (file: File) => {
    const previousFileName = glbFile.value?.name.replace(/\.glb$/i, '')
    glbFile.value = undefined
    glbImportError.value = ''
    if (!file.name.toLowerCase().endsWith('.glb') || file.size > MAX_GLB_BYTES) {
      glbImportError.value = '단일 GLB 파일은 12MB 이하여야 합니다.'
      return
    }
    glbFile.value = file
    const preset = !glbFloorTarget.value && legacyFacilityLight(file.name)
    if (preset) {
      glbCategory.value = 'lighting'
      lightKind.value = preset.kind
      lightTemperature.value = String(preset.temperature)
      lightAngles.value = resolveFacilityLightAngles(preset)
    }
    if (!glbName.value.trim() || glbName.value === previousFileName)
      glbName.value = file.name.replace(/\.glb$/i, '')
  }

  /** 선택 바닥의 외곽 치수에 맞출 모델을 기존 등록 화면으로 연결 */
  const importFloorModel = (file: File) => {
    const floor = selectedFloor()
    if (!floor) return
    openGlbImport()
    glbFloorTarget.value = floor.id
    glbCategory.value = 'interior'
    selectGlbFile(file)
  }

  /** 승인 화면에서 생성한 미터 단위 모델 및 등록 후 배치 여부 설정 */
  const importGeneratedModel = (file: File, place: boolean) => {
    openGlbImport()
    glbUnits.value = 'm'
    placeAfterRegistration = place
    selectGlbFile(file)
  }

  // 선택한 GLB를 한 번만 읽고 같은 결과를 미리보기와 등록에 사용
  watch([glbFile, glbImportOpen], async ([file, open], _, cleanup) => {
    glbDraft.value = undefined
    glbPreviewError.value = ''
    glbPreviewLoading.value = false
    if (!file || !open) return

    const cache = new GlbModelCache()
    let cancelled = false
    glbPreviewLoading.value = true
    cleanup(() => {
      cancelled = true
      glbDraft.value = undefined
      cache.dispose()
    })

    try {
      const bytes = await file.arrayBuffer()
      if (cancelled) return
      const model = await cache.load(bytes)
      if (!cancelled) glbDraft.value = { file, bytes, model }
    } catch (cause) {
      if (!cancelled)
        glbImportError.value = userMessage(
          cause,
          'GLB 파일을 처리할 수 없습니다. 파일 형식과 크기를 확인해 주세요.',
        )
    } finally {
      if (!cancelled) glbPreviewLoading.value = false
    }
  })

  // 팝업 캔버스와 GLB 미리보기의 생성과 정리를 연결
  watch(
    [glbPreviewHost, glbDraft],
    ([element, draft], _, cleanup) => {
      if (!element || !draft) return
      try {
        const preview = createGlbImportPreview(element, draft.model, isDark())
        glbPreview = preview
        cleanup(() => {
          preview.dispose()
          glbPreview = undefined
        })
      } catch {
        glbPreviewError.value = '3D 미리보기를 표시할 수 없습니다.'
      }
    },
    { flush: 'post' },
  )

  /** 검증된 GLB에 UUID를 발급하고 지정한 치수와 이름으로 등록 */
  const registerGlb = async () => {
    const file = glbFile.value
    const draft = glbDraft.value
    const size = glbDimensions.value
    if (
      !file ||
      draft?.file !== file ||
      !size ||
      studio.busy ||
      catalogLoading.value ||
      glbNameError.value
    )
      return
    if (glbCategory.value === 'lighting' && lightError.value) return

    const target = studio.document
    const name = glbName.value.trim()
    const category = glbCategory.value
    const light = lightSettings.value

    glbImportError.value = ''
    studio.busy = true
    try {
      const resource = await stageGlbModel(file, draft.bytes)
      if (glbFile.value !== file || !glbImportOpen.value || draft !== glbDraft.value) return
      if (target !== studio.document)
        throw new Error('설비 문서가 변경되었습니다. 등록 대상을 다시 확인하세요.')
      const asset: FacilityAsset = {
        id: crypto.randomUUID(),
        name,
        kind: 'equipment',
        parts: [],
        catalogCategory: category,
        glb: { ...resource, size, sourceName: file.name },
        ...(category === 'lighting' ? { light } : {}),
      }
      if (glbFloorTarget.value) {
        const area = floorAreas().find(({ id }) => id === glbFloorTarget.value)
        if (!area) throw new Error('GLB를 배치할 바닥 영역을 다시 선택하세요.')
        const instance = fitModelToFloor(asset, size, area)
        studio.addPlacements(asset, [instance], reference.value)
        onPlace(instance.id)
      } else if (placeAfterRegistration) {
        const { x, y } = placementPoint()
        studio.place(x, y, undefined, undefined, { asset, mapRef: reference.value })
        if (studio.selectedId) onPlace(studio.selectedId)
      } else studio.setAsset(asset, reference.value)

      onSuccess()
      catalogCategory.value = category
      glbImportOpen.value = false
      glbFile.value = undefined
      studio.message = glbFloorTarget.value
        ? '바닥 영역의 외곽 크기에 맞춰 GLB를 배치했습니다. 위치와 두께를 속성에서 조정하세요.'
        : placeAfterRegistration
          ? 'GLB 모델을 등록하고 맵 중앙에 배치했습니다.'
          : 'GLB 모델을 등록했습니다. 카탈로그에서 맵으로 끌어다 놓으세요.'
      notify(studio.message)
      glbFloorTarget.value = ''
      placeAfterRegistration = false
    } catch (cause) {
      glbImportError.value = userMessage(
        cause,
        'GLB 파일을 처리할 수 없습니다. 파일 형식과 크기를 확인해 주세요.',
      )
    } finally {
      studio.busy = false
    }
  }

  /** 카탈로그 모델의 조명 기본값 편집 상태 초기화 */
  const openLightSettings = (asset: FacilityAsset) => {
    const light = facilityLight(asset)
    if (!light) return
    lightKind.value = light.kind
    lightTemperature.value = String(light.temperature)
    lightAngles.value = resolveFacilityLightAngles(light)
    lightEditId.value = asset.id
  }

  /** 모델 광원 설정 저장 */
  const saveLightSettings = () => {
    const asset = editingLight.value
    if (!asset || lightError.value) return
    if (attempt(() => updateCatalogLight(studio, asset, lightSettings.value, reference.value)))
      lightEditId.value = ''
  }

  return {
    glbFile,
    glbFloorTarget,
    glbCategory,
    glbImportError,
    glbImportOpen,
    glbDraft,
    glbName,
    glbNameError,
    glbUnits,
    glbPreviewError,
    glbPreviewHost,
    glbPreviewLoading,
    glbDimensionLabel,
    resetPreview: () => glbPreview?.reset(),
    editingLight,
    lightEditId,
    lightAngles,
    lightError,
    lightKind,
    lightTemperature,
    openGlbImport,
    openLightSettings,
    importFloorModel,
    importGeneratedModel,
    handleGlbFile,
    registerGlb,
    saveLightSettings,
  }
}
