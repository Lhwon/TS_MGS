<!--
  파일명: GlbPreviewDialog.vue
  설명: 단일 WebGL 컨텍스트에서 사용자 요청에 따라 GLB 탐색
  작성자: 이희원
  작성일자: 2026-12-07
-->
<script setup lang="ts">
import { ref, watchEffect } from 'vue'
import { GlbModelCache } from '@bem/map3d/glb'
import AppDialog from '@/shared/ui/AppDialog.vue'
import { createGlbImportPreview } from '@/entities/facility/lib/glbImportPreview.ts'
import { glbError } from '@/features/ai-assistant/api/glbApi.ts'
import type { GlbResult, GlbView } from '@/features/ai-assistant/model/glbTypes.ts'

const open = defineModel<boolean>({ required: true })
const props = defineProps<{ result?: GlbResult; dark: boolean }>()
const host = ref<HTMLElement>()
const images = ref<Partial<Record<GlbView, string>>>({})
const selected = ref<GlbView | '3d'>('3d')
const error = ref('')
const loading = ref(false)
const views = {
  iso: '사시도',
  front: '정면',
  rear: '후면',
  side: '우측',
  left: '좌측',
  top: '상단',
  bottom: '하단',
  frontLeft: '정면 좌측',
  rearLeft: '후면 좌측',
  rearRight: '후면 우측',
} as const
let preview: ReturnType<typeof createGlbImportPreview> | undefined

/** 팝업이 열린 동안에만 모델을 파싱하고 미리보기 종료 시 GPU 리소스 해제 */
watchEffect(
  (cleanup) => {
    const mount = host.value
    const target = props.result
    const dark = props.dark
    if (!open.value || !mount || !target) return

    const cache = new GlbModelCache()
    let current = true
    loading.value = true
    error.value = ''
    images.value = {}
    selected.value = '3d'
    cleanup(() => {
      current = false
      preview?.dispose()
      preview = undefined
      cache.dispose()
    })

    void (async () => {
      try {
        const data = await window.desktop?.glbRead?.(target.id)
        if (!data || !current) return
        images.value = data.images
        const model = await cache.load(data.bytes)
        if (current) preview = createGlbImportPreview(mount, model, dark, true)
      } catch (cause) {
        if (current) error.value = glbError(cause)
      } finally {
        if (current) loading.value = false
      }
    })()
  },
  { flush: 'post' },
)
</script>

<template>
  <AppDialog
    v-model="open"
    :title="result?.name ?? 'GLB 미리보기'"
    max-width="850"
    cancel-label="닫기"
    :show-apply="false"
  >
    <div class="d-flex flex-wrap ga-1">
      <v-btn
        text="3D"
        :variant="selected === '3d' ? 'flat' : 'text'"
        size="small"
        @click="selected = '3d'"
      />
      <template
        v-for="(label, view) in views"
        :key="view"
      >
        <v-btn
          v-if="images[view]"
          :text="label"
          :variant="selected === view ? 'flat' : 'text'"
          size="small"
          @click="selected = view"
        />
      </template>
      <v-spacer />
      <v-btn
        text="격자"
        size="small"
        variant="text"
        :disabled="selected !== '3d' || loading"
        @click="preview?.toggle('grid')"
      />
      <v-btn
        text="좌표축"
        size="small"
        variant="text"
        :disabled="selected !== '3d' || loading"
        @click="preview?.toggle('axes')"
      />
      <v-btn
        text="화면 맞춤"
        size="small"
        variant="text"
        :disabled="selected !== '3d' || loading"
        @click="preview?.reset()"
      />
    </div>
    <div
      v-if="result"
      class="text-caption px-2 py-1"
    >
      가로 × 깊이 × 높이
      {{
        [result.dimensions.width, result.dimensions.depth, result.dimensions.height]
          .map((axis) => (axis * 1000).toFixed(1))
          .join(' × ')
      }}
      mm
    </div>
    <v-progress-linear
      v-if="loading"
      indeterminate
      color="primary"
    />
    <p
      v-if="error"
      class="text-error text-caption"
    >
      {{ error }}
    </p>
    <div
      v-show="selected === '3d'"
      ref="host"
      class="preview-host rounded overflow-hidden"
    />
    <v-img
      v-if="selected !== '3d'"
      :src="images[selected]"
      :alt="views[selected]"
      height="420"
    />
  </AppDialog>
</template>

<style scoped>
.preview-host {
  height: min(55vh, 480px);
}
</style>
