/**
 * 파일명: sceneExplorer.ts
 * 설명: 장면 객체 탐색 트리 구성
 * 작성자: hwlee
 * 작성일자: 2026-12-02
 */
import {
  facilityCutawayRole,
  facilityLight,
  type FacilityAsset,
  type FacilityDocument,
  type FacilityInstance,
} from '@bem/map3d'

// 구조물 분류의 편집기와 탐색기 공통 표시명
export const buildingRoles = {
  structure: '구조체',
  slab: '슬래브',
  partition: '칸막이',
  roof: '지붕',
} as const

/** 설계 문서에서 파생된 탐색 항목의 선택과 계층 정보 정의 */
export type SceneExplorerEntry = {
  id: string
  name: string
  kind: 'group' | 'instance' | 'floor' | 'opening'
  detail?: string
  parentId?: string
  selected?: boolean
  disabled?: boolean
  count?: number
  children?: SceneExplorerEntry[]
}

// 표시 정밀도를 정리하면서 작은 치수의 유효 숫자를 유지
/** 탐색기용 크기 표시 변환 */
export const displaySize = (size: number) => Number(size.toPrecision(12))

/** 구조물과 부착 관계에 따라 모델을 한 위치에 표시하는 탐색 계층 구성 */
export const createSceneGroups = (
  document: FacilityDocument,
  assets: ReadonlyMap<string, FacilityAsset>,
  structures: ReadonlySet<string>,
  selectedIds: ReadonlySet<string>,
  floor: { id: string; locked: boolean },
  selectedOpening?: { wallId: string; openingId: string },
  hiddenLevels: readonly string[] = [],
) => {
  const facility: SceneExplorerEntry[] = []
  const building: SceneExplorerEntry[] = []
  const lighting: SceneExplorerEntry[] = []
  const walls: SceneExplorerEntry[] = []
  const ceilings: SceneExplorerEntry[] = []
  const levels = new Map<string, SceneExplorerEntry[]>()
  const mounted = new Map<string, SceneExplorerEntry[]>()
  /** 탐색 트리 항목 구성 */
  const entry = (instance: FacilityInstance): SceneExplorerEntry => ({
    id: instance.id,
    name: instance.name,
    kind: 'instance',
    detail: assets.get(instance.assetId)?.name ?? instance.assetId,
    selected: selectedIds.has(instance.id),
  })

  for (const instance of document.instances) {
    const host = instance.attachedTo
    if (!host || !structures.has(host)) continue
    const children = mounted.get(host) ?? []
    children.push(entry(instance))
    mounted.set(host, children)
  }

  for (const instance of document.instances) {
    if (instance.attachedTo && structures.has(instance.attachedTo)) continue
    const asset = assets.get(instance.assetId)
    const role = facilityCutawayRole(instance, asset)
    const row = entry(instance)
    if (instance.solid && !role) {
      const { level, role: category, features } = instance.solid
      const group = levels.get(level) ?? []
      group.push({
        ...row,
        disabled: hiddenLevels.includes(level),
        detail: buildingRoles[category] + ' · ' + features.length + '개 연산',
      })
      levels.set(level, group)
    } else if (role) {
      const children = mounted.get(instance.id) ?? []

      for (const opening of instance.wallDoors ?? []) {
        if (opening.modelId) continue
        children.push({
          id: opening.id,
          parentId: instance.id,
          name: opening.kind === 'opening' ? '개구부' : opening.kind === 'window' ? '창문' : '문',
          kind: 'opening',
          detail: `${displaySize(opening.width)} × ${displaySize(opening.height)} mm`,
          selected:
            selectedOpening?.wallId === instance.id && selectedOpening.openingId === opening.id,
        })
      }
      if (instance.wallSource) {
        const level = instance.wallSource.level
        const group = levels.get(level) ?? []
        group.push({ ...row, children, disabled: hiddenLevels.includes(level) })
        levels.set(level, group)
      } else (role === 'wall' ? walls : ceilings).push({ ...row, children })
    } else if (asset && (asset.catalogCategory === 'lighting' || facilityLight(asset)))
      lighting.push(row)
    else if (asset?.catalogCategory === 'interior') building.push(row)
    else facility.push(row)
  }

  for (const area of document.floors ?? [])
    building.push({
      id: area.id,
      name: area.name,
      detail: '바닥 영역',
      kind: 'floor',
      selected: floor.id === area.id,
      disabled: floor.locked,
    })

  return [
    { id: 'facility', name: 'Facility', kind: 'group', children: facility },
    {
      id: 'building',
      name: 'Building',
      kind: 'group',
      count:
        building.length +
        walls.length +
        ceilings.length +
        Array.from(levels.values()).reduce((sum, rows) => sum + rows.length, 0),
      children: [
        ...Array.from(levels, ([level, children]): SceneExplorerEntry => ({
          id: 'level-' + level,
          name: level,
          kind: 'group',
          children,
        })),
        ...building,
        { id: 'walls', name: '벽', kind: 'group', children: walls },
        { id: 'ceilings', name: '천장', kind: 'group', children: ceilings },
      ],
    },
    { id: 'lighting', name: 'Lighting', kind: 'group', children: lighting },
  ] satisfies SceneExplorerEntry[]
}
