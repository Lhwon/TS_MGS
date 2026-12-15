<!--
  파일명: MapToolGroups.vue
  설명: 지도 리본 정의와 편집기의 공통 실행 조건을 탭별 도구로 연결
  작성자: 이희원
  작성일자: 2026-12-12
-->
<script setup lang="ts">
import { computed } from 'vue'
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
import { MGS_RIBBON } from '@/features/map-editor/config/ribbon.ts'
import {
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
// 기존 전문 명령의 긴 도움말과 별도로 사용하는 도구 표시명
const captions: Record<string, string> = {
  BT_right_angle: '직각 연결',
  BT_x_magnet: 'X 자석',
  BT_y_magnet: 'Y 자석',
  BT_auto_straight_curve: '자동 곡선',
  BT_force_curve: '강제 곡선',
  BT_curve_reverse: '곡선 반전',
  BT_dynamic_radius: '가변 반경',
  BT_select_pre_node: '이전 노드',
  TS_pick_overlaps: '겹친 노드 목록',
  BT_check_overlab: '중복 생성 방지',
  BT_setting_curve: '곡선 설정',
  BT_setting_draw: '그리기 설정',
  TBT_force_delete_cv_start: '곡선점 삭제',
  TBT_auto_reverse_orthogonal: '직교 반전',
  TBT_check_auto_conn: '자동 연결',
  TBT_stop_rendering: '렌더링 중지',
  BT_open_file: '지도 열기',
  BT_save_file: '지도 저장',
  BT_show_report: '지도 보고서',
  BT_select_project: '프로젝트',
  BT_load_layout: '도면 열기',
  BT_init_project: '전체 초기화',
  BT_save_jmapx: '지도만 저장',
  BT_apply_xlsx: '티칭 적용',
  BT_open_project_folder: '폴더 열기',
  TS_save_as: '다른 이름',
  BT_area: '영역 편집',
  BT_pre_occupation_setting: '선점 설정',
  BT_vhl_limited_area: '차량 제한',
  BT_control_map_data: '지도 데이터',
  BT_search_illegal_node: '노드 검사',
  BT_illegal_port: '포트 검사',
  BT_set_real_id_in_area: '영역 ID',
  BT_show_except_po_node: '선점 제외',
  BT_clear_no_send_goal_loaded: '적재 설정 초기화',
  TBT_show_no_send_goal_loaded: '적재 목표 제외',
  TBT_show_dont_remove_cmd: '명령 유지',
  TBT_show_manual_deg: '수동 각도',
  TBT_show_guidance_type: '유도 방식',
  TBT_show_meandev_ignore: '편차 무시',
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
  /** 기존 편집 도구의 상태와 단축키 안내 연결 */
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
        label: '탐색',
        buttons: [
          tool('select', '선택', '객체 선택 (V)'),
          tool('pan', '이동', '화면 이동 (Space)'),
        ],
      },
      {
        label: '그리기',
        buttons: [
          tool('add', '노드', '노드 생성'),
          tool('connect', '경로', '경로 연결 (C)'),
          {
            id: 'port',
            label: '포트 편집 (E) · 지도 우클릭',
            caption: '포트',
            testId: 'port-mode',
            icon: 'mgs:port',
            active: editor.portMode,
            run: () => togglePortMode(editor),
          },
          {
            id: 'shape',
            label: '도형 생성',
            caption: '도형',
            icon: mdiShapeOutline,
            active: editor.shapeTool !== null,
            run: () => emit('tab', 'Shape'),
          },
        ],
      },
      {
        label: '분석',
        buttons: [
          tool('measure', '거리 측정', '거리 측정 · 두 지점 클릭'),
          {
            id: 'BT_area',
            label: '영역 편집',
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
        buttons: [
          {
            id: 'portType',
            icon: 'mgs:port',
            label: 'Port Type',
            run: () => emit('tab', 'Port Type'),
          },
        ],
      })
      continue
    }
    const buttons: RibbonItem[] = group.buttons.map(({ id, label, toggle }) => {
      const reason = props.state.unavailableReason(id)
      const name = label.trim().replace(/\s+/g, ' ')
      return {
        id,
        label: name,
        caption: captions[id] ?? name,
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
        { label: '스냅', buttons: buttons.filter((b) => snapIds.has(b.id)) },
        { label: '곡선', buttons: buttons.filter((b) => curveIds.has(b.id)) },
        {
          label: '연결 설정',
          buttons: buttons.filter((b) => !curveIds.has(b.id) && !snapIds.has(b.id)),
        },
      )
    } else result.push({ label: group.name || current.name, buttons })
  }
  return result
})
</script>
<template>
  <RibbonStrip :groups="groups" />
</template>
