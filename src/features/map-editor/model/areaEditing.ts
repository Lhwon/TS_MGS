/**
 * 파일명: areaEditing.ts
 * 설명: 지도 영역의 공통 입력 정의와 참조 무결성 및 이력 반영
 * 작성자: 이희원
 * 작성일자: 2026-12-13
 */
import { validateAreas, type AreaData } from '@/entities/map/model/areas.ts'
import type { useEditor } from './editor.ts'

// 화면과 명령에서 공유하는 영역별 허용 속성
export const areaFields: Record<keyof AreaData, Record<string, string>> = {
  bays: { name: 'Bay 이름', zone: 'Zone 이름' },
  groups: {
    name: '그룹 이름',
    zone: 'Zone 이름',
    loadLimit: 'Load 차량 제한 수',
    unloadLimit: 'Unload 차량 제한 수',
    agvType: 'AGV Type 영부터 아홉',
    bays: 'Bay 번호 목록 쉼표 구분',
  },
  zones: { name: 'Zone 이름', groups: 'Bay Group 번호 목록 쉼표 구분' },
  offsets: {
    name: 'Offset 이름',
    realId: '기준 Real ID',
    offset: 'Offset 거리 mm',
    groups: 'Bay Group 번호 목록 쉼표 구분',
  },
  limits: { name: '제한 이름', loadLimit: 'Load 차량 제한 수', unloadLimit: 'Unload 차량 제한 수' },
}

/**
 * 영역 이름 변경 시 기존 소속 참조 동시 갱신
 * @param data 적용 전 편집 사본
 * @param category 편집 분류
 * @param row 원본 행
 * @param patch 허용된 속성
 */
export const patchAreaRow = (
  data: AreaData,
  category: keyof AreaData,
  row: Record<string, unknown>,
  patch: Record<string, unknown>,
) => {
  const oldName = String(row.name)
  Object.assign(row, patch)
  if (category === 'zones' && oldName !== row.name) {
    for (const bay of data.bays) if (bay.zone === oldName) bay.zone = String(row.name)
    for (const group of data.groups) if (group.zone === oldName) group.zone = String(row.name)
  }
}

/**
 * 영역 목록 검증 및 원본 참조와 동일한 실행 이력으로 반영
 * @param editor 활성 편집기
 * @param data 변경할 전체 영역 사본
 * @param bayReferences 현재 행별 원래 Bay 번호
 * @param limitReferences 현재 행별 원래 제한 번호
 * @returns 검증된 목록과 실제 반영 여부
 */
export const commitAreas = (
  editor: ReturnType<typeof useEditor>,
  data: AreaData,
  bayReferences = data.bays.map((_, i) => i + 1),
  limitReferences = data.limits.map((_, i) => i + 1),
) => {
  const checked = validateAreas(data, true)
  const previousBayCount = editor.document.areas?.bays.length ?? 0
  const previousLimitCount = editor.document.areas?.limits.length ?? 0
  const bayRefs = new Map(
    bayReferences.map((old, index) => [old, index + 1] as const).filter(([old]) => old > 0),
  )
  const limitRefs = new Map(
    limitReferences.map((old, index) => [old, index + 1] as const).filter(([old]) => old > 0),
  )
  const changed = editor.commit((map) => {
    map.areas = checked
    for (const edge of map.edges)
      if (edge.bays)
        edge.bays = edge.bays.flatMap((id) =>
          bayRefs.has(id) ? [bayRefs.get(id)!] : id > previousBayCount ? [id] : [],
        )
    for (const port of map.ports) {
      if (port.bays)
        port.bays = port.bays.flatMap((id) =>
          bayRefs.has(id) ? [bayRefs.get(id)!] : id > previousBayCount ? [id] : [],
        )
      if (port.settings?.limit_ports_idx !== undefined)
        port.settings.limit_ports_idx =
          limitRefs.get(Number(port.settings.limit_ports_idx)) ??
          (Number(port.settings.limit_ports_idx) > previousLimitCount ||
          Number(port.settings.limit_ports_idx) < 1
            ? port.settings.limit_ports_idx
            : 0)
    }
  })

  return { changed, checked }
}
