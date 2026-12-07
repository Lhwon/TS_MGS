/**
 * 파일명: specification.cjs
 * 설명: 모델링 명세와 Ollama 응답을 공유하는 스키마 및 실행 예산 검증
 * 작성자: 이희원
 * 작성일자: 2026-12-07
 */
const string = (maxLength) => ({ type: 'string', minLength: 1, maxLength })
const identifier = { ...string(48), pattern: '^[A-Za-z][A-Za-z0-9_-]*$' }
const number = (minimum, maximum) => ({ type: 'number', minimum, maximum })
const integer = (minimum, maximum) => ({ ...number(minimum, maximum), type: 'integer' })
const array = (items, maxItems, minItems = 0) => ({ type: 'array', items, minItems, maxItems })
const vec = (minimum, maximum) => array(number(minimum, maximum), 3, 3)
const choice = (...values) => ({ type: 'string', enum: values })
const object = (properties, required = Object.keys(properties)) => ({
  type: 'object',
  properties,
  required,
  additionalProperties: false,
})

const material = object(
  {
    id: identifier,
    color: { ...string(7), pattern: '^#[0-9a-fA-F]{6}$' },
    metalness: number(0, 1),
    roughness: number(0, 1),
    opacity: number(0.02, 1),
    finish: choice(
      'smooth',
      'painted_metal',
      'brushed_metal',
      'plastic',
      'wood',
      'rubber',
      'fabric',
    ),
  },
  ['id', 'color', 'metalness', 'roughness', 'opacity'],
)
const modifier = {
  anyOf: [
    object({ type: choice('bevel'), width: number(0.00001, 2), segments: integer(1, 4) }),
    object({ type: choice('array'), count: integer(2, 64), offset: vec(-30, 30) }),
    object({ type: choice('mirror'), axis: choice('X', 'Y', 'Z') }),
    object({
      type: choice('boolean'),
      target: identifier,
      operation: choice('UNION', 'DIFFERENCE', 'INTERSECT'),
    }),
  ],
}
// 전체 치수가 필요한 형상과 정점·경로·그룹 기반 형상 구분
const dimensionedTypes = ['box', 'cylinder', 'sphere', 'cone', 'torus', 'plane', 'extrude']
const otherTypes = ['mesh', 'curve', 'group']
const shapeProperties = {
  id: identifier,
  type: choice(...dimensionedTypes, ...otherTypes),
  position: vec(-100, 100),
  rotation: vec(-360, 360),
  dimensions: vec(0.0001, 100),
  cornerRadius: number(0.0001, 5),
  scale: vec(0.05, 20),
  materialId: identifier,
  parentId: identifier,
  vertices: array(vec(-10, 10), 2048, 3),
  faces: array(array(integer(0, 2047), 24, 3), 4096, 1),
  profile: array(array(number(-10, 10), 2, 2), 128, 3),
  points: array(vec(-30, 30), 128, 2),
  radius: number(0.0001, 5),
  modifiers: array(modifier, 4),
  helper: { type: 'boolean' },
}
const shape = {
  anyOf: [
    object({ ...shapeProperties, type: choice(...dimensionedTypes) }, ['id', 'type', 'dimensions']),
    object({ ...shapeProperties, type: choice(...otherTypes) }, ['id', 'type']),
  ],
}
const expectedDimensions = object(
  { width: number(0.001, 100), depth: number(0.001, 100), height: number(0.001, 100) },
  [],
)
const specificationSchema = object({
  schemaVersion: { type: 'integer', const: 1 },
  name: string(80),
  description: string(350),
  unit: choice('meter'),
  coordinateSystem: choice('Z_UP'),
  assumptions: array(string(150), 6),
  expectedDimensions,
  materials: array(material, 32),
  objects: array(shape, 96, 1),
})
const revisionSchema = object(
  {
    ...Object.fromEntries(
      Object.entries(specificationSchema.properties).filter(([key]) =>
        ['name', 'description', 'assumptions', 'expectedDimensions'].includes(key),
      ),
    ),
    objects: array(object(shapeProperties, ['id']), 96),
    materials: array(object(material.properties, ['id']), 32),
    removeObjects: array(identifier, 96),
    removeMaterials: array(identifier, 32),
  },
  [],
)
const routeSchema = object({
  action: choice('delegate', 'create', 'revise'),
  request: { type: 'string', maxLength: 4000 },
})
const photoReferenceSchema = object({
  subject: string(120),
  parts: array(object({ name: string(80), count: integer(1, 64), cue: string(150) }), 16, 1),
  hasOpenSpace: { type: 'boolean' },
})

/** 명세와 구조화 응답에서 사용하는 제한된 JSON Schema 규칙 검증 */
const verify = (schema, value, field = '명세') => {
  const fail = () => {
    throw new Error(field + '의 형식 또는 범위를 확인하세요.')
  }
  if (schema.anyOf) {
    const variant = schema.anyOf.find(({ properties }) =>
      properties.type.enum.includes(value?.type),
    )
    if (!variant) fail()
    return verify(variant, value, field)
  }
  if (schema.const !== undefined && value !== schema.const) fail()
  if (schema.enum && !schema.enum.includes(value)) fail()
  if (schema.type === 'object') {
    if (!value || typeof value !== 'object' || Array.isArray(value)) fail()
    for (const key of Object.keys(value)) {
      if (!Object.hasOwn(schema.properties, key)) fail()
      verify(schema.properties[key], value[key], field + '.' + key)
    }
    const missing = schema.required.find((key) => !Object.hasOwn(value, key))
    if (missing) throw new Error(field + '.' + missing + ' 값이 필요합니다.')
  } else if (schema.type === 'array') {
    if (!Array.isArray(value) || value.length < schema.minItems || value.length > schema.maxItems)
      fail()
    value.forEach((item, index) => verify(schema.items, item, field + '[' + index + ']'))
  } else if (schema.type === 'string') {
    if (
      typeof value !== 'string' ||
      value.length < (schema.minLength ?? 0) ||
      value.length > schema.maxLength ||
      (schema.pattern && !new RegExp(schema.pattern).test(value))
    )
      fail()
  } else if (schema.type === 'boolean') {
    if (typeof value !== 'boolean') fail()
  } else if (
    !Number.isFinite(value) ||
    (schema.type === 'integer' && !Number.isInteger(value)) ||
    value < schema.minimum ||
    value > schema.maximum
  )
    fail()
}

/** 객체 순서를 보존하며 변경 ID와 추가 ID만 반영하는 명세 병합 */
const replaceById = (items, updates = [], removals = []) => {
  const merged = new Map(items.map((item) => [item.id, item]))
  const changed = new Set(updates.map(({ id }) => id))
  if (changed.size !== updates.length || removals.some((id) => changed.has(id) || !merged.has(id)))
    throw new Error('같은 ID를 중복 수정하거나 수정과 삭제를 동시에 할 수 없습니다.')
  for (const id of removals) merged.delete(id)
  for (const item of updates) merged.set(item.id, { ...merged.get(item.id), ...item })
  return [...merged.values()]
}

/** 명세 형식과 선행 참조 및 수정자 실행 예산 검증 */
const validateSpecification = (value) => {
  verify(specificationSchema, value)
  const materials = new Set(value.materials.map(({ id }) => id))
  const preceding = new Map()
  let estimated = 0
  if (materials.size !== value.materials.length) throw new Error('재질 ID가 중복되었습니다.')
  for (const item of value.objects) {
    if (preceding.has(item.id)) throw new Error('객체 ID가 중복되었습니다: ' + item.id)
    if (item.parentId && preceding.get(item.parentId)?.type !== 'group')
      throw new Error('부모 그룹을 자식보다 먼저 선언하세요: ' + item.id)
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
    if (item.type === 'extrude' && !item.profile)
      throw new Error('돌출 단면을 지정하세요: ' + item.id)
    if (
      item.cornerRadius !== undefined &&
      (item.type !== 'box' || item.cornerRadius >= Math.min(...item.dimensions.slice(0, 2)) / 2)
    )
      throw new Error('박스의 모서리 반경은 가로와 깊이의 절반보다 작아야 합니다: ' + item.id)
    if (item.type === 'curve' && (!item.points || !item.radius))
      throw new Error('곡선의 점과 반지름을 지정하세요: ' + item.id)
    let vertices =
      item.type === 'group' ? 0 : (item.vertices?.length ?? (item.points?.length ?? 32) * 16)
    for (const mod of item.modifiers ?? []) {
      if (!vertices) throw new Error('그룹에는 형상 연산을 적용할 수 없습니다.')
      if (mod.type === 'array' && mod.count && mod.offset) vertices *= mod.count
      else if (mod.type === 'mirror' && mod.axis) vertices *= 2
      else if (mod.type === 'bevel' && mod.width && mod.segments) vertices *= mod.segments * 4
      else if (mod.type === 'boolean' && mod.operation && preceding.get(mod.target)?.vertices)
        vertices += preceding.get(mod.target).vertices * 3
      else throw new Error('수정자 매개변수나 선행 Boolean 대상을 확인하세요: ' + item.id)
      if (vertices > 180000) throw new Error('객체의 예상 형상 예산을 초과했습니다.')
    }
    estimated += vertices
    preceding.set(item.id, { type: item.type, vertices })
  }
  if (!value.objects.some((item) => item.type !== 'group' && !item.helper) || estimated > 240000)
    throw new Error('표시 가능한 모델과 정점 예산을 확인하세요.')
  return value
}

/** 검증된 부분 수정과 직전 모델을 병합한 다음 전체 명세 재검증 */
const revise = (base, patch) => {
  verify(revisionSchema, patch, '수정 명세')
  const { materials, objects, removeMaterials, removeObjects, expectedDimensions, ...fields } =
    patch
  return validateSpecification({
    ...base,
    ...fields,
    expectedDimensions: { ...base.expectedDimensions, ...expectedDimensions },
    materials: replaceById(base.materials, materials, removeMaterials),
    objects: replaceById(base.objects, objects, removeObjects),
  })
}

module.exports = {
  specificationSchema,
  revisionSchema,
  routeSchema,
  photoReferenceSchema,
  verify,
  validateSpecification,
  revise,
}
