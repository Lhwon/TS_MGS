/**
 * 파일명: ribbonControls.ts
 * 설명: 리본 입력 컨트롤 정의
 * 작성자: hwlee
 * 작성일자: 2026-12-02
 */
import type { Layers } from '@/entities/map/model/view.ts'

export const viewCommands: Record<string, keyof Layers> = {
  TBT_show_vhl_dir: 'vehicleHeadings',
  TBT_show_port_idx: 'portIndices',
  TBT_show_port_caption: 'portCaptions',
  TBT_show_font_style: 'fontStyle',
  TBT_show_real_id: 'realIds',
  TBT_show_node_id: 'nodeIds',
  TBT_show_unique_id: 'uniqueIds',
  TBT_show_virtual_node: 'virtualLabels',
  TBT_show_position: 'positions',
  TBT_show_direction: 'edges',
  TBT_show_grid: 'grid',
  TBT_show_distance: 'pathDistances',
  TBT_show_radius: 'pathRadii',
  TBT_show_port_name: 'portNames',
  TBT_show_port_id: 'portIds',
  TBT_show_property: 'nodeProperties',
  TBT_show_no_send_goal: 'noSendGoals',
  TBT_show_no_send_goal_loaded: 'loadedGoals',
  TBT_show_address_type: 'addressTypes',
  TBT_show_dont_remove_cmd: 'commandRetention',
  TBT_show_node_dir: 'nodeDirections',
  TBT_show_curve_type: 'pathTypes',
  TBT_show_vhl_speed: 'pathSpeeds',
  TBT_show_reverse: 'pathReverses',
  TBT_show_manual_deg: 'pathDegrees',
  TBT_show_ods_field: 'pathOds',
  TBT_show_path_weight: 'pathWeights',
  TBT_show_spinturnable: 'pathSpinturns',
  TBT_show_guidance_type: 'pathGuidance',
  TBT_show_control_weight: 'pathControlWeights',
  TBT_show_meandev_ignore: 'pathMeanDev',
  TBT_show_report_id: 'portReports',
  TBT_show_lu_shift: 'portShifts',
  TBT_show_handshaking: 'portHandshake',
  TBT_show_lu_direction: 'portDirection',
  TBT_show_lu_height: 'portHeight',
}

// 원본 View 명령에서 한 번에 하나만 표시되는 항목 묶음
const exclusiveLayers: (keyof Layers)[][] = [
  ['vehicleHeadings', 'nodeDirections', 'pathTypes'],
  ['portNames', 'portCaptions', 'portIds', 'portReports'],
  ['pathRadii', 'positions', 'pathDistances'],
  ['portShifts', 'portHandshake', 'portDirection', 'portHeight'],
]

/** 원본의 경로 설정 표시 버튼에서만 추가로 해제하는 수동 각도와 가중치 구분 */
export const excludedLayers = (key: keyof Layers) => {
  const controls: (keyof Layers)[] = ['pathSpeeds', 'pathReverses', 'pathOds', 'pathGuidance']
  const group: (keyof Layers)[] = controls.includes(key)
    ? [...controls, 'pathWeights', 'pathDegrees', 'pathSpinturns']
    : (exclusiveLayers.find((items) => items.includes(key)) ?? [])
  return group.filter((item) => item !== key)
}

export const fileTestIds: Record<string, string> = {
  BT_open_file: 'open-map',
  BT_save_file: 'save-map',
  BT_init_project: 'new-map',
  TS_save_as: 'save-map-as',
}

export const icons: Record<string, string> = {
  BT_open_file: 'folder',
  BT_save_file: 'save',
  BT_show_report: 'panel',
  BT_select_project: 'folder',
  BT_load_layout: 'layers',
  BT_init_project: 'new',
  BT_open_project_folder: 'folder',
  BT_save_jmapx: 'save',
  TS_save_as: 'save',
  BT_apply_xlsx: 'target',
}

/** 리본과 전체 명령 목록에서 공통으로 사용하는 토글 상태 반환 */
export const ribbonPressed = (state: MapRibbonState, id: string, toggle: boolean) =>
  toggle ? !!(state.drawingChecks[id] || state.layers[viewCommands[id]]) : undefined

/** 지도 편집 화면에서 헤더로 전달하는 명령 상태 및 실행 계약 */
export interface MapRibbonState {
  editSelection?: () => void
  hidden: boolean
  busy: boolean
  layers: Readonly<Layers>
  drawingChecks: Readonly<Record<string, boolean>>
  isSupported: (id: string) => boolean
  unavailableReason: (id: string) => string | undefined
  run: (id: string) => void
}
