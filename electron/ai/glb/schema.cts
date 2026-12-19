/**
 * 파일명: schema.cts
 * 설명: Ollama 응답과 Blender 입력에 공통으로 적용하는 스키마 및 단위 정규화
 * 작성자: 이희원
 * 작성일자: 2026-12-11
 */

import type { Part, Projection } from './types.cjs'

export interface Schema {
  type?: string
  const?: number
  enum?: unknown[]
  anyOf?: Schema[]
  properties?: Record<string, Schema>
  required?: string[]
  items?: Schema
  minItems?: number
  maxItems?: number
  minimum?: number
  maximum?: number
  minLength?: number
  maxLength?: number
  pattern?: string
}

/** 객체 형식의 식별자를 사용한 명세 분기 선택 */
const selectVariant = (variants: Schema[], value: unknown) => {
  const kind = value && typeof value === 'object' && 'type' in value ? value.type : undefined
  return variants.find(({ properties }) => properties?.type.enum?.includes(kind))
}

/** 최대 길이를 제한하는 필수 문자열 규칙 생성 */
const string = (maxLength: number) => ({ type: 'string', minLength: 1, maxLength })
const identifier = { ...string(48), pattern: '^[A-Za-z][A-Za-z0-9_-]*$' }

/** 실수 입력의 허용 범위 지정 */
const number = (minimum: number, maximum: number) => ({ type: 'number', minimum, maximum })
// 물리 치수와 정규화 좌표의 단위 구분
const lengthFields = new WeakSet<Schema>()

/** 미터 단위로 정규화할 물리 치수 등록 */
const length = (minimum: number, maximum: number) => {
  const field = number(minimum, maximum)
  lengthFields.add(field)
  return field
}

/** 반복 수와 인덱스에 사용할 정수 범위 지정 */
const integer = (minimum: number, maximum: number) => ({
  ...number(minimum, maximum),
  type: 'integer',
})

/** 항목 검사 규칙과 배열 크기 제한 결합 */
const array = <T extends Schema>(items: T, maxItems: number, minItems = 0) => ({
  type: 'array',
  items,
  minItems,
  maxItems,
})

/** 공간 좌표의 축별 범위와 단위 지정 */
const vec = (minimum: number, maximum: number, component = number) =>
  array(component(minimum, maximum), 3, 3)

/** 지원하는 문자열 선택지 제한 */
const choice = (...values: string[]) => ({ type: 'string', enum: values })

/** 허용 속성과 필수 키를 갖는 닫힌 객체 스키마 생성 */
const object = <P extends Record<string, Schema>>(
  properties: P,
  required = Object.keys(properties),
) => ({
  type: 'object',
  properties,
  required,
  additionalProperties: false,
})

/** 프로파일이나 표면의 두 좌표에 공통 범위 적용 */
const uv = (minimum: number, maximum: number, component = number) =>
  array(component(minimum, maximum), 2, 2)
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
const shapeProperties: Record<string, Schema> = {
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
const shapeFields: Record<string, string[]> = {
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
/** 명시된 타입이나 단위가 해석 가능한 값의 정규화 */
const normalizeValues = (schema: Schema, value: unknown): unknown => {
  if (schema.anyOf) {
    const variant = selectVariant(schema.anyOf, value)
    return variant ? normalizeValues(variant, value) : value
  }
  if (
    schema.type === 'array' &&
    Array.isArray(value) &&
    value.length <= (schema.maxItems ?? Infinity)
  ) {
    const items = schema.items
    if (items) return value.map((entry) => normalizeValues(items, entry))
  }
  if (schema.type === 'object' && value && typeof value === 'object' && !Array.isArray(value))
    return Object.fromEntries(
      Object.entries(value).map(([key, entry]) => [
        key,
        schema.properties && Object.hasOwn(schema.properties, key)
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
    Number(numeric[1]) *
    (numeric[2] ? ({ mm: 0.001, cm: 0.01, m: 1 }[numeric[2].toLowerCase()] ?? 1) : 1)
  return Number.isFinite(result) ? result : value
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
          'modifiers' in variant.properties
            ? {
                ...variant,
                properties: {
                  ...variant.properties,
                  modifiers: array(
                    {
                      anyOf: modifier.anyOf.filter(
                        (entry) => !meshEdit.anyOf.some((edit) => edit === entry),
                      ),
                    },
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

/** 정면으로 확인된 유효 윤곽과 원본 사진의 대응 관계 검증 */
const canLoftPhoto = (item: Projection) =>
  item.view === 'front' &&
  !!item.viewSource &&
  !!item.profile?.usable &&
  Array.isArray(item.profile.points) &&
  item.profile.points.length >= 3

/** 참조 가능한 사진이 있을 때만 해당 원본 순번으로 로프트 연산 제한 */
const curvedVariants = (sources: Projection[]) => {
  const indices = sources.filter(canLoftPhoto).map(({ index }) => index)
  return [
    formedPanel,
    ...(indices.length
      ? [
          {
            ...photoLoft,
            properties: {
              ...photoLoft.properties,
              photoIndex: { ...photoLoft.properties.photoIndex, enum: indices },
            },
          },
        ]
      : []),
    ...shape.anyOf.filter(({ properties }) => properties.type.enum[0] !== 'mesh'),
  ]
}

const curvedSpecificationSchema = (sources: Projection[]) => ({
  ...specificationSchema,
  properties: {
    ...specificationSchema.properties,
    objects: array({ anyOf: curvedVariants(sources) }, 96, 1),
  },
})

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
const batchSpecificationSchema = (
  parts: Part[],
  continuation: boolean,
  curved = false,
  sources: Projection[] = [],
) => {
  const schema = continuation ? revisionSchema : specificationSchema
  const allowed = new Set([
    'group',
    'box',
    'cylinder',
    'cone',
    'sphere',
    ...parts.map(({ construction }) => construction),
  ])
  const planIds = parts.flatMap(({ id, alias }) => (alias ? [id, alias] : [id]))
  if (curved && allowed.has('surface')) allowed.add('formedPanel')
  if (curved && allowed.has('loft')) allowed.add('photoLoft')
  const variants = (curved ? curvedVariants(sources) : shape.anyOf)
    .filter(({ properties }) => allowed.has(properties.type.enum[0]))
    .map((variant) =>
      'planId' in variant.properties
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
const featureKinds = ['curvature', 'bend', 'recess', 'ridge', 'opening', 'rounding', 'thickness']
const routeSchema = object(
  {
    action: choice('create', 'revise'),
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
    edit: choice('appearance', 'geometry', 'redesign', 'edgeBevel', 'surfaceForm', 'mixedMesh'),
    preserveMaterials: { type: 'boolean' },
    removalQuote: string(250),
    sizeScope: { type: 'string', enum: ['overall', 'relative', 'stock', 'feature'] },
    dimensionQuote: string(500),
    requiredFeatures: array(choice(...featureKinds), featureKinds.length),
    requiredOperations: array(
      choice('sweep', 'loft', 'revolve', 'solidify', 'bend', 'boolean', 'edgeBevel', 'surfaceForm'),
      8,
    ),
    draftId: string(36),
  },
  ['action', 'request'],
)
// 원본 사진에서 관찰한 부품 및 형상 단서의 정규화 좌표
const photoEvidence = array(object({ index: integer(0, 7), region }, ['index']), 3)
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
const verify = (schema: Schema, value: unknown, field = '명세'): void => {
  /** 명세 검증 실패 전달 */
  const fail = () => {
    throw Object.assign(new Error(field + '의 형식 또는 범위를 확인하세요.'), {
      code: 'GLB_SCHEMA',
      field,
    })
  }
  if (schema.anyOf) {
    const variant = selectVariant(schema.anyOf, value)
    if (!variant) return fail()
    return verify(variant, value, field)
  }
  if (schema.const !== undefined && value !== schema.const) fail()
  if (schema.enum && !schema.enum.includes(value)) fail()
  if (schema.type === 'object') {
    if (!value || typeof value !== 'object' || Array.isArray(value) || !schema.properties)
      return fail()
    for (const [key, entry] of Object.entries(value)) {
      if (!Object.hasOwn(schema.properties, key)) fail()
      verify(schema.properties[key], entry, field + '.' + key)
    }
    const missing = schema.required?.find((key) => !Object.hasOwn(value, key))
    if (missing)
      throw Object.assign(new Error(field + '.' + missing + ' 값이 필요합니다.'), {
        code: 'GLB_SCHEMA',
        field: field + '.' + missing,
      })
  } else if (schema.type === 'array') {
    const items = schema.items
    if (
      !items ||
      !Array.isArray(value) ||
      value.length < (schema.minItems ?? 0) ||
      value.length > (schema.maxItems ?? Infinity)
    )
      return fail()
    value.forEach((item, index) => verify(items, item, field + '[' + index + ']'))
  } else if (schema.type === 'string') {
    if (
      typeof value !== 'string' ||
      value.length < (schema.minLength ?? 0) ||
      value.length > (schema.maxLength ?? Infinity) ||
      (schema.pattern && !new RegExp(schema.pattern).test(value))
    )
      fail()
  } else if (schema.type === 'boolean') {
    if (typeof value !== 'boolean') fail()
  } else if (
    typeof value !== 'number' ||
    !Number.isFinite(value) ||
    (schema.type === 'integer' && !Number.isInteger(value)) ||
    value < (schema.minimum ?? -Infinity) ||
    value > (schema.maximum ?? Infinity)
  )
    fail()
}
export {
  material,
  shapeFields,
  constructionFields,
  meshEdit,
  specificationSchema,
  rectilinearSpecificationSchema,
  planSchema,
  revisionSchema,
  canLoftPhoto,
  curvedSpecificationSchema,
  formedPanel,
  panelParameters,
  photoLoft,
  normalizeValues,
  batchSpecificationSchema,
  routeSchema,
  photoReferenceSchema,
  verify,
}

/** 단위 정규화 및 구조 검증을 통과한 응답만 모델링 단계로 전달 */
export const parseValues = <T extends object>(schema: Schema, input: unknown, field: string): T => {
  const normalized = normalizeValues(schema, input)
  verify(schema, normalized, field)
  return normalized as T
}
