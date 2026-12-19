/**
 * 파일명: planning.cts
 * 설명: 참조 자료 분석과 부품별 명세 구성 및 검증 실패 복구
 * 작성자: 이희원
 * 작성일자: 2026-12-11
 */

import { describeModel } from '../capabilities.cjs'
import type { GlbStep, GlbReferenceImage } from '../../../src/shared/desktop/glb.d.ts' with {
  'resolution-mode': 'import',
}

import type { requestJson } from '../ollama.cjs'
import {
  modelingError,
  type Projection,
  type Design,
  type Dimensions,
  type Evidence,
  type Revision,
  type ModelingError,
  type Observation,
  type Plan,
} from './types.cjs'
import { isDeepStrictEqual } from 'node:util'
import { structured, type createInference } from './inference.cjs'
import { planner, operationsGuide, photoGuidance } from './guidance.cjs'
import { script, blenderArgs } from './execution.cjs'

import type { resolveIntent } from './intent.cjs'
import {
  effectiveDesign,
  geometryDesign,
  scopedRevisionSchema,
  assertRemovalIntent,
  diagnostic,
  identifyObservation,
  identifyPlan,
  assertRequestedOperations,
  fillSingleBoxDimensions,
  assertPhotoPartLayout,
} from './design-rules.cjs'
import {
  assertFormedGeometry,
  compileSinglePanel,
  modelingEngine,
  selectModelingFamily,
  singlePanelGuide,
} from './modeling.cjs'
import {
  panelParameters,
  photoReferenceSchema,
  specificationSchema,
  planSchema,
  batchSpecificationSchema,
  verify,
  normalizeRevision,
  prepareSpecification,
  validateSpecification,
  revise,
  recoverSpecification,
} from './specification.cjs'
import { meshEditSchema, meshEditGuide, applyMeshPlan } from './mesh-edit.cjs'
import { planPartId } from './validation.cjs'
import {
  analyzePhotos,
  referenceViews,
  selectPhotoEvidence,
  projectionRatios,
} from './geometry.cjs'

export interface GenerationContext {
  intent: NonNullable<Awaited<ReturnType<typeof resolveIntent>>>
  request: typeof requestJson
  signal: AbortSignal
  model: string
  inference: ReturnType<typeof createInference>
  progress: (state: GlbStep) => void
  directory: string
  installed: { path: string; version: string }
  submittedImages: readonly GlbReferenceImage[]
  visionAddress?: string
  deadline: number
}

/**
 * 선택한 물체의 부품과 외곽 특징을 본 설계 생성에 앞서 관찰
 * @param request Ollama JSON 요청 실행
 * @param model 이미지 지원 모델
 * @param photoMessage 사진의 순서와 Base64 데이터를 포함한 사용자 메시지
 * @param signal 작업 취소 신호
 * @param context 이미지 토큰을 포함한 추론 문맥 크기
 * @returns 검증한 사진 관찰 데이터 또는 해석 실패 시 빈 값
 */
const observePhoto = async (
  request: GenerationContext['inference']['modelRequest'],
  model: string,
  photoMessage: unknown,
  signal: AbortSignal,
  context: number,
) => {
  try {
    const reference = await structured<Observation>(
      request,
      model,
      photoReferenceSchema,
      [
        {
          role: 'system',
          content:
            'Describe the requested physical object from the attached photos. Combine views without counting parts twice. Ignore surroundings, reflections and shadows. Give structural parts stable ids, counts and short cues. Use original attachment indices for evidence and optional normalized [left,top,right,bottom] regions. Describe important curvature, folds, openings and relief as features. Distinguish observed features from estimates and omit unavailable measurements. Describe front and side silhouettes and classify photo views only when supported.',
        },
        photoMessage,
      ],
      AbortSignal.any([signal, AbortSignal.timeout(45000)]),
      1200,
      context,
    )
    verify(photoReferenceSchema, reference, '사진 관찰')
    return reference
  } catch {
    signal.throwIfAborted()
    return undefined
  }
}

/** 원본 참조와 사진 실측을 후속 설계 및 검토에서 공유할 근거로 변환 */
const collectEvidence = async ({
  intent,
  request,
  signal,
  model,
  inference,
  progress,
  directory,
  installed,
  submittedImages,
}: GenerationContext) => {
  const { modelRequest, limitContext } = inference
  const { prompt, route, redesign, source, references } = intent
  // 이미지 수에 따른 입력 문맥 확보
  let contextSize = references.length > 2 ? 12288 : 8192
  const imageData = references.map(({ data }) => data.slice(data.indexOf(',') + 1))
  const question =
    'Request: ' +
    prompt +
    '\nResolved intent: ' +
    route.request +
    (redesign ? '\nOriginal model request to preserve: ' + source?.originalPrompt : '')
  let reference = !submittedImages.length ? source?.reference : undefined
  let photos = referenceViews(references, reference)
  let supportsVision = false
  const modelingPhotos = new Set<number>()
  /** 모델링 계획의 참조 자료 구성 */
  const attachment = (parts: { evidence?: Evidence[] }[], limit = 3) => {
    if (!supportsVision) return { images: [], selected: [] }
    const selection = selectPhotoEvidence(photos, imageData, parts, limit)
    for (const { index } of selection.selected) modelingPhotos.add(index)
    return selection
  }
  let analysis: Projection[] = []
  const designWarnings: string[] = []
  if (references.length) {
    progress('preprocessing')
    try {
      analysis = await analyzePhotos(
        references,
        directory,
        installed.path,
        blenderArgs,
        script,
        signal,
      )
    } catch {
      signal.throwIfAborted()
    }
    const info = await request('/api/show', {
      method: 'POST',
      timeout: 8000,
      signal,
      body: JSON.stringify({ model }),
    })
    const capabilities = describeModel(info)
    supportsVision = capabilities.vision === true
    if (!supportsVision && submittedImages.length)
      throw Error(
        capabilities.vision === false
          ? '선택한 Ollama 모델이 이미지를 지원하지 않습니다. Vision 모델을 선택하세요.'
          : '모델의 Vision 지원 여부를 확인할 수 없습니다.',
      )
    const contextLimit = capabilities.context
    if (typeof contextLimit === 'number' && Number.isFinite(contextLimit) && contextLimit >= 2048) {
      contextSize = Math.min(contextSize, limitContext(contextLimit))
    }
    if (supportsVision && !reference) {
      progress('planning')
      const observed = attachment([], 4)
      const observation = await observePhoto(
        modelRequest,
        model,
        {
          role: 'user',
          content:
            question +
            '\nPhoto names and measured projection evidence: ' +
            JSON.stringify({
              names: references.map(({ name }) => name),
              attachments: observed.selected,
              analysis: analysis.filter(({ index }) =>
                observed.selected.some((photo) => photo.index === index),
              ),
            }),
          images: observed.images,
        },
        signal,
        contextSize,
      )
      if (observation) reference = identifyObservation(observation, observed.selected)
      photos = referenceViews(references, reference)
    }
  }

  const envelope = projectionRatios(photos, analysis)
  const projections = analysis.map((item) => {
    const photo = photos.find(({ index }) => index === item.index)
    return { ...item, view: photo?.view, viewSource: photo?.viewSource }
  })

  return {
    contextSize,
    imageData,
    question,
    reference,
    photos,
    supportsVision,
    modelingPhotos,
    attachment,
    analysis,
    designWarnings,
    envelope,
    projections,
  }
}

/** 형상 근거가 요구하는 부품 계획만 수립하고 시간 만료 시 남은 명세 생성 예산 보존 */
const planAssembly = async (
  { intent, model, signal, inference, progress }: GenerationContext,
  evidence: Awaited<ReturnType<typeof collectEvidence>>,
) => {
  const { base, route, redesign, source, prompt } = intent
  const { modelRequest, metrics, stageTime } = inference
  const { reference, attachment, envelope, contextSize, question, designWarnings, projections } =
    evidence
  // 이전 계획이 있으면 재사용하고 원본에 없는 변경만 후속 단계에 위임
  let plan = base?.plan
  const initialFamily = selectModelingFamily(route, reference, plan, projections)
  // 복잡도는 부품 분석 여부에만 사용하고 공법은 실제 형상 단서로 재판단
  const needsPlan =
    initialFamily === 'curved' || route.complexity === 'complex' || reference || redesign
  if (!base && needsPlan) {
    progress('planning')
    // 동일한 추론이 두 차례 시간 초과하던 예산을 단계 전체에 한 번만 배정
    const allowance = stageTime(2400, 90000, 18000)
    const deadline = AbortSignal.timeout(allowance)
    const planningSignal = AbortSignal.any([signal, deadline])
    let problem
    for (let attempt = 0; attempt < 2 && !plan && allowance > 0; attempt++) {
      try {
        const planning = attachment(reference?.parts ?? [])
        const proposed = await structured<Plan>(
          modelRequest,
          model,
          planSchema,
          [
            {
              role: 'system',
              content:
                'Design an assembly part by part in shared metric coordinates. Choose the construction by shape: box for solid flat faces with rounded footprint corners, loft for varying solid sections, sweep for curved members, surface for curved or folded panels, revolve for rotational symmetry. Record cutouts, ribs, recessed grooves and boundary rounding as features of their host part. For each feature directly stated in the user message set source observed and include a verbatim short quote. Set inferred features to estimated. Copy the exact ref_part ID into referenceId when the plan models that observed part; otherwise omit referenceId. Never reuse one plan ID for independent parts.',
            },
            {
              role: 'user',
              content:
                question +
                '\nReference evidence: ' +
                JSON.stringify({
                  reference,
                  form: route.form,
                  envelope,
                  attachments: planning.selected,
                  correction: problem && diagnostic(problem),
                  prior: redesign ? source?.assessment?.issues : undefined,
                }),
              ...(planning.images.length ? { images: planning.images } : {}),
            },
          ],
          planningSignal,
          2400,
          contextSize,
        )
        plan = identifyPlan(
          proposed,
          reference,
          redesign ? source?.originalPrompt + '\n' + prompt : prompt,
          route.requiredFeatures,
        )
      } catch (error) {
        signal.throwIfAborted()
        problem = error
        metrics.recovery.push(diagnostic(error))
        // 형식 오류는 교정 근거가 있을 때 재시도하고 동일 시간 초과 요청은 중지
        if (
          deadline.aborted ||
          (error instanceof Error && error.name === 'TimeoutError') ||
          modelingError(error).contextOverflow
        )
          break
      }
    }
    if (
      !plan &&
      (redesign ||
        reference?.parts.some(({ features }) =>
          features?.some(({ source, confidence }) => source === 'observed' && confidence !== 'low'),
        ))
    ) {
      console.warn('GLB 부품 계획 복구 실패:', diagnostic(problem))
      designWarnings.push('사진과 부품 계획의 대응을 일부 확인하지 못했습니다.')
    }
  }

  return plan
}

/** 검증한 요청의 참조 자료와 설계 명세 및 후속 수정 조건 반환 */

const planDesign = async (context: GenerationContext) => {
  const { intent, inference, progress, model, signal } = context
  const { modelRequest, stageTime, metrics } = inference
  const {
    prompt,
    route,
    localEdit,
    shapeEdit,
    base,
    keepMaterials,
    allowRemoval,
    source,
    rebuilding,
    dimensions,
    references,
  } = intent

  // 초안과 수정 후보가 같은 원본 관찰을 사용하도록 작업별로 고정
  const evidence = await collectEvidence(context)
  const {
    contextSize,
    imageData,
    question,
    reference,
    photos,
    supportsVision,
    modelingPhotos,
    attachment,
    analysis,
    designWarnings,
    envelope,
    projections,
  } = evidence
  const plan = await planAssembly(context, evidence)
  signal.throwIfAborted()

  const engine = modelingEngine(
    selectModelingFamily(route, reference, plan, projections),
    projections,
    route.form,
  )
  if (engine.family === 'rectilinear' && route.requiredOperations?.length)
    engine.schema = specificationSchema
  const curved = engine.family === 'curved'
  const singlePanel =
    curved &&
    !base &&
    plan?.parts.length === 1 &&
    plan.parts[0].construction === 'surface' &&
    Object.keys(dimensions).length >= 2
      ? {
          ...(plan?.parts[0] ?? { id: 'panel', features: undefined }),
          intent: route.name ?? plan?.parts[0]?.intent ?? '곡면 패널',
        }
      : undefined
  metrics.engine = engine.family
  const designGuide = !base && curved ? engine.guide : operationsGuide
  const designEvidence = attachment(plan?.parts ?? reference?.parts ?? [])
  const instructions =
    question +
    '\nExplicit dimensions in meters: ' +
    JSON.stringify(dimensions) +
    (Object.keys(envelope).length
      ? '\nApproximate orthographic width and depth divided by height (unitless, no physical scale): ' +
        JSON.stringify(envelope)
      : '') +
    (references.length
      ? '\nReference photo names: ' +
        JSON.stringify(references.map(({ name }) => name)) +
        '\nAttached originals in order: ' +
        JSON.stringify(designEvidence.selected)
      : '') +
    (reference ? '\nPhoto observations: ' + JSON.stringify(reference) : '') +
    (analysis.length
      ? '\nMeasured projections (not physical dimensions): ' +
        JSON.stringify(
          projections.filter(({ index }) =>
            designEvidence.selected.some((photo) => photo.index === index),
          ),
        )
      : '') +
    (plan ? '\nConstruction plan to implement: ' + JSON.stringify(plan) : '')
  const priorImage = shapeEdit && supportsVision ? source?.neutral?.iso : undefined
  const messages = [
    {
      role: 'system',
      content:
        planner +
        designGuide +
        (references.length ? photoGuidance : '') +
        (base
          ? ' Return a minimal patch: only changed IDs and fields; preserve unrelated parts. Supply complete entries for new IDs. Keep materials attached to the parts they describe. Remove IDs only for requested deletion. '
          : '') +
        (rebuilding
          ? ' Generate a complete new design. Rebuild incorrect structure from the original request and photos using the prior validation evidence. '
          : '') +
        (shapeEdit
          ? ' Improve actual geometry; changing only colors, materials or names does not satisfy this request. Compare neutral render, measured part shapes, and source evidence.'
          : '') +
        ' Copy the exact part plan ID into planId on every visible object derived from the plan. Use different object IDs for members of the same plan. Preserve actual profile changes. Use a flat solid for a truly flat face with rounded edges and reserve curved panels for curvature across the face itself. Assemble parts in a shared frame.',
    },
    {
      role: 'user',
      content:
        instructions +
        (base ? '\nExisting design:\n' + JSON.stringify(base.spec) : '') +
        (source
          ? '\nPrior validation:\n' +
            JSON.stringify({
              review: source.info.review,
              warnings: source.info.warnings,
              issues: source.assessment?.issues,
              parts: shapeEdit
                ? source.parts?.map(({ id, lower, upper, curvedArea, throughTopology }) => ({
                    id,
                    lower,
                    upper,
                    curvedArea,
                    throughTopology,
                  }))
                : undefined,
            })
          : '') +
        (priorImage ? '\nLast attached image: prior neutral render for geometry comparison.' : ''),
      ...(designEvidence.images.length || priorImage
        ? {
            images: [...designEvidence.images, ...(priorImage ? [priorImage.split(',')[1]] : [])],
          }
        : {}),
    },
  ]
  /** 설계 검증에 필요한 기대값 반환 */
  const expected = (previousDesign: { expectedDimensions?: Dimensions }) =>
    base ? { ...previousDesign.expectedDimensions, ...dimensions } : dimensions
  const fallback: { valid?: { design: Design; warning: string } } = {}
  /** 부품 설계 조건 검증 */
  const validateDesign = (input: Partial<Design>) => {
    const design: Design = validateSpecification({ ...input, expectedDimensions: expected(input) })
    // 명시적으로 요청한 수정이 누락된 설계는 복구 후보에서 제외
    if (base) assertRequestedOperations(route, design)
    try {
      if (!base && curved) assertFormedGeometry(design)
      if (references.length) assertPhotoPartLayout(design, reference)
      if (!base) assertRequestedOperations(route, design, plan)
    } catch (error) {
      if (!fallback.valid) fallback.valid = { design, warning: modelingError(error).message }
      throw error
    }
    if (plan)
      design.objects = design.objects.map((object) => {
        const id = planPartId(object, plan)
        return id ? { ...object, planId: id } : object
      })
    if (
      references.length &&
      Object.keys(dimensions).length < 3 &&
      !design.assumptions.some((line) => line.includes('추정'))
    )
      design.assumptions = [
        '사진만으로 결정할 수 없는 치수는 비율로 추정했습니다.',
        ...design.assumptions,
      ].slice(0, 6)
    return design
  }
  let spec: Design | undefined
  let draft: Design | undefined
  let lastError: ModelingError | undefined
  let proposal: (Partial<Design> & { edits?: unknown[] }) | undefined
  let localFeatures

  /** 실제 실행된 새 결과가 없음을 안내하고 기존 버전의 파일과 명세 보존 */
  const failedResult = (error: unknown, reason: string): never => {
    console.warn('GLB 명세 복구 실패:', diagnostic(error), JSON.stringify(proposal)?.slice(0, 5000))
    throw Error(reason + (source ? ' 새 결과가 생성되지 않아 기존 모델을 보존했습니다.' : ''), {
      cause: error,
    })
  }

  /** 부품 묶음별 원본 참조와 공통 조립 좌표를 유지한 분할 생성 */
  const buildInGroups = async () => {
    if (!plan) throw Error('부품 계획을 확인하세요.')
    const remaining = plan.parts.slice()
    let modelDraft: Design | undefined
    const size = Math.ceil(remaining.length / (remaining.length > 12 ? 3 : 2))
    while (remaining.length) {
      const parts = remaining.splice(0, size)
      const views = attachment(parts, 2)
      const selectedProjections = projections.filter(({ index }) =>
        views.selected.some((photo) => photo.index === index),
      )
      const budget = stageTime(2000, 70000, remaining.length ? 42000 : 18000)
      if (budget < 6000) throw Error('부품 묶음의 생성 시간이 부족합니다.')
      const result: Design & Revision = await structured(
        modelRequest,
        model,
        batchSpecificationSchema(
          parts,
          !!modelDraft,
          curved && route.form !== 'roundedEnvelope',
          selectedProjections,
        ),
        [
          {
            role: 'system',
            content:
              planner +
              designGuide +
              ' Design only this batch in a shared Z-up world frame with floor at 0. Use each planned construction for that part, and set planId to its exact ID. Put connected parts at their contact coordinates; check neighboring bounds before returning. Prefer a short profile over custom vertices. Preserve existing materials and earlier parts.',
          },
          {
            role: 'user',
            content: JSON.stringify({
              request: question,
              dimensions,
              envelope,
              parts,
              projections: selectedProjections,
              attachments: views.selected,
              existing: modelDraft?.objects
                .filter(({ helper }) => !helper)
                .map(({ id, type, position, dimensions }) => ({
                  id,
                  type,
                  position,
                  dimensions,
                })),
              materials: modelDraft?.materials.map(({ id, color }) => ({ id, color })),
            }),
            ...(views.images.length ? { images: views.images } : {}),
          },
        ],
        AbortSignal.any([signal, AbortSignal.timeout(budget)]),
        2400,
        contextSize,
      )
      const compiled = engine.compile(result)
      if (modelDraft) {
        const existing = new Set(modelDraft.objects.map(({ id }) => id))
        const materials = new Set(modelDraft.materials.map(({ id }) => id))
        if (
          result.removeObjects?.length ||
          result.removeMaterials?.length ||
          result.objects?.some(({ id }) => existing.has(id)) ||
          result.materials?.some(({ id }) => materials.has(id))
        )
          throw Error('새 부품 묶음이 이미 생성된 부품이나 재질의 변경을 요청했습니다.')
      }
      modelDraft = modelDraft
        ? revise(modelDraft, {
            ...compiled,
            alignments: [...(modelDraft.alignments ?? []), ...(compiled.alignments ?? [])],
          })
        : validateSpecification({
            ...prepareSpecification(compiled),
            expectedDimensions: dimensions,
          })
    }
    if (!modelDraft) throw Error('조립할 부품 명세가 없습니다.')
    return modelDraft
  }

  for (let attempt = 0; attempt < 3; attempt++) {
    progress('planning')
    try {
      if (localEdit && base) {
        const parts = base.spec.objects.filter(({ helper, type }) => !helper && type !== 'group')
        const schema = meshEditSchema(
          localEdit,
          parts.map(({ id }) => id),
        )
        proposal = await structured<{ edits?: unknown[] }>(
          modelRequest,
          model,
          schema,
          [
            { role: 'system', content: meshEditGuide },
            {
              role: 'user',
              content: JSON.stringify({
                request: prompt,
                parts: parts.map(
                  ({ id, type, dimensions, rotation, scale, modifiers, features }) => ({
                    id,
                    type,
                    dimensions,
                    rotation,
                    scale,
                    existingFeatures: [
                      ...(modifiers ?? []).flatMap(({ id, type }) => (id ? [{ id, type }] : [])),
                      ...(features ?? []).map(({ id }) => ({ id, type: 'surfaceFeature' })),
                    ],
                  }),
                ),
                measuredParts: base.parts,
                correction: lastError && diagnostic(lastError),
              }),
            },
          ],
          AbortSignal.any([
            signal,
            AbortSignal.timeout(Math.max(1000, stageTime(950, 42000, 20000))),
          ]),
          1250,
        )
        progress('checking')
        const result = applyMeshPlan(base.spec, schema, proposal ?? {}, designWarnings, localEdit)
        spec = result.spec
        localFeatures = result.applied
        if (isDeepStrictEqual(geometryDesign(spec), geometryDesign(base.spec)))
          throw Error('기존 부품에 새로 적용할 가공이 없습니다.')
        lastError = undefined
        break
      }
      const patchDraft = !base && draft && attempt === 1
      const staged =
        !base &&
        plan &&
        plan.parts.length >= 5 &&
        !patchDraft &&
        ((attempt === 0 &&
          (plan.parts.length >= 6 ||
            plan.parts.filter(({ features }) => features?.length).length >= 4)) ||
          (attempt === 1 && lastError?.invalidStructuredOutput))
      const answer =
        singlePanel && attempt < 2 && !patchDraft
          ? compileSinglePanel(
              await structured(
                modelRequest,
                model,
                panelParameters,
                [
                  { role: 'system', content: singlePanelGuide },
                  {
                    role: 'user',
                    content: JSON.stringify({
                      request: prompt,
                      dimensions,
                      features: singlePanel.features,
                      correction: lastError && diagnostic(lastError),
                    }),
                    ...(designEvidence.images.length ? { images: designEvidence.images } : {}),
                  },
                ],
                AbortSignal.any([
                  signal,
                  AbortSignal.timeout(Math.max(1000, stageTime(1200, 45000, 18000))),
                ]),
                1250,
                contextSize,
              ),
              singlePanel,
              dimensions,
              prompt,
              route.requiredFeatures,
            )
          : staged
            ? await buildInGroups()
            : await structured<Design>(
                modelRequest,
                model,
                base || patchDraft
                  ? scopedRevisionSchema(
                      !!base && allowRemoval,
                      keepMaterials,
                      route.edit === 'appearance'
                        ? base?.spec.objects.map(({ id }) => id)
                        : undefined,
                    )
                  : engine.schema,
                patchDraft
                  ? [
                      ...messages,
                      {
                        role: 'user',
                        content:
                          'The existing draft failed validation. Patch only the offending fields by ID, preserving other parts: ' +
                          JSON.stringify(draft),
                      },
                    ]
                  : messages,
                AbortSignal.any([
                  signal,
                  AbortSignal.timeout(Math.max(1000, stageTime(base ? 2200 : 3600, 100000, 14000))),
                ]),
                base || patchDraft ? 2200 : references.length ? 4600 : 3400,
                contextSize,
              )
      progress('checking')
      proposal = answer
      let received = fillSingleBoxDimensions(
        base || patchDraft || staged ? answer : engine.compile(answer),
        dimensions,
      )
      if (base || patchDraft) {
        const prior = base?.spec ?? draft
        if (!prior) throw Error('이전 설계를 확인하세요.')
        const patch: Revision = normalizeRevision(prior, answer)
        assertRemovalIntent(patch, prior, !!base && allowRemoval)
        if (
          base &&
          route.edit === 'appearance' &&
          (patch.alignments?.length ||
            patch.objects?.some(
              (item) =>
                !prior.objects.some((original) => original.id === item.id) ||
                Object.keys(item).some((field) => field !== 'id' && field !== 'materialId'),
            ))
        )
          throw Error('재질 변경 범위에 형상 수정이 포함되었습니다.')
        if (
          keepMaterials &&
          (patch.materials?.length ||
            patch.removeMaterials?.length ||
            patch.objects?.some(
              ({ id, materialId }) =>
                materialId &&
                materialId !== prior.objects.find((object) => object.id === id)?.materialId,
            ))
        )
          throw Error('사용자 요청에 따라 기존 색상과 재질을 유지해야 합니다.')
        received = revise(prior, patch)
      }
      const design = prepareSpecification({
        ...received,
        expectedDimensions: expected(received ?? {}),
      })
      if (!base && !patchDraft) {
        verify(specificationSchema, design)
        draft = design as Design
      }
      spec = validateDesign(design)
      if (
        base &&
        isDeepStrictEqual(effectiveDesign(spec), effectiveDesign(base.spec)) &&
        isDeepStrictEqual(spec.expectedDimensions, base.spec.expectedDimensions)
      )
        throw Error('기존 모델에 적용할 변경 사항을 찾지 못했습니다.')
      if (
        shapeEdit &&
        source &&
        isDeepStrictEqual(geometryDesign(spec), geometryDesign(source.spec))
      )
        throw Error('형상 개선 요청에 실제 메시를 변경하는 연산이 필요합니다.')
      lastError = undefined
      break
    } catch (error) {
      signal.throwIfAborted()
      lastError = modelingError(error)
      metrics.recovery.push(diagnostic(error))
      if (modelingError(error).contextOverflow) break

      messages.splice(2, 1, {
        role: 'user',
        content:
          'Correct the same request without losing working parts. Preserve existing IDs and dimensions. ' +
          'Return one edit per ID; never edit and delete the same ID. If an operation cannot satisfy the curve, redesign only that surface or use a suitable profile. ' +
          JSON.stringify(diagnostic(error)) +
          (proposal
            ? '\nRejected response to correct: ' + JSON.stringify(proposal).slice(0, 6000)
            : ''),
      })
    }
  }
  if (
    lastError &&
    fallback.valid &&
    (!base ||
      (!isDeepStrictEqual(effectiveDesign(fallback.valid.design), effectiveDesign(base.spec)) &&
        (!shapeEdit ||
          !isDeepStrictEqual(geometryDesign(fallback.valid.design), geometryDesign(base.spec)))))
  ) {
    spec = fallback.valid.design
    designWarnings.push(fallback.valid.warning)
    lastError = undefined
  }
  if (lastError && !base && proposal?.schemaVersion === 1) {
    try {
      const prepared = engine.compile(proposal, designWarnings)
      spec = recoverSpecification(
        {
          ...prepared,
          name: prepared.name ?? route.name ?? 'GLB 초안',
          description: prepared.description ?? prompt.slice(0, 400),
          assumptions: prepared.assumptions ?? [],
          materials: prepared.materials ?? [],
          expectedDimensions: dimensions,
        },
        designWarnings,
      )
      designWarnings.push('일부 요청 형상을 복구하지 못해 실행 가능한 설계를 생성했습니다.')
      lastError = undefined
    } catch (error) {
      metrics.recovery.push(diagnostic(error))
    }
  }
  if (lastError || !spec) {
    return failedResult(
      lastError ?? Error('생성 명세 없음'),
      '요청한 부품의 설계를 검증하지 못했습니다.',
    )
  }

  return {
    spec,
    reference,
    plan,
    photos,
    modelingPhotos,
    imageData,
    supportsVision,
    attachment,
    analysis,
    contextSize,
    designWarnings,
    envelope,
    projections,
    engine,
    designGuide,
    validateDesign,
    localFeatures,
    failedResult,
  }
}
export { planDesign }
