<!--
  파일명: BuildingProperties.vue
  설명: 건물 입체의 층과 구조 분류 및 재질과 가공 이력 편집
  작성자: 이희원
  작성일자: 2026-12-17
-->
<script setup lang="ts">
import FormField from '@/shared/ui/FormField.vue'
import { reactive, watch, computed } from 'vue'
import type { useBuildingModel } from '../model/useBuildingModel.ts'
import { buildingRoles } from '../model/sceneExplorer.ts'

const props = defineProps<{ model: ReturnType<typeof useBuildingModel> }>()
const emit = defineEmits<{ convertWall: [] }>()

const { selected, revise, editable, busy } = props.model
const draft = reactive({ ...props.model.options })
const roles = Object.entries(buildingRoles).map(([value, title]) => ({ title, value }))
const features = computed(() => selected.value?.solid?.features ?? [])

/** 현재 배치의 부재 속성 또는 마지막 가공 취소 적용 */
const update = (remove = false) => {
  const part = selected.value
  if (!part?.solid || !editable.value || busy.value) return
  const { level, color, role, finish } = draft
  const solid = remove
    ? { ...part.solid, features: features.value.slice(0, -1) }
    : { ...part.solid, level: level.trim(), color, role, finish }
  if (JSON.stringify(solid) !== JSON.stringify(part.solid)) void revise(part, solid)
}
watch(
  selected,
  (part) => {
    if (part?.solid) {
      const { level, color, role, finish } = part.solid
      Object.assign(draft, { level, color, role, finish })
    }
  },
  { immediate: true },
)
</script>
<template>
  <section
    v-if="selected"
    class="d-flex flex-column ga-2 mb-3"
    data-testid="solid-properties"
  >
    <h3>건물 입체</h3>
    <FormField
      label="층 / 레벨"
      layout="vertical"
      v-slot="{ id }"
    >
      <v-text-field
        :id="id"
        v-model="draft.level"
        maxlength="64"
        hide-details
        data-testid="solid-level"
      />
    </FormField>
    <FormField
      label="부재 분류"
      layout="vertical"
      v-slot="{ id }"
    >
      <v-select
        :id="id"
        v-model="draft.role"
        :items="roles"
        hide-details
      />
    </FormField>
    <FormField
      label="표면"
      layout="vertical"
      v-slot="{ id }"
    >
      <v-select
        :id="id"
        v-model="draft.finish"
        :items="[
          { title: '무광', value: 'matte' },
          { title: '금속', value: 'metal' },
          { title: '유리', value: 'glass' },
        ]"
        hide-details
      />
    </FormField>
    <FormField
      label="색상"
      layout="vertical"
      v-slot="{ id }"
    >
      <v-text-field
        :id="id"
        v-model="draft.color"
        type="color"
        hide-details
      />
    </FormField>
    <v-btn
      :disabled="busy || !editable || !draft.level?.trim()"
      text="속성 적용"
      data-testid="solid-apply"
      @click="update()"
    />
    <v-btn
      v-if="features.length === 1 && features[0].points.length === 4 && !features[0].inset"
      text="문·창용 벽체로 변환"
      data-testid="solid-wall"
      :disabled="busy || !editable"
      @click="emit('convertWall')"
    />
    <details>
      <summary>가공 이력 · {{ features.length }}개</summary>
      <div
        v-for="(f, i) in features"
        :key="i"
        class="text-caption"
      >
        <v-btn
          v-if="f.opening"
          :disabled="busy || !editable"
          size="small"
          variant="text"
          data-testid="edit-solid-opening"
          @click="model.editOpening(i)"
        >
          개구부 {{ f.opening.width }} × {{ f.opening.height }} mm 편집
        </v-btn>
        <template v-else>
          {{ i + 1 }} · {{ f.through ? '관통' : f.cut ? '절삭' : '돌출' }} {{ f.depth }} mm · 옵셋
          {{ f.inset }} mm
        </template>
      </div>
      <v-btn
        v-if="features.length > 1"
        :disabled="busy || !editable"
        text="마지막 가공 제거"
        @click="update(true)"
      />
    </details>
  </section>
</template>
