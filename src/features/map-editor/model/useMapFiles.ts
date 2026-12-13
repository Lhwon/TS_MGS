/**
 * 파일명: useMapFiles.ts
 * 설명: 실행 환경별 지도 파일 열기와 저장 및 변경 폐기 보호
 * 작성자: 이희원
 * 작성일자: 2026-11-18
 */
import { confirmAction, notify, userMessage, showError } from '@/shared/lib/feedback.ts'
import type {
  DesktopBridge,
  MapProjectSelection,
  MapOperation,
  MapSaveParts,
} from '@/shared/desktop/bridge.d.ts'
import { emptyAreas, serializeAreas } from '@/entities/map/model/areas.ts'
import { serializeLegacy } from '@/entities/map/model/legacyWriter.ts'
import { ref, toRef, watch } from 'vue'
import { downloadJson, pickMapFile } from '@/shared/lib/files/fileDialogs.ts'
import { useEditor } from '@/features/map-editor/model/editor.ts'
import { makeAroundData } from '@/features/map-editor/model/around.ts'
import { makeAesData, type AesVehicle } from '@/features/map-editor/model/aes.ts'
import { auditPortReferences } from '@/features/map-editor/model/portAudit.ts'
import { renumberMap } from '@/features/map-editor/model/operations.ts'
/** 파일 선택기와 데스크톱 브리지의 지도 본문 및 부속 파일 검증 */
const isMapFile = (
  file: unknown,
): file is NonNullable<Awaited<ReturnType<DesktopBridge['openMap']>>> => {
  if (
    !file ||
    typeof file !== 'object' ||
    !('name' in file) ||
    typeof file.name !== 'string' ||
    !('content' in file) ||
    typeof file.content !== 'string'
  )
    return false

  if ('areaFiles' in file && file.areaFiles !== undefined) {
    const areas = file.areaFiles
    if (
      !areas ||
      typeof areas !== 'object' ||
      Array.isArray(areas) ||
      !Object.values(areas).every((text) => typeof text === 'string')
    )
      return false
  }

  return ['theme', 'portGroups', 'token'].every((key) => {
    const part: unknown = Reflect.get(file, key)
    return part === undefined || typeof part === 'string'
  })
}

export interface NativeSaveOptions {
  operation?: MapOperation
  parts?: MapSaveParts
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
 * @param captureRelated 파일을 선택하는 동안 연결된 편집 문서가 유지되었는지 확인하는 검사 생성
 * @returns 작업 진행 상태와 환경별 지도 파일 명령 묶음
 */
export const useMapFiles = (
  beforeReplace: (opening?: boolean) => boolean | Promise<boolean> = () => true,
  onProjectChanged: () => void = () => {},
  captureRelated: () => () => boolean = () => () => true,
) => {
  const editor = useEditor()
  const busy = toRef(editor, 'fileBusy')
  // 시작 시점과 리본 명령이 공유하는 프로젝트 선택 창
  const projectOpen = ref(false)

  /**
   * 저장하지 않은 변경의 폐기 여부를 사용자에게 확인하는 문서 교체 사전 확인
   * @returns 현재 문서의 교체를 진행할 수 있는지 여부
   */
  const discardAllowed = async (opening = false, reset = false) => {
    const current = editor.captureMapContext()
    if (
      (editor.dirty || reset) &&
      !(await confirmAction({
        title: reset ? '지도 초기화' : '지도 변경',
        message: reset
          ? '현재 지도 데이터를 지우고 새 지도를 만드시겠습니까?'
          : '저장하지 않은 지도 변경사항이 있습니다.',
        detail: reset
          ? '노드와 경로, 포트 및 편집 이력이 초기화됩니다.'
          : '다른 지도를 열면 현재 변경사항이 사라집니다.',
        action: reset ? '초기화' : '저장하지 않고 열기',
        danger: true,
      }))
    )
      return false
    return current() && (await beforeReplace(opening)) && current() && !busy.value
  }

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
    editor.message = userMessage(
      error,
      '파일을 열 수 없습니다. 파일 형식과 접근 권한을 확인해 주세요.',
    )
    showError('지도 열기 실패', error, editor.message)
  }
  /**
   * 진행 중인 파일 작업과 변경 폐기 여부를 확인한 뒤 새 지도를 만드는 생성 처리
   *
   * @param sample 빈 문서 대신 내장 샘플 지도의 사용 여부
   */
  const create = async (sample = false) => {
    if (busy.value || !(await discardAllowed(false, !!window.desktop && !sample))) return
    const token = editor.projectToken
    const selection = editor.activeProject
    editor.newMap(sample)
    editor.projectToken = token
    editor.projectSelection = selection
  }
  /**
   * 현재 실행 환경의 파일 선택기를 사용하여 문서를 검증하고 여는 비동기 파일 작업
   */
  const open = async () => {
    const sameScene = captureRelated()
    const valid = editor.captureMapContext()
    if (busy.value) return
    if (
      window.desktop &&
      !editor.dirty &&
      !(await confirmAction({
        title: '지도 열기',
        message: '다른 지도 파일을 선택하시겠습니까?',
        action: '파일 선택',
      }))
    )
      return
    if (!valid() || !(await discardAllowed(true))) return
    const isCurrent = editor.captureMapContext()
    busy.value = true
    try {
      const file = window.desktop ? await window.desktop.openMap() : await pickMapFile()
      if (file && !sameScene()) {
        notify('3D 편집 상태가 바뀌어 지도를 열지 않았습니다. 다시 시도해 주세요.', true)
        return
      }
      if (file && isCurrent()) {
        if (!isMapFile(file)) throw new Error('지도 본문 또는 부속 파일 형식이 올바르지 않습니다.')
        const previousToken = editor.projectToken
        editor.load(file.content, file.name, file.theme, file.portGroups, file.areaFiles)
        setOpenedProject(previousToken, file.token)
      }
    } catch (error) {
      if (isCurrent()) report(error)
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
    const isCurrent = editor.captureMapContext()
    busy.value = true
    try {
      const native =
        forceNative || !!editor.legacySource || editor.sourceName.toLowerCase().endsWith('.jmapx')
      const nonSequential =
        native &&
        [...snapshot.nodes].sort((a, b) => a.id - b.id).some((node, index) => node.id !== index + 1)
      const output = nonSequential && !editor.legacySource ? renumberMap(snapshot).map : snapshot
      if (native && !forceNative) {
        if (output.nodes.some((node) => node.realId === -1))
          throw new Error('Real ID가 없는 노드가 있습니다. Real ID 설정 후 저장하세요.')
        if (nonSequential && editor.legacySource)
          throw new Error('비어 있는 노드 번호가 있습니다. ID 재정렬 후 저장하세요.')
        const issue = auditPortReferences(output).issues[0]
        if (issue)
          throw new Error(
            '포트 ' + issue.portId + '의 ' + issue.field + ' 참조를 확인하세요. ' + issue.reference,
          )
      }
      const serialized = native ? serializeLegacy(output, editor.legacySource) : undefined
      const content = serialized?.content ?? JSON.stringify(snapshot, null, 2)
      const auxiliary: Record<string, string> = {}
      if (native && !forceNative) {
        if (options?.includeAreas !== false)
          Object.assign(auxiliary, serializeAreas(snapshot.areas ?? emptyAreas()))
        const grid = serialized?.content.split('\n', 2)[1]?.split('\t')[5] === '1'
        if (!grid && options?.includeAround)
          auxiliary.path_around = makeAroundData(output, options.aroundRadius).content
        if (!grid && options?.includeAes)
          auxiliary.aes = makeAesData(output, options.vehicle, editor.legacySource).content
      }
      if (window.desktop?.apiVersion === 2) {
        const result = await window.desktop.saveMap(content, editor.sourceName, {
          token: token ?? editor.projectToken,
          groups: forceNative ? undefined : serialized?.groups,
          mapOnly: forceNative,
          operation: options?.operation,
          parts: options?.parts,
          sourceToken: editor.projectToken,
          auxiliary,
          saveAs: saveAs && !token,
          backup: native && !forceNative,
        })
        if (result) {
          if (!isCurrent()) {
            notify('저장 중 지도가 변경되어 현재 문서의 저장 상태를 유지합니다.', true)
            return false
          }

          editor.projectToken = result.token
          if (
            native &&
            ((snapshot.areas && (forceNative || options?.includeAreas === false)) ||
              ((forceNative || options?.parts?.portGroups === false) && serialized?.groups))
          ) {
            editor.sourceName = result.name
            editor.message = `${result.name} 지도 저장 완료 · 부가 데이터는 저장 항목에서 제외`
          } else editor.markSaved(snapshot, result.name)
          if (result.warning)
            editor.message = userMessage(result.warning, '일부 파일의 저장 결과를 확인해 주세요.')
          notify(editor.message, !!result.warning || editor.dirty)
          return true
        }
      } else {
        downloadJson(
          content,
          native ? editor.sourceName.replace(/\.(?:tsmgs\.)?json$/i, '.jmapx') : editor.sourceName,
        )
        if (!forceNative && serialized?.groups)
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
        notify(editor.message)
      }
    } catch (error) {
      if (isCurrent()) {
        editor.message = userMessage(
          error,
          '지도를 저장할 수 없습니다. 저장 위치와 파일 권한을 확인해 주세요.',
        )
        notify(editor.message, true)
      }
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
    const sameScene = captureRelated()
    if (busy.value || !window.desktop || !(await discardAllowed(true))) return false
    const isCurrent = editor.captureMapContext()
    busy.value = true
    try {
      const project =
        selection === 'recent'
          ? await window.desktop.restoreMapProject?.()
          : await window.desktop.openMapFolder(selection)
      if (!project || !isCurrent()) return false
      if (!sameScene())
        throw new Error('3D 편집 상태가 바뀌어 프로젝트를 열지 않았습니다. 다시 시도해 주세요.')
      applyProject(project)
      if (selection && selection !== 'recent')
        editor.projectSelection = { ...selection, token: project.token }
      return true
    } catch (error) {
      if (!isCurrent()) return false
      throw error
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
    const isCurrent = editor.captureMapContext()
    try {
      if (await chooseProject('recent')) return
    } catch (error) {
      report(error)
    }
    if (isCurrent()) await openFolder()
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
      notify(userMessage(error, '프로젝트 폴더를 열 수 없습니다.'), true)
    }
  }
  return {
    busy,
    create,
    open,
    openFolder,
    restoreProject,
    showFolder,
    save,
    projectOpen,
    chooseProject,
  }
}
