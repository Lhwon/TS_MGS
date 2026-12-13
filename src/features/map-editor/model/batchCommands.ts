/**
 * 파일명: batchCommands.ts
 * 설명: 복합 지도 편집 계산과 검증 결과 처리
 * 작성자: 이희원
 * 작성일자: 2026-12-12
 */

import { editMapObjects } from '@/entities/map/model/editing.ts'
import { editSelectedNodes } from '@/entities/map/model/selection.ts'

import {
  inspectPortApproach,
  setPortApproachReverse,
} from '@/features/map-editor/model/portApproach.ts'
import { subdividePaths } from '@/features/map-editor/model/operations.ts'
import type { useMapProject } from '@/features/map-editor/model/project.ts'
import type { useMapTransaction } from '@/features/map-editor/model/transaction.ts'

/**
 * 여러 참조를 한 번에 계산하는 편집의 결과와 확정 시점 관리
 * @param project 편집 가능한 지도와 실행 조건
 * @param transaction 검증과 이력 기록을 공유할 변경 명령
 * @returns 일괄 편집 및 경로 처리 명령
 */
export const useBatchCommands = (
  project: Pick<ReturnType<typeof useMapProject>['state'], 'document' | 'requireEditable'>,
  transaction: ReturnType<typeof useMapTransaction>,
) => {
  const { document, requireEditable } = project
  const { applyComputedMap, getLegacyMaxNodeUid, applyDocumentChange } = transaction
  /**
   * 구조화된 지도 객체 명령 전체의 검증과 단일 이력 반영
   * @param operations 순서대로 실행할 객체 편집 요청
   * @param maximum 작업별 허용 명령 수
   * @returns 성공한 명령의 대상과 식별자 목록
   */
  const applyMapEdits = (operations: unknown, maximum?: number) => {
    requireEditable()
    const { map, results } = editMapObjects(
      document.value,
      operations,
      maximum,
      getLegacyMaxNodeUid() || 0,
    )
    applyComputedMap(map)
    return results
  }

  /**
   * 선택 노드의 연결 구조를 보존하는 일괄 복제 및 연쇄 삭제와 이력 반영
   * @param ids 사용자가 지정한 노드 식별자
   * @param operation 복제 또는 삭제와 배치 위치 입력
   * @returns 수행된 객체 명령과 변경 전 선택 및 적용 이동량
   */
  const applyNodeSelectionEdit = (ids: number[], operation: Record<string, unknown>) => {
    requireEditable()
    const { map, ...result } = editSelectedNodes(
      document.value,
      ids,
      operation,
      getLegacyMaxNodeUid() || 0,
    )
    applyComputedMap(map)
    return result
  }

  /**
   * 지정한 물리 간격으로 직선을 분할하고 결과를 한 편집 단위로 반영
   * @param spacing 밀리미터 단위의 노드 간격
   * @param ids 구간을 제한할 노드 식별자 또는 전체 범위를 나타내는 생략값
   * @returns 분할된 지도와 추가 노드 및 경로 통계
   */
  const applyPathSpacing = (spacing: number, ids?: number[]) => {
    requireEditable()
    const result = subdividePaths(document.value, spacing, ids)
    applyComputedMap(result.map)
    return result
  }

  /**
   * 포트에 도달하는 해당 방향의 후진 제어만 변경하고 실제 반영 결과 확인
   * @param portId 진입 기준 포트 식별자
   * @param edgeId 변경할 진입 경로 식별자
   * @param reverse 후진 적용 여부
   * @returns 변경 여부와 변경 전후의 진입 경로 정보
   */
  const applyPortApproachReverse = (portId: string, edgeId: string, reverse: boolean) => {
    requireEditable()
    const before = inspectPortApproach(document.value, portId).approaches.find(
      (row) => row.edgeId === edgeId,
    )
    if (!before) throw new Error('선택한 경로는 이 포트로 진입할 수 없습니다.')
    if (before.reverse === reverse) return { changed: false, before, after: before }
    let after = before
    const changed = applyDocumentChange(
      (map) => {
        setPortApproachReverse(map, portId, edgeId, reverse)
      },
      false,
      (map) => {
        const result = inspectPortApproach(map, portId).approaches.find(
          (row) => row.edgeId === edgeId,
        )
        if (result?.reverse !== reverse)
          throw new Error('포트 진입 변경 결과를 확인할 수 없습니다.')
        after = result
      },
    )
    return { changed, before, after }
  }
  return { applyMapEdits, applyNodeSelectionEdit, applyPathSpacing, applyPortApproachReverse }
}
