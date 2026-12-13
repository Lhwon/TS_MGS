/**
 * 파일명: document.ts
 * 설명: 지도 교체와 생성 초안 및 이력 복원 처리
 * 작성자: 이희원
 * 작성일자: 2026-12-12
 */

import {
  demoDocument,
  emptyDocument,
  parseDocument,
  type MapDocument,
} from '@/entities/map/model/map.ts'
import { previewLegacy } from '@/entities/map/model/legacy.ts'
import { parseAreaFiles } from '@/entities/map/model/areas.ts'
import {
  createSnapshot,
  type useMapProject,
  type MapSnapshot,
} from '@/features/map-editor/model/project.ts'

/**
 * 문서 전환과 이력 복원 시 선택 및 도구 상태 수명 관리
 * @param project 현재 세션과 이력
 * @param reset 문서 경계에서만 필요한 화면 초기화
 * @param reconcile 같은 문서 안에서 이동한 선택 범위 검증
 * @returns 지도 열기와 생성 및 이력 이동 명령
 */
export const useMapDocuments = (
  project: ReturnType<typeof useMapProject>,
  reset: () => void,
  reconcile: (references?: MapSnapshot['references']) => void,
) => {
  const { history, state } = project
  const { mapRevision, requireEditable, canUndo, canRedo, message } = state

  /** 파일 열기와 새 지도 생성 시 이전 문서 이력을 격리하고 작업 상태 초기화 */
  const replace = (snapshot: MapSnapshot) => {
    history.reset(snapshot)
    reset()
    mapRevision.value++
  }

  /**
   * 생성한 지도 전체를 하나의 실행 취소 대상으로 적용하는 에이전트 문서 반영
   * @param input 검증할 생성 지도
   */
  const importGeneratedMap = (input: MapDocument) => {
    requireEditable()
    const next = parseDocument(JSON.stringify(input))
    history.commit(({ session }) => createSnapshot(next, next.name + '.jmapx', '', null, session))
    reset()
    mapRevision.value++
    message.value = '생성 지도 반영 완료 · 저장 필요'
  }
  /**
   * 기존 지도 여부에 따라 원본 파서 또는 전용 파서를 선택하는 지도 불러오기
   * 인접 테마와 원본 제어 레코드를 유지하는 호환 상태 구성
   *
   * @param content 파일에서 읽은 원본 문자열
   * @param name 파일 또는 모델을 구분하는 표시 이름
   * @param themeContent 지도와 함께 읽은 원본 테마 설정 문자열
   * @param groupContent 지도와 함께 읽은 포트 그룹 레코드
   */
  const load = (
    content: string,
    name: string,
    themeContent = '',
    groupContent = '',
    areaFiles: Record<string, string> = {},
  ) => {
    const legacy = name.toLowerCase().endsWith('.jmapx')
    const map = legacy ? previewLegacy(content, name, groupContent) : parseDocument(content)
    if (Object.keys(areaFiles).length) map.areas = parseAreaFiles(areaFiles)
    const source = legacy ? { content, groups: groupContent, baseline: map } : null
    replace(createSnapshot(map, name, themeContent, source))
    message.value = legacy
      ? `MGS Ver.${map.legacy?.version}: 원본 노드 ${map.legacy?.nodeRecords.toLocaleString()}개 레코드 → 고유 노드 ${map.nodes.length.toLocaleString()}개 · 연결 ${map.edges.length.toLocaleString()}개 · 포트 ${map.ports.length.toLocaleString()}개. 편집 가능한 원본 형식으로 열었습니다.`
      : `${name} 파일을 열었습니다.`
  }
  /**
   * 사용자 요청에 따라 빈 지도 또는 내장 샘플 지도를 준비하는 새 문서 생성
   *
   * @param sample 빈 문서 대신 내장 샘플 지도의 사용 여부
   */
  const newMap = (sample = false) => {
    replace(
      createSnapshot(
        sample ? demoDocument() : emptyDocument(),
        sample ? 'Demo.tsmgs.json' : 'Untitled.jmapx',
      ),
    )
    message.value = sample
      ? '샘플 지도를 열었습니다.'
      : '빈 지도 생성. 노드 추가 도구로 시작하세요.'
  }

  /** 다른 초안으로 이동한 경우 이전 선택과 팝업을 지우고 문서 전환 번호 갱신 */
  const navigate = (direction: 'undo' | 'redo') => {
    const before = history.current.value
    if (!history[direction]()) return
    const current = history.current.value
    const switched = before.session !== current.session
    if (switched) reset()
    else {
      // 실행 취소는 직전에 적용한 번호표를 역으로 사용하고 다시 실행은 원래 순서로 적용
      const references =
        direction === 'undo'
          ? before.references?.map(({ before, after }) => ({ before: after, after: before }))
          : current.references
      reconcile(references)
    }
    if (switched || before.document.drawing?.id !== current.document.drawing?.id)
      mapRevision.value++
  }
  /** 편집 가능 상태에서 이전 문서 복원 */
  const undo = () => {
    if (canUndo.value) navigate('undo')
  }
  /** 편집 가능 상태에서 다음 문서 복원 */
  const redo = () => {
    if (canRedo.value) navigate('redo')
  }

  return { newMap, load, importGeneratedMap, undo, redo }
}
