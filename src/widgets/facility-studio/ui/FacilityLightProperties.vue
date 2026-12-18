<!--
  파일명: FacilityLightProperties.vue
  설명: 선택한 조명의 개별 및 일괄 속성 편집
  작성자: 이희원
  작성일자: 2026-12-17
-->
<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { facilityLight, maxLightTemperature, minLightTemperature } from '@bem/map3d'
import FormField from '@/shared/ui/FormField.vue'
import type { FacilityWorkspace } from '@/widgets/facility-studio/model/useFacilityWorkspace.ts'

const { lights } = defineProps<{ lights: FacilityWorkspace['inspector']['lights'] }>()
const { selectedLights, editable, lamps } = lights
// 미입력 값과 모델에서 상속한 값을 구분해 다른 배치 속성 변경 방지
const brightness = ref<number | string>('')
const temperature = ref<number | string>('')
const beam = ref<number | string>('')
const single = computed(() =>
  selectedLights.value.length === 1 ? selectedLights.value[0] : undefined,
)
const defaults = computed(() => {
  const item = single.value
  const asset = item && lamps.value.find((model) => model.id === item.assetId)
  const model = asset && facilityLight(asset)
  return {
    brightness: item ? (item.light?.brightness ?? 100) : '',
    temperature: item?.light?.temperature ?? model?.temperature ?? '',
  }
})
const changes = computed(() => ({
  ...(brightness.value !== '' && Number(brightness.value) !== defaults.value.brightness
    ? { brightness: Number(brightness.value) }
    : {}),
  ...(temperature.value !== '' && Number(temperature.value) !== defaults.value.temperature
    ? { temperature: Number(temperature.value) }
    : {}),
  ...(!single.value && beam.value !== '' ? { beamAngle: Number(beam.value) } : {}),
}))
const onCount = computed(
  () =>
    selectedLights.value.filter(
      (item) => item.light?.enabled !== false && (item.light?.brightness ?? 100) > 0,
    ).length,
)

watch(
  selectedLights,
  () => {
    brightness.value = defaults.value.brightness
    temperature.value = defaults.value.temperature
    beam.value = ''
  },
  { immediate: true },
)
</script>

<template>
  <section
    v-if="selectedLights.length"
    class="d-flex flex-column ga-2 mb-3 text-caption"
  >
    <h2>선택 조명 {{ selectedLights.length }}개 · 점등 {{ onCount }}개</h2>
    <div class="d-flex ga-1">
      <v-btn
        v-for="state in [true, false]"
        :key="String(state)"
        :data-testid="state ? 'lamps-on' : 'lamps-off'"
        :disabled="!editable"
        @click="lights.apply({ enabled: state })"
      >
        {{ state ? '켜기' : '끄기' }}
      </v-btn>
    </div>
    <span v-if="selectedLights.length > 1">빈 항목은 기존 값을 유지합니다.</span>
    <FormField
      label="밝기"
      layout="vertical"
      v-slot="{ id }"
    >
      <v-text-field
        v-model.number="brightness"
        type="number"
        :id="id"
        suffix="%"
        data-testid="light-brightness"
        min="0"
        max="300"
        density="compact"
        hide-details
      />
    </FormField>
    <FormField
      label="색온도"
      layout="vertical"
      v-slot="{ id }"
    >
      <v-text-field
        v-model.number="temperature"
        type="number"
        :id="id"
        suffix="K"
        :min="minLightTemperature"
        :max="maxLightTemperature"
        data-testid="lamp-temperature"
        density="compact"
        hide-details
      />
    </FormField>
    <FormField
      v-if="!single"
      label="배광각"
      layout="vertical"
      v-slot="{ id }"
    >
      <v-text-field
        v-model.number="beam"
        type="number"
        :id="id"
        suffix="°"
        min="1"
        max="160"
        density="compact"
        hide-details
      />
    </FormField>
    <v-btn
      color="primary"
      data-testid="lamps-apply"
      :disabled="!editable || !Object.keys(changes).length"
      @click="lights.apply(changes)"
    >
      선택 조명 적용
    </v-btn>
  </section>
</template>
