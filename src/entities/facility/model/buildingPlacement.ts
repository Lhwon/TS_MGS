/**
 * 파일명: buildingPlacement.ts
 * 설명: 건물 구조물 배치 규칙
 * 작성자: hwlee
 * 작성일자: 2026-12-02
 */
import {
  wallBody,
  wallOpeningPose,
  wallWorldPoint,
  type FacilityAsset,
  type FloorPoint,
  type Point3,
  type WallDoor,
  type wallMountFrame,
} from '@bem/map3d'
import { quickShutterState } from '@bem/map3d/project-files'
import { facilityModelBounds, facilityModelSize } from '@/entities/facility/facilityDimensions.ts'

/**
 * 벽 두께의 가운데를 기준으로 양쪽 끝면의 지도 좌표 계산
 *
 * @param frame 실제 길이와 로컬 중심이 포함된 직선 벽 정보
 * @returns 로컬 X 음의 방향과 양의 방향 끝점
 */
export const wallEndPoints = (
  frame: NonNullable<ReturnType<typeof wallMountFrame>>,
): [Point3, Point3] => {
  const { instance, width, center } = frame
  return [
    wallWorldPoint(instance, { ...center, x: center.x - width / 2 }),
    wallWorldPoint(instance, { ...center, x: center.x + width / 2 }),
  ]
}

/** 기준점과 실측 치수에 따른 벽체 변형 계산 */
export const wallPlacement = (
  model: FacilityAsset,
  start: FloorPoint,
  end: FloorPoint,
  { thickness, height }: { thickness: number; height: number },
) => {
  const body = wallBody(model)
  if (!body) throw new Error('기본 벽체의 형상이 변경되었습니다. 벽체 부품을 확인하세요.')
  if (!Number.isFinite(thickness) || thickness <= 0 || !Number.isFinite(height) || height <= 0)
    throw new Error('벽 두께와 높이를 0보다 큰 값으로 입력하세요.')
  const dx = end.x - start.x
  const dy = end.y - start.y
  const length = Math.hypot(dx, dy)
  if (length < 10) throw new Error('시작점과 다른 위치에서 벽을 끝내세요.')
  return {
    x: (start.x + end.x) / 2,
    y: (start.y + end.y) / 2,
    transform: {
      rotation: (Math.atan2(dy, dx) * 180) / Math.PI,
      scale: { x: length / body.size.x, y: thickness / body.size.y, z: height / body.size.z },
    },
  }
}

/** 두 모서리와 높이에 따른 천장 패널 변형 계산 */
export const ceilingPlacement = (
  asset: FacilityAsset,
  start: FloorPoint,
  end: FloorPoint,
  height: number,
) => {
  const width = Math.abs(end.x - start.x)
  const depth = Math.abs(end.y - start.y)
  if (Math.min(width, depth) < 10) throw new Error('천장 모서리를 서로 다른 위치에 지정하세요.')
  if (!Number.isFinite(height) || height <= 0)
    throw new Error('천장 높이를 0보다 큰 값으로 입력하세요.')
  const size = facilityModelSize(asset)
  return {
    x: (start.x + end.x) / 2,
    y: (start.y + end.y) / 2,
    transform: {
      z: height,
      scale: { x: width / size.x, y: depth / size.y, z: 1 },
    },
  }
}

export type WallMountKind = 'surface' | 'door' | 'window'

/** 기본 퀵셔터의 벽 부착 방식 선택 */
export const defaultWallMountKind = (asset: FacilityAsset): WallMountKind =>
  quickShutterState(asset) ? 'door' : 'surface'

/** 부착 영역과 개구부 간격 검증 및 렌더링과 배치에 공유하는 변형 계산 */
export const wallMountPlacement = (
  asset: FacilityAsset,
  bounds: ReturnType<typeof facilityModelBounds> | undefined,
  frame: NonNullable<ReturnType<typeof wallMountFrame>>,
  point: FloorPoint,
  {
    rear,
    kind,
    snap,
    openingId,
  }: { rear: boolean; kind: WallMountKind; snap: (value: number) => number; openingId: string },
) => {
  if (!bounds || bounds.isEmpty()) return
  const { min, max } = bounds
  const width = max.x - min.x
  const height = max.z - min.z
  if (width > frame.width + 0.000001 || height > frame.height + 0.000001) return
  const half = Math.max(0, (frame.width - width) / 2)
  const maxSill = Math.max(0, frame.height - height)
  const offset = Math.max(-half, Math.min(half, snap(point.x)))
  const sill = kind === 'door' ? 0 : Math.max(0, Math.min(maxSill, snap(point.y - height / 2)))
  const side = rear ? -1 : 1
  const rotation = (frame.instance.rotation + (rear ? 180 : 0)) % 360
  const position = wallWorldPoint(frame.instance, {
    x: frame.center.x + offset - (side * (min.x + max.x)) / 2,
    y: frame.center.y - side * (frame.depth / 2 + max.y),
    z: frame.center.z + sill - min.z,
  })
  let opening: WallDoor | undefined
  const size = asset.glb?.size
  if (kind !== 'surface') {
    if (!size || width < 100 || height < 200) return
    if (
      (frame.instance.wallDoors?.length ?? 0) >= 24 ||
      frame.instance.wallDoors?.some(
        (existing) => Math.abs(existing.offset - offset) < (existing.width + width) / 2,
      )
    )
      return
    opening = {
      id: openingId,
      width,
      height,
      offset,
      kind,
      ...(kind === 'window' ? { sill } : {}),
    }
  }
  const pose =
    opening && size
      ? wallOpeningPose(frame, opening, size, rear)
      : { position, rotation, scale: { x: 1, y: 1, z: 1 } }

  const preview = {
    position: pose.position,
    rotation: pose.rotation,
    dimensions: { left: offset + half, sill, width, height },
    wall: {
      position: wallWorldPoint(frame.instance, {
        ...frame.center,
        z: frame.center.z + frame.height / 2,
      }),
      size: { x: frame.width, y: frame.depth, z: frame.height },
      rotation: frame.instance.rotation,
    },
  }
  return { preview, opening, pose }
}
