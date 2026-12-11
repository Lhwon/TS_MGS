/**
 * 파일명: design-rules.cts
 * 설명: 부품 관찰 근거와 설계 변경 범위 및 형상 요구 검증
 * 작성자: 이희원
 * 작성일자: 2026-12-11
 */

import {
  modelingError,
  type Design,
  type Dimensions,
  type Revision,
  type Observation,
  type Plan,
} from './types.cjs'
import { isDeepStrictEqual } from 'node:util'
import {
  revisionSchema,
  planSchema,
  verify,
  referenceKey,
  normalizeRevision,
} from './specification.cjs'
import { planPartId } from './validation.cjs'
import { reliefTerms } from './modeling.cjs'
import { requestsRemoval } from './intent.cjs'
/** 형상에 쓰이지 않는 재질과 설명만 달라진 수정 응답의 판별 기준 */
const effectiveDesign = ({ name, objects, materials, alignments }: Design) => {
  const used = new Set(
    objects
      .filter(({ helper, type }) => !helper && type !== 'group')
      .map(({ materialId }) => materialId),
  )
  return { name, objects, alignments, materials: materials.filter(({ id }) => used.has(id)) }
}

/** 형상 수정 시 색상이나 계획 메타데이터를 제외하고 기존 메시 구조와 비교 */
const geometryDesign = ({ objects, alignments }: Design) => ({
  objects: objects.map(({ materialId, planId, ...shape }) => shape),
  alignments: alignments ?? [],
})

/** 사용자 수정 범위를 Ollama 수정 명세에도 표현 */
const scopedRevisionSchema = (
  allowRemoval: boolean,
  keepMaterials: boolean,
  existingIds?: string[],
) => {
  const properties = { ...revisionSchema.properties }
  if (!allowRemoval) {
    properties.removeObjects = { ...properties.removeObjects, maxItems: 0 }
    properties.removeMaterials = { ...properties.removeMaterials, maxItems: 0 }
  }
  if (keepMaterials || existingIds) {
    properties.materials = { ...properties.materials, maxItems: 0 }
    const fields = { ...properties.objects.items.properties }
    if (keepMaterials) delete fields.materialId
    if (existingIds) fields.id = { ...fields.id, enum: existingIds }
    properties.objects = {
      ...properties.objects,
      items: { ...properties.objects.items, properties: fields },
    }
  }
  return { ...revisionSchema, properties }
}

/** Blender 실행 전에 기존 본 모델 부품의 삭제 범위 검증 */
const assertRemovalIntent = (patch: Revision, design: Design, prompt: string) => {
  const removed = design.objects.filter(
    ({ id, helper }) => !helper && patch.removeObjects?.includes(id),
  )
  if (removed.length && !requestsRemoval(prompt))
    throw Object.assign(Error('사용자 요청에서 기존 부품 삭제 의도를 확인할 수 없습니다.'), {
      code: 'GLB_EDIT_CONFLICT',
      ids: removed.map(({ id }) => id),
    })
}

/** 복구에 필요한 오류 분류와 대상만 추출 */
const diagnostic = (cause: unknown) => {
  const error = modelingError(cause)
  return {
    code: error.code ?? (error.invalidStructuredOutput ? 'GLB_OUTPUT' : 'GLB_GEOMETRY'),
    field: error.field,
    ids: error.ids,
    detail: (
      error.log?.split(/\r?\n/).findLast((line) => /(?:ValueError|RuntimeError):/.test(line)) ??
      error.message ??
      String(error)
    ).slice(0, 500),
  }
}

/** 관찰된 부품 및 특징을 앱에서 발급한 ID로 식별 */
const identifyObservation = (
  reference: Observation,
  attachments: { index: number; id: string }[],
) => ({
  ...reference,
  parts: reference.parts.map(({ id: alias, features, evidence, ...part }, index) => ({
    ...part,
    id: 'ref_part_' + (index + 1),
    alias,
    evidence: evidence?.flatMap((region) => {
      const photo = attachments.find(({ index }) => index === region.index)
      return photo ? [{ ...region, photoId: photo.id }] : []
    }),
    features: features?.map((feature, order) => ({
      ...feature,
      id: 'ref_part_' + (index + 1) + '_feature_' + (order + 1),
    })),
  })),
})

// 사용자 원문 인용의 형상 유형 확인 기준
const featureTerms = {
  curvature: /곡면|곡률|굴곡|둥글|curv|rounded/i,
  bend: /절곡|구부|굽|bend|fold/i,
  ...reliefTerms,
  opening: /개구|관통|구멍|open|hole/i,
  rounding: /둥글|라운드|round|fillet/i,
  thickness: /두께|thick/i,
}

/** 부품 계획에 고유 ID를 발급하고 사진 또는 원문에 근거한 특징을 보존 */
const identifyPlan = (plan: Plan, reference: Observation | undefined, prompt: string): Plan => {
  verify(planSchema, plan, '부품 계획')
  const aliases = plan.parts.map(({ id }) => referenceKey(id))
  if (new Set(aliases).size !== aliases.length) throw Error('부품 계획 ID가 중복되었습니다.')
  const parts = plan.parts.map(({ id: alias, referenceId, features, ...part }, index) => {
    const id = 'plan_part_' + (index + 1)
    const detected = reference?.parts ?? []
    const sameReference = detected.filter((entry) =>
      referenceId
        ? [entry.id, entry.alias, entry.name].some(
            (value) => referenceKey(value) === referenceKey(referenceId),
          )
        : referenceKey(entry.name) === referenceKey(part.intent),
    )
    const observed =
      detected.find((entry) => entry.id === referenceId) ??
      (sameReference.length === 1 ? sameReference[0] : undefined)
    if (referenceId && !observed)
      throw Object.assign(Error('부품 계획의 원본 참조를 확인할 수 없습니다: ' + referenceId), {
        code: 'GLB_PART_REFERENCE',
        ids: [referenceId],
      })
    const confirmed = observed?.features ?? []
    const proposed = (features ?? []).filter(
      ({ kind, direction }) =>
        !confirmed.some((feature) => feature.kind === kind && feature.direction === direction),
    )
    return {
      ...part,
      id,
      alias,
      referenceId: observed?.id,
      evidence: observed?.evidence ?? part.evidence,
      features: [
        ...confirmed,
        ...proposed.map(({ quote, ...feature }, order) => ({
          ...feature,
          quote,
          id: id + '_feature_' + (order + 1),
          // 추정한 형상을 사용자 요구로 승격하지 않도록 원문 근거 확인
          source:
            feature.source === 'observed' &&
            quote &&
            prompt.includes(quote) &&
            featureTerms[feature.kind].test(quote)
              ? 'observed'
              : 'estimated',
        })),
      ],
    }
  })
  const missing = reference?.parts.filter(
    ({ id, features }) =>
      features?.some(({ source, confidence }) => source === 'observed' && confidence !== 'low') &&
      !parts.some(({ referenceId }) => referenceId === id),
  )
  if (missing?.length)
    throw Object.assign(Error('관찰한 형상 특징에 대응하는 부품 계획이 없습니다.'), {
      code: 'GLB_PART_REFERENCE',
      ids: missing.map(({ id }) => id),
    })
  return { parts }
}

/** 검증에서 지적된 부품과 연산에 필요한 보조 객체로 자동 수정 범위 제한 */
const focusRepair = (patch: Revision, design: Design, affected: Set<string>) => {
  patch = normalizeRevision(design, patch)
  if (!affected.size) return patch
  const existing = new Map(design.objects.map((part) => [part.id, part]))
  const updates = new Map((patch.objects ?? []).map((part) => [part.id, part]))
  const selected = new Set(affected)
  for (const id of selected) {
    const part = updates.get(id) ?? existing.get(id)
    for (const { target } of part?.modifiers ?? []) {
      if (target && (updates.get(target)?.helper || existing.get(target)?.helper))
        selected.add(target)
    }
  }
  const objects = [...updates.values()].filter(({ id }) => selected.has(id))
  const protectedMaterials = new Set(
    design.objects.filter(({ id }) => !selected.has(id)).map(({ materialId }) => materialId),
  )
  const affectedMaterials = new Set(
    objects.map(({ id, materialId }) => materialId ?? existing.get(id)?.materialId),
  )
  return {
    objects,
    materials: (patch.materials ?? []).filter(
      ({ id }) => affectedMaterials.has(id) && !protectedMaterials.has(id),
    ),
    removeObjects: (patch.removeObjects ?? []).filter((id) => selected.has(id)),
    ...(patch.alignments
      ? {
          alignments: [
            ...(design.alignments ?? []).filter(({ object }) => !selected.has(object)),
            ...patch.alignments.filter(({ object }) => selected.has(object)),
          ],
        }
      : {}),
  }
}

/** 요청에 명시된 제작 연산을 대체 형상으로 생략하지 않았는지 검증 */
const assertRequestedOperations = (prompt: string, spec: Design, plan?: Plan) => {
  const visible = spec.objects.filter(({ helper, type }) => !helper && type !== 'group')
  const operationNames = new Set(
    visible.flatMap(({ type, modifiers = [] }) => [
      type,
      ...modifiers.map((operation) => operation.method ?? operation.type),
    ]),
  )
  for (const [pattern, choices] of [
    [/(?:\b(?:sweep)\b|스윕)/i, ['sweep', 'curve']],
    [/(?:\b(?:loft)\b|로프트)/i, ['loft']],
    [/(?:\b(?:revolve)\b|회전 가공)/i, ['revolve']],
    [/(?:\b(?:solidify)\b|솔리디파이)/i, ['solidify']],
    [/\bbend\b/i, ['bend']],
    [/절곡/i, ['bend', 'sweep', 'loft']],
    [/(?:\bboolean\b|불리언)/i, ['boolean']],
    [
      /(?:곡면|curved panel|surface grid)/i,
      ['surface', 'loft', 'sweep', 'curve', 'bend', 'subdivision'],
    ],
    [/(?:관통 구멍|\bthrough hole\b)/i, ['boolean', 'revolve', 'sweep']],
  ] as const) {
    if (pattern.test(prompt) && !choices.some((choice) => operationNames.has(choice)))
      throw Error(
        '요청한 형상에는 실제 메시 연산이 필요합니다. 다음 연산 중 적합한 것을 적용하세요: ' +
          choices.join(', '),
      )
  }
  const invalid = visible.filter((part) => part.planId && !planPartId(part, plan))
  if (plan && invalid.length)
    throw Object.assign(Error('존재하지 않는 부품 계획을 참조했습니다.'), {
      code: 'GLB_PART_REFERENCE',
      ids: invalid.map(({ id }) => id),
    })
  for (const part of plan?.parts ?? []) {
    const members = visible.filter((object) => planPartId(object, plan) === part.id)
    const observed =
      part.features?.filter(
        ({ source, confidence }) => source === 'observed' && confidence !== 'low',
      ) ?? []
    if (observed.length && !members.length)
      throw Object.assign(Error('관찰한 형상이 지정된 부품에 연결되지 않았습니다: ' + part.id), {
        code: 'GLB_PART_REFERENCE',
        ids: [part.id],
      })
    if (
      observed.some(({ kind }) => kind === 'curvature') &&
      members.every(
        ({ type, modifiers }) =>
          ['box', 'plane'].includes(type) &&
          !modifiers?.some(({ type }) => ['deform', 'lattice', 'subdivision'].includes(type)),
      )
    )
      throw Object.assign(Error('관찰한 부품의 곡면이 평평한 메시로 대체되었습니다.'), {
        code: 'GLB_PART_GEOMETRY',
        ids: members.map(({ id }) => id),
      })
    const solidConstruction = {
      revolve: ['revolve', 'loft', 'cylinder', 'cone', 'sphere', 'torus', 'mesh'],
      loft: ['loft', 'revolve', 'sweep', 'extrude', 'mesh'],
      sweep: ['sweep', 'curve', 'loft', 'mesh'],
    }[part.construction]
    if (
      members.length &&
      solidConstruction &&
      !members.some(
        ({ type, modifiers }) =>
          solidConstruction.includes(type) ||
          modifiers?.some(({ type }) => ['deform', 'lattice', 'solidify'].includes(type)),
      )
    )
      throw Object.assign(
        Error(
          '부품 계획에 필요한 체적 또는 경로 형상이 빠졌습니다. 허용 연산: ' +
            solidConstruction.join(', '),
        ),
        {
          code: 'GLB_PART_GEOMETRY',
          ids: [part.id, ...members.map(({ id }) => id)],
        },
      )
  }
}

/**
 * 변형 없는 단일 박스에서 누락된 치수를 원문의 전체 치수로 보완
 * @param specification Ollama가 반환한 원본 설계
 * @param dimensions 사용자 요청에서 추출한 미터 단위 전체 치수
 * @returns 치수를 보완한 설계 또는 검증할 원본 설계
 */
const fillSingleBoxDimensions = (specification: Partial<Design>, dimensions: Dimensions) => {
  const items = specification?.objects
  const box = Array.isArray(items) && items.length === 1 ? items[0] : undefined
  const { width, depth, height } = dimensions
  const size = [width, depth, height]

  // 전체 치수와 박스 자체 치수가 같은 경우에만 원문 수치 적용
  if (
    box?.type !== 'box' ||
    Object.hasOwn(box, 'dimensions') ||
    box.parentId ||
    box.helper ||
    box.modifiers?.length ||
    (box.rotation !== undefined && !isDeepStrictEqual(box.rotation, [0, 0, 0])) ||
    (box.scale !== undefined && !isDeepStrictEqual(box.scale, [1, 1, 1])) ||
    !size.every(
      (value): value is number => typeof value === 'number' && Number.isFinite(value) && value > 0,
    )
  )
    return specification

  return { ...specification, objects: [{ ...box, dimensions: size }] }
}

/**
 * 사진에서 알아낸 여러 부품을 같은 위치의 같은 박스로 채운 설계 차단
 * @param specification 형상 구조 검증을 통과한 모델링 명세
 * @param reference 사진에서 확인한 부품과 열린 공간 정보
 */
const assertPhotoPartLayout = (specification: Design, reference?: Observation) => {
  const visible = specification.objects.filter(({ helper, type }) => !helper && type !== 'group')
  const only = visible[0]
  if (
    reference?.hasOpenSpace &&
    reference.parts.length > 1 &&
    visible.length === 1 &&
    ['box', 'plane'].includes(only.type) &&
    !only.modifiers?.some(
      ({ type, operation }) =>
        type === 'array' || type === 'mirror' || (type === 'boolean' && operation === 'DIFFERENCE'),
    )
  )
    throw Error('사진에 보이는 부품과 부품 사이의 열린 공간을 단일 박스로 채울 수 없습니다.')

  const opaque = new Set(
    specification.materials.filter(({ opacity }) => opacity === 1).map(({ id }) => id),
  )
  const occupied = new Map<string, string>()
  for (const box of specification.objects) {
    if (
      box.type !== 'box' ||
      box.helper ||
      box.modifiers?.length ||
      (box.materialId && !opaque.has(box.materialId))
    )
      continue

    const volume = JSON.stringify([
      box.parentId,
      box.dimensions,
      box.position ?? [0, 0, 0],
      box.rotation ?? [0, 0, 0],
      box.scale ?? [1, 1, 1],
    ])
    const existing = occupied.get(volume)
    if (existing)
      throw Error(
        `Boxes ${existing} and ${box.id} occupy the same volume. Give each visible part its own dimensions and position.`,
      )
    occupied.set(volume, box.id)
  }

  if (
    reference?.hasOpenSpace &&
    reference.parts.length > 1 &&
    visible.every(
      ({ type, modifiers }) =>
        ['box', 'plane', 'cylinder', 'cone', 'sphere', 'torus'].includes(type) &&
        !modifiers?.some(({ type }) => type === 'boolean'),
    )
  ) {
    const repeated = Math.max(...reference.parts.map(({ count }) => count))
    const modeled = visible.reduce(
      (total, { modifiers = [] }) =>
        total +
        modifiers.reduce(
          (count, modifier) =>
            count *
            (modifier.type === 'array'
              ? (modifier.count ?? 1)
              : modifier.type === 'mirror'
                ? 2
                : 1),
          1,
        ),
      0,
    )
    if (modeled <= repeated)
      throw Error(
        `사진에서 반복 부품 ${repeated}개와 이를 연결하는 구조가 관찰되었습니다. 서로 다른 위치 또는 배열로 반복 부품을 모두 구성하세요.`,
      )
  }
}
export {
  effectiveDesign,
  geometryDesign,
  scopedRevisionSchema,
  assertRemovalIntent,
  diagnostic,
  identifyObservation,
  identifyPlan,
  focusRepair,
  assertRequestedOperations,
  fillSingleBoxDimensions,
  assertPhotoPartLayout,
}
