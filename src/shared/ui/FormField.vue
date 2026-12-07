<!--
  ● 파일명: FormField.vue
  ● 설명: 왼쪽 라벨과 오른쪽 입력 컨트롤의 공통 배치
  ● 작성자: 이희원
  ● 작성일자: 2026-12-04
-->
<script setup lang="ts">
import { useId } from 'vue'

interface FormFieldProps {
  // 입력 항목의 표시 문구와 연결할 요소 식별자
  label: string
  inputId?: string

  // 입력 컨트롤의 시작 위치를 맞추기 위한 고정 라벨 폭
  labelWidth?: number
}

withDefaults(defineProps<FormFieldProps>(), {
  labelWidth: 112,
})

// 라벨과 입력 요소를 연결하는 기본 식별자
const generatedId = useId()
</script>

<template>
  <div
    class="app-form-field"
    :style="{ '--app-form-label-width': `${labelWidth}px` }"
  >
    <label
      :for="inputId ?? generatedId"
      class="app-form-field-label"
    >
      {{ label }}
    </label>

    <slot :id="inputId ?? generatedId" />
  </div>
</template>

<style scoped lang="scss">
// 부모 영역의 너비와 관계없이 라벨 폭과 입력 시작 위치 유지
.app-form-field {
  display: grid;
  grid-template-columns: var(--app-form-label-width) minmax(0, 1fr);
  align-items: center;
  column-gap: 8px;
}

// 긴 라벨의 줄바꿈 및 기존 비율 기반 너비 제한 해제
.app-form-field-label {
  width: auto;
  min-width: 0;
  max-width: none;
  white-space: normal;
  overflow-wrap: anywhere;
}
</style>
