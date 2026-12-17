/**
 * 파일명: buildingProjection.ts
 * 설명: 벽 정면과 천장 배치도 및 개구부의 순수 좌표 계산
 * 작성자: 이희원
 * 작성일자: 2026-12-07
 */
import {
  resolveFacilityInstance,
  wallLocalPoint,
  wallWorldPoint,
  type wallMountFrame,
  type FacilityAsset,
  type FacilityInstance,
  type FloorPoint,
  type Point3,
  type WallDoor,
} from '@bem/map3d'
import { facilityModelBounds, facilityModelSize } from '@/entities/facility/facilityDimensions.ts'

type WallFrame = NonNullable<ReturnType<typeof wallMountFrame>>
type Ports = Parameters<typeof resolveFacilityInstance>[1]

/** 지도 평면의 점을 지정한 각도로 회전 */
const transformPlanPoint = ({ x, y }: FloorPoint, rotation: number): FloorPoint => {
  const angle = (rotation * Math.PI) / 180
  const cos = Math.cos(angle)
  const sin = Math.sin(angle)
  return { x: x * cos - y * sin, y: x * sin + y * cos }
}

/** 구조물 로컬 좌표를 지도 좌표로 변환 */
const localToMap = (instance: FacilityInstance, point: FloorPoint): FloorPoint => {
  const rotated = transformPlanPoint(point, instance.rotation)
  return { x: instance.position.x + rotated.x, y: instance.position.y + rotated.y }
}

/** 천장 모델의 외형과 아랫면 높이 산출 */
export const createCeilingFrame = (
  target: { instance: FacilityInstance; asset: FacilityAsset },
  ports: Ports,
) => {
  const bounds = facilityModelBounds(target.asset)

  if (bounds.isEmpty()) return

  const instance = resolveFacilityInstance(target.instance, ports)
  const sx = instance.scale?.x ?? 1
  const sy = instance.scale?.y ?? 1
  const sz = instance.scale?.z ?? 1
  const width = (bounds.max.x - bounds.min.x) * sx
  const depth = (bounds.max.y - bounds.min.y) * sy

  if (width <= 0 || depth <= 0) return

  return {
    instance,
    width,
    depth,
    center: {
      x: ((bounds.min.x + bounds.max.x) * sx) / 2,
      y: ((bounds.min.y + bounds.max.y) * sy) / 2,
    },
    underside: instance.position.z + bounds.min.z * sz,
  }
}

type CeilingFrame = NonNullable<ReturnType<typeof createCeilingFrame>>

/** 벽 정면에서 개구부와 분리된 부착 객체의 투영 위치 및 외형 계산 */
export const projectWallMounts = (
  frame: WallFrame | undefined,
  instances: readonly FacilityInstance[],
  assets: ReadonlyMap<string, FacilityAsset>,
  ports: Ports,
) => {
  if (!frame) return []

  const openingModels = new Set(frame.instance.wallDoors?.map(({ modelId }) => modelId))

  return instances.flatMap((instance) => {
    if (instance.attachedTo !== frame.instance.id || openingModels.has(instance.id)) return []

    const asset = assets.get(instance.assetId)

    if (!asset) return []

    const placed = resolveFacilityInstance(instance, ports)
    const bounds = facilityModelBounds(asset)
    if (bounds.isEmpty()) return []

    const sx = placed.scale?.x ?? 1
    const sy = placed.scale?.y ?? 1
    const sz = placed.scale?.z ?? 1
    const rotation = placed.rotation - frame.instance.rotation
    const assetCenter = transformPlanPoint(
      {
        x: ((bounds.min.x + bounds.max.x) * sx) / 2,
        y: ((bounds.min.y + bounds.max.y) * sy) / 2,
      },
      rotation,
    )
    const axis = transformPlanPoint({ x: 1, y: 0 }, rotation)
    const point = wallLocalPoint(frame.instance, placed.position)

    return [
      {
        id: placed.id,
        name: placed.name,
        x: point.x - frame.center.x + assetCenter.x,
        y: point.z - frame.center.z + ((bounds.min.z + bounds.max.z) * sz) / 2,
        width:
          Math.abs(axis.x) * (bounds.max.x - bounds.min.x) * sx +
          Math.abs(axis.y) * (bounds.max.y - bounds.min.y) * sy,
        height: (bounds.max.z - bounds.min.z) * sz,
      },
    ]
  })
}

/** 천장 배치도에서 조명과 부착물의 투영 위치 및 회전 계산 */
export const projectCeilingFixtures = (
  frame: CeilingFrame | undefined,
  instances: readonly FacilityInstance[],
  assets: ReadonlyMap<string, FacilityAsset>,
  ports: Ports,
) => {
  if (!frame) return []
  return instances.flatMap((fixture) => {
    if (fixture.attachedTo !== frame.instance.id) return []
    const asset = assets.get(fixture.assetId)
    if (!asset) return []
    const placed = resolveFacilityInstance(fixture, ports)
    const bounds = facilityModelBounds(asset)
    const size = facilityModelSize(asset)
    const rotation = placed.rotation - frame.instance.rotation
    const assetCenter = transformPlanPoint(
      {
        x: ((bounds.min.x + bounds.max.x) * (placed.scale?.x ?? 1)) / 2,
        y: ((bounds.min.y + bounds.max.y) * (placed.scale?.y ?? 1)) / 2,
      },
      rotation,
    )
    const local = transformPlanPoint(
      {
        x: placed.position.x - frame.instance.position.x,
        y: placed.position.y - frame.instance.position.y,
      },
      -frame.instance.rotation,
    )
    return [
      {
        id: fixture.id,
        name: fixture.name,
        x: local.x - frame.center.x + assetCenter.x,
        y: local.y - frame.center.y + assetCenter.y,
        width: size.x * (fixture.scale?.x ?? 1),
        depth: size.y * (fixture.scale?.y ?? 1),
        rotation,
      },
    ]
  })
}

/** 겹치지 않는 가장 넓은 벽 구간에 개구부 치수와 중심점 계산 */
export const centerWallOpening = (
  frame: WallFrame,
  kind: 'door' | 'window' | 'opening',
  id: string,
  snap: (value: number) => number,
  open: boolean,
): WallDoor => {
  const { width, height } = frame
  let best = { left: -width / 2, width: 0 }
  let left = -width / 2
  for (const door of frame.instance.wallDoors ?? []) {
    const gap = door.offset - door.width / 2 - left
    if (gap > best.width) best = { left, width: gap }
    left = door.offset + door.width / 2
  }
  const gap = width / 2 - left
  if (gap > best.width) best = { left, width: gap }
  if (best.width < 100 || height < 200)
    throw new Error('벽에 문이나 창문을 추가할 공간이 없습니다.')
  const openingWidth = Math.min(best.width, kind === 'window' ? 1200 : 1040)
  const openingHeight = Math.min(height, kind === 'window' ? 1000 : 2160)
  const center = snap(best.left + best.width / 2)
  const offset = Math.max(
    best.left + openingWidth / 2,
    Math.min(best.left + best.width - openingWidth / 2, center),
  )
  return {
    id,
    offset,
    width: openingWidth,
    height: openingHeight,
    ...(kind === 'opening'
      ? { kind, sill: 0 }
      : kind === 'window'
        ? { kind, sill: Math.min(900, height - openingHeight) }
        : open
          ? { open: true }
          : {}),
  }
}

/** 3D 클릭점을 벽 로컬 좌표로 환산하고 벽 외형 안에 개구부 배치 */
export const wallOpeningAtPoint = (
  frame: WallFrame,
  point: Point3,
  kind: 'door' | 'window' | 'opening',
  id: string,
  snap: (value: number) => number,
  open: boolean,
): WallDoor => {
  const { width, height, center, instance } = frame
  if (width < 100 || height < 200) throw new Error('벽이 너무 작아 문이나 창문을 붙일 수 없습니다.')
  const local = wallLocalPoint(instance, point)
  const openingWidth = Math.min(width, kind === 'window' ? 1200 : 1040)
  const openingHeight = Math.min(height, kind === 'window' ? 1000 : 2160)
  const limit = (width - openingWidth) / 2
  const offset = snap(local.x - center.x)
  const sill = local.z - center.z - openingHeight / 2
  return {
    id,
    offset: Math.max(-limit, Math.min(limit, offset)),
    width: openingWidth,
    height: openingHeight,
    ...(kind === 'opening'
      ? { kind, sill: 0 }
      : kind === 'window'
        ? { kind, sill: Math.max(0, Math.min(height - openingHeight, snap(sill))) }
        : open
          ? { open: true }
          : {}),
  }
}

/**
 * 벽에 투영한 두 모서리로 실제 개구부 범위 계산
 * @param frame 배율을 적용한 벽 기준
 * @param start 드래그 시작 지도 좌표
 * @param end 같은 면에 투영한 끝 지도 좌표
 * @param kind 문과 창문 및 빈 개구부 구분
 * @param snap 현재 조작의 치수 정렬 규칙
 * @returns 벽 범위를 넘지 않는 상대 위치와 실측 치수
 */
export const wallOpeningRectangle = (
  frame: WallFrame,
  start: Point3,
  end: Point3,
  kind: NonNullable<WallDoor['kind']>,
  snap: (value: number) => number,
) => {
  const { center, width, height, instance } = frame
  const [a, b] = [start, end].map((point) => {
    const local = wallLocalPoint(instance, point)
    return {
      x: Math.max(-width / 2, Math.min(width / 2, snap(local.x - center.x))),
      z: Math.max(0, Math.min(height, snap(local.z - center.z))),
    }
  })
  const sill = kind === 'door' ? 0 : Math.min(a.z, b.z)
  return {
    offset: (a.x + b.x) / 2,
    width: Math.abs(a.x - b.x),
    height: Math.max(a.z, b.z) - sill,
    sill,
  }
}

/** 천장 배치도의 지점에서 모델 윗면이 천장에 닿는 지도 좌표 산출 */
export const ceilingAttachmentPosition = (
  frame: CeilingFrame,
  asset: FacilityAsset,
  point: FloorPoint,
): Point3 => {
  const bounds = facilityModelBounds(asset)
  if (bounds.isEmpty()) throw new Error('이 모델의 배치 치수를 확인하세요.')
  const position = localToMap(frame.instance, {
    x: frame.center.x + point.x - (bounds.min.x + bounds.max.x) / 2,
    y: frame.center.y + point.y - (bounds.min.y + bounds.max.y) / 2,
  })
  return { ...position, z: frame.underside - bounds.max.z }
}

/** 천장 배치도에서 움직인 조명의 지도 위치와 각도 계산 */
export const ceilingFixturePose = (
  frame: CeilingFrame,
  instance: FacilityInstance,
  asset: FacilityAsset,
  fixture: FloorPoint & { rotation: number },
) => {
  const bounds = facilityModelBounds(asset)
  const offset = transformPlanPoint(
    {
      x: ((bounds.min.x + bounds.max.x) * (instance.scale?.x ?? 1)) / 2,
      y: ((bounds.min.y + bounds.max.y) * (instance.scale?.y ?? 1)) / 2,
    },
    fixture.rotation,
  )
  const position = localToMap(frame.instance, {
    x: frame.center.x + fixture.x - offset.x,
    y: frame.center.y + fixture.y - offset.y,
  })
  return {
    position: { ...position, z: instance.position.z },
    rotation: (frame.instance.rotation + fixture.rotation) % 360,
  }
}

/** 벽에서 떨어진 거리를 유지하며 부착물의 좌표 이동 */
export const shiftWallObject = (wall: FacilityInstance, position: Point3, delta: FloorPoint) => {
  const local = wallLocalPoint(wall, position)
  return wallWorldPoint(wall, { x: local.x + delta.x, y: local.y, z: local.z + delta.y })
}
