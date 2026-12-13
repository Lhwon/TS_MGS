/**
 * 파일명: specification.cts
 * 설명: 모델링 명세와 Ollama 응답을 공유하는 스키마 및 실행 예산 검증
 * 작성자: 이희원
 * 작성일자: 2026-12-07
 */
import { isDeepStrictEqual } from 'node:util'

import { modelingError, type Design, type Revision, type Shape, type Modifier } from './types.cjs'
import {
  material,
  shapeFields,
  constructionFields,
  normalizeValues,
  parseValues,
  verify,
  revisionSchema,
  specificationSchema,
} from './schema.cjs'
export {
  meshEdit,
  specificationSchema,
  rectilinearSpecificationSchema,
  planSchema,
  revisionSchema,
  curvedSpecificationSchema,
  formedPanel,
  panelParameters,
  photoLoft,
  normalizeValues,
  batchSpecificationSchema,
  routeSchema,
  photoReferenceSchema,
  verify,
} from './schema.cjs'

interface PathInput {
  pathShape?: string
  pathAxis?: string
  line?: number[][]
  region?: number[]
}
interface SurfaceEdit extends PathInput {
  id?: string
  widthMeters?: number
  width?: number
  amount: number
  interpolation?: string
}
interface Curve {
  kind: string
  segments?: Curve[]
  points?: number[][]
  weights?: number[]
  closed?: boolean
}
interface Section {
  profile: number[][]
  depth: number
}
type CheckedModifier = Modifier &
  (
    | { type: 'array'; offset: number[]; count: number }
    | { type: 'radialArray'; count: number }
    | { type: 'mirror'; axis: string }
    | { type: 'bevel'; width: number; segments: number }
    | {
        type: 'edgeBevel'
        sides?: string[]
        axis: string
        bounds?: number[]
        style: string
        segments: number
      }
    | ({ type: 'surfaceForm' } & SurfaceEdit)
    | { type: 'solidify' | 'split' }
    | { type: 'subdivision'; levels: number }
    | { type: 'lattice'; offsets: number[][] }
    | { type: 'join' | 'boolean'; target: string }
    | {
        type: 'deform'
        axis: string
        direction: string
        amount: number
        method: string
        range?: number[]
      }
  )
type Skin = { points: number[][]; radii: number[][]; edges: number[][] }
type CheckedShape = Omit<Shape, 'features' | 'modifiers'> & {
  features?: (SurfaceEdit & { id: string })[]
  modifiers?: CheckedModifier[]
  profile?: number[][]
  sections?: Section[]
  vertices?: number[][]
  faces?: number[][]
  points?: number[][]
  path?: Curve
  radius?: number
  endScale?: number
  crossSection?: { kind: string; outline?: number[][]; size?: number[] }
  interpolation?: string
} & (
    | {
        type: 'box' | 'cylinder' | 'cone' | 'sphere' | 'torus' | 'plane' | 'extrude'
        dimensions: number[]
      }
    | { type: 'curve' | 'group' }
    | { type: 'revolve'; profile: number[][] }
    | { type: 'surface'; grid: number[][][] }
    | { type: 'loft'; sections: Section[] }
    | { type: 'sweep'; path: Curve }
    | { type: 'mesh'; vertices: number[][]; faces: number[][] }
    | ({ type: 'skin' } & Skin)
  )
type CheckedDesign = Omit<Design, 'objects'> & { objects: CheckedShape[] }
/** 사용자가 지정한 S자 경로를 면 좌표의 베지어 제어점으로 전개 */
const prepareReliefPath = <T extends PathInput>(feature: T, prompt = '') => {
  const { pathShape, pathAxis, ...rest } = feature
  const specified = /(?:[sSＳ]\s*자|\bS[- ](?:shaped|curve)\b)/i.test(prompt)
  if (pathShape !== 'sCurve' && !specified) return rest
  const line = rest.line
  if (
    line?.length === 4 &&
    line.every(
      (point) => Array.isArray(point) && point.length === 2 && point.every((n) => n >= 0 && n <= 1),
    )
  ) {
    const [start, ...points] = line
    const end = points[2]
    /** 평면 방향 판정용 외적 계산 */
    const cross = ([u, v]: number[]) =>
      (end[0] - start[0]) * (v - start[1]) - (end[1] - start[1]) * (u - start[0])
    if (cross(points[0]) * cross(points[1]) < -1e-4) return { ...rest, interpolation: 'bezier' }
  }
  const [u0, v0, u1, v1] = rest.region ?? [0, 0, 1, 1]
  return {
    ...rest,
    interpolation: 'bezier',
    line: [
      [0.18, 0.28],
      [0.37, 0.82],
      [0.63, 0.18],
      [0.82, 0.72],
    ].map(([u, v]) =>
      pathAxis === 'V'
        ? [u0 + v * (u1 - u0), v0 + u * (v1 - v0)]
        : [u0 + u * (u1 - u0), v0 + v * (v1 - v0)],
    ),
  }
}

/** 구분 기호와 대소문자 차이만 허용하는 참조 이름 정규화 */
const referenceKey = (value: unknown) =>
  typeof value === 'string'
    ? value
        .normalize('NFKC')
        .toLowerCase()
        .replace(/[\s_-]+/g, '')
    : undefined

/** 동일한 후보가 하나일 때만 참조 오탈자 복구 */
const resolveReference = <T extends string | undefined>(id: T, ids: string[]) => {
  if (typeof id !== 'string' || ids.includes(id)) return id
  const candidates = ids.filter((candidate) => referenceKey(candidate) === referenceKey(id))
  return candidates.length === 1 ? candidates[0] : id
}

/** 선택한 형상에서 사용하지 않는 다른 형상의 입력과 빈 부모 표기 정리 */
const prepareSpecification = (value: Partial<Design>) => {
  if (!Array.isArray(value?.objects)) return value
  const ids = value.objects.map((item) => item?.id).filter((id) => typeof id === 'string')
  const materials = Array.isArray(value.materials)
    ? value.materials.map((item) => item?.id).filter((id) => typeof id === 'string')
    : []
  const namedNull = ids.includes('null')
  return normalizeValues(specificationSchema, {
    ...value,
    objects: value.objects.map((item) => {
      if (typeof item?.type !== 'string' || !Object.hasOwn(shapeFields, item.type)) return item
      const used = new Set(shapeFields[item.type])
      const fields = {
        ...item,
        ...(Array.isArray(item.features)
          ? {
              features: item.features.map((feature) =>
                feature?.pathShape ? prepareReliefPath(feature) : feature,
              ),
            }
          : {}),
        ...(Object.hasOwn(item, 'parentId')
          ? { parentId: resolveReference(item.parentId, ids) }
          : {}),
        ...(Object.hasOwn(item, 'materialId')
          ? { materialId: resolveReference(item.materialId, materials) }
          : {}),
        ...(Array.isArray(item.modifiers)
          ? {
              modifiers: item.modifiers.map((mod) =>
                mod?.type === 'surfaceForm' && mod.pathShape
                  ? prepareReliefPath(mod)
                  : mod && Object.hasOwn(mod, 'target')
                    ? { ...mod, target: resolveReference(mod.target, ids) }
                    : mod,
              ),
            }
          : {}),
      }
      return Object.fromEntries(
        Object.entries(fields).filter(
          ([key, value]) =>
            !(key === 'parentId' && (value === null || (!namedNull && value === 'null'))) &&
            (!constructionFields.has(key) || used.has(key)),
        ),
      )
    }),
    ...(Array.isArray(value.alignments)
      ? {
          alignments: value.alignments.map((entry) =>
            entry && typeof entry === 'object'
              ? {
                  ...entry,
                  ...(Object.hasOwn(entry, 'object')
                    ? { object: resolveReference(entry.object, ids) }
                    : {}),
                  ...(Object.hasOwn(entry, 'target')
                    ? { target: resolveReference(entry.target, ids) }
                    : {}),
                }
              : entry,
          ),
        }
      : {}),
  }) as Partial<Design>
}
/** 국소 표면 가공의 제어점, 폭 및 영향 영역 검증 */
const validateRelief = (feature: SurfaceEdit) => {
  if (
    (!feature.widthMeters && !feature.width) ||
    Math.abs(feature.amount) < 0.0001 ||
    !feature.line?.length ||
    feature.line.every(([u, v], _, line) => u === line[0][0] && v === line[0][1]) ||
    (feature.interpolation === 'bezier' &&
      (feature.line.length < 4 || (feature.line.length - 1) % 3 !== 0)) ||
    (feature.region &&
      (feature.region[0] >= feature.region[2] || feature.region[1] >= feature.region[3]))
  )
    throw Error('표면 가공의 경로, 폭, 변위 또는 범위를 확인하세요: ' + (feature.id ?? ''))
}

/** 같은 ID의 서로 다른 필드나 같은 값만 합치고 상충하는 값 차단 */
const mergeEdits = <T extends { id?: string; object?: string }>(
  updates: T[],
  keyOf: (entry: T) => string,
) => {
  const result = new Map<string, T>()
  for (const item of updates) {
    const id = keyOf(item)
    const previous = result.get(id)
    for (const [field, value] of Object.entries(item)) {
      if (
        previous &&
        Object.hasOwn(previous, field) &&
        !isDeepStrictEqual(Reflect.get(previous, field), value)
      )
        throw Object.assign(
          new Error('같은 부품에 서로 다른 수정이 요청되었습니다: ' + id + '/' + field),
          { code: 'GLB_EDIT_CONFLICT', ids: [item.id ?? item.object] },
        )
    }
    result.set(id, { ...previous, ...item })
  }
  return [...result.values()]
}

/** 수정 명세를 적용하기 전 타입, 중복, 대상 및 삭제 의도 검증 */
const normalizeRevision = (base: Design, value: unknown) => {
  const patch = parseValues<Revision>(revisionSchema, value, '수정 명세')
  for (const [key, remove, required] of [
    ['objects', 'removeObjects', ['type']],
    ['materials', 'removeMaterials', material.required],
  ] as const) {
    const ids = base[key].map(({ id }) => id)
    const changes = mergeEdits(
      (patch[key] ?? []).map((item) => ({ ...item, id: resolveReference(item.id, ids) })),
      ({ id }) => id,
    )
    const removals = [...new Set((patch[remove] ?? []).map((id) => resolveReference(id, ids)))]
    const conflict = changes.find(({ id }) => removals.includes(id))
    const unknown =
      removals.find((id) => !ids.includes(id)) ??
      changes.find(
        (item) => !ids.includes(item.id) && required.some((field) => !Object.hasOwn(item, field)),
      )?.id
    if (conflict)
      throw Object.assign(
        new Error('같은 부품의 수정과 삭제가 함께 요청되었습니다: ' + conflict.id),
        { code: 'GLB_EDIT_CONFLICT', ids: [conflict.id] },
      )
    if (unknown)
      throw Object.assign(new Error('존재하지 않는 수정 또는 삭제 대상입니다: ' + unknown), {
        code: 'GLB_REFERENCE',
        ids: [unknown],
      })
    if (Object.hasOwn(patch, key)) patch[key] = changes
    if (Object.hasOwn(patch, remove)) patch[remove] = removals
  }
  if (patch.alignments)
    patch.alignments = mergeEdits(
      patch.alignments.map((entry) => ({ offset: 0, ...entry })),
      ({ object, axis }) => object + ':' + axis,
    )
  return patch
}

/** 객체 순서를 보존하며 검증된 변경과 삭제 적용 */
const replaceById = <T extends { id: string }>(
  items: T[],
  updates: (Partial<T> & { id: string })[] = [],
  removals: string[] = [],
) => {
  const merged = new Map<string, Partial<T> & { id: string }>(items.map((item) => [item.id, item]))
  for (const id of removals) merged.delete(id)
  for (const item of updates) merged.set(item.id, { ...merged.get(item.id), ...item })
  return [...merged.values()]
}

/** 평면 단면의 퇴화 및 교차 여부와 감김 방향 계산 */
const profileWinding = (profile: number[][]) => {
  /** 평면 방향 판정용 외적 계산 */
  const cross = (a: number[], b: number[], c: number[]) =>
    (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])
  /** 선분 범위에 포함되는 점 판정 */
  const onSegment = (a: number[], b: number[], point: number[]) =>
    Math.abs(cross(a, b, point)) < 1e-10 &&
    point.every(
      (value, axis) =>
        value >= Math.min(a[axis], b[axis]) - 1e-10 && value <= Math.max(a[axis], b[axis]) + 1e-10,
    )
  const boundary = profile.map((point, index) => [point, profile[(index + 1) % profile.length]])
  const area = boundary.reduce((sum, [[x1, y1], [x2, y2]]) => sum + x1 * y2 - y1 * x2, 0)
  if (
    Math.abs(area) < 1e-10 ||
    new Set(profile.map((point) => point.join(','))).size !== profile.length
  )
    throw Error('단면에 중복 점이나 면적이 없는 영역이 있습니다.')
  for (const [i, [a, b]] of boundary.entries()) {
    for (const [c, d] of boundary.slice(i + 2, i === 0 ? -1 : undefined)) {
      if (
        (cross(a, b, c) * cross(a, b, d) < 0 && cross(c, d, a) * cross(c, d, b) < 0) ||
        onSegment(a, b, c) ||
        onSegment(a, b, d) ||
        onSegment(c, d, a) ||
        onSegment(c, d, b)
      )
        throw Error('단면 가장자리가 교차합니다.')
    }
  }
  return Math.sign(area)
}

/** 명시적으로 닫힌 프로파일을 정점이 반복되지 않는 내부 표현으로 정규화 */
const openProfile = (profile: number[][], simplify = true) => {
  if (!profile?.length) return profile
  const [x, y] = profile[0]
  const last = profile[profile.length - 1]
  const ring = x === last[0] && y === last[1] ? profile.slice(0, -1) : [...profile]
  let index = 0
  while (simplify && ring.length > 3 && index < ring.length) {
    const [ax, ay] = ring[(index - 1 + ring.length) % ring.length]
    const [bx, by] = ring[index]
    const [cx, cy] = ring[(index + 1) % ring.length]
    if (Math.abs((bx - ax) * (cy - ay) - (by - ay) * (cx - ax)) < 1e-10) {
      ring.splice(index, 1)
      index = 0
    } else index++
  }
  return ring
}

/** 경로 표현마다 제어점 개수와 구간 연속성 검증 */
const validatePath = (path?: Curve) => {
  if (!path) throw Error('Sweep의 경로가 필요합니다.')
  const segments = path.kind === 'composite' ? path.segments : [path]
  if (!segments?.length) throw Error('합성 경로의 구간이 필요합니다.')
  for (const [index, { kind, points, weights }] of segments.entries()) {
    if (
      !points ||
      points.some((point, at) => at && point.every((n, axis) => n === points[at - 1][axis])) ||
      (kind === 'arc' && points.length !== 3) ||
      (kind === 'bezier' && (points.length < 4 || (points.length - 1) % 3 !== 0)) ||
      (['bspline', 'nurbs'].includes(kind) && points.length < 4) ||
      (weights && (kind !== 'nurbs' || weights.length !== points.length))
    )
      throw Error('경로 종류와 제어점 개수 또는 가중치를 확인하세요.')
    if (
      index &&
      points[0].some(
        (n, axis) =>
          Math.abs(n - (segments[index - 1].points?.at(-1)?.[axis] ?? Infinity)) > 0.00001,
      )
    )
      throw Error('합성 경로의 인접 구간 끝점을 연결하세요.')
  }
}

/** Skin 골격이 중복되지 않은 하나의 연결된 트리인지 검증 */
const validateSkin = (item: Skin & { id: string }) => {
  const count = item.points.length
  const joints = item.points.map((_, index) => index)
  /** 연결된 구속 조건의 대표 인덱스 탐색 */
  const root = (joint: number) => {
    while (joint !== joints[joint]) joint = joints[joint]
    return joint
  }
  if (
    count > 64 ||
    item.radii.length !== count ||
    item.edges.length !== count - 1 ||
    new Set(item.points.map((point) => point.join(','))).size !== count
  )
    throw Error(
      item.id +
        '/skin: provide one radius pair per distinct joint and connect the joints in a tree.',
    )
  for (const [a, b] of item.edges) {
    if (a >= count || b >= count || root(a) === root(b))
      throw Error(item.id + '/skin: use valid joint indices and avoid cycles.')
    joints[root(a)] = root(b)
  }
}

/** 그룹 및 연산 대상이 먼저 실행되도록 정렬하고 참조 오류와 순환 차단 */
const dependencyOrder = (objects: CheckedShape[]) => {
  const byId = new Map(objects.map((item) => [item.id, item]))
  if (byId.size !== objects.length) throw Error('객체 ID가 중복되었습니다.')
  const ordered: CheckedShape[] = []
  const visited = new Set()
  const visiting = new Set()
  /** 참조 관계 순회 */
  const visit = (item: CheckedShape) => {
    if (visited.has(item.id)) return
    if (visiting.has(item.id)) throw Error('객체 참조가 순환합니다: ' + item.id)
    visiting.add(item.id)
    if (item.parentId) {
      const parent = byId.get(item.parentId)
      if (parent?.type !== 'group') throw Error(item.id + ': 존재하는 그룹을 부모로 지정하세요.')
      visit(parent)
    }
    for (const operation of item.modifiers ?? []) {
      if (!operation.target) continue
      const target = byId.get(operation.target)
      if (!target || target.type === 'group')
        throw Error(item.id + ': 실제 메시를 연산 대상으로 지정하세요.')
      visit(target)
    }
    visiting.delete(item.id)
    visited.add(item.id)
    ordered.push(item)
  }
  objects.forEach(visit)
  return ordered
}

/** 명세 형식과 선행 참조 및 수정자 실행 예산 검증 */
const validateSpecification = (input: Partial<Design>, { requireVisible = true } = {}): Design => {
  const prepared = prepareSpecification(input)
  verify(specificationSchema, prepared)
  const value = prepared as CheckedDesign
  value.objects = value.objects.map((item) => {
    if (item.profile) return { ...item, profile: openProfile(item.profile) }
    if (item.crossSection?.outline)
      return {
        ...item,
        crossSection: { ...item.crossSection, outline: openProfile(item.crossSection.outline) },
      }
    if (item.sections)
      return {
        ...item,
        sections: item.sections
          .map((section) => ({
            ...section,
            profile: openProfile(section.profile, false),
          }))
          .sort((a, b) => a.depth - b.depth),
      }
    return item
  })
  verify(specificationSchema, value)
  const materials = new Set(value.materials.map(({ id }) => id))
  const preceding = new Map()
  let estimated = 0
  if (materials.size !== value.materials.length) throw new Error('재질 ID가 중복되었습니다.')
  value.objects = dependencyOrder(value.objects)
  if (value.alignments)
    value.alignments = mergeEdits(
      value.alignments.map((entry) => ({ offset: 0, ...entry })),
      ({ object, axis }) => object + ':' + axis,
    )
  const solidIds = new Set(
    value.objects.filter(({ type, helper }) => type !== 'group' && !helper).map(({ id }) => id),
  )
  const axes = new Map()
  for (const constraint of value.alignments ?? []) {
    const key = constraint.object + ':' + constraint.axis
    if (
      constraint.object === constraint.target ||
      !solidIds.has(constraint.object) ||
      !solidIds.has(constraint.target) ||
      axes.has(key)
    )
      throw Error('형상 정렬에는 서로 다른 표시 객체와 축별 한 개의 제약을 지정하세요: ' + key)
    axes.set(key, constraint.target + ':' + constraint.axis)
  }
  for (const key of axes.keys()) {
    const visited = new Set([key])
    let dependency = axes.get(key)
    while (dependency) {
      if (visited.has(dependency)) throw Error('형상 정렬 제약이 순환합니다: ' + key)
      visited.add(dependency)
      dependency = axes.get(dependency)
    }
  }
  for (const item of value.objects) {
    if (item.materialId && !materials.has(item.materialId))
      throw new Error('존재하지 않는 재질입니다: ' + item.id)
    if (
      item.type === 'mesh' &&
      (!item.vertices ||
        !item.faces ||
        item.faces.some(
          (face) =>
            new Set(face).size !== face.length ||
            face.some((index) => index >= item.vertices.length),
        ))
    )
      throw new Error('사용자 정의 메시의 정점과 면을 확인하세요: ' + item.id)
    if (
      item.type === 'loft' &&
      (!item.sections ||
        item.sections.some(
          (section, index, sections) => index > 0 && section.depth <= sections[index - 1].depth,
        ))
    )
      throw new Error('Loft 단면은 서로 다른 깊이 순서대로 정렬하세요: ' + item.id)
    if (item.type === 'extrude' && !item.profile)
      throw new Error('돌출 단면을 지정하세요: ' + item.id)
    if (item.type === 'loft') {
      const winds = item.sections.map(({ profile }) => profileWinding(profile))
      if (winds.some((wind) => wind !== winds[0]))
        throw Error('Loft 단면의 감김 방향을 맞추세요: ' + item.id)
    }
    if (['extrude', 'revolve'].includes(item.type) && item.profile) profileWinding(item.profile)
    if (item.type === 'revolve' && (!item.profile || item.profile.some(([radius]) => radius < 0)))
      throw Error('회전 프로파일에 0 이상의 반경과 높이를 지정하세요: ' + item.id)
    if (item.type === 'sweep' || (item.type === 'curve' && item.path)) validatePath(item.path)
    if (item.type === 'sweep') {
      const section = item.crossSection
      if (!section || (section.kind === 'polygon' ? !section.outline : !section.size))
        throw Error('Sweep 단면과 치수를 지정하세요: ' + item.id)
      if (section.outline) profileWinding(section.outline)
      if (item.endScale !== undefined && item.endScale !== 1 && item.path.closed)
        throw Error('닫힌 스윕의 시작과 끝 단면 크기는 같아야 합니다: ' + item.id)
    }
    if (
      item.type === 'surface' &&
      (!item.grid || item.grid.some((row) => row.length !== item.grid[0].length))
    )
      throw Error('곡면 제어점 행의 개수를 맞추세요: ' + item.id)
    if (item.type === 'skin') validateSkin(item)
    item.features?.forEach(validateRelief)
    if (
      item.cornerRadius !== undefined &&
      (item.type !== 'box' || item.cornerRadius >= Math.min(...item.dimensions.slice(0, 2)) / 2)
    )
      throw new Error('박스의 모서리 반경은 가로와 깊이의 절반보다 작아야 합니다: ' + item.id)
    if (item.type === 'curve' && ((!item.points && !item.path) || !item.radius))
      throw new Error('곡선의 점과 반지름을 지정하세요: ' + item.id)
    let vertices =
      item.type === 'group' ? 0 : (item.vertices?.length ?? (item.points?.length ?? 32) * 16)
    if (item.type === 'skin') vertices = item.points.length * 32
    if (item.type === 'loft')
      vertices =
        (item.interpolation === 'smooth' ? 144 : item.sections.length) *
        (item.sections.every(({ profile }) => profile.length === item.sections[0].profile.length)
          ? item.sections[0].profile.length
          : 64)
    if (item.type === 'sweep' || item.path || item.type === 'surface' || item.type === 'revolve')
      vertices =
        item.type === 'surface' ? 4225 : item.type === 'revolve' ? item.profile.length * 72 : 8192
    for (const [index, mod] of (item.modifiers ?? []).entries()) {
      if (!vertices) throw new Error('그룹에는 형상 연산을 적용할 수 없습니다.')
      if (mod.type === 'array' && mod.offset.some((value) => value !== 0)) vertices *= mod.count
      else if (mod.type === 'radialArray') vertices *= mod.count
      else if (mod.type === 'mirror' && mod.axis) vertices *= 2
      else if (mod.type === 'bevel' && mod.width && mod.segments) vertices *= mod.segments * 4
      else if (mod.type === 'edgeBevel') {
        if (
          (!mod.sides && !mod.bounds) ||
          (mod.axis === 'any' && !mod.bounds) ||
          (mod.bounds && mod.bounds.some((n, axis, bounds) => axis < 3 && n > bounds[axis + 3]))
        )
          throw Error('모서리 가공의 로컬 경계 또는 위치 범위를 확인하세요: ' + item.id)
        if (
          (mod.style === 'chamfer' && mod.segments !== 1) ||
          (mod.style === 'fillet' && mod.segments < 2)
        )
          throw Error('모따기는 세그먼트 한 개, 필렛은 두 개 이상이어야 합니다: ' + item.id)
        vertices = Math.max(vertices, mod.segments * 64)
      } else if (mod.type === 'surfaceForm') {
        validateRelief(mod)
        vertices = Math.max(vertices * 2, 5200)
      } else if (mod.type === 'solidify') vertices *= 3
      else if (mod.type === 'subdivision') vertices *= 4 ** mod.levels
      else if (
        mod.type === 'lattice' &&
        mod.offsets.some((offset) => offset.some((value) => value !== 0))
      )
        vertices = Math.max(vertices, 512)
      else if (
        mod.type === 'join' &&
        preceding.get(mod.target)?.helper &&
        preceding.get(mod.target).vertices
      )
        vertices += preceding.get(mod.target).vertices
      else if (mod.type === 'split') vertices *= 3
      else if (
        mod.type === 'deform' &&
        mod.axis !== mod.direction &&
        Math.abs(mod.amount) >= 0.0001 &&
        (['bend', 'twist'].includes(mod.method) || Math.abs(mod.amount) <= 2) &&
        (!mod.range || mod.range[1] - mod.range[0] >= 0.02)
      ) {
        if (
          index === 0 &&
          (item.type === 'box' || item.type === 'plane') &&
          mod.method === 'bend'
        ) {
          const [start, end] = mod.range ?? [0, 1]
          const length = item.dimensions['XYZ'.indexOf(mod.axis)] * (end - start)
          const halfThickness = item.dimensions['XYZ'.indexOf(mod.direction)] / 2
          if (length <= halfThickness * Math.abs((mod.amount * Math.PI) / 180))
            throw Error(
              item.id +
                '/bend: radius intersects the cross-section. Increase bend length, reduce angle, or use a thickened surface.',
            )
        }
        vertices = Math.max(80, vertices) * (vertices < 70 ? 8 : 1)
      } else if (mod.type === 'boolean' && mod.operation && preceding.get(mod.target)?.vertices)
        vertices += preceding.get(mod.target).vertices * 3
      else throw new Error('수정자 매개변수나 선행 Boolean 대상을 확인하세요: ' + item.id)
      if (vertices > 180000) throw new Error('객체의 예상 형상 예산을 초과했습니다.')
    }
    estimated += vertices
    preceding.set(item.id, { type: item.type, vertices, helper: item.helper })
  }
  if (
    (requireVisible && !value.objects.some((item) => item.type !== 'group' && !item.helper)) ||
    estimated > 240000
  )
    throw new Error('표시 가능한 모델과 정점 예산을 확인하세요.')
  return value
}

/** 검증된 부분 수정과 직전 모델을 병합한 다음 전체 명세 재검증 */
const revise = (base: Design, input: unknown) => {
  const patch = normalizeRevision(base, input)
  const { materials, objects, removeMaterials, removeObjects, expectedDimensions, ...fields } =
    patch
  const merged = {
    ...base,
    ...fields,
    expectedDimensions: { ...base.expectedDimensions, ...expectedDimensions },
    materials: replaceById(base.materials, materials, removeMaterials),
    objects: replaceById(base.objects, objects, removeObjects).map<Partial<Shape>>((item) => {
      const previous = base.objects.find(({ id }) => id === item.id)
      if (!previous || previous.type === item.type) return item
      const explicit = new Set(Object.keys(objects?.find(({ id }) => id === item.id) ?? {}))
      const oldFields = new Set(shapeFields[previous.type])
      const currentFields = new Set(item.type ? shapeFields[item.type] : [])
      return Object.fromEntries(
        Object.entries(item).filter(
          ([key]) => explicit.has(key) || !oldFields.has(key) || currentFields.has(key),
        ),
      )
    }),
  }
  // 삭제 전 식별자를 기준으로 검증하여 별칭 정규화로 다른 부품에 연결되는 상황 방지
  const referencesByType: [{ id: string }[], string[] | undefined, (string | undefined)[]][] = [
    [
      base.objects,
      removeObjects,
      [
        ...merged.objects.flatMap(({ parentId, modifiers }) => [
          parentId,
          ...(modifiers ?? []).map(({ target }) => target),
        ]),
        ...(merged.alignments ?? []).flatMap(({ object, target }) => [object, target]),
      ],
    ],
    [base.materials, removeMaterials, merged.objects.map(({ materialId }) => materialId)],
  ]
  const removed = referencesByType.flatMap(([original, removals, references]) => {
    if (!removals?.length) return []
    const ids = original.map(({ id }) => id)
    return references
      .map((id) => resolveReference(id, ids))
      .filter((id) => id !== undefined && removals.includes(id))
  })
  if (removed.length)
    throw Object.assign(Error('다른 부품에서 참조 중인 대상은 삭제할 수 없습니다.'), {
      code: 'GLB_REFERENCE',
      ids: [...new Set(removed)],
    })
  return validateSpecification(merged as Partial<Design>)
}

/**
 * 부품 단위로 재검증하여 의존성이 충족된 실행 가능한 명세 복구
 * @param value 정상화 또는 용도별 변환을 거친 생성 명세
 * @param warnings 누락된 부품과 연산을 기록할 배열
 * @returns 엄격한 실행 검증을 통과한 부분 명세
 */
const recoverSpecification = (value: Partial<Design>, warnings: string[]) => {
  if (!Array.isArray(value?.objects) || !Array.isArray(value?.materials))
    return validateSpecification(value)
  const clean: Partial<Design> & Pick<Design, 'materials'> = {
    ...value,
    objects: [],
    materials: [],
  }
  delete clean.alignments
  /** 잘못된 입력에 대한 오류 구성 */
  const invalid = (label: string, error: unknown) =>
    warnings.push(label + ' · ' + modelingError(error).message)
  for (const item of value.materials.slice(0, 32)) {
    try {
      verify(material, item, '재질')
      if (clean.materials.some(({ id }) => id === item.id)) throw Error('중복 재질 ID')
      clean.materials.push(item)
    } catch (error) {
      invalid(item?.id ?? '재질', error)
    }
  }
  const available = new Map<string, Shape>()
  // 중간 명세의 그룹·보조 메시를 실체가 있는 최종 명세와 별도로 검증
  /** 대상 데이터의 유효성 검증 */
  const check = (objects: Shape[]) =>
    validateSpecification({ ...clean, objects }, { requireVisible: false })
  let pending = value.objects.slice(0, 96)
  while (pending.length) {
    const remain = []
    for (const raw of pending) {
      if (raw?.parentId && !available.has(raw.parentId)) {
        remain.push(raw)
        continue
      }
      const label = raw?.id ?? '부품'
      try {
        if (available.has(label)) throw Error('중복 부품 ID')
        const { modifiers, ...item } = raw
        if (item.materialId && !clean.materials.some(({ id }) => id === item.materialId)) {
          delete item.materialId
          warnings.push(label + ' · 지정 재질 누락으로 기본 재질 적용')
        }
        check([...available.values(), item])
        available.set(item.id, item)
      } catch (error) {
        invalid(label, error)
      }
    }
    if (remain.length === pending.length) {
      for (const item of remain) warnings.push(item.id + ' · 상위 그룹 참조를 복구하지 못해 제외')
      break
    }
    pending = remain
  }
  // 부품을 모두 등록한 뒤 선행 참조가 확보된 연산만 순서대로 복구
  for (const raw of value.objects.slice(0, 96)) {
    const item = available.get(raw?.id)
    if (!item || !Array.isArray(raw.modifiers) || item.modifiers) continue
    const operations: Modifier[] = []
    item.modifiers = operations
    for (const operation of raw.modifiers.slice(0, 6)) {
      operations.push(operation)
      try {
        check([...available.values()])
      } catch (error) {
        operations.pop()
        invalid(item.id + '/' + (operation?.type ?? '연산'), error)
      }
    }
    if (!operations.length) delete item.modifiers
  }
  const alignments: NonNullable<Design['alignments']> = []
  for (const alignment of Array.isArray(value.alignments) ? value.alignments.slice(0, 24) : []) {
    try {
      validateSpecification({
        ...clean,
        objects: [...available.values()],
        alignments: [...alignments, alignment],
      })
      alignments.push(alignment)
    } catch (error) {
      invalid(alignment?.object ?? '객체 정렬', error)
    }
  }
  if (alignments.length) clean.alignments = alignments
  return validateSpecification({ ...clean, objects: [...available.values()] })
}

export {
  prepareReliefPath,
  recoverSpecification,
  referenceKey,
  resolveReference,
  normalizeRevision,
  prepareSpecification,
  validateSpecification,
  revise,
}
