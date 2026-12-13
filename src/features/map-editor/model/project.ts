/**
 * 파일명: project.ts
 * 설명: 문서 세션과 저장 기준 및 편집 권한 관리
 * 작성자: 이희원
 * 작성일자: 2026-12-12
 */

import { computed, ref, shallowReactive } from 'vue'
import { emptyDocument, type MapDocument } from '@/entities/map/model/map.ts'
import { snapshotProfile, type MapProfile } from '@/entities/map/model/mapProfile.ts'
import type { LegacySource } from '@/entities/map/model/legacyWriter.ts'
import type { MapProjectSelection } from '@/shared/desktop/bridge.d.ts'
import { commandRejected } from '@/shared/lib/input/commands.ts'
import { useMapHistory } from '@/features/map-editor/model/history.ts'

interface ProjectSession {
  name: string
  token?: string
  selection?: MapProjectSelection & { token: string }
  saved?: MapDocument
  reference?: MapProfile
  readOnly: boolean
  generated: boolean
  theme: string
}

export interface MapSnapshot {
  // 직전 문서에서 재채번된 경우에만 유지하는 선택 복원 정보
  references?: { before: number; after: number }[]
  document: MapDocument
  legacy: LegacySource | null
  session: ProjectSession
}

/**
 * 한 문서의 일반 편집 이력이 공유하는 저장 기준과 파일 정보 초기화
 * @param document 열거나 생성한 지도
 * @param name 표시 파일명
 * @param theme 원본의 테마 설정
 * @param legacy 미편집 필드를 보존할 원본
 * @param parent 생성 초안을 가져온 경우에만 유지할 프로젝트 정보
 * @returns 새 문서 세션의 첫 스냅샷
 */
export const createSnapshot = (
  document: MapDocument,
  name: string,
  theme = '',
  legacy: LegacySource | null = null,
  parent?: ProjectSession,
): MapSnapshot => ({
  document,
  legacy,
  session: shallowReactive({
    name,
    theme,
    token: parent?.token,
    selection: parent?.selection,
    // 생성 초안에는 원본 파일 대신 현장 통계만 승계
    reference: parent?.saved?.nodes.length ? snapshotProfile(parent.saved) : parent?.reference,
    saved: parent ? undefined : document,
    generated: !!parent,
    readOnly: false,
  }),
})

/**
 * 현재 문서와 동일한 세션에서만 파일명과 저장 기준 공유
 * @returns 공개 세션 상태와 내부 스냅샷 접근자
 */
export const useMapProject = () => {
  const history = useMapHistory(createSnapshot(emptyDocument(), 'Untitled.jmapx'))
  const session = computed(() => history.current.value.session)
  const document = computed(() => history.current.value.document)
  const legacySource = computed(() => history.current.value.legacy)
  const themeSource = computed(() => session.value.theme)
  const sourceName = computed({
    get: () => session.value.name,
    set: (name: string) => {
      session.value.name = name
    },
  })
  const projectToken = computed({
    get: () => session.value.token,
    set: (token: string | undefined) => {
      if (session.value.token !== token) session.value.reference = undefined
      session.value.token = token
    },
  })
  const projectSelection = computed({
    get: () => session.value.selection,
    set: (selection: ProjectSession['selection']) => {
      session.value.selection = selection
    },
  })
  const readOnly = computed({
    get: () => session.value.readOnly,
    set: (value: boolean) => {
      session.value.readOnly = value
    },
  })
  // 문서 교체 알림과 파일 작업 상태는 실행 이력에서 복원하지 않는 값
  const mapRevision = ref(0)

  // 다른 폴더를 열거나 저장한 경우 이전 프로젝트의 요약 정보 표시 방지
  const activeProject = computed(() =>
    projectSelection.value?.token === projectToken.value ? projectSelection.value : undefined,
  )

  const message = ref(
    '지도를 열거나 프로젝트를 선택하세요. 지도에서 마우스 오른쪽 버튼을 누르면 노드를 추가할 수 있습니다.',
  )

  const fileBusy = ref(false)
  // 문서 변경과 이력 이동 시점에 공통으로 적용할 제한
  const editBlockReason = computed(() => {
    if (fileBusy.value) return '파일 작업 진행 중입니다.'
    if (readOnly.value) return '읽기 전용 지도는 변경할 수 없습니다.'
    return undefined
  })

  /**
   * 화면을 거치지 않는 편집 요청까지 실행 직전에 검증
   * @throws 파일 작업 중이거나 읽기 전용인 경우 편집 거부
   */
  const requireEditable = () => {
    if (!editBlockReason.value) return
    message.value = editBlockReason.value
    throw commandRejected(message.value)
  }
  const projectProfile = computed(() => {
    const { saved, reference } = session.value
    return saved?.nodes.length ? snapshotProfile(saved) : reference
  })
  const dirty = computed(() => document.value !== session.value.saved)
  const canUndo = computed(() => !editBlockReason.value && history.hasPast.value)
  const canRedo = computed(() => !editBlockReason.value && history.hasFuture.value)

  /**
   * 비동기 작업의 시작 문서와 프로젝트가 여전히 활성 상태인지 검사하는 함수 반환
   * @returns 저장이나 파일 열기 완료 직전에 호출할 유효성 검사
   */
  const captureMapContext = () => {
    const snapshot = document.value
    const token = projectToken.value
    const revision = mapRevision.value
    return () =>
      snapshot === document.value && token === projectToken.value && revision === mapRevision.value
  }

  /**
   * 현재 문서에 해당하는 저장 결과만 반영
   * @param snapshot 저장을 요청한 원본
   * @param name 실제 저장한 파일명
   */
  const markSaved = (snapshot: MapDocument, name: string) => {
    history.assertIdle()
    if (snapshot !== document.value) return
    session.value.saved = snapshot
    sourceName.value = name
    message.value = name + ' 파일을 저장했습니다.'
  }

  return {
    history,
    themeSource,
    state: {
      document,
      legacySource,
      sourceName,
      projectToken,
      projectSelection,
      activeProject,
      projectProfile,
      readOnly,
      fileBusy,
      mapRevision,
      message,
      dirty,
      editBlockReason,
      canUndo,
      canRedo,
      requireEditable,
      markSaved,
      captureMapContext,
    },
  }
}
