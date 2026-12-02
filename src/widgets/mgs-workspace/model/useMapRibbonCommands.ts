import type { Layers } from '@/entities/map/model/view.ts'
import type { useEditor } from '@/features/map-editor/model/editor.ts'
import { openMapOperation, toggleCurveOption } from '@/features/map-editor/model/editorTools.ts'
import { rebuildPathControls } from '@/features/map-editor/model/automaticControls.ts'
import { findFeatureBoundaries } from '@/features/map-editor/model/featureBoundaries.ts'
import { makeLotDistance } from '@/features/map-editor/model/lotDistance.ts'
import { downloadJson } from '@/shared/lib/files/fileDialogs.ts'
import { registerAppCommands, type AppCommand } from '@/shared/lib/input/commands.ts'
import { MGS_RIBBON } from '@/features/map-editor/config/ribbon.ts'
import { viewCommands } from '@/features/map-editor/config/ribbonControls.ts'

type MapEditor = ReturnType<typeof useEditor>
type FileAction = 'open' | 'save' | 'saveAs' | 'saveNative' | 'folder' | 'showFolder' | 'create'

interface MapRibbonContext {
  editor: MapEditor
  layers: () => Layers
  busy: () => boolean
  drawingChecks: () => Readonly<Record<string, boolean>>
  files: Record<FileAction, () => void>
  setLayer: (key: keyof Layers, value: boolean) => void
  report: () => string
  verify: (title?: string) => void
  capture: () => void
  openLayout: () => void
}

/** 방향별 경로 제어값을 원본 도구와 같은 전체 범위에 적용하는 초기화 */
const clearControl = (editor: MapEditor, key: string, toggle = false) => {
  editor.commit((map) => {
    for (const edge of map.edges) {
      edge.controls ??= {}
      for (const direction of ['forward', 'backward'] as const) {
        if (direction === 'backward' && (edge.direction ?? 1) === 0) continue
        edge.controls[direction] ??= {}
        edge.controls[direction][key] = toggle ? (edge.controls[direction][key] === 1 ? 0 : 1) : 0
      }
    }
  })
  editor.message = '경로 제어값 적용'
}

const shapeCommandPrefix = 'TBT_shape_'
const shapeTypes: Record<string, number> = {
  line: 5,
  rectangle: 1,
  round_rectangle: 2,
  circle: 4,
  ellipse: 3,
  text: 6,
}

/** 원본 리본과 에이전트에 공통 지도 명령 실행 제공 */
export const useMapRibbonCommands = ({
  editor,
  layers,
  busy,
  drawingChecks,
  files,
  setLayer,
  report,
  verify,
  capture,
  openLayout,
}: MapRibbonContext) => {
  const commands: Record<string, () => void> = {
    TBT_auto_reverse_orthogonal: () => {
      editor.drawingOptions.autoReverseOrthogonal = !editor.drawingOptions.autoReverseOrthogonal
      editor.message = editor.drawingOptions.autoReverseOrthogonal
        ? '자동 Reverse 켜짐 · 다음 경로 재계산에서 적용'
        : '자동 Reverse 꺼짐'
    },
    TBT_stop_rendering: () => {
      editor.renderPaused = !editor.renderPaused
    },
    BT_right_angle: () => {
      editor.drawingOptions.rightAngle = !editor.drawingOptions.rightAngle
    },
    BT_x_magnet: () => {
      editor.drawingOptions.xMagnet = !editor.drawingOptions.xMagnet
    },
    BT_y_magnet: () => {
      editor.drawingOptions.yMagnet = !editor.drawingOptions.yMagnet
    },
    BT_select_pre_node: () => {
      editor.drawingOptions.autoPrevious = !editor.drawingOptions.autoPrevious
    },
    BT_check_overlab: () => {
      editor.drawingOptions.checkOverlap = !editor.drawingOptions.checkOverlap
    },
    BT_make_grid: () => {
      editor.operationTab = 'grid'
      editor.operationsOpen = true
    },
    BT_area: () => {
      editor.areaCategory = 'bays'
      editor.areaEditorOpen = true
    },
    BT_bay_offset: () => {
      editor.areaCategory = 'offsets'
      editor.areaEditorOpen = true
    },
    BT_search_illegal_node: () => verify('Check Illegal Node'),
    BT_limit_ports: () => {
      editor.areaCategory = 'limits'
      editor.areaEditorOpen = true
    },
    BT_apply_xlsx: () => {
      editor.teachingOpen = true
    },
    BT_control_map_data: () => {
      editor.operationTab = 'automatic'
      editor.operationsOpen = true
    },
    BT_node_ban_setting: () => openMapOperation(editor, 'nodes'),
    BT_check_closer_node: () => openMapOperation(editor, 'nearby'),
    BT_show_ic_jc: () => {
      const boundaries = findFeatureBoundaries(editor.document)
      editor.selectedIds = boundaries.map((node) => node.id)
      editor.selectedId = editor.selectedIds[0] ?? null
      editor.message = `IC / JC 경계 후보 ${boundaries.length}개 · 지도에서 선택됨`
    },
    BT_make_lot_dist: () => {
      const { rows, content } = makeLotDistance(editor.document)
      const name = editor.sourceName.replace(/\.(jmapx|tsmgs\.json|json)$/i, '')
      downloadJson(content, name + '_lot_closer.bem')
      editor.message = `LOT Closer · 랙 ${rows.length}개 파일 추출`
    },
    BT_verify_aes_data_quick: () => openMapOperation(editor, 'aes'),
    BT_illegal_port: () => openMapOperation(editor, 'port-audit'),
    BT_clear_path_index: () => {
      editor.commit((map) => Object.assign(map, rebuildPathControls(map, editor.legacySource)))
      editor.message = '경로 인덱스와 차량 유지각 재계산 완료'
    },
    BT_capture_minimap: () => capture(),
    BT_set_real_id_in_area: () => openMapOperation(editor, 'ids'),
    BT_set_port_color: () => {
      editor.commit((map) => {
        const colors: Record<string, number> = {
          P: 0xebce87,
          F: 0x000080,
          C: 0x0000ff,
          I: 0xffffff,
          S: 0x008000,
          R: 0x00ffff,
          W: 0,
          B: 0xc0c0c0,
          E: 0xc0c0c0,
          X: 0xc0c0c0,
        }
        for (const port of map.ports) {
          const type = port.id[1]
          if (type in colors) port.fillColor = colors[type]
          else if (type === 'G')
            port.fillColor =
              Math.floor(Math.random() * 200 + 55) | (Math.floor(Math.random() * 255) << 8)
        }
      })
    },
    TBT_check_auto_conn: () => {
      editor.drawingOptions.autoConnectDelete = !editor.drawingOptions.autoConnectDelete
    },
    BT_path_distance: () => {
      editor.operationTab = 'distance'
      editor.operationsOpen = true
    },
    BT_clear_manual_deg: () => clearControl(editor, 'manualDegree'),
    BT_clear_correct_deg: () => clearControl(editor, 'vehicleCorrection'),
    BT_reverse_reverse: () => clearControl(editor, 'reverse', true),
    BT_clear_address_type: () => {
      editor.commit((map) => {
        for (const node of map.nodes) node.addressType = 0
      })
    },
    BT_clear_no_send_goal_loaded: () => {
      editor.commit((map) => {
        for (const node of map.nodes) node.noSendGoalLoaded = false
      })
    },
    BT_create_uid: () => {
      editor.commit((map) => {
        let uid = Math.max(0, ...map.nodes.map((node) => node.uid ?? 0))
        for (const node of map.nodes) if (!node.uid) node.uid = ++uid
      })
    },
    BT_force_curve: () => {
      toggleCurveOption(editor, 'force')
    },
    BT_auto_straight_curve: () => {
      toggleCurveOption(editor, 'autoSelect')
    },
    BT_curve_reverse: () => {
      toggleCurveOption(editor, 'reverse')
    },
    BT_dynamic_radius: () => {
      toggleCurveOption(editor, 'dynamicRadius')
    },
    BT_setting_curve: () => {
      editor.curveSettingsOpen = true
    },
    BT_load_layout: openLayout,
    BT_open_file: () => files.open(),
    BT_save_file: () => files.save(),
    TS_save_as: () => files.saveAs(),
    BT_save_jmapx: () => files.saveNative(),
    BT_select_project: () => files.folder(),
    BT_open_project_folder: () => files.showFolder(),
    BT_init_project: () => files.create(),
    BT_show_report: () => verify(),
    BT_clear_property: () => {
      editor.commit((map) => {
        for (const node of map.nodes)
          if (!editor.selectedNodeIds.length || editor.selectedNodeIds.includes(node.id))
            node.property = 0
      })
      editor.message = '선택 범위의 Property를 초기화했습니다.'
    },
  }

  /**
   * 표시 레이어와 도형 도구를 우선 판정하고 나머지 원본 명령을 등록된 동작으로 전달
   * @param id 원본 XAML 명령 식별자
   */
  const executeRibbonCommand = (id: string) => {
    const layer = viewCommands[id]
    if (layer) {
      setLayer(layer, !layers()[layer])
      return
    }
    if (id.startsWith(shapeCommandPrefix)) {
      editor.shapeTool = shapeTypes[id.slice(shapeCommandPrefix.length)] ?? null
      editor.tool = 'select'
      editor.message = '지도에서 왼쪽 드래그로 도형의 범위를 지정하세요. Escape로 종료합니다.'
      return
    }
    if (!commands[id]) throw new Error('지원하지 않는 리본 기능입니다.')
    commands[id]()
  }

  /** 공통 실행 경로의 오류를 기존 리본 상태 메시지로 표시 */
  const handleRibbonCommand = (id: string) => {
    try {
      executeRibbonCommand(id)
    } catch (cause) {
      editor.message = cause instanceof Error ? cause.message : String(cause)
    }
  }

  /**
   * 실제 연결한 명령만 사용 가능 상태로 노출하는 원본 명령 지원 판정
   * @param id 원본 명령 식별자
   * @returns 실행 가능한 명령 여부
   */
  const isRibbonCommandSupported = (id: string) =>
    !!commands[id] || !!viewCommands[id] || id.startsWith(shapeCommandPrefix)

  /** 실제 리본 정의와 실행 함수를 활용하여 활성 이차원 기능을 공통 등록 */
  const unregisterCommands = registerAppCommands(() =>
    MGS_RIBBON.flatMap((menu) =>
      menu.groups.flatMap((group) =>
        group.buttons
          .filter((button) => isRibbonCommandSupported(button.id))
          .map((button): AppCommand => {
            const dialog = [
              'BT_open_file',
              'BT_save_file',
              'TS_save_as',
              'BT_save_jmapx',
              'BT_select_project',
              'BT_init_project',
              'BT_make_grid',
              'BT_area',
              'BT_bay_offset',
              'BT_limit_ports',
              'BT_apply_xlsx',
              'BT_control_map_data',
              'BT_node_ban_setting',
              'BT_check_closer_node',
              'BT_verify_aes_data_quick',
              'BT_illegal_port',
              'BT_set_real_id_in_area',
              'BT_path_distance',
              'BT_setting_curve',
              'BT_load_layout',
            ].includes(button.id)
            const view =
              !!viewCommands[button.id] ||
              button.id in drawingChecks() ||
              [
                'BT_show_report',
                'BT_search_illegal_node',
                'BT_show_ic_jc',
                'BT_open_project_folder',
              ].includes(button.id)
            const interactive = button.id.startsWith(shapeCommandPrefix)
            const effect = dialog ? 'dialog' : interactive ? 'interactive' : view ? 'view' : 'edit'
            return {
              id: 'map.ribbon.' + button.id,
              label: button.label,
              category: '2D/' + menu.name,
              description: `${group.name} ${button.label} ${dialog ? '입력창 열기이며 작업 완료가 아님' : interactive ? '지도 드래그 입력 필요' : '기존 리본과 같은 동작 실행'}`,
              effect,
              available: !busy() && (effect !== 'edit' || !editor.readOnly),
              unavailableReason: busy() ? '파일 작업 진행 중' : '읽기 전용 지도',
              run: () => {
                executeRibbonCommand(button.id)
                return button.id === 'BT_show_report' || button.id === 'BT_search_illegal_node'
                  ? { report: report() }
                  : { message: editor.message }
              },
            }
          }),
      ),
    ),
  )

  return { handleRibbonCommand, isRibbonCommandSupported, unregisterCommands }
}
