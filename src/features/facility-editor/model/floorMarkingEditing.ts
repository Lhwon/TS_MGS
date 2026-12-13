/**
 * 파일명: floorMarkingEditing.ts
 * 설명: 바닥 표식 편집 규칙
 * 작성자: hwlee
 * 작성일자: 2026-12-02
 */
import { floorMarkingLabels, type FacilityDocument, type FloorMarkingDraft } from '@bem/map3d'
import type { useFacilityEditor } from '@/features/facility-editor/model/studio.ts'

type Editor = ReturnType<typeof useFacilityEditor>

/** 지정한 색과 경로를 사용자 표식으로 한 번에 저장하거나 변경 */
export const saveFloorMarking = (
  editor: Editor,
  reference: FacilityDocument['mapRef'],
  draft: FloorMarkingDraft,
  existingId?: string,
) => {
  const markings = editor.document.floorMarkings ?? []
  const existing = markings.find(({ id }) => id === existingId)
  const marking = {
    ...draft,
    id: existing?.id ?? crypto.randomUUID(),
    name: existing?.name ?? floorMarkingLabels[draft.shape] + ' ' + (markings.length + 1),
  }
  editor.setFloorMarkings(
    existing
      ? markings.map((item) => (item.id === existing.id ? marking : item))
      : [...markings, marking],
    reference,
  )
  return marking.id
}

/** 선택 표식 삭제를 하나의 편집 이력에 기록 */
export const deleteFloorMarking = (editor: Editor, id: string) => {
  const markings = editor.document.floorMarkings ?? []
  editor.setFloorMarkings(markings.filter((marking) => marking.id !== id))
}
