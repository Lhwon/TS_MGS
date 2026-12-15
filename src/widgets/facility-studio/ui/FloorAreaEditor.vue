<!--
  파일명: FloorAreaEditor.vue
  설명: 작업자가 바닥 영역의 재질과 패턴 및 중첩 순서를 편집하는 속성 패널
  작성자: 이희원
  작성일자: 2026-11-19
-->
<script setup lang="ts">
import { userMessage } from '@/shared/lib/feedback.ts'
import FormField from '@/shared/ui/FormField.vue'
import { computed, reactive, ref, shallowRef, watch } from 'vue'
import {
  floorMaterials,
  resolveFloorFinish,
  resolveFloorSeams,
  type FloorArea,
  type FloorFinish,
  type FloorMaterial,
  type SceneResource,
} from '@bem/map3d'
import { readSceneResource, registerFloorTexture } from '@/entities/facility/api/sceneResources.ts'
import { floorBounds, resizeFloorBoundary } from '@/entities/facility/model/floorPlacement.ts'

const props = defineProps<{ areas: FloorArea[]; selected?: FloorArea; busy: boolean }>()
const emit = defineEmits<{
  select: [id: string]
  apply: [area: FloorArea]
  order: [offset: number]
  remove: []
  modelFile: [file: File]
}>()

// 선택 바닥 이미지와 파일 등록 상태 관리
const texture = shallowRef<SceneResource>()
const textureName = ref('')
const fileInput = ref<HTMLInputElement>()
const importing = ref(false)
const importError = ref('')
const previewUrl = ref('')
const locked = computed(() => props.busy || importing.value)
const registeredImages = computed(() => [
  ...new Map(
    props.areas.flatMap((area) =>
      area.texture
        ? [
            [
              area.texture.hash,
              { texture: area.texture, name: area.textureName || area.name },
            ] as const,
          ]
        : [],
    ),
  ).values(),
])

const form = reactive<{
  name: string
  material: FloorMaterial
  color: string
  repeatMm: number
  rotation: number
  showSeams?: boolean
}>({
  name: '',
  material: 'concrete',
  color: '#9b9a94',
  repeatMm: 1000,
  rotation: 0,
})

// 명시적으로 바꾼 값이 없으면 재질과 등록 이미지에 따른 기본 표시 적용
const showSeams = computed({
  get: () => resolveFloorSeams({ ...form, texture: texture.value }),
  set: (value: boolean) => {
    form.showSeams = value
  },
})

const index = computed(() => props.areas.findIndex((area) => area.id === props.selected?.id))

// 현재 바닥을 다시 그리지 않고 편집할 실측 가로와 세로 치수
const width = ref<number | string>(0)
const depth = ref<number | string>(0)
const validSize = computed(() =>
  [Number(width.value), Number(depth.value)].every((value) => Number.isFinite(value) && value >= 1),
)

// 바닥별 광택 편집 초안과 고급 코팅 항목 구성
const finish = reactive(resolveFloorFinish({ material: 'concrete' }))
const advancedFinishFields: { key: keyof FloorFinish; label: string; max: number }[] = [
  { key: 'specularIntensity', label: '하이라이트 강도', max: 1 },
  { key: 'clearcoat', label: '코팅 강도', max: 1 },
  { key: 'clearcoatRoughness', label: '코팅 거칠기', max: 1 },
  { key: 'envMapIntensity', label: '환경 반사 강도', max: 3 },
]

/** 반사와 코팅 계수의 공통 백분율 표시 */
const formatPercent = (ratio: number) => Math.round(ratio * 100) + '%'

/** 선택한 재질 키가 공통 기본값 목록에 존재하는지 검증 */
const isFloorMaterial = (value: string): value is FloorMaterial =>
  Object.hasOwn(floorMaterials, value)

/** 재질을 변경하면 해당 재질의 기본 색상과 반복 치수로 시작 */
const setMaterial = (event: Event) => {
  if (!(event.target instanceof HTMLSelectElement) || !isFloorMaterial(event.target.value)) return
  const material = event.target.value
  const { color, repeatMm } = floorMaterials[material]
  Object.assign(form, {
    material,
    color: texture.value ? form.color : color,
    repeatMm: texture.value ? form.repeatMm : repeatMm,
  })
  Object.assign(finish, resolveFloorFinish({ material }))
}

/** 바닥 경계의 기준점을 유지한 치수 변경과 표면 설정 적용 */
const apply = () => {
  if (!props.selected || !validSize.value) return
  const area = { ...props.selected, ...form, finish: { ...finish } }
  const bounds = floorBounds(area.points)
  const nextWidth = Number(width.value)
  const nextDepth = Number(depth.value)
  const changeWidth = nextWidth !== bounds.right - bounds.left
  const changeDepth = nextDepth !== bounds.top - bounds.bottom
  if (changeWidth || changeDepth) {
    area.points = resizeFloorBoundary(area.points, bounds, {
      ...bounds,
      right: changeWidth ? bounds.left + nextWidth : bounds.right,
      top: changeDepth ? bounds.bottom + nextDepth : bounds.top,
    })
  }
  delete area.texture
  delete area.textureName
  if (texture.value) {
    area.texture = texture.value
    area.textureName = textureName.value
  }
  emit('apply', area)
}

/** 등록된 프로젝트 이미지를 다른 바닥에 재사용하거나 기본 패턴으로 복원 */
const selectImage = (event: Event) => {
  const selected = registeredImages.value.find(
    (item) => item.texture.hash === (event.target as HTMLSelectElement).value,
  )
  texture.value = selected?.texture
  textureName.value = selected?.name ?? ''
  if (selected) form.color = '#ffffff'
  apply()
}

/** 사용자 파일을 이미지 재질 또는 기존 삼차원 바닥 모델 등록으로 분기 */
const importFile = async (event: Event) => {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file || !props.selected || locked.value) return
  importError.value = ''
  if (/\.glb$/i.test(file.name)) {
    emit('modelFile', file)
    return
  }
  const areaId = props.selected.id
  importing.value = true
  try {
    const resource = await registerFloorTexture(file)
    if (props.selected?.id !== areaId) return
    texture.value = resource
    textureName.value = file.name.slice(0, 300)
    form.color = '#ffffff'
    apply()
  } catch (cause) {
    importError.value = userMessage(
      cause,
      '바닥 영역을 불러올 수 없습니다. 파일 형식을 확인해 주세요.',
    )
  } finally {
    importing.value = false
  }
}

watch(
  () => props.selected,
  (area) => {
    if (!area) return
    const { name, material, color, repeatMm, rotation, showSeams } = area
    Object.assign(form, { name, material, color, repeatMm, rotation, showSeams })
    const bounds = floorBounds(area.points)
    width.value = bounds.right - bounds.left
    depth.value = bounds.top - bounds.bottom
    Object.assign(finish, resolveFloorFinish(area))
    texture.value = area.texture
    textureName.value = area.textureName ?? ''
    importError.value = ''
  },
  { immediate: true },
)

// 바닥 이미지 미리보기의 이전 요청 취소와 임시 주소 해제
watch(
  texture,
  async (reference, _, cleanup) => {
    previewUrl.value = ''
    if (!reference) return
    let cancelled = false
    let url = ''
    cleanup(() => {
      cancelled = true
      if (url) URL.revokeObjectURL(url)
    })
    try {
      const bytes = await readSceneResource(reference)
      if (!cancelled) previewUrl.value = url = URL.createObjectURL(new Blob([bytes]))
    } catch {
      if (!cancelled) importError.value = '등록된 바닥 이미지를 읽을 수 없습니다.'
    }
  },
  { immediate: true },
)
</script>

<template>
  <section
    v-if="areas.length"
    aria-label="바닥 영역 편집"
    data-testid="floor-editor"
  >
    <h2>
      바닥 영역
      <small data-testid="floor-count">{{ areas.length }}</small>
    </h2>
    <FormField
      label="편집할 바닥 영역"
      class="w-100 mb-3"
      v-slot="{ id: fieldId }"
    >
      <select
        :id="fieldId"
        aria-label="편집할 바닥 영역"
        data-testid="floor-select"
        :value="selected?.id ?? ''"
        :disabled="locked"
        @change="emit('select', ($event.target as HTMLSelectElement).value)"
      >
        <option value="">편집할 바닥 선택</option>
        <option
          v-for="area in [...areas].reverse()"
          :key="area.id"
          :value="area.id"
        >
          {{ area.name }}
        </option>
      </select>
    </FormField>
    <form
      v-if="selected"
      class="d-flex flex-column ga-2 mb-3"
      @submit.prevent="apply"
    >
      <p class="text-caption ma-0">Ctrl+C 복사 · Ctrl+V 붙여넣기</p>
      <FormField
        label="너비 mm"
        v-slot="{ id }"
      >
        <v-text-field
          :id="id"
          v-model.number="width"
          data-testid="floor-width"
          type="number"
          min="1"
          step="any"
          :disabled="locked"
          hide-details
        />
      </FormField>
      <FormField
        label="깊이 mm"
        v-slot="{ id }"
      >
        <v-text-field
          :id="id"
          v-model.number="depth"
          data-testid="floor-depth"
          type="number"
          min="1"
          step="any"
          :disabled="locked"
          hide-details
        />
      </FormField>
      <!-- 사용자 바닥 파일 등록과 프로젝트 이미지 재사용 구성 -->
      <input
        ref="fileInput"
        type="file"
        accept=".png,.jpg,.jpeg,.webp,.bmp,.gif,.avif,.glb"
        hidden
        data-testid="floor-file"
        :disabled="locked"
        @change="importFile"
      />
      <v-btn
        type="button"
        text="바닥 파일 등록"
        data-testid="floor-file-register"
        :disabled="locked"
        :loading="importing"
        @click="fileInput?.click()"
      />
      <small>이미지: PNG · JPG · WEBP · BMP · GIF · AVIF, 최대 12MB</small>
      <small>이미지는 최대 4096px의 정적 WebP로 저장, GLB는 별도 바닥 모델로 배치</small>
      <label
        v-if="registeredImages.length"
        class="app-form-field ga-1"
      >
        <span class="app-form-field-label">등록된 바닥 이미지</span>
        <select
          data-testid="floor-texture"
          :value="texture?.hash ?? ''"
          :disabled="locked"
          @change="selectImage"
        >
          <option value="">기본 재질 패턴</option>
          <option
            v-for="image in registeredImages"
            :key="image.texture.hash"
            :value="image.texture.hash"
          >
            {{ image.name }}
          </option>
        </select>
      </label>
      <img
        v-if="previewUrl"
        :src="previewUrl"
        alt="등록한 바닥 이미지 미리보기"
        class="floor-texture-preview"
      />
      <small
        v-if="textureName"
        class="text-truncate"
        :title="textureName"
        data-testid="floor-texture-name"
      >
        {{ textureName }}
      </small>
      <p
        v-if="importError"
        role="alert"
      >
        {{ importError }}
      </p>
      <label class="app-form-field">
        <span class="app-form-field-label">영역 이름</span>
        <v-text-field
          v-model="form.name"
          data-testid="floor-name"
          maxlength="300"
          required
          :disabled="busy"
        />
      </label>
      <label class="app-form-field ga-1">
        <span class="app-form-field-label">표면 마감</span>
        <select
          :value="form.material"
          data-testid="floor-material"
          :disabled="busy"
          @change="setMaterial"
        >
          <option
            v-for="(preset, material) in floorMaterials"
            :key="material"
            :value="material"
          >
            {{ preset.label }}
          </option>
        </select>
      </label>
      <label class="app-form-field">
        <span class="app-form-field-label">색상</span>
        <input
          v-model="form.color"
          type="color"
          :disabled="busy"
        />
      </label>
      <div class="d-flex ga-2">
        <label class="app-form-field flex-1-1">
          <span class="app-form-field-label">패턴 간격 (mm)</span>
          <v-text-field
            v-model.number="form.repeatMm"
            data-testid="floor-repeat"
            type="number"
            min="10"
            max="100000"
            step="any"
            required
            :disabled="busy"
          />
        </label>
        <label class="app-form-field flex-1-1">
          <span class="app-form-field-label">패턴 방향 (°)</span>
          <v-text-field
            v-model.number="form.rotation"
            data-testid="floor-rotation"
            type="number"
            min="-360"
            max="360"
            step="any"
            required
            :disabled="busy"
          />
        </label>
      </div>
      <FormField
        label="이음새 표시"
        v-slot="{ id }"
      >
        <v-checkbox
          :id="id"
          v-model="showSeams"
          :disabled="locked"
          data-testid="floor-show-seams"
          hide-details
        />
      </FormField>
      <!-- 영역별 광택과 관제 객체 반사를 조절하는 저장 설정 구성 -->
      <fieldset
        class="floor-finish-fields"
        :disabled="locked"
        data-testid="floor-finish"
      >
        <legend>광택과 반사</legend>
        <label class="app-form-field">
          <span class="app-form-field-label">광택 {{ formatPercent(1 - finish.roughness) }}</span>
          <input
            type="range"
            :value="Math.round((1 - finish.roughness) * 100)"
            min="0"
            max="100"
            step="1"
            aria-label="바닥 광택"
            data-testid="floor-gloss"
            @input="finish.roughness = 1 - Number(($event.target as HTMLInputElement).value) / 100"
          />
        </label>
        <label class="app-form-field">
          <span class="app-form-field-label">
            객체 반사 강도 {{ formatPercent(finish.reflectionStrength) }}
          </span>
          <input
            v-model.number="finish.reflectionStrength"
            type="range"
            min="0"
            max="1"
            step="0.01"
            aria-label="객체 반사 강도"
            data-testid="floor-reflection-strength"
          />
        </label>
        <label class="app-form-field">
          <span class="app-form-field-label">
            객체 반사 흐림 {{ formatPercent(finish.reflectionBlur) }}
          </span>
          <input
            v-model.number="finish.reflectionBlur"
            type="range"
            min="0"
            max="1"
            step="0.01"
            aria-label="객체 반사 흐림"
            data-testid="floor-reflection-blur"
          />
        </label>
        <small>
          적용 후 편집 화면에서 확인 · 3D 설계를 저장하고 TS_UI에서 다시 불러오면 동일 설정 반영
        </small>
        <details>
          <summary>고급 코팅 설정</summary>
          <label
            v-for="field in advancedFinishFields"
            :key="field.key"
            class="app-form-field"
          >
            <span class="app-form-field-label">
              {{ field.label }} {{ formatPercent(finish[field.key]) }}
            </span>
            <input
              v-model.number="finish[field.key]"
              type="range"
              min="0"
              :max="field.max"
              step="0.01"
              :aria-label="field.label"
              :data-testid="`floor-${field.key}`"
            />
          </label>
        </details>
        <v-btn
          type="button"
          text="재질 기본 광택 복원"
          data-testid="floor-finish-reset"
          @click="Object.assign(finish, resolveFloorFinish({ material: form.material }))"
        />
      </fieldset>
      <v-btn
        type="submit"
        color="primary"
        text="바닥 설정 적용"
        data-testid="floor-apply"
        :disabled="locked || !validSize"
      />
      <div class="d-flex flex-wrap ga-1">
        <v-btn
          type="button"
          text="앞으로"
          :disabled="busy || index >= areas.length - 1"
          @click="emit('order', 1)"
        />
        <v-btn
          type="button"
          text="뒤로"
          :disabled="busy || index <= 0"
          @click="emit('order', -1)"
        />
        <v-btn
          type="button"
          text="영역 삭제"
          :disabled="busy"
          @click="emit('remove')"
        />
      </div>
    </form>
  </section>
</template>

<style scoped lang="scss">
/** 광택 슬라이더의 공통 시작선과 전체 조절 구간 구성 */
.floor-finish-fields {
  display: flex;
  flex-direction: column;
  gap: 10px;
  min-width: 0;
  padding: 12px;
  border: 1px solid var(--border);
  border-radius: var(--control-radius);
}
.floor-finish-fields label {
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.floor-finish-fields input[type='range'] {
  width: 100%;
  height: 22px;
  padding: 0;
  margin: 0;
  accent-color: var(--accent);
  box-shadow: none;
}
.floor-finish-fields small {
  white-space: normal;
  word-break: keep-all;
}
.floor-finish-fields details > label {
  margin-top: 10px;
}

/** 등록한 바닥 이미지의 패널 크기 내 미리보기 적용 */
.floor-texture-preview {
  width: 100%;
  height: 88px;
  object-fit: contain;
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: 4px;
}

select {
  appearance: auto;
  min-width: 0;
  width: 100%;
  padding: 7px;
  border: 1px solid var(--border);
  border-radius: var(--control-radius);
  color: var(--text);
  background: var(--surface);
}
</style>
