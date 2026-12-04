<script setup lang="ts">
import FormField from '@/shared/ui/FormField.vue'
import {
  resolveFacilityLightAngles,
  type FacilityAsset,
  type FacilityInstance,
  type wallBody,
} from '@bem/map3d'
import type { MapPort } from '@/entities/map/model/map.ts'
import GlbLightFields from '@/widgets/facility-studio/ui/GlbLightFields.vue'
import { displaySize } from '@/widgets/facility-studio/model/sceneExplorer.ts'
import {
  sizeFields,
  type useFacilityPose,
} from '@/widgets/facility-studio/model/useFacilityPose.ts'

const props = defineProps<{
  editor: ReturnType<typeof useFacilityPose>
  instance?: FacilityInstance
  selectedModel?: FacilityAsset
  selectedStructureRole?: 'wall' | 'ceiling'
  selectedWall?: ReturnType<typeof wallBody>
  linkedWallOpening?: { wallId: string; openingId: string }
  attachmentTargets: { title: string; value: string }[]
  ports: MapPort[]
  busy: boolean
}>()
const emit = defineEmits<{
  editLight: [asset: FacilityAsset]
  detach: []
  focus: []
  duplicate: []
  remove: []
}>()
const {
  pose,
  applyPose,
  selectedLight,
  selectedStructure,
  baseSize,
  doorLimits,
  wallPart,
  wallTransparency,
  mountedOffset,
  setMountedOffset,
  setCutawayRole,
  align,
  previewWallTransparency,
  setWallTransparency,
} = props.editor

const cutawayRoles = [
  { title: '자동', value: 'auto' },
  { title: '벽', value: 'wall' },
  { title: '천장', value: 'ceiling' },
  { title: '일반 객체', value: 'independent' },
]
</script>

<template>
  <form
    v-if="instance"
    class="facility-form"
    @submit.prevent="applyPose"
  >
    <h2>{{ selectedWall ? '벽 속성' : '객체 속성' }}</h2>
    <p class="facility-selection-info">
      {{
        selectedLight
          ? '조명'
          : selectedStructureRole === 'wall'
            ? '벽'
            : selectedStructureRole === 'ceiling'
              ? '천장'
              : selectedModel?.catalogCategory === 'interior'
                ? '인테리어'
                : '설비'
      }}
      <span v-if="selectedModel">· {{ selectedModel.name }}</span>
    </p>
    <v-btn
      v-if="selectedLight && selectedModel"
      type="button"
      :disabled="busy"
      @click="emit('editLight', selectedModel)"
    >
      모델 기본 조명 설정 · {{ selectedLight.temperature }} K
    </v-btn>
    <!-- 선택 조명에 적용하는 개별 배광 설정 구성 -->
    <template v-if="selectedLight">
      <h3 class="text-subtitle-2">이 조명의 빛 방향</h3>
      <GlbLightFields
        :kind="selectedLight.kind"
        :temperature="String(selectedLight.temperature)"
        v-model:angles="pose.light"
        angles-only
        error=""
      />
      <p
        class="text-caption mb-0"
        style="word-break: keep-all"
      >
        수평 방향은 객체 회전을 기준으로 적용
      </p>
      <v-btn
        type="submit"
        color="primary"
        data-testid="light-angle-apply"
      >
        조명 각도 적용
      </v-btn>
      <v-btn
        type="button"
        size="small"
        @click="pose.light = resolveFacilityLightAngles(selectedLight)"
      >
        모델 기본 각도 불러오기
      </v-btn>
    </template>
    <label class="app-form-field">
      <span class="app-form-field-label">이름</span>
      <v-text-field
        v-model="pose.name"
        data-testid="instance-name"
        maxlength="300"
        required
      />
    </label>
    <template v-if="linkedWallOpening">
      <p class="facility-selection-info">배치 위치와 크기는 연결된 개구부에서 조절합니다.</p>
      <v-btn
        type="button"
        @click="emit('detach')"
      >
        개구부 연결 해제
      </v-btn>
    </template>
    <template v-else>
      <div
        v-if="mountedOffset"
        class="d-flex ga-2"
      >
        <label class="app-form-field flex-1-1">
          <span class="app-form-field-label">벽 기준 좌우 mm</span>
          <v-text-field
            :model-value="mountedOffset.x"
            type="number"
            step="1"
            data-testid="wall-mounted-x"
            @update:model-value="setMountedOffset('x', $event)"
          />
        </label>
        <label class="app-form-field flex-1-1">
          <span class="app-form-field-label">벽 기준 높이 mm</span>
          <v-text-field
            :model-value="mountedOffset.z"
            type="number"
            step="1"
            data-testid="wall-mounted-z"
            @update:model-value="setMountedOffset('z', $event)"
          />
        </label>
      </div>
      <FormField
        label="구조물 분류"
        v-slot="{ id: fieldId }"
      >
        <v-select
          :id="fieldId"
          data-testid="facility-cutaway-role"
          :model-value="pose.cutawayRole"
          :items="cutawayRoles"
          @update:model-value="setCutawayRole"
        />
      </FormField>
      <FormField
        v-if="!selectedStructure"
        label="부착 대상"
        v-slot="{ id: fieldId }"
      >
        <v-select
          :id="fieldId"
          data-testid="facility-attachment"
          v-model="pose.attachedTo"
          :items="attachmentTargets"
        />
      </FormField>
      <div class="facility-fields">
        <label
          v-for="axis in ['x', 'y', 'z'] as const"
          :key="axis"
          class="app-form-field"
        >
          <span class="app-form-field-label">{{ axis.toUpperCase() }} mm</span>
          <v-text-field
            v-model.number="pose[axis]"
            type="number"
            required
            :data-testid="`instance-${axis}`"
          />
        </label>
      </div>
      <label class="app-form-field">
        <span class="app-form-field-label">Z축 회전 °</span>
        <v-text-field
          v-model.number="pose.rotation"
          type="number"
          required
        />
      </label>
      <div class="facility-fields">
        <label
          v-for="{ axis, label } in sizeFields"
          :key="axis"
          class="app-form-field"
        >
          <span class="app-form-field-label">{{ label }} mm</span>
          <v-text-field
            v-model.number="pose.size[axis]"
            type="number"
            min="0"
            step="1"
            required
            :data-testid="`instance-size-${axis}`"
          />
        </label>
      </div>
      <small v-if="baseSize">
        기본 크기 {{ displaySize(baseSize.x) }} × {{ displaySize(baseSize.y) }} ×
        {{ displaySize(baseSize.z) }} mm
      </small>
      <small
        v-if="doorLimits.width"
        data-testid="wall-door-limits"
      >
        부착물을 유지하려면 벽의 가로는 {{ doorLimits.width }} mm, 높이는 {{ doorLimits.height }} mm
        이상이어야 합니다.
      </small>
      <label
        v-if="wallPart"
        class="app-form-field mt-2"
      >
        <span class="app-form-field-label">
          <span data-testid="wall-transparency-value">벽 투명도 {{ wallTransparency }}%</span>
        </span>
        <input
          class="wall-transparency-slider"
          type="range"
          min="0"
          max="100"
          step="1"
          aria-label="벽 투명도"
          data-testid="wall-transparency"
          :value="wallTransparency"
          :style="{ '--wall-transparency': `${wallTransparency}%` }"
          @input="previewWallTransparency"
          @change="setWallTransparency"
        />
        <small>0% 완전 불투명 · 100% 완전 투명</small>
      </label>
      <label class="app-form-field">
        <span class="app-form-field-label">연결 Node ID</span>
        <v-text-field
          v-model="pose.nodeId"
          type="number"
          min="0"
        />
      </label>
      <v-btn
        type="button"
        @click="align('node')"
      >
        노드 위치로 맞춤
      </v-btn>
      <label class="app-form-field">
        <span class="app-form-field-label">연결 Port ID</span>
        <v-text-field
          v-model="pose.portId"
          list="facility-ports"
        />
        <datalist id="facility-ports">
          <option
            v-for="p in ports"
            :key="p.id"
            :value="p.id"
          />
        </datalist>
      </label>
      <v-btn
        type="button"
        @click="align('port')"
      >
        포트 중심으로 연결
      </v-btn>
      <label class="app-form-field">
        <span class="app-form-field-label">포트 캐리어 회전 °</span>
        <v-text-field
          v-model="pose.carrierRotation"
          type="number"
          step="90"
          clearable
          :disabled="!pose.portId"
          placeholder="자동"
          data-testid="instance-carrier-rotation"
          @click:clear="pose.carrierRotation = ''"
        />
      </label>
      <small>빈 값은 설비 방향 사용 · 포트 대기 자세만 적용 · 운반 중에는 포크 방향 유지</small>
      <small v-if="instance.portOffset">
        포트 기준 오프셋: {{ instance.portOffset.x }}, {{ instance.portOffset.y }},
        {{ instance.portOffset.z }} mm
      </small>
    </template>
    <v-btn
      type="submit"
      class="facility-primary"
      data-testid="instance-apply"
    >
      배치 변경 적용
    </v-btn>
    <div class="facility-tabs mb-3">
      <v-btn
        type="button"
        data-testid="selection-focus"
        @click="emit('focus')"
      >
        선택 보기
      </v-btn>
      <v-btn
        type="button"
        data-testid="instance-duplicate"
        @click="emit('duplicate')"
      >
        복제
      </v-btn>
      <v-btn
        type="button"
        data-testid="instance-remove"
        @click="emit('remove')"
      >
        배치 삭제
      </v-btn>
    </div>
  </form>
</template>

<style scoped lang="scss">
input {
  font: inherit;
  width: 100%;
  min-width: 0;
  padding: 10px 12px;
}
h2 {
  margin: 0 0 6px;
  font-size: 13px;
}
select {
  padding: 5px 7px;
}
.facility-selection-info {
  color: var(--text-secondary);
}
button.v-btn {
  --button-inner-edge: 0px;
  border: 1px solid var(--button-edge, var(--border));
  font-size: 12px;
}
/** 투명도 양 끝에서 남는 색상과 입력 여백을 제거하고 조작 중 채움 비율 적용 */
.wall-transparency-slider {
  appearance: none;
  height: 22px;
  margin: 0;
  padding: 0;
  border: 0;
  background: transparent;
  box-shadow: none;
  cursor: pointer;
}
.wall-transparency-slider::-webkit-slider-runnable-track {
  height: 6px;
  border-radius: 3px;
  background: linear-gradient(
    to right,
    var(--accent-fill) 0% var(--wall-transparency),
    var(--input-bg) var(--wall-transparency) 100%
  );
  box-shadow: inset 0 0 0 1px var(--border);
}
.wall-transparency-slider::-webkit-slider-thumb {
  appearance: none;
  width: 14px;
  height: 14px;
  margin-top: -4px;
  border: 0;
  border-radius: 50%;
  background: var(--accent-fill);
}
.wall-transparency-slider::-moz-range-track {
  height: 6px;
  border-radius: 3px;
  background: linear-gradient(
    to right,
    var(--accent-fill) 0% var(--wall-transparency),
    var(--input-bg) var(--wall-transparency) 100%
  );
  box-shadow: inset 0 0 0 1px var(--border);
}
.wall-transparency-slider::-moz-range-thumb {
  width: 14px;
  height: 14px;
  border: 0;
  border-radius: 50%;
  background: var(--accent-fill);
}
.facility-tabs {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 6px;
}
.facility-tabs > * {
  flex: 1;
}
.facility-form {
  display: grid;
  gap: 10px;
  margin-bottom: 22px;
}
.facility-form label {
  display: grid;
  gap: 5px;
  font-size: 11px;
}
.facility-form input:not([type='range']):not(:where(.v-field *)) {
  width: 100%;
  min-width: 0;
  border: 1px solid var(--border);
  border-radius: var(--control-radius);
  padding: 7px;
  background: var(--surface);
  color: var(--text);
}
.facility-form select {
  width: 100%;
  min-width: 0;
  padding: 7px;
}
.facility-form input[type='color'] {
  height: 34px;
  padding: 3px;
}
.facility-fields {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 6px;
}
.facility-form small {
  font-size: 11px;
  line-height: 1.65;
  color: var(--text-secondary);
  margin: 0;
}
.facility-form p {
  font-size: 11px;
  line-height: 1.65;
  color: var(--text-secondary);
  margin: 0;
}
</style>
