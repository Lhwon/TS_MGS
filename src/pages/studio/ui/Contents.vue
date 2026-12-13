<!--
  파일명: Contents.vue
  설명: 지도와 설비 편집 화면 및 파일 작업과 단축키를 조합하는 편집 페이지
  작성자: 이희원
  작성일자: 2026-11-18
-->
<script setup lang="ts">
import { confirmAction, notify, userMessage } from '@/shared/lib/feedback.ts'
import AppFeedback from '@/shared/ui/AppFeedback.vue'
import { useCloseProtection } from '../model/useCloseProtection.ts'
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
import { useEditor } from '@/features/map-editor/model/editor.ts'
import { useMapFiles, type NativeSaveOptions } from '@/features/map-editor/model/useMapFiles.ts'
import type { MapProjectSelection } from '@/shared/desktop/bridge.d.ts'
import MapProjectDialog from '@/features/map-editor/ui/MapProjectDialog.vue'
import MapSaveDialog from '@/features/map-editor/ui/MapSaveDialog.vue'
import { useStudioCommands } from '../model/useStudioCommands.ts'
import AiAssistant from '@/widgets/ai-assistant/ui/AiAssistant.vue'
import MapViewport from '@/widgets/map-canvas/ui/MapViewport.vue'
import MgsWorkspace from '@/widgets/mgs-workspace/ui/MgsWorkspace.vue'
import MapObjectEditor from '@/widgets/node-inspector/ui/MapObjectEditor.vue'
import NodeInspector from '@/widgets/node-inspector/ui/NodeInspector.vue'

// 3D 편집 화면의 초기 로딩 비용을 줄이기 위한 비동기 컴포넌트
const FacilityStudio = defineAsyncComponent(
  () => import('@/widgets/facility-studio/ui/FacilityStudio.vue'),
)

// 부모 컴포넌트와 공유하는 AI 패널 표시 여부 및 현재 작업 모드
const emit = defineEmits<{ settings: [tab: string] }>()
const assistantOpen = defineModel<boolean>('assistantOpen', { required: true })
const mode = defineModel<'map' | 'facility'>('mode', { required: true })

// 2D 지도 및 3D 설비 편집 상태
const editor = useEditor()
const facility = useFacilityEditor()

// 아직 저장되지 않은 3D 모델 편집 초안의 변경 여부
const modelDraftDirty = ref(false)

// 지도 파일 작업과 프로젝트 전환 시 3D 편집 상태 초기화
const files = useMapFiles(
  async (opening) => {
    if (facility.busy) return false
    if (!opening || (!facility.dirty && !modelDraftDirty.value)) return true
    return confirmAction({
      title: '프로젝트 변경',
      message: '프로젝트가 바뀌면 저장하지 않은 3D 변경사항이 사라집니다.',
      detail: '다른 프로젝트를 여시겠습니까?',
      action: '계속 열기',
      danger: true,
    })
  },
  () => {
    facility.resetForProject()
    modelDraftDirty.value = false
  },
  () => {
    const scene = facility.document
    const draft = modelDraftDirty.value
    return () => !facility.busy && scene === facility.document && draft === modelDraftDirty.value
  },
)

// 지도 저장 옵션 창의 표시 여부
const saveDialogOpen = ref(false)

// 새 프로젝트로 저장할지 여부 및 선택한 저장 대상의 토큰
const saveToNewProject = ref(false)
const savePickerOpen = ref(false)
const mapOnly = ref(false)
const saveProjectToken = ref<string>()
const saveSelection = shallowRef<MapProjectSelection>()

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
  onHelp: () => {
    helpOpen.value = true
  },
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

/** 저장에 성공한 경우에만 새 현장과 현재 문서 연결 */
const saveWithOptions = async (options?: NativeSaveOptions) => {
  if (exitSave && !exitSave.valid()) {
    exitSave.finish(false)
    saveDialogOpen.value = false
    notify('편집 내용이 바뀌어 저장을 중단했습니다. 확인 후 다시 저장해 주세요.', true)
    return false
  }
  const saved = await files.save(
    saveToNewProject.value,
    mapOnly.value,
    options,
    saveProjectToken.value,
  )
  if (!saved) {
    exitSave?.finish(false)
    return false
  }

  if (saveSelection.value && editor.projectToken && editor.projectToken === saveProjectToken.value)
    editor.projectSelection = { ...saveSelection.value, token: editor.projectToken }
  exitSave?.finish(!editor.dirty)
  saveDialogOpen.value = false
  return true
}

/** 대상 프로젝트의 기존 지도를 열지 않고 현재 편집본의 저장 위치만 선택 */
const chooseSaveProject = async (selection?: MapProjectSelection | 'recent') => {
  if (files.busy.value) return false
  files.busy.value = true
  try {
    const isCurrent = editor.captureMapContext()
    const token = await window.desktop?.selectSaveProject?.(selection)
    if (!token || !isCurrent()) return false
    saveProjectToken.value = token
    saveSelection.value = selection === 'recent' ? undefined : selection
  } finally {
    files.busy.value = false
  }
  if (mapOnly.value) return saveWithOptions()

  saveDialogOpen.value = true
  return true
}

/** 지도 단독 저장과 묶음 저장의 공통 축척 검사 및 프로젝트 선택 */
const requestSave = async (saveAs = false, only = false, exiting = false) => {
  if (
    files.busy.value ||
    editor.readOnly ||
    savePickerOpen.value ||
    saveDialogOpen.value ||
    files.projectOpen.value
  )
    return
  if (editor.document.units === 'px') {
    editor.message = '도면의 기준 길이로 축척을 확정한 후 JMAPX를 저장하세요.'
    return
  }
  if (
    !only &&
    ((!exiting && mode.value !== 'map') ||
      !(editor.legacySource || editor.sourceName.toLowerCase().endsWith('.jmapx')))
  ) {
    return Boolean(await files.save(saveAs))
  }

  saveToNewProject.value = saveAs
  mapOnly.value = only
  saveProjectToken.value = undefined
  saveSelection.value = undefined
  if (window.desktop?.selectSaveProject && (saveAs || !editor.projectToken)) {
    if (window.desktop.listMapProjects) savePickerOpen.value = true
    else {
      try {
        await chooseSaveProject()
      } catch (error) {
        editor.message = userMessage(error)
      }
    }
    return
  }
  if (only) await saveWithOptions()
  else saveDialogOpen.value = true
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
    facility.message = `${file.name} 설계를 불러왔습니다.`
  } catch (error) {
    // 현재 프로젝트와 일치하는 조회의 오류만 표시
    if (editor.mapRevision === revision && editor.projectToken === token) {
      facility.message = userMessage(error)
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

// 종료 요청에서만 저장 대화상자의 실제 완료까지 대기
let exitSave: { valid: () => boolean; finish: (saved: boolean) => void } | undefined

/** 저장 대상 선택과 옵션 적용을 거쳐 실제 저장 결과 반환 */
const saveBeforeClose = async () => {
  if (savePickerOpen.value || saveDialogOpen.value || files.projectOpen.value) return false
  const valid = editor.captureMapContext()
  const scene = facility.document
  const result = await requestSave(!editor.projectToken, false, true)
  if (!savePickerOpen.value && !saveDialogOpen.value) return result === true
  return new Promise<boolean>((resolve) => {
    exitSave = {
      valid: () => valid() && scene === facility.document && !modelDraftDirty.value,
      finish: (saved) => {
        exitSave = undefined
        resolve(saved)
      },
    }
  })
}

// 연습 내용을 실제 프로젝트에 저장하지 않도록 원본 세션 복원 전까지 저장 보류
useCloseProtection(
  computed(
    () => modelDraftDirty.value || !!(facilityWorkspace.value?.practicing && facility.dirty),
  ),
  saveBeforeClose,
)

useStudioCommands({
  mode,
  layers,
  files,
  fit: (nodesOnly) => canvas.value?.fit(nodesOnly),
  isolate: () => canvas.value?.isolate(cursor),
  previewDrawing: (step) => canvas.value?.previewDrawing(step),
  helpOpen,
  savePickerOpen,
  saveDialogOpen,
  openFacility,
  loadProjectScene,
  requestSave,
})
// 부모 컴포넌트에 필요한 리본 메뉴와 파일 동작 및 화면 전환 함수 공개
defineExpose({ mapRibbon, facilityRibbon, fileActions, openFacility })

// 프로젝트 선택에서 저장 옵션으로 넘어가는 같은 틱의 전환은 취소에서 제외
watch([savePickerOpen, saveDialogOpen], ([picker, options]) => {
  if (!picker && !options) exitSave?.finish(false)
})

// 작업 모드 또는 지도 프로젝트가 변경되면 3D 설계의 자동 로딩 조건 확인
watch(() => [mode.value, editor.projectToken, editor.mapRevision], loadProjectScene)

watch(
  () => [
    pendingGlb.value,
    facilityWorkspace.value,
    facility.busy,
    mode.value,
    editor.projectToken,
    editor.mapRevision,
  ],
  () => {
    const pending = pendingGlb.value
    if (!pending) return
    if (
      pending.token !== editor.projectToken ||
      pending.revision !== editor.mapRevision ||
      mode.value !== 'facility'
    ) {
      pendingGlb.value = undefined
      return
    }
    if (!facilityWorkspace.value || facility.busy) return
    facilityWorkspace.value.importGeneratedModel(pending.file, pending.place)
    pendingGlb.value = undefined
  },
  { flush: 'post' },
)

// 화면 마운트 시 전역 이벤트 등록 및 마지막 프로젝트 복원
onMounted(() => {
  void files.restoreProject()
})

// 컴포넌트 해제 시 전역 이벤트 제거
onBeforeUnmount(() => {
  exitSave?.finish(false)
})
</script>

<template>
  <AppFeedback />
  <!-- 현재 작업 모드에 따라 2D 지도 또는 3D 설비 편집 화면 표시 -->
  <main class="workspace-main d-flex flex-column">
    <MgsWorkspace
      v-if="mode === 'map'"
      ref="mapWorkspace"
      @settings="emit('settings', $event)"
      @inspector="assistantOpen = false"
      :busy="files.busy.value"
      :layers="layers"
      :cursor="cursor"
      :zoom="mapZoom"
      :assistant-open="assistantOpen"
      @fit="canvas?.fit()"
      @zoom-by="canvas?.zoomBy($event)"
      @open="files.open()"
      @save="requestSave()"
      @save-as="requestSave(true)"
      @save-native="requestSave(false, true)"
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
      @inspector="assistantOpen = false"
      :assistant-open="assistantOpen"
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

  <MapProjectDialog
    v-if="savePickerOpen"
    v-model="savePickerOpen"
    saving
    :busy="files.busy.value"
    :choose="chooseSaveProject"
  />

  <!-- 지도 파일 저장 옵션 창 -->
  <MapSaveDialog
    v-model="saveDialogOpen"
    :busy="files.busy.value"
    :message="editor.message"
    :token="saveProjectToken ?? editor.projectToken"
    :version="editor.document.legacy?.version"
    :grid="editor.legacySource?.content.split('\n', 2)[1]?.split('\t')[5] === '1'"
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
  overflow: hidden;
}
</style>
