<!--
  ● 파일명: Contents.vue
  ● 설명: 지도와 설비 편집 화면 및 파일 작업과 단축키를 조합하는 편집 페이지
  ● 작성자: 이희원
  ● 작성일자: 2026-11-18
-->
<script setup lang="ts">
import AppDialog from '@/shared/ui/AppDialog.vue'
import ShortcutHelp from '@/pages/studio/ui/ShortcutHelp.vue'
import {
  computed,
  defineAsyncComponent,
  nextTick,
  onBeforeUnmount,
  onMounted,
  reactive,
  ref,
  shallowRef,
  watch,
} from 'vue'

import { parseFacilitySceneFile } from '@bem/map3d'

import { DEFAULT_LAYERS, type Layers } from '@/entities/map/model/view.ts'
import { useFacilityEditor } from '@/features/facility-editor/model/studio.ts'
import { useEditor, type Tool } from '@/features/map-editor/model/editor.ts'
import { toggleCurveOption, togglePortMode } from '@/features/map-editor/model/editorTools.ts'
import { useMapFiles, type NativeSaveOptions } from '@/features/map-editor/model/useMapFiles.ts'
import MapProjectDialog from '@/features/map-editor/ui/MapProjectDialog.vue'
import MapSaveDialog from '@/features/map-editor/ui/MapSaveDialog.vue'
import { defineAppCommand, registerAppCommands, type AppCommand } from '@/shared/lib/input/commands.ts'
import AiAssistant from '@/widgets/ai-assistant/ui/AiAssistant.vue'
import MapViewport from '@/widgets/map-canvas/ui/MapViewport.vue'
import MgsWorkspace from '@/widgets/mgs-workspace/ui/MgsWorkspace.vue'
import MapObjectEditor from '@/widgets/node-inspector/ui/MapObjectEditor.vue'
import NodeInspector from '@/widgets/node-inspector/ui/NodeInspector.vue'

// 3D 편집 화면의 초기 로딩 비용을 줄이기 위한 비동기 컴포넌트
const FacilityStudio = defineAsyncComponent(() =>
  import('@/widgets/facility-studio/ui/FacilityStudio.vue'),
)

// 부모 컴포넌트와 공유하는 AI 패널 표시 여부 및 현재 작업 모드
const assistantOpen = defineModel<boolean>('assistantOpen', { required: true })
const mode = defineModel<'map' | 'facility'>('mode', { required: true })

// 2D 지도 및 3D 설비 편집 상태
const editor = useEditor()
const facility = useFacilityEditor()

// 아직 저장되지 않은 3D 모델 편집 초안의 변경 여부
const modelDraftDirty = ref(false)

// 지도 파일 작업과 프로젝트 전환 시 3D 편집 상태 초기화
const files = useMapFiles(
  (opening) =>
    !facility.busy &&
    (!opening ||
      (!facility.dirty && !modelDraftDirty.value) ||
      window.confirm(
        '다른 프로젝트를 열면 저장하지 않은 3D 변경을 버립니다. 계속하시겠습니까?',
      )),
  () => {
    facility.resetForProject()
    modelDraftDirty.value = false
  },
)

// 지도 저장 옵션 창의 표시 여부
const saveDialogOpen = ref(false)

// 새 프로젝트로 저장할지 여부 및 선택한 저장 대상의 토큰
const saveToNewProject = ref(false)
const saveProjectToken = ref<string>()

// 동일한 프로젝트 설계 조회를 중복 실행하지 않기 위한 진행 중인 작업 참조
let projectSceneLoading: Promise<void> | undefined

// 작업 화면 및 단축키 도움말에 접근하기 위한 템플릿 참조
const mapWorkspace = ref<InstanceType<typeof MgsWorkspace>>()
const facilityWorkspace = ref<InstanceType<typeof FacilityStudio>>()
const pendingGlb = shallowRef<{ file: File; place: boolean; token?: string; revision: number }>()
const canvas = ref<InstanceType<typeof MapViewport>>()
const helpOpen = ref(false)

// 표시 레이어와 현재 지도 커서 좌표 및 확대 배율
const layers = reactive<Layers>({ ...DEFAULT_LAYERS })
const cursor = reactive({ x: 0, y: 0 })
const mapZoom = ref(1)

// 2D 지도 편집 모드에서 제공하는 단축키 안내 목록
const mapShortcuts = [
  ['M / N', '전체 지도 보기 / 여백 없는 전체 보기'],
  ['Delete / Esc', '선택 노드 삭제 / 선택 해제'],
  ['Ctrl + O / Ctrl + S', '지도 열기 / 저장'],
  ['Ctrl + Z', '실행 취소'],
  ['Ctrl + Shift + Z / Ctrl + Y', '다시 실행'],
  ['마우스 휠', '커서 위치를 중심으로 확대·축소'],
  ['Space + 왼쪽 드래그 / 휠 버튼 드래그', '화면 이동'],
  ['오른쪽 클릭', '노드 편집 메뉴'],
  ['왼쪽 더블클릭', '클릭 위치로 이동·배율 60%'],
  ['왼쪽 드래그 → / ←', '영역 선택 추가 / 영역 선택 해제'],
]

// 지도 객체 편집 창의 표시 상태와 닫기 시 편집 대상 초기화
const objectOpen = computed({
  get: () => editor.objectEditor !== null,
  set: (value: boolean) => {
    if (!value) {
      editor.objectEditor = null
      editor.objectEditorTarget = undefined
    }
  },
})

// 현재 작업 모드에 해당하는 단축키 안내 목록
const shortcuts = computed(() =>
  mode.value === 'map'
    ? mapShortcuts
    : [
        ['오른쪽 드래그', '3D 시점 회전'],
        ['Space + 왼쪽 드래그 / 휠 버튼 드래그', '화면 이동'],
        ['휠', '확대·축소'],
        ['이동 / 회전 도구', '선택 시설에 핸들 표시 (10mm / 15° 스냅)'],
        ['Ctrl+O / Ctrl+S', '지도 열기 / 3D 설계 저장'],
        ['Ctrl+Z / Ctrl+Shift+Z', '3D 설계 실행 취소 / 다시 실행'],
        ['Ctrl+C / Ctrl+V', '선택한 3D 시설 복사 / 붙여넣기'],
        ['Delete / Escape', '선택 시설 삭제 / 선택 해제'],
      ],
)

// 부모 컴포넌트의 리본 메뉴에 전달할 현재 작업 화면의 메뉴 구성
const mapRibbon = computed(() => mapWorkspace.value?.ribbon)
const facilityRibbon = computed(() => facilityWorkspace.value?.ribbon)

// 부모 컴포넌트의 공통 파일 메뉴에 제공할 상태 및 실행 함수
const fileActions = computed(() => ({
  busy: files.busy.value || facility.busy,
  onCreate: () => files.create(),
  onOpen: files.open,
  onSave: () => requestSave(),
  onSaveAs: () => requestSave(true),
  onFolder: files.openFolder,
  onHelp: () => { helpOpen.value = true },
}))

// 화면 전환 및 지도 포커스

/**
 * 도면의 실제 축척을 확인한 후 3D 설비 편집 화면으로 전환
 * 픽셀 단위 도면은 실제 거리 기준이 확정될 때까지 전환 방지
 */
const openFacility = () => {
  if (editor.document.units === 'px') {
    editor.message = '도면의 기준 거리를 지정해 mm 축척을 확정한 후 3D 배치를 사용하세요.'
    return
  }

  mode.value = 'facility'
}

/** 생성 파일을 프로젝트의 기존 카탈로그 승인 화면으로 전달 */
const importGeneratedGlb = (file: File, place: boolean) => {
  if (editor.readOnly || editor.document.units === 'px') return
  pendingGlb.value = { file, place, token: editor.projectToken, revision: editor.mapRevision }
  openFacility()
}

/**
 * 2D 지도 화면으로 전환하고 지정 좌표와 가장 가까운 노드에 포커스
 *
 * @param point 포커스 대상의 지도 좌표
 */
const focusDrawingObject = async (point: { x: number; y: number }) => {
  mode.value = 'map'
  await nextTick()

  // 지정 좌표와의 유클리드 거리를 비교하여 가장 가까운 노드 탐색
  const node = editor.document.nodes.reduce<(typeof editor.document.nodes)[number] | undefined>(
    (nearest, current) => {
      if (!nearest) return current

      const currentDistance = Math.hypot(current.x - point.x, current.y - point.y)
      const nearestDistance = Math.hypot(nearest.x - point.x, nearest.y - point.y)

      return currentDistance < nearestDistance ? current : nearest
    },
    undefined,
  )

  if (node) canvas.value?.focus(node.id)
}

/**
 * 지도 생성 또는 갱신 완료 후 2D 화면으로 전환하고 전체 도면 표시
 */
const showGeneratedMap = async () => {
  mode.value = 'map'
  await nextTick()

  canvas.value?.fit()
}

// 지도 저장

/**
 * 지도 저장 가능 여부를 검증하고 파일 형식에 따라 저장 옵션 창 또는 일반 저장 실행
 *
 * @param saveAs 새 프로젝트로 저장할지 여부
 */
const requestSave = async (saveAs = false) => {
  if (files.busy.value || editor.readOnly) return

  // 실제 거리 축척이 확정되지 않은 지도는 저장 방지
  if (editor.document.units === 'px') {
    editor.message = '도면의 기준 길이로 축척을 확정한 후 JMAPX를 저장하세요.'
    return
  }

  // 원본 지도 또는 JMAPX 파일은 저장 항목 선택 절차 실행
  if (
    mode.value === 'map' &&
    (editor.legacySource || editor.sourceName.toLowerCase().endsWith('.jmapx'))
  ) {
    saveToNewProject.value = saveAs
    saveProjectToken.value = undefined

    // 새 프로젝트가 필요한 경우 운영체제에서 저장 대상을 선택
    if (window.desktop?.selectSaveProject && (saveAs || !editor.projectToken)) {
      files.busy.value = true

      try {
        const target = await window.desktop.selectSaveProject()

        if (!target) return

        saveProjectToken.value = target
      } catch (cause) {
        editor.message = cause instanceof Error ? cause.message : String(cause)
        return
      } finally {
        files.busy.value = false
      }
    }

    saveDialogOpen.value = true
  } else {
    void files.save(saveAs)
  }
}

/**
 * 선택한 저장 옵션으로 지도 파일을 저장하고 작업 성공 시 저장 창 닫기
 *
 * @param options 사용자가 선택한 저장 항목 및 설정
 */
const saveWithOptions = async (options: NativeSaveOptions) => {
  if (await files.save(saveToNewProject.value, false, options, saveProjectToken.value)) {
    saveDialogOpen.value = false
  }
}

// 프로젝트 3D 설계 로딩

/**
 * 현재 프로젝트의 3D 설계 파일을 조회하여 비어 있는 설비 편집 화면에 로드
 * 조회 중 프로젝트 또는 편집 문서가 변경된 경우 이전 조회 결과 반영 방지
 */
const readProjectScene = async () => {
  const token = editor.projectToken

  // 로딩 조건과 기존 설계 또는 미저장 변경 여부 확인
  if (
    mode.value !== 'facility' ||
    !token ||
    !window.desktop?.readProjectScene ||
    facility.busy ||
    facility.dirty ||
    modelDraftDirty.value ||
    facility.document.assets.length ||
    facility.document.instances.length ||
    facility.document.floors?.length
  ) {
    return
  }

  // 비동기 조회 시작 시점의 편집 문서 및 지도 리비전 보관
  const snapshot = facility.document
  const revision = editor.mapRevision

  facility.busy = true
  facility.message = '현재 프로젝트의 3D 설계를 불러오는 중입니다.'

  try {
    const file = await window.desktop.readProjectScene(token)

    // 조회 도중 화면 전환이나 프로젝트 변경 등이 발생한 경우 결과 무시
    if (
      mode.value !== 'facility' ||
      editor.projectToken !== token ||
      editor.mapRevision !== revision ||
      facility.document !== snapshot ||
      facility.dirty
    ) {
      return
    }

    if (!file) {
      facility.message = '현재 프로젝트의 MAP/3D 폴더에 3D 설계 파일이 없습니다.'
      return
    }

    // 설계 파일 파싱 후 현재 설비 편집 상태에 반영
    const document = parseFacilitySceneFile(file)

    facility.loadDocument(document, file.name)
    facility.message = `프로젝트 3D 설계 자동 로딩 완료: ${file.name}`
  } catch (error) {
    // 현재 프로젝트와 일치하는 조회의 오류만 표시
    if (editor.mapRevision === revision && editor.projectToken === token) {
      facility.message = error instanceof Error ? error.message : String(error)
    }
  } finally {
    facility.busy = false
  }
}

/**
 * 사용자 및 에이전트의 3D 화면 전환 요청이 동일한 설계 로딩 작업을 대기하도록 연결
 *
 * @returns 진행 중이거나 새로 시작한 3D 설계 로딩 작업
 */
const loadProjectScene = () => {
  if (!projectSceneLoading) {
    projectSceneLoading = readProjectScene().finally(() => {
      projectSceneLoading = undefined
    })
  }

  return projectSceneLoading
}

// 화면 입력 이벤트

/**
 * 지도 화면의 현재 커서 좌표를 작업 화면 상태에 반영
 *
 * @param x 지도 커서의 X 좌표
 * @param y 지도 커서의 Y 좌표
 */
const updateCursor = (x: number, y: number) => {
  cursor.x = x
  cursor.y = y
}

// 키보드 및 브라우저 이벤트

/**
 * 현재 작업 모드와 입력 요소의 포커스에 따라 편집 단축키 실행
 *
 * @param event 키보드 입력 이벤트
 */
const keyboard = (event: KeyboardEvent) => {
  // 대화상자가 표시된 동안 작업 화면의 단축키 실행 방지
  if (document.querySelector('.v-dialog.v-overlay--active')) {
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

    // 선택한 설비의 복사 및 붙여넣기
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
        facility.message = cause instanceof Error ? cause.message : String(cause)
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
      facility.remove()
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

  // 경로 계획 창 열기 및 닫기
  if (key === 'p' && !mod) {
    editor.openPathPlan()
  }

  if (key === 'escape' && editor.pathPlanOpen) {
    editor.pathPlanOpen = false
    return
  }

  // 선택한 지도 객체 삭제
  if (key === 'delete') {
    event.preventDefault()

    try {
      editor.removeSelected()
    } catch (cause) {
      editor.message = cause instanceof Error ? cause.message : String(cause)
    }
  }

  if (key === 'escape') {
    editor.clearSelection()
  }

  // 전체 지도 또는 여백 없는 전체 보기
  if (key === 'm' || key === 'n') {
    event.preventDefault()
    canvas.value?.fit(key === 'n')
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
  if (tool && (!editor.readOnly || tool === 'select')) {
    editor.tool = tool
  }
}

/**
 * 브라우저 종료 또는 페이지 이탈 시 저장되지 않은 3D 설계 보호
 *
 * @param event 페이지 이탈 직전에 발생한 이벤트
 */
const beforeUnload = (event: BeforeUnloadEvent) => {
  // 데스크톱 환경에서는 별도의 미저장 변경 확인 절차 사용
  if ((facility.dirty || modelDraftDirty.value) && !window.desktop) {
    event.preventDefault()
    event.returnValue = ''
  }
}

// 에이전트 명령

/**
 * 현재 편집 상태를 기준으로 에이전트가 실행할 수 있는 작업 화면 및 파일 명령 구성
 *
 * @returns 에이전트에 제공할 명령 목록
 */
const createAppCommands = (): AppCommand[] => [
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
    run: async ({ mode: value }) => {
      // 3D 화면 전환 전 비동기 컴포넌트 로드 및 축척 검증
      if (value === 'facility') {
        await import('@/widgets/facility-studio/ui/FacilityStudio.vue')
        openFacility()

        if (mode.value !== 'facility') {
          throw new Error(editor.message)
        }
      } else {
        mode.value = 'map'
      }

      // 화면 갱신 후 필요한 프로젝트 설계 로딩 완료 대기
      await nextTick()

      if (mode.value === 'facility') {
        await loadProjectScene()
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
    run: () => canvas.value?.fit(),
  },
  defineAppCommand({
    id: 'map.tool',
    label: '2D 선택 및 노드 추가와 경로 연결 도구',
    category: '2D/Drawing',
    description: '마우스 입력을 받을 편집 도구 활성화이며 도형 생성 완료가 아님',
    effect: 'interactive',
    available: mode.value === 'map' && !editor.readOnly,
    parameters: {
      tool: { type: 'string', enum: ['select', 'add', 'connect'] },
    },
    required: ['tool'],
    run: ({ tool }) => {
      editor.tool = tool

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
    description: '기존 지도 저장과 저장 옵션 창을 실행하며 실제 저장 여부는 사용자 입력 결과 확인 필요',
    effect: 'dialog',
    available: !files.busy.value && !editor.readOnly,
    run: () => requestSave(),
  },
]

// 부모 컴포넌트에 필요한 리본 메뉴와 파일 동작 및 화면 전환 함수 공개
defineExpose({ mapRibbon, facilityRibbon, fileActions, openFacility })

// 지도와 설비 및 모델 초안의 미저장 상태를 데스크톱에 동기화
watch(
  () => editor.dirty || facility.dirty || modelDraftDirty.value,
  (dirty) => window.desktop?.setDirty(dirty),
  { immediate: true },
)

// 작업 모드 또는 지도 프로젝트가 변경되면 3D 설계의 자동 로딩 조건 확인
watch(() => [mode.value, editor.projectToken, editor.mapRevision], loadProjectScene)

watch(
  () => [pendingGlb.value, facilityWorkspace.value, facility.busy, mode.value, editor.projectToken, editor.mapRevision],
  () => {
    const pending = pendingGlb.value
    if (!pending) return
    if (pending.token !== editor.projectToken || pending.revision !== editor.mapRevision || mode.value !== 'facility') {
      pendingGlb.value = undefined
      return
    }
    if (!facilityWorkspace.value || facility.busy) return
    facilityWorkspace.value.importGeneratedModel(pending.file, pending.place)
    pendingGlb.value = undefined
  },
  { flush: 'post' },
)

// 에이전트 명령 등록 및 컴포넌트 해제 시 사용할 등록 해제 함수 보관
const unregisterCommands = registerAppCommands(createAppCommands)

// 화면 마운트 시 전역 이벤트 등록 및 마지막 프로젝트 복원
onMounted(() => {
  window.addEventListener('keydown', keyboard)
  window.addEventListener('beforeunload', beforeUnload)

  void files.restoreProject()
})

// 컴포넌트 해제 시 에이전트 명령 등록 해제
onBeforeUnmount(unregisterCommands)

// 컴포넌트 해제 시 전역 이벤트 제거
onBeforeUnmount(() => {
  window.removeEventListener('keydown', keyboard)
  window.removeEventListener('beforeunload', beforeUnload)
})
</script>

<template>
  <!-- 현재 작업 모드에 따라 2D 지도 또는 3D 설비 편집 화면 표시 -->
  <main class="workspace-main d-flex flex-column">
    <MgsWorkspace
      v-if="mode === 'map'"
      ref="mapWorkspace"
      :busy="files.busy.value"
      :layers="layers"
      :cursor="cursor"
      :zoom="mapZoom"
      @open="files.open()"
      @save="requestSave()"
      @save-as="requestSave(true)"
      @save-native="files.save(false, true)"
      @folder="files.openFolder()"
      @show-folder="files.showFolder()"
      @create="files.create()"
      @focus="canvas?.focus($event)"
      @capture="canvas?.capture()"
      @layer="(key, value) => (layers[key] = value)"
    >
      <!-- 지도 캔버스의 커서 좌표 및 확대 배율 동기화 -->
      <MapViewport
        ref="canvas"
        :layers="layers"
        @cursor="updateCursor"
        @zoom="mapZoom = $event"
      />

      <!-- 선택한 노드의 속성 편집 및 지도 포커스 이동 -->
      <template #node-editor>
        <NodeInspector @focus="canvas?.focus($event)" />
      </template>
    </MgsWorkspace>
    <FacilityStudio
      v-else
      ref="facilityWorkspace"
      :layers="layers"
      @draft-dirty="modelDraftDirty = $event"
      @layer="(key, value) => (layers[key] = value)"
    />
  </main>

  <!-- AI 지원 패널 및 도면 생성·포커스 이벤트 연결 -->
  <AiAssistant
    v-model="assistantOpen"
    :busy="files.busy.value || facility.busy || modelDraftDirty"
    @generated="showGeneratedMap"
    @import-glb="importGeneratedGlb"
    @focus="focusDrawingObject"
  />

  <!-- 지도 객체 속성 편집 창 -->
  <MapObjectEditor
    v-model="objectOpen"
    :initial-category="editor.objectEditor ?? 'ports'"
    :target="editor.objectEditorTarget"
  />

  <!-- 앱 시작과 프로젝트 전환에 공통으로 사용하는 현장 선택 창 -->
  <MapProjectDialog
    v-if="files.projectOpen.value"
    v-model="files.projectOpen.value"
    :busy="files.busy.value"
    :choose="files.chooseProject"
  />

  <!-- 지도 파일 저장 옵션 창 -->
  <MapSaveDialog
    v-model="saveDialogOpen"
    :busy="files.busy.value"
    :message="editor.message"
    @save="saveWithOptions"
  />

  <!-- 작업 모드별 편집 단축키 도움말 -->
  <AppDialog
    v-model="helpOpen"
    title="편집 단축키"
    max-width="540"
    close-label="도움말 닫기"
    :body-component="ShortcutHelp"
    :body-props="{ shortcuts }"
    :show-apply="false"
  />
</template>

<style scoped lang="scss">
// 공통 텍스트 및 키보드 입력 표시
strong {
  font-weight: 600;
}

kbd {
  font: 10px var(--font-mono);
  border: 1px solid var(--border);
  background: var(--surface-muted);
  border-radius: 4px;
  padding: 3px 5px;
  white-space: nowrap;
  color: var(--text-secondary);
}

// 공통 아이콘 버튼 및 상태 표시
.icon-button {
  width: 32px;
  height: 32px;
}

.state-dot {
  display: inline-block;
  height: 5px;
  width: 5px;
  border-radius: 50%;
  background: currentColor;
}

// 작업 영역 크기 및 스크롤 제어
.workspace-main {
  flex: 1;
  min-width: 0;
  min-height: 0;
  overflow: auto;
}

</style>
