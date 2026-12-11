/**
 * 파일명: specification.cjs
 * 설명: 모델링 명세와 Ollama 응답을 공유하는 스키마 및 실행 예산 검증
 * 작성자: 이희원
 * 작성일자: 2026-12-07
 */
const { isDeepStrictEqual } = require('node:util')

const string = (maxLength) => ({ type: 'string', minLength: 1, maxLength })
const identifier = { ...string(48), pattern: '^[A-Za-z][A-Za-z0-9_-]*$' }
const number = (minimum, maximum) => ({ type: 'number', minimum, maximum })
// 물리 치수와 정규화 좌표의 단위 구분
const lengthFields = new WeakSet()
const length = (minimum, maximum) => {
  const field = number(minimum, maximum)
  lengthFields.add(field)
  return field
}
const integer = (minimum, maximum) => ({ ...number(minimum, maximum), type: 'integer' })
const array = (items, maxItems, minItems = 0) => ({ type: 'array', items, minItems, maxItems })
const vec = (minimum, maximum, component = number) => array(component(minimum, maximum), 3, 3)
const choice = (...values) => ({ type: 'string', enum: values })
const object = (properties, required = Object.keys(properties)) => ({
  type: 'object',
  properties,
  required,
  additionalProperties: false,
})
const uv = (minimum, maximum, component = number) => array(component(minimum, maximum), 2, 2)
const polygon = array(uv(-10, 10, length), 128, 3)
const curveKinds = ['polyline', 'arc', 'bezier', 'bspline', 'nurbs']
const curveFields = {
  points: array(vec(-30, 30, length), 40, 2),
  weights: array(number(0.05, 20), 40, 4),
}
const segment = object({ kind: choice(...curveKinds), ...curveFields }, ['kind', 'points'])
const curvePath = object(
  {
    kind: choice(...curveKinds, 'composite'),
    ...curveFields,
    closed: { type: 'boolean' },
    segments: array(segment, 8, 1),
  },
  ['kind'],
)
const sectionShape = object(
  {
    kind: choice('circle', 'ellipse', 'rectangle', 'polygon'),
    size: uv(0.0001, 30, length),
    outline: polygon,
  },
  ['kind'],
)
const boundary = choice('sharp', 'smooth')
const region = array(number(0, 1), 4, 4)
const direction = choice('longitudinal', 'transverse', 'compound')
// 곡면에 붙는 경로의 UV 제어점 및 물리 가공 치수
const reliefPath = array(uv(0, 1), 12, 2)
const reliefFields = {
  line: reliefPath,
  pathShape: choice('sCurve'),
  pathAxis: choice('U', 'V'),
  interpolation: choice('polyline', 'bezier'),
  widthMeters: length(0.0001, 2),
  profile: choice('round', 'flat', 'v'),
  displacement: choice(
    'normal',
    'positiveX',
    'negativeX',
    'positiveY',
    'negativeY',
    'positiveZ',
    'negativeZ',
  ),
  boundary,
}
const surfaceFeature = object(
  {
    ...reliefFields,
    width: number(0.008, 0.35),
    amount: length(-1, 1),
    id: identifier,
  },
  ['line', 'amount'],
)

// 기존 객체의 로컬 좌표에서 면과 모서리를 지정하는 가공 연산
const edgeBevel = object(
  {
    type: choice('edgeBevel'),
    id: identifier,
    style: choice('bevel', 'fillet', 'chamfer'),
    axis: choice('X', 'Y', 'Z', 'any'),
    sides: array(choice('min', 'max', 'any'), 2, 2),
    bounds: array(number(0, 1), 6, 6),
    radius: length(0.00001, 2),
    segments: integer(1, 12),
  },
  ['type', 'id', 'style', 'axis', 'radius', 'segments'],
)
const surfaceForm = object(
  {
    ...reliefFields,
    type: choice('surfaceForm'),
    id: identifier,
    kind: choice('ridge', 'groove', 'recess', 'emboss', 'crease', 'bulge', 'indentation'),
    face: choice('positiveX', 'negativeX', 'positiveY', 'negativeY', 'positiveZ', 'negativeZ'),
    amount: length(0.0001, 1),
    region,
  },
  ['type', 'id', 'kind', 'face', 'widthMeters', 'amount'],
)
const meshEdit = { anyOf: [edgeBevel, surfaceForm] }

/** 사용자가 지정한 S자 경로를 면 좌표의 베지어 제어점으로 전개 */
const prepareReliefPath = (feature, prompt) => {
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
    const end = points.pop()
    const cross = ([u, v]) =>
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
    edgeBevel,
    surfaceForm,
    object({ type: choice('bevel'), width: length(0.00001, 2), segments: integer(1, 4) }),
    object({ type: choice('array'), count: integer(2, 64), offset: vec(-30, 30, length) }),
    object({ type: choice('mirror'), axis: choice('X', 'Y', 'Z') }),
    object({
      type: choice('radialArray'),
      axis: choice('X', 'Y', 'Z'),
      count: integer(2, 32),
      angle: number(1, 360),
    }),
    object({ type: choice('solidify'), thickness: length(0.0001, 1) }),
    object({ type: choice('subdivision'), levels: integer(1, 2) }),
    object({ type: choice('lattice'), offsets: array(vec(-0.5, 0.5), 8, 8) }),
    object({ type: choice('join'), target: identifier }),
    object({
      type: choice('split'),
      axis: choice('X', 'Y', 'Z'),
      at: number(0.05, 0.95),
      gap: length(0.0001, 1),
    }),
    object(
      {
        type: choice('deform'),
        method: choice('bend', 'twist', 'taper', 'stretch', 'shear', 'local'),
        axis: choice('X', 'Y', 'Z'),
        direction: choice('X', 'Y', 'Z'),
        amount: number(-170, 170),
        range: uv(0, 1),
      },
      ['type', 'method', 'axis', 'direction', 'amount'],
    ),
    object({
      type: choice('boolean'),
      target: identifier,
      operation: choice('UNION', 'DIFFERENCE', 'INTERSECT'),
    }),
  ],
}
// 전체 치수가 필요한 형상과 정점·경로·그룹 기반 형상 구분
const dimensionedTypes = ['box', 'cylinder', 'sphere', 'cone', 'torus', 'plane', 'extrude']
const otherTypes = ['mesh', 'loft', 'curve', 'sweep', 'revolve', 'surface', 'skin', 'group']
const shapeProperties = {
  id: identifier,
  type: choice(...dimensionedTypes, ...otherTypes),
  position: vec(-100, 100, length),
  rotation: vec(-360, 360),
  dimensions: vec(0.0001, 100, length),
  cornerRadius: length(0.0001, 5),
  scale: vec(0.05, 20),
  materialId: identifier,
  planId: identifier,
  parentId: identifier,
  vertices: array(vec(-10, 10, length), 256, 3),
  faces: array(array(integer(0, 255), 24, 3), 512, 1),
  profile: polygon,
  sections: array(
    object(
      {
        depth: length(-30, 30),
        profile: array(uv(-10, 10, length), 24, 3),
        offset: uv(-10, 10, length),
        roll: number(-45, 45),
      },
      ['depth', 'profile'],
    ),
    24,
    2,
  ),
  points: array(vec(-30, 30, length), 128, 2),
  radius: length(0.0001, 5),
  path: curvePath,
  crossSection: sectionShape,
  endScale: number(0.1, 4),
  interpolation: choice('linear', 'smooth'),
  angle: number(5, 360),
  grid: array(array(vec(-10, 10, length), 8, 2), 8, 2),
  edges: array(array(integer(0, 63), 2, 2), 63, 1),
  radii: array(uv(0.001, 2, length), 64, 2),
  features: array(surfaceFeature, 6),
  modifiers: array(modifier, 6),
  helper: { type: 'boolean' },
}
const shapeFields = {
  box: ['dimensions', 'cornerRadius'],
  cylinder: ['dimensions'],
  sphere: ['dimensions'],
  cone: ['dimensions'],
  torus: ['dimensions'],
  plane: ['dimensions'],
  extrude: ['dimensions', 'profile'],
  mesh: ['vertices', 'faces'],
  loft: ['sections', 'interpolation'],
  sweep: ['path', 'crossSection', 'endScale'],
  curve: ['radius', 'path', 'points'],
  revolve: ['profile', 'angle'],
  surface: ['grid', 'features', 'interpolation'],
  skin: ['points', 'edges', 'radii'],
  group: [],
}
const optionalFields = new Set(['cornerRadius', 'interpolation', 'angle', 'features', 'endScale'])
const shape = {
  anyOf: Object.entries(shapeFields).map(([type, fields]) => {
    const keys = ['id', 'position', 'rotation', 'scale', 'parentId', ...fields]
    if (type !== 'group') keys.push('materialId', 'modifiers', 'helper', 'planId')
    const properties = Object.fromEntries(keys.map((key) => [key, shapeProperties[key]]))
    return object({ type: choice(type), ...properties }, [
      'id',
      'type',
      ...fields.filter(
        (key) => !optionalFields.has(key) && !(type === 'curve' && key !== 'radius'),
      ),
    ])
  }),
}
const constructionFields = new Set(Object.values(shapeFields).flat())

/** 구분 기호와 대소문자 차이만 허용하는 참조 이름 정규화 */
const referenceKey = (value) =>
  typeof value === 'string'
    ? value
        .normalize('NFKC')
        .toLowerCase()
        .replace(/[\s_-]+/g, '')
    : undefined

/** 동일한 후보가 하나일 때만 참조 오탈자 복구 */
const resolveReference = (id, ids) => {
  if (typeof id !== 'string' || ids.includes(id)) return id
  const candidates = ids.filter((candidate) => referenceKey(candidate) === referenceKey(id))
  return candidates.length === 1 ? candidates[0] : id
}

/** 명시된 타입이나 단위가 해석 가능한 값의 정규화 */
const normalizeValues = (schema, value) => {
  if (schema.anyOf) {
    const variant = schema.anyOf.find(({ properties }) =>
      properties.type.enum.includes(value?.type),
    )
    return variant ? normalizeValues(variant, value) : value
  }
  if (schema.type === 'array' && Array.isArray(value) && value.length <= schema.maxItems)
    return value.map((entry) => normalizeValues(schema.items, entry))
  if (schema.type === 'object' && value && typeof value === 'object' && !Array.isArray(value))
    return Object.fromEntries(
      Object.entries(value).map(([key, entry]) => [
        key,
        Object.hasOwn(schema.properties, key)
          ? normalizeValues(schema.properties[key], entry)
          : entry,
      ]),
    )
  if (typeof value !== 'string') return value
  if (schema.type === 'boolean' && /^(?:true|false)$/.test(value.trim()))
    return value.trim() === 'true'
  if (schema.type !== 'number' && schema.type !== 'integer') return value
  const numeric = /^([+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?)(?:\s*(mm|cm|m))?$/i.exec(
    value.trim(),
  )
  if (!numeric || (numeric[2] && !lengthFields.has(schema))) return value
  const result =
    Number(numeric[1]) * (numeric[2] ? { mm: 0.001, cm: 0.01, m: 1 }[numeric[2].toLowerCase()] : 1)
  return Number.isFinite(result) ? result : value
}

/** 선택한 형상에서 사용하지 않는 다른 형상의 입력과 빈 부모 표기 정리 */
const prepareSpecification = (value) => {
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
  })
}
const expectedDimensions = object(
  { width: length(0.001, 100), depth: length(0.001, 100), height: length(0.001, 100) },
  [],
)
const anchor = choice('min', 'center', 'max')
const alignment = object(
  {
    object: identifier,
    target: identifier,
    axis: choice('X', 'Y', 'Z'),
    anchor,
    targetAnchor: anchor,
    offset: length(-10, 10),
  },
  ['object', 'target', 'axis', 'anchor', 'targetAnchor'],
)
const specificationFields = {
  schemaVersion: { type: 'integer', const: 1 },
  name: string(80),
  description: string(350),
  unit: choice('meter'),
  coordinateSystem: choice('Z_UP'),
  assumptions: array(string(150), 6),
  expectedDimensions,
  materials: array(material, 32),
  objects: array(shape, 96, 1),
}
const specificationSchema = object(
  { ...specificationFields, alignments: array(alignment, 24) },
  Object.keys(specificationFields),
)
// 일반 정형물 요청에서 필요하지 않은 고급 가공 항목을 추론 입력에서 제외
const rectilinearSpecificationSchema = {
  ...specificationSchema,
  properties: {
    ...specificationSchema.properties,
    objects: {
      ...specificationSchema.properties.objects,
      items: {
        anyOf: shape.anyOf.map((variant) =>
          variant.properties.modifiers
            ? {
                ...variant,
                properties: {
                  ...variant.properties,
                  modifiers: array(
                    { anyOf: modifier.anyOf.filter((entry) => !meshEdit.anyOf.includes(entry)) },
                    6,
                  ),
                },
              }
            : variant,
        ),
      },
    },
  },
}
// 표면 조형의 입력은 Blender에 전달하기 전에 실행 명세로 변환
const formedRelief = object(
  {
    ...reliefFields,
    id: identifier,
    kind: choice('recess', 'ridge'),
    region,
    direction: choice('longitudinal', 'transverse'),
    depth: length(0.0001, 0.5),
    height: length(0.0001, 0.5),
    boundary,
    count: integer(1, 4),
  },
  ['id', 'kind'],
)
const draftPose = Object.fromEntries(
  ['id', 'planId', 'materialId', 'parentId', 'position', 'rotation'].map((key) => [
    key,
    shapeProperties[key],
  ]),
)
const formedPanel = object(
  {
    ...draftPose,
    type: choice('formedPanel'),
    size: uv(0.02, 10, length),
    rise: uv(-2, 2, length),
    thickness: length(0.0001, 0.5),
    orientation: choice('horizontal', 'upright'),
    profileType: choice('arc', 'fold'),
    relief: array(formedRelief, 6),
  },
  ['id', 'type', 'size', 'rise', 'thickness', 'orientation'],
)
const photoLoft = object(
  {
    ...draftPose,
    type: choice('photoLoft'),
    photoIndex: integer(0, 7),
    dimensions: vec(0.02, 10, length),
    sectionScales: array(uv(0.2, 1.5), 5, 2),
  },
  ['id', 'type', 'photoIndex', 'dimensions', 'sectionScales'],
)
// 단일 외피의 치수·형상만 추론하고 객체 계층과 위치는 엔진에서 지정
const panelParameters = object(
  {
    size: formedPanel.properties.size,
    rise: formedPanel.properties.rise,
    thickness: formedPanel.properties.thickness,
    orientation: formedPanel.properties.orientation,
    profileType: formedPanel.properties.profileType,
    relief: formedPanel.properties.relief,
    material,
  },
  ['size', 'rise', 'thickness', 'orientation', 'relief'],
)
const curvedVariants = [
  formedPanel,
  photoLoft,
  ...shape.anyOf.filter(({ properties }) => properties.type.enum[0] !== 'mesh'),
]
const curvedSpecificationSchema = {
  ...specificationSchema,
  properties: {
    ...specificationSchema.properties,
    objects: array({ anyOf: curvedVariants }, 96, 1),
  },
}
const revisionSchema = object(
  {
    ...Object.fromEntries(
      Object.entries(specificationSchema.properties).filter(([key]) =>
        ['name', 'description', 'assumptions', 'expectedDimensions', 'alignments'].includes(key),
      ),
    ),
    objects: array(object(shapeProperties, ['id']), 96),
    materials: array(object(material.properties, ['id']), 32),
    removeObjects: array(identifier, 96),
    removeMaterials: array(identifier, 32),
  },
  [],
)

/** 분할 설계에서 계획한 공법과 결합·절삭용 기본 형상만 구조화 응답에 제공 */
const batchSpecificationSchema = (parts, continuation, curved = false) => {
  const schema = continuation ? revisionSchema : specificationSchema
  const allowed = new Set([
    'group',
    'box',
    'cylinder',
    'cone',
    'sphere',
    ...parts.map(({ construction }) => construction),
  ])
  const planIds = parts.flatMap(({ id, alias }) => [id, alias])
  if (curved && allowed.has('surface')) allowed.add('formedPanel')
  if (curved && allowed.has('loft')) allowed.add('photoLoft')
  const variants = (curved ? curvedVariants : shape.anyOf)
    .filter(({ properties }) => allowed.has(properties.type.enum[0]))
    .map((variant) =>
      variant.properties.planId
        ? { ...variant, properties: { ...variant.properties, planId: choice(...planIds) } }
        : variant,
    )
  return {
    ...schema,
    properties: {
      ...schema.properties,
      objects: { ...schema.properties.objects, items: { anyOf: variants } },
    },
  }
}
const routeSchema = object(
  {
    action: choice('delegate', 'create', 'revise'),
    request: { type: 'string', maxLength: 4000 },
    name: string(80),
    complexity: choice('regular', 'complex'),
    form: choice(
      'planarAssembly',
      'formedSurface',
      'changingProfile',
      'bentProfile',
      'surfaceRelief',
      'roundedEnvelope',
    ),
    edit: choice('appearance', 'geometry', 'redesign'),
    draftId: string(36),
  },
  ['action', 'request'],
)
// 원본 사진에서 관찰한 부품 및 형상 단서의 정규화 좌표
const photoEvidence = array(object({ index: integer(0, 7), region }, ['index']), 3)
const featureKinds = ['curvature', 'bend', 'recess', 'ridge', 'opening', 'rounding', 'thickness']
const features = array(
  object(
    {
      id: identifier,
      kind: choice(...featureKinds),
      source: choice('observed', 'estimated'),
      direction,
      region,
      profileType: choice('line', 'arc', 'ellipse', 'polygon', 'sampled'),
      curvature: number(-10000, 10000),
      depth: length(0.0001, 10),
      height: length(0.0001, 10),
      thickness: length(0.0001, 10),
      continuity: choice('position', 'tangent'),
      boundary,
      symmetry: choice('symmetric', 'asymmetric', 'unknown'),
      count: integer(1, 64),
      evidence: photoEvidence,
      line: array(uv(0, 1), 12, 2),
      value: number(0.0001, 180),
      unit: choice('meter', 'degree'),
      confidence: choice('low', 'medium', 'high'),
      quote: string(160),
    },
    ['id', 'kind', 'source'],
  ),
  5,
)
const photoReferenceSchema = object(
  {
    subject: string(120),
    parts: array(
      object(
        {
          id: identifier,
          name: string(80),
          count: integer(1, 64),
          cue: string(150),
          evidence: photoEvidence,
          features,
          profile: array(uv(0, 1), 18, 3),
          category: choice('flat', 'curved', 'sectioned', 'tubular', 'solid', 'frame'),
          symmetric: { type: 'boolean' },
          connection: string(100),
          material: string(80),
          relativeSize: uv(0, 1),
          color: { ...string(7), pattern: '^#[0-9a-fA-F]{6}$' },
        },
        ['name', 'count', 'cue'],
      ),
      16,
      1,
    ),
    hasOpenSpace: { type: 'boolean' },
    silhouette: string(350),
    views: array(
      object({
        index: integer(0, 7),
        view: choice(
          'front',
          'rear',
          'side',
          'left',
          'top',
          'iso',
          'frontLeft',
          'rearLeft',
          'rearRight',
          'unknown',
        ),
      }),
      8,
    ),
  },
  ['subject', 'parts', 'hasOpenSpace', 'silhouette'],
)
const planSchema = object({
  parts: array(
    object(
      {
        id: identifier,
        intent: string(160),
        construction: choice(...dimensionedTypes, ...otherTypes),
        referenceId: identifier,
        evidence: photoEvidence,
        features,
        operations: array(
          choice(...modifier.anyOf.map(({ properties }) => properties.type.enum[0])),
          6,
        ),
      },
      ['id', 'intent', 'construction', 'operations'],
    ),
    20,
    1,
  ),
})

/** 명세와 구조화 응답에서 사용하는 제한된 JSON Schema 규칙 검증 */
const verify = (schema, value, field = '명세') => {
  const fail = () => {
    throw Object.assign(new Error(field + '의 형식 또는 범위를 확인하세요.'), {
      code: 'GLB_SCHEMA',
      field,
    })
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
    if (missing)
      throw Object.assign(new Error(field + '.' + missing + ' 값이 필요합니다.'), {
        code: 'GLB_SCHEMA',
        field: field + '.' + missing,
      })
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

/** 국소 표면 가공의 제어점, 폭 및 영향 영역 검증 */
const validateRelief = (feature) => {
  if (
    (!feature.widthMeters && !feature.width) ||
    Math.abs(feature.amount) < 0.0001 ||
    !feature.line?.length ||
    feature.line.every(([u, v]) => u === feature.line[0][0] && v === feature.line[0][1]) ||
    (feature.interpolation === 'bezier' &&
      (feature.line.length < 4 || (feature.line.length - 1) % 3 !== 0)) ||
    (feature.region &&
      (feature.region[0] >= feature.region[2] || feature.region[1] >= feature.region[3]))
  )
    throw Error('표면 가공의 경로, 폭, 변위 또는 범위를 확인하세요: ' + (feature.id ?? ''))
}

/** 같은 ID의 서로 다른 필드나 같은 값만 합치고 상충하는 값 차단 */
const mergeEdits = (updates, keyOf) => {
  const result = new Map()
  for (const item of updates) {
    const id = keyOf(item)
    const previous = result.get(id) ?? {}
    for (const [field, value] of Object.entries(item)) {
      if (Object.hasOwn(previous, field) && !isDeepStrictEqual(previous[field], value))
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
const normalizeRevision = (base, value) => {
  const patch = normalizeValues(revisionSchema, value)
  verify(revisionSchema, patch, '수정 명세')
  for (const [key, remove, required] of [
    ['objects', 'removeObjects', ['type']],
    ['materials', 'removeMaterials', material.required],
  ]) {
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
const replaceById = (items, updates = [], removals = []) => {
  const merged = new Map(items.map((item) => [item.id, item]))
  for (const id of removals) merged.delete(id)
  for (const item of updates) merged.set(item.id, { ...merged.get(item.id), ...item })
  return [...merged.values()]
}

/** 평면 단면의 퇴화 및 교차 여부와 감김 방향 계산 */
const profileWinding = (profile) => {
  const cross = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])
  const onSegment = (a, b, point) =>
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
const openProfile = (profile, simplify = true) => {
  if (!profile?.length) return profile
  const [x, y] = profile[0]
  const last = profile.at(-1)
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
const validatePath = (path) => {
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
      points[0].some((n, axis) => Math.abs(n - segments[index - 1].points.at(-1)[axis]) > 0.00001)
    )
      throw Error('합성 경로의 인접 구간 끝점을 연결하세요.')
  }
}

/** Skin 골격이 중복되지 않은 하나의 연결된 트리인지 검증 */
const validateSkin = (item) => {
  const count = item.points.length
  const joints = item.points.map((_, index) => index)
  const root = (joint) => {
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
const dependencyOrder = (objects) => {
  const byId = new Map(objects.map((item) => [item.id, item]))
  if (byId.size !== objects.length) throw Error('객체 ID가 중복되었습니다.')
  const ordered = []
  const visited = new Set()
  const visiting = new Set()
  const visit = (item) => {
    if (visited.has(item.id)) return
    if (visiting.has(item.id)) throw Error('객체 참조가 순환합니다: ' + item.id)
    visiting.add(item.id)
    if (item.parentId) {
      const parent = byId.get(item.parentId)
      if (parent?.type !== 'group') throw Error(item.id + ': 존재하는 그룹을 부모로 지정하세요.')
      visit(parent)
    }
    for (const operation of item.modifiers ?? []) {
      if (!('target' in operation)) continue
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
const validateSpecification = (value, { requireVisible = true } = {}) => {
  value = prepareSpecification(value)
  verify(specificationSchema, value)
  value = {
    ...value,
    objects: value.objects.map((item) => {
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
    }),
  }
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
          (mod.bounds && mod.bounds.slice(0, 3).some((n, axis) => n > mod.bounds[axis + 3]))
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
        if (index === 0 && ['box', 'plane'].includes(item.type) && mod.method === 'bend') {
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
const revise = (base, patch) => {
  patch = normalizeRevision(base, patch)
  const { materials, objects, removeMaterials, removeObjects, expectedDimensions, ...fields } =
    patch
  const merged = {
    ...base,
    ...fields,
    expectedDimensions: { ...base.expectedDimensions, ...expectedDimensions },
    materials: replaceById(base.materials, materials, removeMaterials),
    objects: replaceById(base.objects, objects, removeObjects).map((item) => {
      const previous = base.objects.find(({ id }) => id === item.id)
      if (!previous || previous.type === item.type) return item
      const explicit = new Set(Object.keys(objects.find(({ id }) => id === item.id) ?? {}))
      const oldFields = new Set(shapeFields[previous.type])
      const currentFields = new Set(shapeFields[item.type])
      return Object.fromEntries(
        Object.entries(item).filter(
          ([key]) => explicit.has(key) || !oldFields.has(key) || currentFields.has(key),
        ),
      )
    }),
  }
  // 삭제 전 식별자를 기준으로 검증하여 별칭 정규화로 다른 부품에 연결되는 상황 방지
  const removed = [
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
  ].flatMap(([original, removals, references]) => {
    if (!removals?.length) return []
    const ids = original.map(({ id }) => id)
    return references.map((id) => resolveReference(id, ids)).filter((id) => removals.includes(id))
  })
  if (removed.length)
    throw Object.assign(Error('다른 부품에서 참조 중인 대상은 삭제할 수 없습니다.'), {
      code: 'GLB_REFERENCE',
      ids: [...new Set(removed)],
    })
  return validateSpecification(merged)
}

/**
 * 부품 단위로 재검증하여 의존성이 충족된 실행 가능한 명세 복구
 * @param value 정상화 또는 용도별 변환을 거친 생성 명세
 * @param warnings 누락된 부품과 연산을 기록할 배열
 * @returns 엄격한 실행 검증을 통과한 부분 명세
 */
const recoverSpecification = (value, warnings) => {
  if (!Array.isArray(value?.objects) || !Array.isArray(value?.materials))
    return validateSpecification(value)
  const clean = { ...value, objects: [], materials: [] }
  delete clean.alignments
  const invalid = (label, error) => warnings.push(label + ' · ' + error.message)
  for (const item of value.materials.slice(0, 32)) {
    try {
      verify(material, item, '재질')
      if (clean.materials.some(({ id }) => id === item.id)) throw Error('중복 재질 ID')
      clean.materials.push(item)
    } catch (error) {
      invalid(item?.id ?? '재질', error)
    }
  }
  const available = new Map()
  // 중간 명세의 그룹·보조 메시를 실체가 있는 최종 명세와 별도로 검증
  const check = (objects) => validateSpecification({ ...clean, objects }, { requireVisible: false })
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
    const operations = []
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
  const alignments = []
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

module.exports = {
  meshEdit,
  prepareReliefPath,
  recoverSpecification,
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
  referenceKey,
  resolveReference,
  normalizeRevision,
  prepareSpecification,
  validateSpecification,
  revise,
}
