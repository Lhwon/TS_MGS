/**
 * 파일명: modeling.cts
 * 설명: 형상 계열 선택과 곡면 초안의 실행 명세 변환
 * 작성자: 이희원
 * 작성일자: 2026-12-08
 */
import type {
  Observation,
  Design,
  Dimensions,
  Part,
  Plan,
  Projection,
  Relief,
  Route,
} from './types.cjs'
import {
  curvedSpecificationSchema,
  formedPanel,
  panelParameters,
  photoLoft,
  rectilinearSpecificationSchema,
  prepareReliefPath,
  specificationSchema,
} from './specification.cjs'

import { parseValues } from './schema.cjs'

// 본체 외형에 영향을 주는 관찰 형상과 기존 셰이프 연산의 분류
const units: Record<string, number> = { mm: 0.001, cm: 0.01, m: 1 }
const formedFeatures = new Set(['curvature', 'bend', 'recess', 'ridge'])
const formedConstructions = new Set(['surface', 'sweep', 'curve', 'loft'])
const reliefTerms = {
  recess: /패임|홈|국소\s*오목|recess|groove|localized concavity/i,
  ridge: /돌출|리브|돌기|ridge|\brib\b|emboss|raised/i,
}

/** 원문에 폭과 변위가 기록된 단일 S자 특징을 물리 치수로 복구 */
const explicitRelief = (prompt: string) => {
  const match = /(?:[sSＳ]\s*자|\bS[- ](?:shaped|curve)\b)[^.!?\n]{0,100}/i.exec(prompt)
  if (!match) return undefined
  const clause = prompt.slice(Math.max(0, match.index - 36), match.index + match[0].length)
  if (/넣지\s*마|제거|삭제|without|do not/i.test(clause)) return undefined
  const kind: Relief['kind'] | undefined =
    reliefTerms.recess.test(clause) || /홈/.test(clause)
      ? 'recess'
      : reliefTerms.ridge.test(clause)
        ? 'ridge'
        : undefined
  /** 치수 항목에서 크기 추출 */
  const size = (label: string) => {
    const measure = new RegExp(
      `(?:${label})\\s*(?:는|은|:)?\\s*(\\d+(?:\\.\\d+)?)\\s*(mm|cm|m)(?![a-z])`,
      'i',
    ).exec(clause)
    return measure ? Number(measure[1]) * units[measure[2].toLowerCase()] : 0
  }
  const widthMeters = size('폭|너비|width')
  const amount = size(kind === 'ridge' ? '높이|height' : '깊이|depth')
  if (!kind || !(widthMeters >= 0.0001 && widthMeters <= 2 && amount >= 0.0001 && amount <= 0.5))
    return undefined
  return { kind, widthMeters, [kind === 'ridge' ? 'height' : 'depth']: amount }
}

const curvedGuide =
  ' Build the main shape from profiles and features. For a curved or folded sheet, use formedPanel: size=[width, length] in meters, rise=[crosswise center rise, lengthwise center rise], positive rise convex, negative concave, thickness in meters, orientation horizontal or upright. X is width; upright length is Z, horizontal length is Y. A formedPanel builds one continuous mesh with its own thickness. Optional profileType fold produces straight facets. Relief uses id, kind recess or ridge, a nonempty normalized region [u0,v0,u1,v1], and a direction. Use depth for a recess and height for a ridge, signed displacement is computed by the engine. ' +
  'Use box with cornerRadius for intentional planar faces and genuinely rounded plan corners. Use loft for changing transverse sections, sweep for a path and revolve for axisymmetric parts. If a frontal projection with usable masked profile is supplied, photoLoft may reference its original photoIndex and use dimensions in XYZ with ordered [width,height] sectionScales; physical scale is never taken from pixels. Do not approximate required curved or relief surfaces by stacking boxes. Assemble in the same coordinate frame.'

const singlePanelGuide =
  'Return only physical parameters of one continuous panel. Size=[width,length] in meters; horizontal length is depth, upright length is height. Rise=[signed crosswise center rise,signed lengthwise center rise] in meters, convex positive and concave negative. Panel thickness is not total height. Use an empty relief array when no features are requested. Grooves and ribs belong to relief: positive depth for a recess or positive height for a ridge. Use pathShape=sCurve for an S path and widthMeters for its full width. For custom curves use line as normalized UV control points. For straight features use two points or region [u0,v0,u1,v1] and direction longitudinal/transverse. Keep explicit measurements and a stable id for each feature.'

const roundedGuide =
  ' Keep planar faces and make the rounded outline with one rounded footprint per solid. A box with cornerRadius has real circular corners in XY with unchanged Z height. Put the explicit radius in cornerRadius in meters. For an asymmetric planar outline use extrude with a closed 2D outline. Use loft only when the cross section intentionally changes. Locate neighboring fixtures using shared dimensions instead of placing separate blocks near the rounded corners.'

/** 분류 응답에서 생략된 형상 계열을 사용자가 명시한 표면 특징으로 보완 */
const geometryIntent = (route: Route, prompt: string) => ({
  ...route,
  form:
    route.form ??
    (/곡면|곡률|굴곡|\bcurved\s+(?:face|surface|panel)\b/i.test(prompt)
      ? 'formedSurface'
      : undefined),
})

/** 부착물 또는 프레임을 포함하는 전체 조립과 단일 패널 요청 구분 */
const requestsSinglePanel = (prompt: string) =>
  /(?:패널|판재|부품)\s*만|^\s*(?:단일|한\s*장의|single panel\b|one sheet\b)\s|\bpanel only\b/i.test(
    prompt,
  )

/**
 * 요청 계획과 부품의 실측 단서로 형상 계열 선택
 * @param route 사용자 요청의 형상 분석
 * @param reference 사진에서 관찰한 부품
 * @param plan 부품별 구성 계획
 * @param projections 사진에서 추출한 정면 후보
 * @returns 내부 모델링 계열
 */
const selectModelingFamily = (
  route: Route,
  reference: Observation | undefined,
  plan: Plan | undefined,
  projections: Projection[],
) => {
  const parts = [...(reference?.parts ?? []), ...(plan?.parts ?? [])]
  if (
    parts.some(({ features }) =>
      features?.some(
        ({ kind, source, confidence }) =>
          formedFeatures.has(kind) && source === 'observed' && confidence !== 'low',
      ),
    ) ||
    parts.some(({ category }) => category === 'curved') ||
    (route.form && route.form !== 'planarAssembly')
  )
    return 'curved'
  if (
    route.form !== 'planarAssembly' &&
    (route.complexity === 'complex' ||
      plan?.parts.some(({ construction }) => formedConstructions.has(construction)) ||
      (reference?.parts.some(({ category }) => category === 'sectioned') &&
        projections.some(
          ({ view, viewSource, profile }) =>
            ['front', 'rear', 'left', 'side'].includes(view ?? '') &&
            viewSource === 'filename' &&
            profile?.usable &&
            profile.curveRatio >= 0.34,
        )))
  )
    return 'curved'
  return 'rectilinear'
}

/** 현 길이와 솟음량으로 원호 또는 절곡의 실제 높이 계산 */
const profileHeight = (parameter: number, span: number, rise: number, fold: boolean) => {
  if (!rise) return 0
  if (fold) return rise * (1 - Math.abs(parameter))
  const half = span / 2
  const radius = (half ** 2 + rise ** 2) / (2 * Math.abs(rise))
  const coordinate = parameter * half
  return (
    rise -
    (Math.sign(rise) * coordinate ** 2) /
      (radius + Math.sqrt(Math.max(0, radius ** 2 - coordinate ** 2)))
  )
}

/**
 * 지정한 영역과 방향을 홈 또는 리브의 연산 입력으로 변환
 * @param relief 닫힌 정규화 영역과 물리 깊이 또는 높이
 * @param partId 오류를 보고할 객체 식별자
 * @returns 곡면의 국소 변위 연산 정보
 */
const compileRelief = (
  { id, kind, region, direction, height, depth, count = 1, ...profile }: Relief,
  partId: string,
) => {
  const amount = kind === 'recess' ? -(depth ?? NaN) : height
  if (!Number.isFinite(amount) || (kind === 'recess' ? height !== undefined : depth !== undefined))
    throw Error(`패임·돌출 치수를 확인하세요: ${partId}/${id}`)
  if (profile.line || profile.pathShape) return [prepareReliefPath({ id, ...profile, amount })]
  if (!region || !direction) throw Error(`패임·돌출 경로를 확인하세요: ${partId}/${id}`)
  const [left, bottom, right, top] = region
  const longitudinal = direction === 'longitudinal'
  const start = longitudinal ? left : bottom
  const span = (longitudinal ? right - left : top - bottom) / count
  const length = longitudinal ? top - bottom : right - left
  if (!(length > 0.015 && span >= 0.016))
    throw Error(`패임·돌출 영역 또는 치수를 확인하세요: ${partId}/${id}`)
  const width = Math.min(0.35, span / 2)
  return Array.from({ length: count }, (_, index) => {
    const center = start + (index + 0.5) * span
    return {
      id,
      line: longitudinal
        ? [
            [center, bottom],
            [center, top],
          ]
        : [
            [left, center],
            [right, center],
          ],
      width,
      amount,
      ...profile,
    }
  })
}

/** 물리 곡률과 판두께를 기존 곡면 및 솔리디파이 연산으로 변환 */
const compilePanel = (raw: unknown) => {
  const item: {
    id: string
    type: string
    size: number[]
    rise: number[]
    orientation: string
    profileType: string
    relief?: Relief[]
    thickness: number
  } = parseValues(formedPanel, raw, '곡면 패널')
  const { type, size, rise, orientation, profileType, relief = [], thickness, ...pose } = item
  const [width, length] = size
  if (rise.some((value, axis) => Math.abs(value) >= size[axis] / 2))
    throw Error(`패널의 솟음량은 해당 폭의 절반보다 작아야 합니다: ${pose.id}`)
  if (new Set(relief.map(({ id }) => id)).size !== relief.length)
    throw Error(`패널 특징 ID가 중복되었습니다: ${pose.id}`)
  const fold = profileType === 'fold'
  const samples = fold ? [-1, 0, 1] : [-1, -0.5, 0, 0.5, 1]
  const grid = samples.map((v) =>
    samples.map((u) => {
      const x = (u * width) / 2
      const y = (v * length) / 2
      const z = profileHeight(u, width, rise[0], fold) + profileHeight(v, length, rise[1], fold)
      return orientation === 'upright' ? [x, -z, y] : [x, y, z]
    }),
  )
  return {
    ...pose,
    type: 'surface',
    grid,
    features: relief.flatMap((feature) => compileRelief(feature, pose.id)),
    modifiers: [{ type: 'solidify', thickness }],
    ...(fold ? { interpolation: 'linear' } : {}),
  }
}

/** 단일 패널의 매개변수에 원본 치수와 계획 식별자를 결합한 실행 초안 생성 */
const compileSinglePanel = (
  raw: unknown,
  part: Pick<Part, 'id' | 'intent' | 'referenceId' | 'features'>,
  dimensions: Dimensions,
  prompt: string,
) => {
  const parameters: {
    material?: Design['materials'][number]
    size: number[]
    rise: number[]
    orientation: string
    relief: Relief[]
    thickness: number
  } = parseValues(panelParameters, raw, '단일 패널 매개변수')
  const { material, ...panel } = parameters
  const orientation =
    dimensions.height && !dimensions.depth
      ? 'upright'
      : dimensions.depth && !dimensions.height
        ? 'horizontal'
        : panel.orientation
  const length = orientation === 'upright' ? dimensions.height : dimensions.depth

  const thickness =
    /(?:두께|\bthickness\b)\s*(?:는|은|:|of)?\s*(\d+(?:\.\d+)?)\s*(mm|cm|m)(?![a-z])/i.exec(prompt)
  const directions = [
    ...prompt.matchAll(
      /(?:가로|폭|너비|세로|깊이|높이)\s*방향(?:으로|의)?\s*(?:중앙(?:이|은|의|에서)?\s*)?(?:굴곡|솟음량|곡률)?\s*(?:은|는|:)?\s*(\d+(?:\.\d+)?)\s*(mm|cm|m)(?![a-z])/gi,
    ),
  ]
  const collective = /(?:각각|둘 다|모두)\s*(볼록|오목)/.exec(prompt)?.[1]
  const rise = [...panel.rise]
  for (const [index, match] of directions.entries()) {
    const axis = /세로|깊이|높이/.test(match[0]) ? 1 : 0
    const end = match.index + match[0].length
    const remainder = prompt.slice(end, directions[index + 1]?.index ?? end + 32).split(/[.!?]/)[0]
    const polarity = /볼록|오목/.exec(remainder)?.[0] ?? collective
    const sign = polarity ? (polarity === '오목' ? -1 : 1) : Math.sign(rise[axis]) || 1
    rise[axis] = sign * Number(match[1]) * units[match[2].toLowerCase()]
  }
  const features = panel.relief.filter(
    ({ kind }) =>
      reliefTerms[kind].test(prompt) ||
      (part.referenceId &&
        part.features?.some((feature) => feature.kind === kind && feature.source === 'observed')),
  )
  const explicit = explicitRelief(prompt)
  const observed = part.features?.find(
    ({ kind, source }) => source === 'observed' && kind === explicit?.kind,
  )
  if (explicit && features.length <= 1) {
    const existing = features[0]?.kind === explicit.kind ? features[0] : undefined
    features[0] = {
      ...existing,
      ...explicit,
      id: existing?.id ?? observed?.id ?? 'surface_relief',
      pathShape: 'sCurve',
    }
  }
  const relief = features.length === 1 ? [prepareReliefPath(features[0], prompt)] : features
  return {
    schemaVersion: 1,
    name: part.intent.slice(0, 80),
    description: part.intent,
    unit: 'meter' as const,
    coordinateSystem: 'Z_UP' as const,
    assumptions:
      explicit && !panel.relief.some(({ line }) => line?.length === 4)
        ? ['곡선 위치와 폭 방향 굴곡은 표면의 중앙 구간을 기준으로 추정했습니다.']
        : [],
    expectedDimensions: dimensions,
    materials: material ? [material] : [],
    objects: [
      {
        ...panel,
        relief,
        type: 'formedPanel',
        id: part.id,
        planId: part.id,
        size: [dimensions.width ?? panel.size[0], length ?? panel.size[1]],
        orientation,
        rise,
        thickness: thickness
          ? Number(thickness[1]) * units[thickness[2].toLowerCase()]
          : panel.thickness,
        ...(material ? { materialId: material.id } : {}),
      },
    ],
  }
}

/** 신뢰 가능한 정면 마스크의 윤곽을 물리 치수에 대응시켜 가변 단면 생성 */
const compilePhotoLoft = (raw: unknown, projections: Projection[]) => {
  const item: {
    id: string
    type: string
    photoIndex: number
    dimensions: number[]
    sectionScales: number[][]
  } = parseValues(photoLoft, raw, '정면 윤곽 로프트')
  const { type, photoIndex, dimensions, sectionScales, ...pose } = item
  const source = projections.find(({ index }) => index === photoIndex)
  const profile = source?.profile
  if (
    !source ||
    source.view !== 'front' ||
    source.viewSource !== 'filename' ||
    !profile?.usable ||
    !Array.isArray(profile.points)
  )
    throw Error(`확인된 정면 단일 윤곽 후보가 없습니다: ${pose.id}/사진 ${photoIndex + 1}`)
  const [width, depth, height] = dimensions
  const largestWidth = Math.max(...sectionScales.map(([scale]) => scale))
  const largestHeight = Math.max(...sectionScales.map(([, scale]) => scale))
  return {
    ...pose,
    type: 'loft',
    interpolation: 'smooth',
    sections: sectionScales.map(([w, h], index) => ({
      depth: (index / (sectionScales.length - 1) - 0.5) * depth,
      profile: profile.points.map(([u, v]) => [
        ((u - 0.5) * width * w) / largestWidth,
        ((0.5 - v) * height * h) / largestHeight,
      ]),
    })),
  }
}

/** 곡면 요청이 조형 연산 없이 기본 부품 조립으로 축소되는 설계 검증 */
const assertFormedGeometry = (specification: Design) => {
  const formed = specification.objects.some(
    ({ helper, type, cornerRadius, modifiers }) =>
      !helper &&
      (formedConstructions.has(type) ||
        ['sphere', 'revolve', 'torus'].includes(type) ||
        cornerRadius !== undefined ||
        modifiers?.some(({ type }) =>
          [
            'deform',
            'lattice',
            'subdivision',
            'bevel',
            'edgeBevel',
            'surfaceForm',
            'boolean',
          ].includes(type),
        )),
  )
  if (!formed)
    throw Error('곡면형 설계에는 실제 단면, 곡면, 모서리 가공 또는 변형 연산이 필요합니다.')
}

/**
 * 정형 경로는 기존 실행 명세를 사용하고 곡면 경로는 매개변수를 메시 연산으로 변환
 * @param family 형상 계열 선택 결과
 * @param projections 사진별 투영 윤곽과 시점 근거
 * @returns 해당 경로의 요청 형식과 명세 변환 함수
 */
const modelingEngine = (family: string, projections: Projection[], form?: string) => {
  if (family === 'rectilinear')
    return {
      family,
      schema: rectilinearSpecificationSchema,
      guide: '',
      compile: (draft: Partial<Design>) => draft,
    }
  return {
    family,
    schema: form === 'roundedEnvelope' ? specificationSchema : curvedSpecificationSchema,
    guide: form === 'roundedEnvelope' ? roundedGuide : curvedGuide,
    compile: (draft: Partial<Design>, warnings?: string[]) => {
      if (!Array.isArray(draft?.objects)) return draft
      return {
        ...draft,
        objects: draft.objects.flatMap((item) => {
          try {
            if (item?.type === 'formedPanel') return [compilePanel(item)]
            if (item?.type === 'photoLoft') return [compilePhotoLoft(item, projections)]
            if (item?.type === 'mesh') throw Error('곡면의 단면 또는 표면 연산을 지정하세요.')
            return [item]
          } catch (error) {
            if (!warnings) throw error
            if (item?.type === 'formedPanel' && item.relief?.length) {
              const usable: Relief[] = []
              for (const relief of item.relief) {
                try {
                  compilePanel({ ...item, relief: [...usable, relief] })
                  usable.push(relief)
                } catch (cause) {
                  warnings.push(
                    item.id +
                      '/' +
                      (relief?.id ?? '표면 가공') +
                      ' · ' +
                      (cause instanceof Error ? cause.message : String(cause)),
                  )
                }
              }
              try {
                return [compilePanel({ ...item, relief: usable })]
              } catch {
                // 몸체까지 유효하지 않은 부품 제외
              }
            }
            warnings.push(
              (item?.id ?? '부품') +
                ' · ' +
                (error instanceof Error ? error.message : String(error)),
            )
            return []
          }
        }),
      }
    },
  }
}

export {
  selectModelingFamily,
  geometryIntent,
  requestsSinglePanel,
  reliefTerms,
  modelingEngine,
  assertFormedGeometry,
  compileSinglePanel,
  singlePanelGuide,
}
