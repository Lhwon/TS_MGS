<!--
  파일명: FormField.vue
  설명: 폼 영역 너비와 지정 방향에 따른 라벨 및 입력 요소 배치
  작성자: 이희원
  작성일자: 2026-12-04
-->
<script setup lang="ts">
import { useId } from 'vue'

interface FormFieldProps {
  // 입력 항목의 표시 문구와 연결할 요소 식별자
  label: string
  inputId?: string

  // 입력 컨트롤의 시작 위치를 맞추기 위한 고정 라벨 폭
  labelWidth?: number
  layout?: 'horizontal' | 'vertical' | 'auto'
}

withDefaults(defineProps<FormFieldProps>(), {
  layout: 'horizontal',
})

// 라벨과 입력 요소를 연결하는 기본 식별자
const generatedId = useId()
</script>

<template>
  <div
    class="app-form-field"
    :data-layout="layout"
    :style="{ '--app-form-label-width': labelWidth == null ? undefined : `${labelWidth}px` }"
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
