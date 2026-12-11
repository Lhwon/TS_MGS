/**
  ● 파일명: useMapFiles.ts
  ● 설명: 실행 환경별 지도 파일 열기와 저장 및 변경 폐기 보호
  ● 작성자: 이희원
  ● 작성일자: 2026-11-18
 */
import type { MapProjectSelection } from '@/shared/desktop/bridge.d.ts'
import { serializeAreas } from '@/entities/map/model/areas.ts'
import { serializeLegacy } from '@/entities/map/model/legacyWriter.ts'
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { downloadJson, pickMapFile } from '@/shared/lib/files/fileDialogs.ts'
import { useEditor } from '@/features/map-editor/model/editor.ts'
import { makeAroundData } from '@/features/map-editor/model/around.ts'
import { makeAesData, type AesVehicle } from '@/features/map-editor/model/aes.ts'
import { renumberMap } from '@/features/map-editor/model/operations.ts'
export interface NativeSaveOptions {
  includeAreas: boolean
  includeAround: boolean
  aroundRadius: number
  includeAes: boolean
  vehicle: AesVehicle
}
/**
 * 파일 열기와 저장 및 브라우저 이탈 처리를 연결하는 지도 파일 작업 구성
 * @param beforeReplace 함께 연결된 설계의 교체 가능 여부를 확인하는 사전 검사
 * @param onProjectChanged 성공적으로 열린 지도의 프로젝트가 변경될 때 수행할 초기화
 * @returns 작업 진행 상태와 환경별 지도 파일 명령 묶음
 */
export const useMapFiles = (
  beforeReplace: (opening?: boolean) => boolean = () => true,
  onProjectChanged: () => void = () => {},
) => {
  const editor = useEditor()
  const busy = ref(false)
  // 시작 시점과 리본 명령이 공유하는 프로젝트 선택 창
  const projectOpen = ref(false)

  /**
   * 저장하지 않은 변경의 폐기 여부를 사용자에게 확인하는 문서 교체 사전 확인
   * @returns 현재 문서의 교체를 진행할 수 있는지 여부
   */
  const discardAllowed = (opening = false) =>
    (!editor.dirty || window.confirm('저장하지 않은 2D 변경을 버리시겠습니까?')) &&
    beforeReplace(opening)

  /** 지도 열기가 완료된 뒤 프로젝트 식별자 변경에 따른 초기화 */
  const setOpenedProject = (previousToken: string | undefined, token: string | undefined) => {
    editor.projectToken = token
    if (token !== previousToken) onProjectChanged()
  }
  /**
   * 발생한 예외를 사용자가 확인할 수 있는 상태 메시지로 바꾸는 오류 표시
   *
   * @param error 화면 메시지로 전달할 예외 또는 실패 값
   */
  const report = (error: unknown) => {
    editor.message = error instanceof Error ? error.message : String(error)
  }
  /**
   * 진행 중인 파일 작업과 변경 폐기 여부를 확인한 뒤 새 지도를 만드는 생성 처리
   *
   * @param sample 빈 문서 대신 내장 샘플 지도의 사용 여부
   */
  const create = (sample = false) => {
    if (busy.value) return
    if (window.desktop && !sample) {
      if (
        !window.confirm('모든 지도 데이터를 초기화하시겠습니까?') ||
        !window.confirm('현재 편집 데이터를 지우고 새 맵을 시작하시겠습니까?') ||
        !beforeReplace()
      )
        return
    } else if (!discardAllowed()) return
    const token = editor.projectToken
    editor.newMap(sample)
    editor.projectToken = token
  }
  /**
   * 현재 실행 환경의 파일 선택기를 사용하여 문서를 검증하고 여는 비동기 파일 작업
   */
  const open = async () => {
    if (
      busy.value ||
      !discardAllowed(true) ||
      (window.desktop && !window.confirm('맵 파일을 여시겠습니까?'))
    )
      return
    busy.value = true
    try {
      const file = window.desktop ? await window.desktop.openMap() : await pickMapFile()
      if (file) {
        const previousToken = editor.projectToken
        editor.load(
          file.content,
          file.name,
          'theme' in file ? (file.theme as string) : undefined,
          'portGroups' in file ? (file.portGroups as string) : undefined,
          'areaFiles' in file ? (file.areaFiles as Record<string, string>) : undefined,
        )
        setOpenedProject(previousToken, 'token' in file ? (file.token as string) : undefined)
      }
    } catch (error) {
      report(error)
    } finally {
      busy.value = false
    }
  }
  /**
   * 작업 시작 시점의 문서를 저장하고 완료된 스냅샷만 저장 기준으로 표시하는 비동기 저장
   */
  const save = async (
    saveAs = false,
    forceNative = false,
    options?: NativeSaveOptions,
    token?: string,
  ) => {
    if (busy.value || editor.readOnly) return
    const snapshot = editor.document
    const revision = editor.mapRevision
    busy.value = true
    try {
      const native =
        forceNative || !!editor.legacySource || editor.sourceName.toLowerCase().endsWith('.jmapx')
      const needsSequentialIds =
        native &&
        !editor.legacySource &&
        [...snapshot.nodes].sort((a, b) => a.id - b.id).some((node, index) => node.id !== index + 1)
      const output = needsSequentialIds ? renumberMap(snapshot).map : snapshot
      const serialized = native ? serializeLegacy(output, editor.legacySource) : undefined
      const content = serialized?.content ?? JSON.stringify(snapshot, null, 2)
      const auxiliary: Record<string, string> = {}
      if (native && !forceNative) {
        if (snapshot.areas && options?.includeAreas !== false)
          Object.assign(auxiliary, serializeAreas(snapshot.areas))
        if (options?.includeAround)
          auxiliary.path_around = makeAroundData(output, options.aroundRadius).content
        if (options?.includeAes)
          auxiliary.aes = makeAesData(output, options.vehicle, editor.legacySource).content
      }
      if (window.desktop?.apiVersion === 2) {
        const result = await window.desktop.saveMap(content, editor.sourceName, {
          token: token ?? editor.projectToken,
          groups: serialized?.groups,
          auxiliary,
          saveAs: saveAs && !token,
          backup: native && !forceNative,
        })
        if (result) {
          if (editor.mapRevision === revision) {
            editor.projectToken = result.token
            if (native && snapshot.areas && (forceNative || options?.includeAreas === false)) {
              editor.sourceName = result.name
              editor.message = `${result.name} 지도 저장 완료 · 영역 설정은 저장 항목에서 제외`
            } else editor.markSaved(snapshot, result.name)
            if (result.warning) editor.message = result.warning
          }
          return true
        }
      } else {
        downloadJson(
          content,
          native ? editor.sourceName.replace(/\.(?:tsmgs\.)?json$/i, '.jmapx') : editor.sourceName,
        )
        if (serialized?.groups)
          downloadJson(serialized.groups, editor.sourceName.replace(/\.jmapx$/i, '_port_group.bem'))
        if (native && !forceNative)
          for (const [suffix, data] of Object.entries(auxiliary))
            downloadJson(
              data,
              editor.sourceName.replace(/\.(?:jmapx|(?:tsmgs\.)?json)$/i, '') +
                (suffix === 'aes' ? '.aesx' : `_${suffix}.bem`),
            )
        editor.message = window.desktop
          ? '지도 파일 다운로드를 요청했습니다. 새 데스크톱 저장 기능은 앱을 재시작하면 적용됩니다.'
          : '지도 파일 다운로드를 요청했습니다.'
      }
    } catch (error) {
      report(error)
    } finally {
      busy.value = false
    }
  }
  watch(
    () => [editor.dirty, editor.sourceName] as const,
    ([dirty, name]) => {
      document.title = `${dirty ? '● ' : ''}${name} — TS_MGS`
    },
    { immediate: true },
  )
  /**
   * 저장하지 않은 설계를 브라우저 종료로 잃지 않도록 보호하는 이탈 확인
   *
   * @param event 브라우저 또는 데스크톱에서 전달한 입력 이벤트
   */
  const beforeUnload = (event: BeforeUnloadEvent) => {
    if (editor.dirty && !window.desktop) {
      event.preventDefault()
      event.returnValue = ''
    }
  }
  onMounted(() => window.addEventListener('beforeunload', beforeUnload))
  onBeforeUnmount(() => window.removeEventListener('beforeunload', beforeUnload))
  /**
   * 원본 프로그램의 지도 폴더에서 최신 지도를 찾아 여는 데스크톱 파일 작업
   */
  const applyProject = (project: DesktopMapProject) => {
    const previousToken = editor.projectToken
    if (project.content !== undefined && project.name)
      editor.load(
        project.content,
        project.name,
        project.theme,
        project.portGroups,
        project.areaFiles,
      )
    else {
      editor.newMap()
      editor.message = `${project.project} · 새 맵 작업을 시작합니다.`
    }
    setOpenedProject(previousToken, project.token)
  }
  /**
   * 적용 시점에만 편집 폐기를 확인한 뒤 최신 지도 또는 빈 지도 반영
   * @param selection 선택한 이름, 이전 외부 경로 또는 직접 폴더 탐색
   * @returns 선택한 프로젝트 반영 여부
   */
  const chooseProject = async (selection?: MapProjectSelection | 'recent') => {
    if (busy.value || !window.desktop || !discardAllowed(true)) return false
    busy.value = true
    try {
      const project = selection === 'recent'
        ? await window.desktop.restoreMapProject?.()
        : await window.desktop.openMapFolder(selection)
      if (!project) return false
      applyProject(project)
      if (selection && selection !== 'recent')
        editor.projectSelection = { ...selection, token: project.token }
      return true
    } finally {
      busy.value = false
    }
  }

  /** 리본에서 프로젝트 선택 창을 열고 구버전 브리지에서는 직접 폴더 선택 */
  const openFolder = async () => {
    if (busy.value || !window.desktop) return
    if (window.desktop.listMapProjects) {
      projectOpen.value = true
      return
    }
    try {
      await chooseProject()
    } catch (error) {
      report(error)
    }
  }

  /** 이전 프로젝트는 선택 초기값으로만 사용하고 구버전의 복원 계약 유지 */
  const restoreProject = async () => {
    if (window.desktop?.listMapProjects) return openFolder()
    if (!window.desktop?.restoreMapProject || busy.value) return
    try {
      if (await chooseProject('recent')) return
    } catch (error) {
      report(error)
    }
    await openFolder()
  }
  /**
   * 현재 지도를 불러오거나 저장한 프로젝트 위치를 탐색기로 표시하는 폴더 열기
   */
  const showFolder = async () => {
    if (!window.desktop || !editor.projectToken) {
      editor.message = '먼저 프로젝트 지도를 열거나 저장하세요.'
      return
    }
    try {
      await window.desktop.showProjectFolder(editor.projectToken)
    } catch (error) {
      report(error)
    }
  }
  return { busy, create, open, openFolder, restoreProject, showFolder, save, projectOpen, chooseProject }
}
