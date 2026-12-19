<!--
  파일명: MapToolGroups.vue
  설명: MAP 리본 정의와 편집기의 공통 실행 조건을 탭별 도구로 연결
  작성자: 이희원
  작성일자: 2026-12-12
-->
<script setup lang="ts">
import { computed } from 'vue'
import { useLocale } from 'vuetify'
import { useStudioText } from '@/shared/lib/studioLocale.ts'
import {
  mdiAxisXArrow,
  mdiAxisYArrow,
  mdiArrowDecisionOutline,
  mdiArrowULeftTop,
  mdiVectorRadius,
  mdiCursorDefaultClickOutline,
  mdiSetCenter,
  mdiDeleteOutline,
  mdiCallSplit,
  mdiPauseCircleOutline,
  mdiAxisArrow,
  mdiRuler,
  mdiVectorPolygon,
  mdiShapeOutline,
  mdiVectorLine,
  mdiVectorRectangle,
  mdiVectorCircle,
  mdiVectorEllipse,
  mdiFormatText,
  mdiAngleRight,
  mdiVectorCurve,
  mdiTune,
  mdiIdentifier,
  mdiEyeOutline,
  mdiTableCog,
  mdiMapMarkerPath,
  mdiCarOutline,
  mdiGrid,
  mdiContentSaveEditOutline,
  mdiFileDocumentOutline,
} from '@mdi/js'
import { PORT_DISPLAY_STYLES } from '@/entities/map/model/view.ts'
import { MGS_RIBBON } from '@/features/map-editor/config/ribbon.ts'
import {
  fileTestIds,
  icons,
  ribbonPressed,
  type MapRibbonState,
} from '@/features/map-editor/config/ribbonControls.ts'
import { useEditor } from '@/features/map-editor/model/editor.ts'
import { selectMapTool, togglePortMode } from '@/features/map-editor/model/editorTools.ts'
import RibbonStrip from './RibbonStrip.vue'
import type { ToolGroup, RibbonItem } from '@/widgets/header/model/ribbon.types.ts'

const props = defineProps<{ tab: string; state: MapRibbonState }>()
const emit = defineEmits<{ tab: [name: string] }>()
const editor = useEditor()
const t = useStudioText()
const { current: currentLanguage } = useLocale()

// 기본 색상 복원과 포트 유형별 강조 선택지
const portTypes = computed(() => [
  { title: t('noHighlight'), value: '' },
  ...Object.keys(PORT_DISPLAY_STYLES).map((value) => ({ title: value, value })),
])

// 기존 전문 명령의 긴 도움말과 별도로 사용하는 도구 표시명
const captions: Record<string, [string, string]> = {
  BT_right_angle: ['직각 연결', 'Right angle'],
  BT_x_magnet: ['X 자석', 'X snap'],
  BT_y_magnet: ['Y 자석', 'Y snap'],
  BT_auto_straight_curve: ['자동 커브', 'Auto curve'],
  BT_force_curve: ['강제 커브', 'Force curve'],
  BT_curve_reverse: ['커브 반전', 'Reverse'],
  BT_dynamic_radius: ['가변 반경', 'Auto radius'],
  BT_select_pre_node: ['이전 노드', 'Previous'],
  TS_pick_overlaps: ['겹친 노드 목록', 'Overlaps'],
  BT_check_overlab: ['중복 생성 방지', 'No overlap'],
  BT_setting_curve: ['커브 설정', 'Curve setup'],
  BT_setting_draw: ['그리기 설정', 'Drawing'],
  TBT_force_delete_cv_start: ['커브점 삭제', 'Delete start'],
  TBT_auto_reverse_orthogonal: ['직교 반전', 'Auto reverse'],
  TBT_check_auto_conn: ['자동 연결', 'Auto link'],
  TBT_stop_rendering: ['렌더링 중지', 'Pause'],
  BT_open_file: ['MAP 열기', 'Open map'],
  BT_save_file: ['MAP 저장', 'Save map'],
  BT_show_report: ['MAP 리포트', 'Report'],
  BT_select_project: ['프로젝트', 'Project'],
  BT_load_layout: ['도면 레이아웃', 'Layout'],
  BT_init_project: ['전체 초기화', 'Clear all'],
  BT_save_jmapx: ['MAP만 저장', 'Map only'],
  BT_apply_xlsx: ['티칭 적용', 'Teaching'],
  BT_open_project_folder: ['프로젝트 폴더 열기', 'Folder'],
  TS_save_as: ['다른 이름', 'Save as'],
  BT_area: ['영역 편집', 'Edit areas'],
  BT_pre_occupation_setting: ['선점 설정', 'Reservation'],
  BT_vhl_limited_area: ['차량 제한', 'Limits'],
  BT_control_map_data: ['MAP 데이터', 'Map data'],
  BT_search_illegal_node: ['노드 검사', 'Check node'],
  BT_illegal_port: ['포트 검사', 'Check port'],
  BT_set_real_id_in_area: ['영역 ID', 'Area ID'],
  BT_show_except_po_node: ['선점 제외', 'Exclusions'],
  BT_clear_no_send_goal_loaded: ['적재 설정 초기화', 'Reset load'],
}

const glyphs: Record<string, string> = {
  BT_right_angle: mdiAngleRight,
  BT_x_magnet: mdiAxisXArrow,
  BT_y_magnet: mdiAxisYArrow,
  BT_auto_straight_curve: mdiArrowDecisionOutline,
  BT_curve_reverse: mdiArrowULeftTop,
  BT_dynamic_radius: mdiVectorRadius,
  BT_select_pre_node: mdiCursorDefaultClickOutline,
  TS_pick_overlaps: mdiSetCenter,
  BT_check_overlab: mdiSetCenter,
  BT_setting_draw: mdiTune,
  TBT_force_delete_cv_start: mdiDeleteOutline,
  TBT_auto_reverse_orthogonal: mdiAxisArrow,
  TBT_check_auto_conn: mdiCallSplit,
  TBT_stop_rendering: mdiPauseCircleOutline,
  BT_setting_curve: mdiTune,
  BT_area: mdiVectorPolygon,
  TS_save_as: mdiContentSaveEditOutline,
  BT_show_report: mdiFileDocumentOutline,
  TBT_shape_line: mdiVectorLine,
  TBT_shape_rectangle: mdiVectorRectangle,
  TBT_shape_round_rectangle: mdiVectorRectangle,
  TBT_shape_circle: mdiVectorCircle,
  TBT_shape_ellipse: mdiVectorEllipse,
  TBT_shape_text: mdiFormatText,
  Drawing: mdiVectorCurve,
  View: mdiEyeOutline,
  Vehicle: mdiCarOutline,
  Data: mdiTableCog,
  GRID: mdiGrid,
}

// 정의 순서가 바뀌어도 같은 기능 그룹에 배치할 그리기 명령
const snapIds = new Set(['BT_right_angle', 'BT_x_magnet', 'BT_y_magnet'])
const curveIds = new Set([
  'BT_auto_straight_curve',
  'BT_force_curve',
  'BT_curve_reverse',
  'BT_dynamic_radius',
  'BT_setting_curve',
])

// 명령 식별자와 상태 판단은 전체 메뉴와 공유
const groups = computed(() => {
  const result: ToolGroup[] = []
  const current = MGS_RIBBON.find((t) => t.name === props.tab)

  if (!current) return result

  // 기존 편집 도구의 상태와 단축키 안내 연결
  const tool = (
    id: 'select' | 'pan' | 'add' | 'connect' | 'measure',
    caption: string,
    label: string,
  ): RibbonItem => ({
    id,
    testId: 'tool-' + id,
    label,
    caption,
    icon: id === 'measure' ? mdiRuler : 'mgs:' + id,
    active:
      editor.tool === id &&
      !editor.portMode &&
      editor.shapeTool === null &&
      !editor.vehiclePreviewMode,
    disabled: !!editor.editBlockReason && (id === 'add' || id === 'connect'),
    run: () => selectMapTool(editor, id),
  })

  if (props.tab === 'Drawing') {
    result.push(
      {
        label: t('navigation'),
        buttons: [tool('select', t('select'), t('pick')), tool('pan', t('pan'), t('move'))],
      },
      {
        label: t('draw'),
        buttons: [
          tool('add', t('node'), t('addNode')),
          tool('connect', t('path'), t('connect')),
          {
            id: 'port',
            label: t('editPort'),
            caption: t('port'),
            testId: 'port-mode',
            icon: 'mgs:port',
            active: editor.portMode,
            run: () => togglePortMode(editor),
          },
          {
            id: 'shape',
            label: t('addShape'),
            caption: t('shape'),
            icon: mdiShapeOutline,
            active: editor.shapeTool !== null,
            run: () => emit('tab', 'Shape'),
          },
        ],
      },
      {
        label: t('analysis'),
        buttons: [
          tool('measure', t('measure'), t('distance')),
          {
            id: 'BT_area',
            label: t('area'),
            icon: mdiVectorPolygon,
            disabled: !!props.state.unavailableReason('BT_area'),
            run: () => props.state.run('BT_area'),
          },
        ],
      },
    )
  }
  for (const group of current.groups) {
    if (group.selector) {
      result.push({
        label: group.name,
        control: group.selector,
        columnWidths: [144],
        buttons: [],
      })
      continue
    }
    const buttons: RibbonItem[] = group.buttons.map(({ id, label, toggle }) => {
      const reason = props.state.unavailableReason(id)
      const name = label.trim().replace(/\s+/g, ' ')
      return {
        id,
        testId: fileTestIds[id],
        label: name,
        caption: captions[id]?.[currentLanguage.value === 'en' ? 1 : 0] ?? name,
        icon:
          glyphs[id] ??
          (icons[id]
            ? 'mgs:' + icons[id]
            : id.includes('_id')
              ? mdiIdentifier
              : id.includes('path')
                ? mdiMapMarkerPath
                : (glyphs[props.tab] ?? mdiTune)),
        disabled: !!reason,
        reason,
        active: ribbonPressed(props.state, id, toggle),
        run: () => props.state.run(id),
      }
    })
    if (props.tab === 'Drawing') {
      result.push(
        { label: t('snap'), buttons: buttons.filter((b) => snapIds.has(b.id)) },
        { label: t('curve'), buttons: buttons.filter((b) => curveIds.has(b.id)) },
        {
          label: t('connections'),
          buttons: buttons.filter((b) => !curveIds.has(b.id) && !snapIds.has(b.id)),
        },
      )
    } else {
      // 원본 리본에 지정된 열 순서와 너비를 유지하고 표시 명령을 그룹 단위로 배치
      const columnWidths = group.columns
        ? group.buttons.slice(0, group.columns).map((button) => button.width)
        : undefined

      result.push({ label: group.name || current.name, buttons, columnWidths })
    }
  }
  return result
})
</script>
<template>
  <RibbonStrip :groups="groups">
    <template #portType>
      <v-select
        v-model="editor.portDisplayType"
        :items="portTypes"
        aria-label="Port Type"
        density="compact"
        variant="outlined"
        hide-details
        data-tool="portType"
        @click.stop
      />
    </template>
  </RibbonStrip>
</template>
