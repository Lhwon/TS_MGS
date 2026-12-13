/**
 * 파일명: trafficData.ts
 * 설명: 원본 차량 제한 영역과 선점 경로의 UID 참조 및 탭 구분 레코드 처리
 * 작성자: 이희원
 * 작성일자: 2026-12-13
 */
import { nativeInteger } from './contextFiles.ts'
import type { MapDocument } from '@/entities/map/model/map.ts'
import { planningEdges } from '@/entities/map/model/legacyWriter.ts'

export type TrafficKind = 'vla' | 'pof'
export interface TrafficArea {
  // VLA의 최대 대수 또는 POF의 수동 보호 여부
  setting: number
  members: string[]
}

/** 영역별 UID와 방향을 유지하며 저장 순서 복원 */
export const readTrafficAreas = (text: string, kind: TrafficKind): TrafficArea[] => {
  if (!text) return []
  const lines = text
    .replace(/^\uFEFF/, '')
    .trimEnd()
    .split(/\r?\n/)
  const count = nativeInteger(lines.shift()?.split('\t')[0])
  if (count !== lines.length) throw Error('영역 개수와 실제 행 수가 다릅니다.')
  return lines.map((line, index) => {
    const [setting, size, ...values] = line.trimEnd().split('\t').map(nativeInteger)
    const step = kind === 'pof' ? 2 : 1
    if (
      !Number.isInteger(size) ||
      size * step !== values.length ||
      (kind === 'pof' ? ![0, 1].includes(setting) : setting < -1)
    )
      throw Error(index + 1 + '번 영역의 설정과 UID 개수를 확인하세요.')
    const members = Array.from({ length: size }, (_, i) =>
      values.slice(i * step, (i + 1) * step).join(','),
    )
    return { setting, members }
  })
}

/** 원본 계획 방향 기준의 UID와 화면 표시 번호를 연결하는 조회표 생성 */
export const trafficMembers = (map: MapDocument, kind: TrafficKind, strict = true) => {
  const nodes = new Map(map.nodes.map((node) => [node.id, node]))
  const uids = new Set<number>()
  const duplicates = new Set<number>()
  const members = new Map<string, number[]>()
  for (const node of nodes.values()) {
    if (!node.uid || node.uid < 0) continue
    if (uids.has(node.uid)) {
      duplicates.add(node.uid)
      members.delete(String(node.uid))
      if (strict) throw Error('중복된 노드 UID가 있습니다. ' + node.uid)
      continue
    }
    uids.add(node.uid)
    if (kind === 'vla') members.set(String(node.uid), [node.id])
  }
  if (kind === 'pof') {
    for (const [id, paths] of planningEdges(map)) {
      const from = nodes.get(id)?.uid
      for (const path of paths) {
        const to = nodes.get(path.target)?.uid
        if (from && to && from > 0 && to > 0 && !duplicates.has(from) && !duplicates.has(to))
          members.set(from + ',' + to, [id, path.target])
      }
    }
  }
  return members
}

/** 원본 자료의 참조를 검증하고 C# StreamWriter와 같은 끝 구분자 적용 */
export const writeTrafficAreas = (
  areas: TrafficArea[],
  kind: TrafficKind,
  members: Map<string, number[]>,
) => {
  const lines = areas.map(({ setting, members: keys }, index) => {
    if (keys.some((key) => !members.has(key)))
      throw Error(index + 1 + '번 영역에 현재 지도에 없는 UID 또는 경로가 있습니다.')
    if (new Set(keys).size !== keys.length)
      throw Error(index + 1 + '번 영역의 중복 항목을 정리하세요.')
    return [nativeInteger(setting), keys.length, ...keys.flatMap((key) => key.split(','))].join(
      '\t',
    )
  })
  const content = [String(lines.length), ...lines].join('\t\n') + '\t\n\r\n'
  readTrafficAreas(content, kind)
  return content
}
