/**
 * 파일명: useStudioCommands.ts
 * 설명: 작업 화면 명령 등록과 단축키 수명 관리
 * 작성자: 이희원
 * 작성일자: 2026-12-12
 */
import { facilityRibbon, type RibbonCommandId } from '@/widgets/header/config/ribbon.config.ts'
import type { RibbonAction } from '@/shared/ui/ribbonAction.ts'
import { sceneCatalog } from '@/widgets/facility-studio/model/sceneContracts.ts'
import { confirmDelete, userMessage } from '@/shared/lib/feedback.ts'
import { nextTick, onBeforeUnmount, onMounted, type Ref } from 'vue'
import { DEFAULT_LAYERS, type Layers } from '@/entities/map/model/view.ts'
import { useFacilityEditor } from '@/features/facility-editor/model/studio.ts'
import { useEditor, type Tool } from '@/features/map-editor/model/editor.ts'
import { excludedLayers } from '@/features/map-editor/config/ribbonControls.ts'
import {
  toggleCurveOption,
  togglePortMode,
  selectMapTool,
} from '@/features/map-editor/model/editorTools.ts'
import type { useMapFiles } from '@/features/map-editor/model/useMapFiles.ts'
import {
  defineAppCommand,
  executeAppCommand,
  getAppCommandContracts,
  registerAppCommands,
  type AppCommand,
} from '@/shared/lib/input/commands.ts'

// 실제 설비 리본에서 마우스 이벤트 없이 호출 가능한 동작만 허용
type StudioAction = Omit<RibbonAction, 'run'> & { run: () => unknown }
type ActiveRibbon = { actions: Record<RibbonCommandId, StudioAction>; menu: string }

// 전용 입력 계약이 없는 버튼은 실제 리본의 표시명과 동일한 실행 ID로 탐색
const custom = new Set(sceneCatalog.map((item) => item.id))
const dialogs = new Set([
  'scene.model-edit',
  'scene.tutorial',
  'scene.interior-layout',
  'scene.light-edit',
  'scene.project-open-folder',
])
const additional = Object.entries(facilityRibbon).flatMap(([menu, groups]) =>
  groups
    .flatMap((group) => [...group.buttons])
    .filter((button) => !custom.has(button.id))
    .map((button) => ({
      id: button.id,
      label: button.label,
      category: '3D/' + menu,
      menu,
      description:
        menu + ' 리본에서 ' + button.label + ' 실행. 사용자 입력 도구는 실제 편집 완료와 구분',
      effect:
        button.id === 'scene.workspace.equipment'
          ? ('view' as const)
          : dialogs.has(button.id)
            ? ('dialog' as const)
            : ('interactive' as const),
    })),
)
interface StudioBindings {
  ribbon: Readonly<Ref<ActiveRibbon | undefined>>
  mode: Ref<'map' | 'facility'>
  layers: Layers
  files: ReturnType<typeof useMapFiles>
  fit: (nodesOnly?: boolean) => void
  isolate: () => void
  previewDrawing: (step: -1 | 0 | 1) => void
  helpOpen: Ref<boolean>
  savePickerOpen: Ref<boolean>
  saveDialogOpen: Ref<boolean>
  openFacility: () => void
  loadProjectScene: (
    commit?: import('@/shared/lib/input/commands.ts').CommandMutation,
  ) => Promise<void>
  requestSave: (saveAs?: boolean) => Promise<boolean | undefined>
}
// 원본 연결 설정 단축키와 리본 명령의 대응 관계
const snapCommands = new Map([
  ['x', 'BT_x_magnet'],
  ['y', 'BT_y_magnet'],
  ['a', 'BT_right_angle'],
])
/** 활성 작업 화면과 파일 대화상태에 맞춘 공통 명령과 키 입력 연결 */
export const useStudioCommands = ({
  ribbon,
  mode,
  layers,
  files,
  fit,
  isolate,
  previewDrawing,
  helpOpen,
  savePickerOpen,
  saveDialogOpen,
  openFacility,
  loadProjectScene,
  requestSave,
}: StudioBindings) => {
  const editor = useEditor()
  const facility = useFacilityEditor()
  /**
   * 현재 작업 모드와 입력 요소의 포커스에 따라 편집 단축키 실행
   *
   * @param event 키보드 입력 이벤트
   */
  const keyboard = async (event: KeyboardEvent) => {
    // 대화상자가 표시된 동안 작업 화면의 단축키 실행 방지
    if (
      event.isComposing ||
      event.defaultPrevented ||
      document.querySelector('.v-dialog.v-overlay--active')
    ) {
      return
    }

    // 운영체제별 보조 키와 대소문자 구분 없는 입력 키
    const mod = event.ctrlKey || event.metaKey
    const key = event.key.toLowerCase()

    // 3D 설비 편집 단축키
    if (mode.value === 'facility') {
      // 포커스와 관계없이 사용할 수 있는 파일 저장 및 열기
      if (mod && key === 's') {
        event.preventDefault()
        void facility.save(editor.projectToken)
        return
      }

      if (mod && key === 'o') {
        event.preventDefault()
        void files.open()
        return
      }

      // 텍스트 입력 요소의 기본 편집 동작 보호
      if (
        event.target instanceof HTMLElement &&
        (event.target.closest('input, textarea, select') || event.target.isContentEditable)
      ) {
        return
      }

      // 선택한 설비 또는 바닥의 복사 및 붙여넣기
      if (mod && (key === 'c' || key === 'v')) {
        // 일반 텍스트 선택 영역이 존재하면 브라우저 복사 동작 유지
        if (key === 'c' && window.getSelection()?.isCollapsed === false) return

        try {
          const handled =
            key === 'c' ? facility.copySelection(editor.document.ports) : facility.pasteSelection()

          if (handled) {
            event.preventDefault()
          }
        } catch (cause) {
          event.preventDefault()
          facility.message = userMessage(
            cause,
            '선택한 항목을 편집할 수 없습니다. 편집 상태를 확인해 주세요.',
          )
        }

        return
      }

      // 설비 편집 이력의 실행 취소 및 다시 실행
      if (mod && key === 'z') {
        event.preventDefault()

        if (event.shiftKey) {
          facility.redo()
        } else {
          facility.undo()
        }
      }

      if (key === 'delete') {
        event.preventDefault()
        await facility.requestRemoval()
      }

      if (key === 'escape') {
        facility.selectedId = null
      }

      return
    }

    // 2D 지도 파일 저장 및 열기
    if (mod && key === 's') {
      event.preventDefault()
      requestSave(event.shiftKey)
      return
    }

    if (mod && key === 'o') {
      event.preventDefault()
      void files.open()
      return
    }

    // 텍스트 입력 중 지도 편집 단축키 실행 방지
    if (
      event.target instanceof HTMLElement &&
      (event.target.closest('input, textarea, select') || event.target.isContentEditable)
    ) {
      return
    }

    // 지도 편집 이력의 실행 취소 및 다시 실행
    if (mod && key === 'z') {
      event.preventDefault()

      if (event.shiftKey) {
        editor.redo()
      } else {
        editor.undo()
      }

      return
    }

    if (mod && key === 'y') {
      event.preventDefault()
      editor.redo()
      return
    }

    // 운영체제 및 브라우저의 다른 조합 단축키와 충돌 방지
    if (mod || event.altKey) return

    if (key === 'f2' || key === 'f3') {
      event.preventDefault()
      if (event.repeat) return
      if (key === 'f2') isolate()
      else editor.focusBounds = undefined
      return
    }
    if (key === 'u') layers.rulers = true
    if (key === 'l' && !event.repeat) previewDrawing(0)
    if (event.shiftKey && (event.code === 'NumpadAdd' || event.code === 'NumpadSubtract')) {
      event.preventDefault()
      previewDrawing(event.code === 'NumpadAdd' ? 1 : -1)
      return
    }

    // 리본 실행 가능 조건과 안내 메시지를 공유하는 원본 자석 및 직각 연결 키
    const snap = snapCommands.get(key)
    if (snap) {
      event.preventDefault()
      if (!event.repeat) {
        try {
          await executeAppCommand('map.ribbon.' + snap)
        } catch (cause) {
          editor.message = userMessage(cause, '현재 지도에서 연결 설정을 변경할 수 없습니다.')
        }
      }
      return
    }

    // 곡선 편집 옵션 및 포트 모드 전환
    if (key === 'f') {
      toggleCurveOption(editor, 'force')
    }

    if (key === 'r') {
      toggleCurveOption(editor, 'reverse')
    }

    if (key === 'e') {
      togglePortMode(editor)
    }

    // 작업 화면 재진입 후에도 같은 키 입력이 새 경로 시험 창의 닫기 단축키로 전달되지 않도록 처리
    if (key === 'p' && !mod) {
      event.preventDefault()
      if (!event.repeat) editor.openPathPlan()
      return
    }

    if (key === 'escape' && editor.pathPlanOpen) {
      editor.pathPlanOpen = false
      return
    }

    // 선택한 지도 객체 삭제
    if (key === 'delete') {
      event.preventDefault()
      if (editor.editBlockReason) return

      try {
        const id = editor.selectedId
        const current = editor.captureMapContext()
        if (
          id !== null &&
          (await confirmDelete('노드 ' + id, '연결된 경로와 포트도 함께 삭제됩니다.')) &&
          current() &&
          editor.selectedId === id
        )
          editor.removeSelected()
      } catch (cause) {
        editor.message = userMessage(
          cause,
          '선택한 항목을 편집할 수 없습니다. 편집 상태를 확인해 주세요.',
        )
      }
    }

    if (key === 'escape') {
      editor.clearSelection()
    }

    // 전체 지도 또는 여백 없는 전체 보기
    if (key === 'm' || key === 'n') {
      event.preventDefault()
      fit(key === 'n')
    }

    if (key === '?') {
      helpOpen.value = true
    }

    // 단축키에 대응하는 지도 편집 도구
    const tools: Record<string, Tool> = {
      v: 'select',
      c: 'connect',
    }
    const tool = tools[key]

    // 읽기 전용 지도에서는 선택 도구만 사용 허용
    if (tool && (!editor.editBlockReason || tool === 'select')) {
      selectMapTool(editor, tool)
    }
  }
  /**
   * 현재 편집 상태를 기준으로 에이전트가 실행할 수 있는 작업 화면 및 파일 명령 구성
   *
   * @returns 에이전트에 제공할 명령 목록
   */
  /**
   * 활성 메뉴에서 제공하는 실제 리본 콜백과 실행 제한 연결
   * @returns 화면 전환 중에는 빈 목록, 설비 편집 중에는 추가 등록 명령
   */
  const ribbonCommands = (): AppCommand[] => {
    const current = ribbon.value
    if (!current || mode.value !== 'facility') return []
    return additional.map(({ menu, ...definition }) => {
      const action = current.actions[definition.id]
      const reason =
        menu !== current.menu
          ? 'scene.menu로 ' + menu + ' 메뉴 선택 필요'
          : !action || action.visible === false || action.disabled || facility.busy
            ? '현재 리본에서 사용할 수 없는 기능입니다.'
            : editor.readOnly && definition.effect !== 'view' && menu !== 'Help'
              ? editor.editBlockReason || '읽기 전용 지도입니다.'
              : undefined
      return {
        ...definition,
        label: action?.label ?? definition.label,
        available: !reason,
        unavailableReason: reason,
        // 리본 자체의 승인과 상호작용 절차 유지
        run: () => action.run(),
      }
    })
  }

  const createAppCommands = (): AppCommand[] => [
    ...ribbonCommands(),
    defineAppCommand({
      id: 'workspace.mode',
      label: '2D 및 3D 화면 전환',
      category: 'Workspace',
      description:
        '문서를 보존하며 작업 화면 전환. map은 노드 경로 포트 도면 편집. ' +
        'facility는 GLB 설비와 조명 설정 및 벽 바닥 천장 설계. ' +
        '기본 벽 바닥 천장 생성은 카탈로그 Asset ID 없이 치수로 작성 가능',
      effect: 'view',
      parameters: {
        mode: { type: 'string', enum: ['map', 'facility'] },
      },
      required: ['mode'],
      run: async ({ mode: value }, commit) => {
        // 3D 화면 전환 전 비동기 컴포넌트 로드 및 축척 검증
        if (value === 'facility') {
          await import('@/widgets/facility-studio/ui/FacilityStudio.vue')
          commit(openFacility)
          await loadProjectScene(commit)
        } else {
          mode.value = 'map'
        }

        // 화면 갱신 후 필요한 프로젝트 설계 로딩 완료 대기
        await nextTick()
        if (mode.value !== value) throw new Error(editor.message)

        if (mode.value === 'facility') {
          // 비동기 화면에 명령이 등록된 후에만 다음 도구 호출 허용
          const deadline = performance.now() + 5000
          while (
            !getAppCommandContracts().some((command) => command.id === 'scene.building-view')
          ) {
            if (mode.value !== value || performance.now() >= deadline)
              throw Error('3D 편집 화면을 준비하지 못했습니다. 다시 시도해 주세요.')
            await new Promise<void>((resolve) => {
              setTimeout(resolve, 40)
            })
          }
        }

        return { mode: mode.value }
      },
    }),
    defineAppCommand({
      id: 'workspace.theme',
      label: '밝은 테마와 어두운 테마 전환',
      category: 'Workspace',
      description: '기존 테마 전환 동작 실행',
      effect: 'view',
      parameters: {
        mode: { type: 'string', enum: ['light', 'dark'] },
      },
      required: ['mode'],
      run: ({ mode: value }) => {
        // 현재 테마와 요청한 테마가 다른 경우에만 전환
        if (editor.colorMode !== value) {
          editor.toggleColorMode()
        }

        return { mode: editor.colorMode }
      },
    }),
    defineAppCommand({
      id: 'workspace.layer',
      label: '맵 표시 레이어 설정',
      category: 'Workspace',
      description: '격자 grid 및 노드 nodes 경로 edges 포트 ports 와 라벨 등 기존 레이어 표시 설정',
      effect: 'view',
      parameters: {
        layer: { type: 'string', enum: Object.keys(DEFAULT_LAYERS) as (keyof Layers)[] },
        visible: { type: 'boolean' },
      },
      required: ['layer', 'visible'],
      run: ({ layer, visible }) => {
        if (visible) for (const other of excludedLayers(layer)) layers[other] = false
        layers[layer] = visible

        return { layer, visible }
      },
    }),
    {
      id: 'map.fit',
      label: '2D 전체 지도 보기',
      category: '2D/View',
      description: '현재 이차원 뷰포트의 기존 전체 보기 실행',
      effect: 'view',
      available: mode.value === 'map',
      run: () => fit(),
    },
    defineAppCommand({
      id: 'map.tool',
      label: '2D 선택 및 노드 추가와 경로 연결 도구',
      category: '2D/Drawing',
      description: '마우스 입력을 받을 편집 도구 활성화이며 도형 생성 완료가 아님',
      effect: 'interactive',
      available: mode.value === 'map',
      parameters: {
        tool: { type: 'string', enum: ['select', 'add', 'connect'] },
      },
      required: ['tool'],
      run: ({ tool }) => {
        if (tool !== 'select') editor.requireEditable()
        selectMapTool(editor, tool)

        return { tool }
      },
    }),
    {
      id: 'file.open',
      label: '지도 열기',
      category: 'File',
      description: '기존 확인 및 운영체제 파일 선택 절차 실행',
      effect: 'dialog',
      available: !files.busy.value,
      run: () => files.open(),
    },
    {
      id: 'file.save-options',
      label: '지도 저장 설정',
      category: 'File',
      description:
        '기존 지도 저장과 저장 옵션 창을 실행하며 실제 저장 여부는 사용자 입력 결과 확인 필요',
      effect: 'dialog',
      available:
        !editor.editBlockReason &&
        editor.document.units !== 'px' &&
        !savePickerOpen.value &&
        !saveDialogOpen.value &&
        !files.projectOpen.value,
      unavailableReason:
        editor.editBlockReason ??
        (editor.document.units === 'px'
          ? '도면의 축척을 먼저 확정하세요.'
          : '이미 파일 선택 창이 열려 있습니다.'),
      run: () => requestSave(),
    },
  ]
  // 에이전트 명령 등록 및 컴포넌트 해제 시 사용할 등록 해제 함수 보관
  const unregisterCommands = registerAppCommands(createAppCommands, [
    ...sceneCatalog,
    ...additional,
  ])

  onMounted(() => window.addEventListener('keydown', keyboard))
  onBeforeUnmount(() => {
    window.removeEventListener('keydown', keyboard)
    unregisterCommands()
  })
}
