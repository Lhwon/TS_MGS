/**
 * 파일명: transaction.ts
 * 설명: 편집 후보 검증과 원본 참조 보존 및 이력 반영
 * 작성자: 이희원
 * 작성일자: 2026-12-12
 */

import { parseDocument, type MapDocument } from '@/entities/map/model/map.ts'
import { serializeLegacySnapshot } from '@/entities/map/model/nativeSnapshot.ts'
import { remapLegacySource } from '@/entities/map/model/remapLegacy.ts'
import { renumberMap, type BlankRange } from '@/features/map-editor/model/operations.ts'
import type { useMapProject } from '@/features/map-editor/model/project.ts'
import type { useMapSelection } from '@/features/map-editor/model/editorSelection.ts'

/**
 * 지도 복제와 도메인 검증 및 원본 번호 보존을 하나의 편집 단위로 구성
 * @param project 현재 문서와 편집 가능 조건
 * @param drawingOptions 원본 경로 계산에 사용하는 옵션
 * @param reconcileSelection 검증된 번호 변경을 선택에 반영할 함수
 * @returns 공통 편집 진입점 및 레거시 채번 기준
 */
export const useMapTransaction = (
  project: ReturnType<typeof useMapProject>,
  drawingOptions: { autoReverseOrthogonal: boolean; checkOverlap: boolean },
  reconcileSelection: ReturnType<typeof useMapSelection>['reconcileSelection'],
) => {
  const { history, state } = project
  const { document, legacySource, sourceName, requireEditable } = state
  /** 원본 JMAPX 헤더에 기록된 마지막 노드 UID 조회 */
  const getLegacyMaxNodeUid = () =>
    Number(
      legacySource.value?.content
        .replace(/^\uFEFF/, '')
        .split(/\r?\n/)[1]
        ?.split('\t')[6] ?? 0,
    )

  /**
   * 레거시 파일에서 새 노드의 UID와 새 포트의 대기 노드 참조 보정
   *
   * @param editedDocument 편집 콜백이 변경한 검증 전 사본
   */
  const assignLegacyNodeUids = (editedDocument: MapDocument) => {
    if (!legacySource.value) return
    const lastLegacyUid = getLegacyMaxNodeUid() || 0
    const existingNodeIds = new Set(document.value.nodes.map((node) => node.id))
    const existingPortIds = new Set(document.value.ports.map((port) => port.id))
    const replacementUids = new Map<number, number>()
    let maximumUid = Math.max(
      lastLegacyUid,
      0,
      ...editedDocument.nodes.map((node) => node.uid ?? node.id),
    )
    for (const node of editedDocument.nodes) {
      const previousUid = node.uid
      const needsNewUid = previousUid === undefined || previousUid <= lastLegacyUid
      if (existingNodeIds.has(node.id) || !needsNewUid) continue
      node.uid = ++maximumUid
      if (previousUid !== undefined) replacementUids.set(previousUid, node.uid)
    }
    for (const port of editedDocument.ports) {
      if (existingPortIds.has(port.id) || !port.settings) continue
      for (let index = 0; index < 10; index++) {
        const setting = `standby_node_uid${index}`
        const replacementUid = replacementUids.get(Number(port.settings[setting]))
        if (replacementUid !== undefined) port.settings[setting] = replacementUid
      }
    }
  }

  /**
   * 변경 작업을 복제 문서에 적용한 뒤 검증을 통과한 결과만 반영하는 편집 명령
   * 이전 문서를 제한된 실행 취소 이력에 보관하고 다시 실행 이력을 초기화하는 상태 갱신
   *
   * @param changeDocument 검증 전 복제 문서에 적용할 변경 함수
   * @param validateResult 명령별 최종 결과 추가 검증
   * @param normalizeIds 전용 도구에서 연속 번호로 정리할지 지정하는 옵션
   * @returns 검증된 문서의 실제 교체 여부
   * @throws 편집 거부 또는 변경 후 문서 검증 실패
   */
  const applyDocumentChange = (
    changeDocument: (map: MapDocument) => void,
    normalizeIds: boolean | BlankRange = false,
    validateResult?: (map: MapDocument) => void,
  ) => {
    requireEditable()
    const changed = history.commit(({ document: original, legacy, session }) => {
      const editedDocument = structuredClone(original)
      changeDocument(editedDocument)
      // 실제 변경이 없는 요청에서 UID 자동 채번과 기존 이력 손실 방지
      const before = JSON.stringify(original)
      // UID를 바꿀 가능성이 없는 문서는 비교에 사용한 직렬화 결과 재사용
      const candidate = JSON.stringify(editedDocument)
      if (!normalizeIds && candidate === before) return
      if (legacy) assignLegacyNodeUids(editedDocument)
      let validatedDocument = parseDocument(legacy ? JSON.stringify(editedDocument) : candidate)
      let updatedLegacySource = legacy
      let references: ReturnType<typeof renumberMap>['references'] | undefined
      const legacySnapshot =
        !session.generated &&
        validatedDocument.units === 'mm' &&
        (legacySource.value !== null || sourceName.value.endsWith('.jmapx'))
      // 기존 공백을 유지한 단순 속성 변경에서는 사용자가 지정하지 않은 번호 재정렬 방지
      const changedIds =
        legacySnapshot &&
        (original.nodes.length !== validatedDocument.nodes.length ||
          original.nodes.some((node, index) => node.id !== validatedDocument.nodes[index].id))
      if (changedIds || normalizeIds) {
        const sortedNodeIds = validatedDocument.nodes.map((node) => node.id).sort((a, b) => a - b)
        const range = typeof normalizeIds === 'object' ? normalizeIds : undefined
        if (range || sortedNodeIds.some((id, index) => id !== index + 1)) {
          const reordered = renumberMap(validatedDocument, range)
          validatedDocument = reordered.map
          references = reordered.references
          if (updatedLegacySource)
            updatedLegacySource = remapLegacySource(updatedLegacySource, reordered.references)
        }
      }
      if (legacySnapshot)
        validatedDocument = serializeLegacySnapshot(validatedDocument, updatedLegacySource, {
          autoReverseOrthogonal: drawingOptions.autoReverseOrthogonal,
        }).map
      // 기존 중복은 그대로 열 수 있도록 새로 늘어난 중복 좌표만 차단
      if (drawingOptions.checkOverlap) {
        const counts = new Map<string, number>()
        for (const node of original.nodes) {
          const key = node.x + ',' + node.y
          counts.set(key, (counts.get(key) ?? 0) + 1)
        }
        const used = new Map<string, number>()
        for (const node of validatedDocument.nodes) {
          const key = node.x + ',' + node.y
          const total = (used.get(key) ?? 0) + 1
          if (total > Math.max(1, counts.get(key) ?? 0))
            throw new Error('같은 좌표에 노드가 있습니다. 기존 노드 연결을 사용하세요.')
          used.set(key, total)
        }
      }
      validateResult?.(validatedDocument)
      if (JSON.stringify(validatedDocument) === before) return
      requireEditable()
      return { document: validatedDocument, legacy: updatedLegacySource, session, references }
    })
    if (changed) reconcileSelection(history.current.value.references)
    return changed
  }

  /** 노드 번호의 빈 구간을 연결 경로와 포트 참조 및 실행 취소 이력과 함께 정리 */
  const renumberNodeIds = (range?: BlankRange) => applyDocumentChange(() => {}, range ?? true)

  /**
   * 사전 계산한 지도 변경을 현재 문서와 동일한 검증 및 실행 취소 이력에 반영
   * @param updatedMap 기존 지도에서 계산한 변경 결과
   */
  const applyComputedMap = (updatedMap: MapDocument) =>
    applyDocumentChange((map) => Object.assign(map, updatedMap))

  return { applyDocumentChange, getLegacyMaxNodeUid, applyComputedMap, renumberNodeIds }
}
