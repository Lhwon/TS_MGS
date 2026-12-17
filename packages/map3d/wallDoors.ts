/**
 * 파일명: wallDoors.ts
 * 설명: 벽에 부착되는 문과 창문의 치수 검증 및 개구부 형상 구성
 * 작성자: 이희원
 * 작성일자: 2026-11-20
 */
import type {
  FacilityAsset,
  FacilityInstance,
  FacilityPart,
  Point3,
  WallDoor,
} from './facilityTypes'
export type { WallDoor } from './facilityTypes'
/** 문과 창문의 치수와 위치를 보존할 수 있는 벽의 최소 가로와 높이 */
export const wallDoorLimits = (doors: WallDoor[]) => ({
  width: Math.max(0, ...doors.map((door) => 2 * Math.abs(door.offset) + door.width)),
  height: Math.max(0, ...doors.map((door) => door.height + (door.sill ?? 0))),
})

/** 개구부 주변 벽과 부착 부품의 최대 메시 개수 계산 */
export const wallOpeningPartBudget = (doors: WallDoor[]) =>
  1 + doors.reduce((total, door) => total + (door.kind === 'window' ? 8 : 6), 0)

/** 개구부가 가능한 단일 직선 벽체 확인 */
export const wallBody = (asset?: FacilityAsset) => {
  const body = asset?.parts[0]
  return asset?.parts.length === 1 &&
    body?.wall &&
    body.shape === 'box' &&
    !body.rotation &&
    !body.tiltX &&
    !body.tiltY
    ? body
    : undefined
}

/** 직선 벽의 로컬 좌표에서 실제 중심과 폭 및 높이 계산 */
export const wallMountFrame = (instance: FacilityInstance, asset?: FacilityAsset) => {
  const body = wallBody(asset)
  if (!body) return
  const { x, y, z } = instance.scale ?? { x: 1, y: 1, z: 1 }
  return {
    instance,
    width: body.size.x * x,
    depth: body.size.y * y,
    height: body.size.z * z,
    center: {
      x: body.position.x * x,
      y: body.position.y * y,
      z: (body.position.z - body.size.z / 2) * z,
    },
  }
}

/** 벽의 로컬 좌표를 지도 좌표로 변환 */
export const wallWorldPoint = (wall: FacilityInstance, point: Point3): Point3 => {
  const angle = (wall.rotation * Math.PI) / 180
  const cos = Math.cos(angle)
  const sin = Math.sin(angle)
  return {
    x: wall.position.x + point.x * cos - point.y * sin,
    y: wall.position.y + point.x * sin + point.y * cos,
    z: wall.position.z + point.z,
  }
}

/** 지도 좌표를 벽의 로컬 좌표로 변환 */
export const wallLocalPoint = (wall: FacilityInstance, point: Point3): Point3 => {
  const angle = (wall.rotation * Math.PI) / 180
  const cos = Math.cos(angle)
  const sin = Math.sin(angle)
  const x = point.x - wall.position.x
  const y = point.y - wall.position.y
  return { x: x * cos + y * sin, y: y * cos - x * sin, z: point.z - wall.position.z }
}

/** 부모의 이동과 회전에서 부착 모델의 상대 변환 유지 */
export const carryAttachedInstance = (
  before: FacilityInstance,
  after: FacilityInstance,
  instance: FacilityInstance,
) => ({
  ...instance,
  position: wallWorldPoint(after, wallLocalPoint(before, instance.position)),
  rotation: (((instance.rotation + after.rotation - before.rotation) % 360) + 360) % 360,
})

/** 정규화된 GLB의 폭과 높이를 개구부에 맞추는 배치 변환 반환 */
export const wallOpeningPose = (
  frame: NonNullable<ReturnType<typeof wallMountFrame>>,
  opening: WallDoor,
  size: Point3,
  rear: boolean,
  depthScale = 1,
) => ({
  position: wallWorldPoint(frame.instance, {
    x: frame.center.x + opening.offset,
    y: frame.center.y,
    z: frame.center.z + (opening.sill ?? 0),
  }),
  rotation: (frame.instance.rotation + (rear ? 180 : 0)) % 360,
  scale: { x: opening.width / size.x, y: depthScale, z: opening.height / size.z },
})

/** 마감까지 포함한 실제 폭과 높이 및 벽 중심으로부터의 거리 검증 */
export const parseWallDoors = (
  input: unknown,
  instance: FacilityInstance,
  asset: FacilityAsset,
) => {
  if (input === undefined) return
  const body = wallBody(asset)
  if (!body || !Array.isArray(input) || input.length > 24)
    throw new Error('직선 벽 하나에 문, 창문, 개구부를 합쳐 24개까지 배치할 수 있습니다.')
  const width = body.size.x * (instance.scale?.x ?? 1)
  const height = body.size.z * (instance.scale?.z ?? 1)
  const ids = new Set<string>()
  const doors = input
    .map((item: WallDoor) => {
      const sill =
        item?.kind === 'window' || item?.kind === 'opening'
          ? item.sill
          : item?.modelId
            ? (item.sill ?? 0)
            : 0
      if (
        !item ||
        typeof item.id !== 'string' ||
        !item.id ||
        item.id.length > 300 ||
        ids.has(item.id) ||
        (item.modelId !== undefined &&
          (typeof item.modelId !== 'string' || !item.modelId || item.modelId.length > 300)) ||
        !Number.isFinite(item.offset) ||
        !Number.isFinite(item.width) ||
        !Number.isFinite(item.height) ||
        (item.kind !== undefined &&
          item.kind !== 'door' &&
          item.kind !== 'window' &&
          item.kind !== 'opening') ||
        (item.kind === 'opening' && (item.modelId !== undefined || item.open !== undefined)) ||
        (item.open !== undefined && typeof item.open !== 'boolean') ||
        typeof sill !== 'number' ||
        !Number.isFinite(sill) ||
        sill < 0 ||
        item.width < 100 ||
        item.height < 200 ||
        sill + item.height > height + 0.000001 ||
        Math.abs(item.offset) + item.width / 2 > width / 2 + 0.000001
      )
        throw new Error(
          '문, 창문 또는 개구부의 크기와 위치를 확인하세요. 벽 범위를 벗어날 수 없습니다.',
        )
      ids.add(item.id)
      return {
        id: item.id,
        offset: item.offset,
        width: item.width,
        height: item.height,
        ...(item.kind ? { kind: item.kind } : {}),
        ...(item.kind === 'window' || item.kind === 'opening' || sill > 0 ? { sill } : {}),
        ...(item.modelId ? { modelId: item.modelId } : {}),
        ...(item.open && item.kind !== 'window' && !item.modelId ? { open: true } : {}),
      }
    })
    .sort((a, b) => a.offset - a.width / 2 - (b.offset - b.width / 2))
  for (let i = 1; i < doors.length; i++) {
    const a = doors[i - 1]
    const b = doors[i]
    if (a.offset + a.width / 2 > b.offset - b.width / 2)
      throw new Error('같은 벽에서 문, 창문 또는 개구부의 가로 위치가 겹칩니다.')
  }
  return doors
}

/** 벽 로컬 좌표에서 자리를 뚫고 문과 창문의 프레임 및 채움 부품 구성 */
export const instanceParts = (asset: FacilityAsset, instance: FacilityInstance): FacilityPart[] => {
  const body = wallBody(asset)
  if (!body || !instance.wallDoors?.length) return asset.parts
  const sx = instance.scale?.x ?? 1
  const sy = instance.scale?.y ?? 1
  const sz = instance.scale?.z ?? 1
  const left = body.position.x - body.size.x / 2
  const bottom = body.position.z - body.size.z / 2
  const top = bottom + body.size.z
  const parts: FacilityPart[] = []
  /**
   * 벽과 개구부 부품의 외곽 좌표를 박스 중심과 크기로 변환
   *
   * @param name 렌더링 부품의 표시 이름
   * @param x1 회전 전 가로 시작 좌표
   * @param x2 회전 전 가로 끝 좌표
   * @param z1 높이 시작 좌표
   * @param z2 높이 끝 좌표
   * @param color 부품 표시 색상
   * @param wall 원본 벽체의 마감과 투명도 상속 여부
   * @param depth 박스의 깊이
   * @param finish 개별 부품의 재질과 투명도
   * @param pose 벽 중심면을 벗어나는 부품의 깊이 방향 중심과 회전
   */
  const box = (
    name: string,
    x1: number,
    x2: number,
    z1: number,
    z2: number,
    color: string,
    wall = false,
    depth = body.size.y,
    finish: Pick<FacilityPart, 'opacity' | 'surface'> = {},
    pose?: { y: number; rotation: number },
  ) => {
    if (x2 - x1 < 0.000001 || z2 - z1 < 0.000001) return
    parts.push({
      id: 'opening-part-' + parts.length,
      name,
      shape: 'box',
      position: { x: (x1 + x2) / 2, y: pose?.y ?? body.position.y, z: (z1 + z2) / 2 },
      size: { x: x2 - x1, y: depth, z: z2 - z1 },
      rotation: pose?.rotation ?? 0,
      color,
      ...(wall ? { wall: true, opacity: body.opacity, surface: body.surface } : finish),
    })
  }
  let previous = left
  for (const door of instance.wallDoors) {
    const x1 = body.position.x + (door.offset - door.width / 2) / sx
    const x2 = body.position.x + (door.offset + door.width / 2) / sx
    const window = door.kind === 'window'
    const base = bottom + (door.sill ?? 0) / sz
    const z = base + door.height / sz
    const jamb = Math.min(40, door.width / 5) / sx
    const header = 40 / sz
    const trim = '#48525b'
    box('측면 벽체', previous, x1, bottom, top, body.color, true)
    box('상부 벽체', x1, x2, z, top, body.color, true)
    box('하부 벽체', x1, x2, bottom, base, body.color, true)
    if (window && !door.modelId)
      box('하부 창틀', x1 + jamb, x2 - jamb, base, base + header, trim, false, body.size.y, {
        surface: 'paintedSteel',
      })
    if (door.modelId || door.kind === 'opening') {
      previous = x2
      continue
    }
    const frame = window ? '창틀' : '문틀'
    const finish = { surface: 'paintedSteel' } as const
    box(frame, x1, x1 + jamb, base, z, trim, false, body.size.y, finish)
    box(frame, x2 - jamb, x2, base, z, trim, false, body.size.y, finish)
    box(`상부 ${frame}`, x1 + jamb, x2 - jamb, z - header, z, trim, false, body.size.y, finish)
    if (!window && door.open) {
      // 벽의 가로와 깊이 배율이 달라도 실측 문짝 크기를 유지하는 회전 배치
      const leafWidth = ((x2 - x1 - 2 * jamb) * sx - 6) / sy
      const thickness = Math.min(45, body.size.y * sy)
      const hinge = x1 + jamb + (3 + thickness / 2) / sx
      box(
        '문짝',
        hinge - leafWidth / 2,
        hinge + leafWidth / 2,
        base + 12 / sz,
        z - header - 3 / sz,
        '#a17a58',
        false,
        thickness / sx,
        {},
        { y: body.position.y - leafWidth / 2, rotation: -90 },
      )
      previous = x2
      continue
    }
    box(
      window ? '유리' : '문짝',
      x1 + jamb + 3 / sx,
      x2 - jamb - 3 / sx,
      base + (window ? header : 12 / sz),
      z - header - 3 / sz,
      window ? '#9cc1ca' : '#a17a58',
      false,
      Math.min((window ? 10 : 45) / sy, body.size.y),
      window ? { surface: 'glass', opacity: 0.32 } : {},
    )
    previous = x2
  }
  box('측면 벽체', previous, left + body.size.x, bottom, top, body.color, true)
  return parts
}
