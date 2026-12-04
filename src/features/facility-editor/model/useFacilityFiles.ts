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
    if (
      busy.value ||
      (dirty.value && !window.confirm('저장하지 않은 3D 설계를 버리고 여시겠습니까?'))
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
      if (file) {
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
      message.value = error instanceof Error ? error.message : String(error)
      return { status: 'error', message: message.value }
    } finally {
      busy.value = false
    }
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
      const target = window.desktop ? undefined : await chooseBrowserSceneTarget()
      if (target === null) return { status: 'cancelled' }
      const checked = validateFileSnapshot(snapshot)
      if (window.desktop) {
        const result = await window.desktop.saveScene(
          JSON.stringify(checked, null, 2),
          filename.value,
          projectToken,
        )
        if (result) {
          const persisted = typeof result === 'string' ? checked : parseFacilitySceneFile(result)
          const name = typeof result === 'string' ? result : result.name
          saved.value = persisted
          if (document.value === snapshot) document.value = persisted
          filename.value = name
          message.value = '현재 프로젝트에 저장했습니다. ' + name
          return { status: 'completed', message: message.value }
        }
      } else if (target) {
        const project = await saveBrowserSceneProject(target, checked)
        if (project) {
          const persisted = parseFacilitySceneFile(project.file)
          registerBrowserSceneResources(persisted, project.reader)
          saved.value = persisted
          if (document.value === snapshot) document.value = persisted
          filename.value = project.file.name
          message.value = '현재 프로젝트에 저장했습니다. 3D/' + project.file.name
          return { status: 'completed', message: message.value }
        }
        message.value = '3D-project.zip을 다운로드합니다. 프로젝트 MAP 폴더에서 압축을 푸세요.'
        return { status: 'download_requested', message: message.value }
      }
      return { status: 'cancelled' }
    } catch (error) {
      message.value = error instanceof Error ? error.message : String(error)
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
      const target = window.desktop ? undefined : await chooseBrowserSceneTarget()
      if (target === null) return { status: 'cancelled' }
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
        )
        if (folder) {
          message.value = '삼차원 운영 파일을 추출했습니다. ' + folder
          return { status: 'completed', message: message.value }
        }
      } else if (target) {
        const project = await saveBrowserSceneProject(target, validateFileSnapshot(snapshot), true)
        if (project) {
          message.value = '삼차원 운영 파일을 추출했습니다. 3D/' + project.file.name
          return { status: 'completed', message: message.value }
        }
        message.value = '3D-export.zip을 다운로드합니다. 프로젝트 MAP 폴더에서 압축을 푸세요.'
        return { status: 'download_requested', message: message.value }
      }
      return { status: 'cancelled' }
    } catch (error) {
      message.value = error instanceof Error ? error.message : String(error)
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
    } catch (error) {
      message.value = error instanceof Error ? error.message : String(error)
    } finally {
      busy.value = false
    }
  }

  return { open, openFolder: () => open(true), save, exportRuntime, importModels }
}
