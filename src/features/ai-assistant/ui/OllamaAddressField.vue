<!--
  파일명: OllamaAddressField.vue
  설명: Ollama 호스트와 프로토콜 및 포트 입력 검증
  작성자: 이희원
  작성일자: 2026-12-15
-->
<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import FormField from '@/shared/ui/FormField.vue'

const props = defineProps<{ initialAddress: string; disabled: boolean }>()
const emit = defineEmits<{ address: [value: string] }>()

// 저장 주소를 필드별로 나누고 기본 포트 복원
const initial = URL.parse(props.initialAddress)
const protocols = [
  { title: 'HTTP', value: 'http' },
  { title: 'HTTPS', value: 'https' },
]
const protocol = ref(initial?.protocol === 'https:' ? 'https' : 'http')
const hostname = ref(initial?.hostname ?? '')
const port = ref<number | null>(
  initial ? Number(initial.port || (protocol.value === 'https' ? 443 : 80)) : 11434,
)
const minPort = 1
const maxPort = 65535
const portRangeRejected = ref(false)

const domainPattern =
  /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)*[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.?$/i
const ipv4Pattern = /^\d+\.\d+\.\d+\.\d+$/

// 호스트 필드에서 포트, 경로 및 인증 정보의 혼입을 차단하고 IP와 도메인 정규화
const hostAddress = computed(() => {
  const host = hostname.value.trim()
  if (!host || /[\s/@\\?#%]/.test(host)) return ''
  if (host.startsWith('[') && !host.endsWith(']')) return ''

  const literal = host.includes(':') && !host.startsWith('[') ? '[' + host + ']' : host
  const parsed = URL.parse(protocol.value + '://' + literal)
  if (!parsed) return ''

  const name = parsed.hostname
  if (name.startsWith('[')) return name
  if (ipv4Pattern.test(name)) return host === name ? name : ''
  return domainPattern.test(name) ? name : ''
})

const portValid = computed(
  () =>
    !portRangeRejected.value &&
    port.value !== null &&
    Number.isInteger(port.value) &&
    port.value >= minPort &&
    port.value <= maxPort,
)
const origin = computed(() => {
  if (!hostAddress.value || !portValid.value) return ''
  const address = protocol.value + '://' + hostAddress.value + ':' + port.value
  return URL.parse(address)?.origin ?? ''
})

/**
 * 정수가 아닌 문자와 범위를 벗어나는 포트 입력을 컴포넌트의 값 보정 전에 차단
 * @param event 포트 입력 전 발생한 편집 이벤트
 */
const validatePortInput = (event: InputEvent) => {
  const input = event.target
  if (!(input instanceof HTMLInputElement)) return

  const inserted = event.data ?? event.dataTransfer?.getData('text/plain')
  if (!inserted) {
    portRangeRejected.value = false
    return
  }

  if (/^\d+$/.test(inserted)) {
    const start = input.selectionStart ?? input.value.length
    const end = input.selectionEnd ?? start
    const candidate = input.value.slice(0, start) + inserted + input.value.slice(end)
    const value = Number(candidate)
    portRangeRejected.value = value < minPort || value > maxPort
    if (!portRangeRejected.value) return
  }

  event.preventDefault()
  event.stopImmediatePropagation()
}

// 버튼으로 유효한 포트가 선택되면 직전 입력 오류 해제
watch(port, () => {
  portRangeRejected.value = false
})
watch(origin, (address) => emit('address', address))
</script>

<template>
  <div>
    <div class="d-flex flex-column ga-2">
      <FormField
        label="프로토콜"
        v-slot="{ id: inputId }"
      >
        <v-select
          :id="inputId"
          v-model="protocol"
          :items="protocols"
          aria-label="프로토콜"
          :disabled="disabled"
          variant="outlined"
          density="compact"
          hide-details
        />
      </FormField>
      <FormField
        label="IP / 도메인"
        v-slot="{ id: inputId }"
      >
        <v-text-field
          :id="inputId"
          v-model="hostname"
          :error="!!hostname && !hostAddress"
          :disabled="disabled"
          autocomplete="off"
          spellcheck="false"
          variant="outlined"
          density="compact"
          hide-details
        />
      </FormField>
      <FormField
        label="포트"
        v-slot="{ id: inputId }"
      >
        <v-number-input
          :id="inputId"
          v-model="port"
          :min="minPort"
          :max="maxPort"
          :step="1"
          :precision="0"
          control-variant="stacked"
          :error="!portValid"
          :aria-invalid="!portValid"
          :disabled="disabled"
          inputmode="numeric"
          autocomplete="off"
          hide-details
          @beforeinput.capture="validatePortInput"
        />
      </FormField>
    </div>
    <p
      v-if="!hostAddress || !portValid"
      class="mt-2 text-caption text-error"
    >
      {{
        !hostAddress
          ? '올바른 IP 주소 또는 도메인을 입력해 주세요.'
          : '포트는 1부터 65535까지 입력해 주세요.'
      }}
    </p>
  </div>
</template>
