/**
 * 파일명: buildingEdit.ts
 * 설명: 건물 입체의 가공 결과 저장과 공유 배치 분리
 * 작성자: 이희원
 * 작성일자: 2026-12-17
 */
import type {
  BuildingSolid,
  FacilityAsset,
  FacilityDocument,
  FacilityInstance,
  Point3,
} from '@bem/map3d'
import { Vector3, MathUtils } from 'three'
import { stageGlbModel } from '../api/stageGlbModel.ts'
import type { useFacilityEditor } from './studio.ts'

// 새 입체의 표시 기본값을 수동 편집과 명령 실행에 공통 적용
export const solidDefaults: Omit<BuildingSolid, 'features'> = {
  level: '기준층',
  color: '#b0b7c0',
  finish: 'matte',
  role: 'structure',
}

/**
 * 원본과 형상 자산을 공유하는 등간격 배치를 단일 이력으로 추가
 * @param studio 편집 대상 저장소
 * @param spacing 각 축의 배치 간격
 * @param count 원본 포함 수량
 */
export const arraySolid = (
  studio: ReturnType<typeof useFacilityEditor>,
  spacing: Point3,
  count: number,
) => {
  const source = studio.selected
  if (
    studio.busy ||
    !source?.solid ||
    source.attachedTo ||
    source.portId ||
    studio.document.instances.some((i) => i.attachedTo === source.id)
  )
    throw new Error('연결되지 않은 건물 입체를 선택하세요.')
  if (
    !Number.isInteger(count) ||
    count < 2 ||
    count > 1000 ||
    !Math.hypot(spacing.x, spacing.y, spacing.z)
  )
    throw new Error('배열 간격과 원본 포함 수량(2~1000)을 확인하세요.')
  studio.commit((doc) => {
    const original = doc.instances.find((item) => item.id === source.id)
    if (!original) throw new Error('배열할 입체가 없습니다.')
    for (let i = 1; i < count; i++) {
      const { x, y, z } = source.position
      doc.instances.push({
        ...original,
        id: crypto.randomUUID(),
        name: source.name + ' · ' + (i + 1),
        position: { x: x + i * spacing.x, y: y + i * spacing.y, z: z + i * spacing.z },
      })
    }
  })
}

/**
 * 모델 교체 시 배치와 이력을 한 번만 갱신하고 복제된 다른 객체의 형상 보존
 * @param studio 편집 문서 저장소
 * @param reference 현재 지도 참조
 * @param solid 작업면별 가공 명세
 * @param position 새 형상의 기준점
 * @param target 다시 가공할 배치
 * @param allowed 편집 권한과 작업 유효성 재확인
 * @returns 반영된 배치 ID
 */
export const saveSolid = async (
  studio: ReturnType<typeof useFacilityEditor>,
  reference: FacilityDocument['mapRef'],
  solid: BuildingSolid,
  position: Point3,
  target: FacilityInstance | undefined,
  allowed: () => boolean,
  apply: <T>(change: () => T) => T = (change) => change(),
) => {
  const before = studio.document
  if (
    studio.busy ||
    !allowed() ||
    (target && ((!target.solid && !target.wallSource) || !before.instances.includes(target)))
  )
    throw new Error('현재 편집 가능한 건물 형상을 확인하세요.')
  if (
    target &&
    (target.portId ||
      target.attachedTo ||
      target.wallDoors?.length ||
      before.instances.some((item) => item.attachedTo === target.id) ||
      (target.scale &&
        [target.scale.x, target.scale.y, target.scale.z].some(
          (value) => Math.abs(value - 1) > 1e-6,
        )))
  )
    throw new Error('부착을 해제하고 원본 배율에서 형상을 편집하세요.')
  const { exportSolid, coordinates, vector } =
    await import('@/entities/facility/lib/buildingSolid.ts')
  const { bytes, size, shift, solid: normalized } = await exportSolid(solid)
  const sourceName = 'structure.glb'
  const staged = await stageGlbModel(new File([bytes], sourceName), bytes)
  if (studio.document !== before || studio.busy || !allowed())
    throw new Error('편집 중 대상이나 문서가 변경됐습니다. 다시 선택하세요.')
  const rotation = (target?.rotation ?? 0) - (target?.wallSource?.turn ?? 0)
  const center = vector(position).add(
    shift.applyAxisAngle(new Vector3(0, 0, 1), MathUtils.degToRad(rotation)),
  )
  const name =
    target?.name ?? '건물 입체 ' + (before.instances.filter((item) => item.solid).length + 1)
  const asset: FacilityAsset = {
    id: crypto.randomUUID(),
    name,
    kind: 'equipment',
    parts: [],
    catalogCategory: 'interior',
    glb: { size, sourceName, ...staged },
  }
  const id = target?.id ?? crypto.randomUUID()
  const instance: FacilityInstance = {
    ...target,
    id,
    name,
    assetId: asset.id,
    rotation,
    position: coordinates(center),
    solid: normalized,
  }
  if (target?.wallSource) {
    delete instance.wallSource
    delete instance.cutawayRole
    delete instance.wallOpacity
    delete instance.wallDoors
  }
  apply(() =>
    studio.commit((doc) => {
      if (!doc.mapRef.geometryKey) doc.mapRef = reference
      if (target) {
        doc.instances = doc.instances.map((item) => (item.id === target.id ? instance : item))
        if (!doc.instances.some((item) => item.assetId === target.assetId))
          doc.assets = doc.assets.filter((item) => item.id !== target.assetId)
      } else doc.instances.push(instance)
      doc.assets.push(asset)
    }),
  )
  studio.selectedAssetId = asset.id
  studio.selectedId = id
  studio.message = '건물 형상을 적용했습니다.'
  return id
}
