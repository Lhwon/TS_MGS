/**
 * 파일명: useFacilityFiles.ts
 * 설명: 설비 프로젝트 입출력 및 세션 연결
 * 작성자: hwlee
 * 작성일자: 2026-12-02
 */
import { confirmAction, notify, userMessage, withProgress } from '@/shared/lib/feedback.ts'
import type { Ref } from 'vue'
import {
  normalizeCargoDocument,
  parseEquipmentLibrary,
  parseFacilitySceneFile,
  resolveFacilityInstance,
  validateFacilityDraft,
  type FacilityDocument,
  type FacilityPort,
} from '@bem/map3d'
import {
  chooseBrowserSceneTarget,
  sceneFileVersion,
  openBrowserSceneFolder,
  saveBrowserSceneProject,
} from '@/features/facility-editor/api/browserSceneProject.ts'
import { registerBrowserSceneResources } from '@/entities/facility/api/sceneResources.ts'
import { fillLegacyStainlessPipe } from '@/entities/facility/interiorModels.ts'
import { pickMapFile } from '@/shared/lib/files/fileDialogs.ts'

/** 파일 처리의 완료와 취소 및 다운로드 요청을 구분하는 공통 결과 정의 */
interface SceneFileResult {
  status: 'completed' | 'cancelled' | 'download_requested' | 'error'
  message?: string
}

interface FacilityFilesState {
  document: Ref<FacilityDocument>
  saved: Ref<FacilityDocument>
  filename: Ref<string>
  message: Ref<string>
  busy: Ref<boolean>
  dirty: Readonly<Ref<boolean>>
  selectedAssetId: Ref<string | null>
  loadDocument: (document: FacilityDocument, name: string) => void
  commit: (update: (document: FacilityDocument) => void) => void
}

/** 내장 형식의 구형 운반 모델을 읽기 계약과 같은 표준 모델로 정합 */
const validateFileSnapshot = (document: FacilityDocument) =>
  validateFacilityDraft(document.version === 1 ? normalizeCargoDocument(document) : document)

/** 편집 저장소의 단일 문서 상태로 설계 파일 열기와 저장 및 추출 연결 */
export const useFacilityFiles = ({
  document,
  saved,
  filename,
  message,
  busy,
  dirty,
  selectedAssetId,
  loadDocument,
  commit,
}: FacilityFilesState) => {
  /**
   * 저장하지 않은 설계의 교체 여부를 확인하고 단일 설계 프로젝트를 여는 비동기 파일 작업
   * @returns 파일 로딩 완료 또는 사용자 취소와 오류 결과
   */
  const open = async (folder = false): Promise<SceneFileResult> => {
    const source = document.value
    if (
      busy.value ||
      (dirty.value &&
        !(await confirmAction({
          title: '3D 설계 열기',
          message: '다른 설계를 열면 저장하지 않은 3D 변경사항이 사라집니다.',
          action: '저장하지 않고 열기',
          danger: true,
        }))) ||
      source !== document.value ||
      busy.value
    )
      return { status: 'cancelled' }
    busy.value = true
    try {
      const project = folder ? await openBrowserSceneFolder() : undefined
      const file = folder
        ? project?.file
        : window.desktop
          ? await window.desktop.openScene()
          : await pickMapFile()
      if (file && document.value === source) {
        const parsed = parseFacilitySceneFile(file)
        if (project) registerBrowserSceneResources(parsed, project.reader)
        else if (!window.desktop && parsed.version === 2) {
          const header = JSON.parse(file.content.replace(/^\uFEFF/, ''))
          if (
            header.editorCatalog ||
            parsed.assets.some(({ glb }) => glb?.uri) ||
            parsed.floors?.some(({ texture }) => texture)
          )
            throw new Error('모델과 이미지가 포함된 설계는 File → 3D 폴더 열기를 사용하세요.')
        }
        loadDocument(parsed, file.name)
        return { status: 'completed', message: file.name }
      }
      return { status: 'cancelled' }
    } catch (error) {
      message.value = userMessage(
        error,
        '설계 파일을 처리할 수 없습니다. 파일 형식과 접근 권한을 확인해 주세요.',
      )
      notify(message.value, true)
      return { status: 'error', message: message.value }
    } finally {
      busy.value = false
    }
  }

  /** 경로 선택 후 실제 파일이 있는 경우에만 교체 승인 및 저장 대상 재검증 */
  const prepareWrite = async (token: string | undefined, deployment: boolean) => {
    const source = document.value
    const desktop = window.desktop
    const approval = await desktop?.prepareSceneWrite?.(token, deployment)
    if (approval === null) return
    const target = desktop ? undefined : await chooseBrowserSceneTarget()
    if (target === null) return
    const version = target ? await sceneFileVersion(target, deployment) : undefined
    if (approval?.exists || version !== undefined) {
      if (
        !(await confirmAction({
          title: '파일 덮어쓰기',
          message: deployment
            ? '기존 3D 운영 파일을 덮어쓰시겠습니까?'
            : '기존 3D 설계 파일을 덮어쓰시겠습니까?',
          detail: '선택한 프로젝트의 파일이 현재 편집 내용으로 교체됩니다.',
          action: '덮어쓰기',
          danger: true,
        }))
      )
        return
      if (target && version !== (await sceneFileVersion(target, deployment)))
        throw Error('대상 파일이 변경되었습니다. 파일을 확인한 후 다시 저장해 주세요.')
    }
    if (document.value !== source)
      throw Error('편집 내용이 변경되었습니다. 확인 후 다시 저장해 주세요.')
    return { target, approval: approval?.id }
  }

  /**
   * 공유 계약을 재검증한 설계 스냅샷을 저장하고 저장 기준을 갱신하는 프로젝트 저장
   * @returns 실제 저장 완료 또는 다운로드 요청과 취소 및 오류 결과
   */
  const save = async (projectToken?: string): Promise<SceneFileResult> => {
    if (busy.value) return { status: 'cancelled' }
    busy.value = true
    const snapshot = document.value
    try {
      const prepared = await prepareWrite(projectToken, false)
      if (!prepared) return { status: 'cancelled' }
      const { target, approval } = prepared
      const checked = validateFileSnapshot(snapshot)
      if (window.desktop) {
        const desktop = window.desktop
        const result = await withProgress('3D 설계를 저장하고 있습니다.', () =>
          desktop.saveScene(
            JSON.stringify(checked, null, 2),
            filename.value,
            projectToken,
            approval,
          ),
        )
        if (result && document.value !== snapshot) {
          message.value = '저장 중 설계가 변경되었습니다. 현재 설계를 다시 저장해 주세요.'
          notify(message.value, true)
          return { status: 'error', message: message.value }
        }
        if (result) {
          const persisted = typeof result === 'string' ? checked : parseFacilitySceneFile(result)
          const name = typeof result === 'string' ? result : result.name
          saved.value = persisted
          if (document.value === snapshot) document.value = persisted
          filename.value = name
          message.value = name + ' 설계를 저장했습니다.'
          notify(message.value)
          return { status: 'completed', message: message.value }
        }
      } else if (target) {
        const project = await saveBrowserSceneProject(target, checked)
        if (project) {
          if (document.value !== snapshot) return { status: 'cancelled' }
          const persisted = parseFacilitySceneFile(project.file)
          registerBrowserSceneResources(persisted, project.reader)
          saved.value = persisted
          if (document.value === snapshot) document.value = persisted
          filename.value = project.file.name
          message.value = project.file.name + ' 설계를 저장했습니다.'
          notify(message.value)
          return { status: 'completed', message: message.value }
        }
        message.value = '3D-project.zip을 다운로드합니다. 프로젝트 MAP 폴더에서 압축을 푸세요.'
        return { status: 'download_requested', message: message.value }
      }
      return { status: 'cancelled' }
    } catch (error) {
      message.value = userMessage(
        error,
        '설계 파일을 처리할 수 없습니다. 파일 형식과 접근 권한을 확인해 주세요.',
      )
      notify(message.value, true)
      return { status: 'error', message: message.value }
    } finally {
      busy.value = false
    }
  }

  /**
   * 현재 실행 환경에 맞는 모델 리소스와 포트 연결 배치의 운영용 추출
   * 현재 포트 좌표로 절대 위치 캐시를 갱신하고 기존 연결 메타데이터를 상대 오프셋으로 전환하는 배치 정규화
   *
   * @param ports 현재 기준 맵의 포트 식별자와 위치 목록
   * @returns 실제 추출 완료 또는 다운로드 요청과 취소 및 오류 결과
   */
  const exportRuntime = async (
    ports: FacilityPort[],
    projectToken?: string,
  ): Promise<SceneFileResult> => {
    if (busy.value) return { status: 'cancelled' }
    busy.value = true
    try {
      const prepared = await prepareWrite(projectToken, true)
      if (!prepared) return { status: 'cancelled' }
      const { target, approval } = prepared
      const snapshot = structuredClone(document.value)
      snapshot.instances = snapshot.instances.map((instance) => {
        // 기존 포트 메타데이터를 현재 절대 위치와 포트 좌표의 차이로 변환하는 실제 포트 연결
        if (instance.portId && !instance.portOffset) {
          const port = ports.find((p) => p.id === instance.portId)
          if (!port) return instance
          instance.portOffset = {
            x: instance.position.x - port.x,
            y: instance.position.y - port.y,
            z: instance.position.z,
          }
        }
        return resolveFacilityInstance(instance, ports)
      })
      if (window.desktop) {
        const folder = await window.desktop.exportScene(
          JSON.stringify(validateFileSnapshot(snapshot)),
          projectToken,
          approval,
        )
        if (folder) {
          message.value = '3D 운영 파일을 내보냈습니다.'
          notify(message.value)
          return { status: 'completed', message: message.value }
        }
      } else if (target) {
        const project = await saveBrowserSceneProject(target, validateFileSnapshot(snapshot), true)
        if (project) {
          message.value = '3D 운영 파일을 내보냈습니다. ' + project.file.name
          return { status: 'completed', message: message.value }
        }
        message.value = '3D-export.zip을 다운로드합니다. 프로젝트 MAP 폴더에서 압축을 푸세요.'
        return { status: 'download_requested', message: message.value }
      }
      return { status: 'cancelled' }
    } catch (error) {
      message.value = userMessage(
        error,
        '설계 파일을 처리할 수 없습니다. 파일 형식과 접근 권한을 확인해 주세요.',
      )
      notify(message.value, true)
      return { status: 'error', message: message.value }
    } finally {
      busy.value = false
    }
  }

  /**
   * 별도 설비 파일을 검증하고 식별자가 충돌하지 않는 모델을 라이브러리에 병합하는 모델 가져오기
   *
   * @param mapRef 기준 지도 파일명과 노드 좌표 식별값
   */
  const importModels = async (mapRef: FacilityDocument['mapRef']) => {
    if (busy.value) return
    busy.value = true
    try {
      const file = window.desktop ? await window.desktop.openScene() : await pickMapFile()
      if (!file) return
      const format = JSON.parse(file.content.replace(/^\uFEFF/, '')).format
      const library =
        format === 'bem-equipment-library'
          ? parseEquipmentLibrary(file.content)
          : parseFacilitySceneFile(file)
      commit((doc) => {
        if (!doc.mapRef.geometryKey) doc.mapRef = mapRef
        for (const asset of library.assets.map(fillLegacyStainlessPipe)) {
          const old = doc.assets.find((a) => a.id === asset.id)
          if (old && JSON.stringify(old) !== JSON.stringify(asset))
            throw new Error(`같은 ID의 다른 모델이 있습니다: ${asset.name}`)
          if (!old) doc.assets.push(asset)
        }
      })
      selectedAssetId.value = library.assets[0]?.id ?? null
      message.value = '설비 모델을 불러왔습니다.'
      notify(message.value)
    } catch (error) {
      message.value = userMessage(
        error,
        '설계 파일을 처리할 수 없습니다. 파일 형식과 접근 권한을 확인해 주세요.',
      )
      notify(message.value, true)
    } finally {
      busy.value = false
    }
  }

  return { open, openFolder: () => open(true), save, exportRuntime, importModels }
}
