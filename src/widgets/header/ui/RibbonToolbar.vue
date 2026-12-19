<!--
  파일명: RibbonToolbar.vue
  설명: 리본 도구와 실행 상태 표시
  작성자: hwlee
  작성일자: 2026-12-02
-->
<script setup lang="ts">
import RibbonStrip from './RibbonStrip.vue'
import { useEditor } from '@/features/map-editor/model/editor.ts'
import {
  mdiCursorDefaultOutline,
  mdiVectorLine,
  mdiVectorRectangle,
  mdiCircleOutline,
  mdiVectorPolygon,
  mdiVectorCurve,
  mdiCubeScan,
  mdiVectorSquare,
  mdiCursorMove,
  mdiRotateRight,
  mdiViewGridOutline,
} from '@mdi/js'
import { computed } from 'vue'
import type { FacilityMenu } from '@/features/facility-editor/model/facilityMenu.ts'
import { facilityRibbon, type RibbonCommandId } from '@/widgets/header/config/ribbon.config.ts'
import type {
  MapFileActions,
  RibbonActions,
  RibbonGroup,
  ToolGroup,
} from '@/widgets/header/model/ribbon.types.ts'

const props = defineProps<{
  fileActions?: MapFileActions
  menu: FacilityMenu
  actions: RibbonActions<RibbonCommandId>
}>()
const editor = useEditor()

// 형태가 유사한 건물 편집 도구의 식별 아이콘
const symbols: Partial<Record<RibbonCommandId, string>> = {
  'scene.model-pick': mdiCursorDefaultOutline,
  'scene.model-line': mdiVectorLine,
  'scene.model-rectangle': mdiVectorRectangle,
  'scene.model-circle': mdiCircleOutline,
  'scene.model-polygon': mdiVectorPolygon,
  'scene.model-arc': mdiVectorCurve,
  'scene.model-pull': mdiCubeScan,
  'scene.model-offset': mdiVectorSquare,
  'scene.model-move': mdiCursorMove,
  'scene.model-rotate': mdiRotateRight,
  'scene.model-array': mdiViewGridOutline,
}
const groups = computed(() => {
  const definitions: readonly RibbonGroup<RibbonCommandId>[] = facilityRibbon[props.menu]
  return definitions
    .map((group) => ({
      ...group,
      buttons: group.buttons.flatMap((button) => {
        const action = props.actions[button.id]
        return action.visible === false
          ? []
          : [
              {
                ...button,
                active: action.active,
                disabled: action.disabled,
                run: action.run,
                label: action.label ?? button.label,
              },
            ]
      }),
    }))
    .filter((group) => group.buttons.length)
})
// 빠른 실행과 중복되는 항목은 해당 보기 또는 편집 그룹에서 한 번만 표시
const groupLabels: Partial<Record<FacilityMenu, string[]>> = {
  Facility: ['모델', '배치'],
  Building: ['스케치', '가공', '변환', '라이브러리'],
  Tools: ['도구'],
  View: ['화면'],
  Lighting: ['조명'],
}

const strip = computed<ToolGroup[]>(() => {
  const result: ToolGroup[] = groups.value.map((group, index) => ({
    label: group.label ?? groupLabels[props.menu]?.[index] ?? props.menu,
    buttons: group.buttons.map((b) => ({ ...b, icon: symbols[b.id] ?? 'mgs:' + b.icon })),
  }))

  // 설계 프로젝트와 구분하여 연결된 지도의 파일 작업 제공
  const file = props.fileActions
  if (props.menu === 'File' && file) {
    result.push({
      label: '지도 파일 작업',
      buttons: [
        { id: 'new-map', label: '새 지도', icon: 'mgs:new', run: () => file.onCreate() },
        { id: 'open-map', label: '지도 열기', icon: 'mgs:folder', run: () => file.onOpen() },
        {
          id: 'save-map',
          label: '지도 저장',
          icon: 'mgs:save',
          run: () => file.onSave(),
          disabled: editor.readOnly,
        },
        {
          id: 'save-map-as',
          label: '다른 위치 저장',
          icon: 'mgs:save',
          run: () => file.onSaveAs(),
        },
      ].map((button) => ({
        ...button,
        testId: button.id,
        disabled: file.busy || button.disabled,
      })),
    })
  }

  return result
})
</script>

<template>
  <RibbonStrip
    id="facility-ribbon"
    :groups="strip"
    :aria-label="menu + ' 명령'"
  />
</template>
