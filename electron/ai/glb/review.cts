/**
 * 파일명: review.cts
 * 설명: Blender 생성 결과와 참조 자료 대조 및 제한된 부품 수정
 * 작성자: 이희원
 * 작성일자: 2026-12-11
 */

import { isDeepStrictEqual } from 'node:util'
import { structured } from './inference.cjs'
import { planner, operationsGuide } from './guidance.cjs'
import { script, blenderArgs, execute } from './execution.cjs'

import type {
  GlbDimensions,
  GlbPreview,
  GlbVisual,
} from '../../../src/shared/desktop/glb.d.ts' with { 'resolution-mode': 'import' }

import type { GenerationContext, planDesign } from './planning.cjs'
import {
  modelingError,
  type Design,
  type Revision,
  type Assessment,
  type ModelingError,
  type Issue,
} from './types.cjs'
import fs from 'node:fs/promises'
import path from 'node:path'
import { effectiveDesign, assertRemovalIntent, diagnostic, focusRepair } from './design-rules.cjs'
import { revisionSchema, revise } from './specification.cjs'
import {
  planPartId,
  detachedParts,
  assemblyIssues,
  fitContact,
  partGeometryIssues,
  requestedGeometryIssues,
} from './validation.cjs'
import { privateEndpoint, previewGeometry } from './geometry.cjs'

type Candidate = Awaited<ReturnType<typeof execute>> &
  Pick<GlbPreview, 'neutral' | 'images'> & { visual?: GlbVisual }

/** 기술 검증과 사진 비교를 수행하고 채택된 명세와 측정 결과 반환 */
const reviewDesign = async (
  {
    intent,
    request,
    signal,
    model,
    inference,
    progress,
    directory,
    installed,
    visionAddress,
    deadline,
  }: GenerationContext,
  designPlan: Awaited<ReturnType<typeof planDesign>>,
) => {
  const { modelRequest, stageTime, metrics } = inference
  const { prompt, localEdit, shapeEdit, base, source, rebuilding, dimensions, references } = intent
  const {
    reference,
    plan,
    photos,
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
  } = designPlan
  let { spec } = designPlan
  /** 생성 결과의 검토 자료 평가 */
  const evaluate = async (
    design: Design,
    tag: string,
    candidateSignal = signal,
  ): Promise<Candidate> => {
    const candidate = path.join(directory, tag)
    await fs.mkdir(candidate)
    const axes = Object.keys(dimensions)
    const scale =
      !axes.length || localEdit
        ? ''
        : references.length && axes.length === 1
          ? 'proportional-' + axes[0]
          : 'exact'
    const output = await execute(
      design,
      candidate,
      installed.path,
      candidateSignal,
      progress,
      scale,
    )
    progress('previewing')
    try {
      const previewBudget = Math.min(45000, deadline - Date.now() - 6000)
      if (previewBudget < 1000) throw Error('미리보기 작업을 완료할 남은 시간이 부족합니다.')
      return {
        ...output,
        ...(await previewGeometry({
          output: output.output,
          measured: output.measured,
          directory: candidate,
          executable: installed.path,
          prefix: blenderArgs,
          script,
          signal: AbortSignal.any([candidateSignal, AbortSignal.timeout(previewBudget)]),
          photos,
          analysis,
        })),
      }
    } catch (error) {
      signal.throwIfAborted()
      console.warn('GLB 미리보기 생성 실패:', diagnostic(error))
      output.measured.warnings.push('미리보기 또는 사진 비교를 생성하지 못했습니다.')
      return { ...output, images: {} }
    }
  }
  let current: Candidate | undefined
  let failure: ModelingError | undefined
  try {
    current = await evaluate(spec, 'candidate')
  } catch (error) {
    signal.throwIfAborted()
    failure = modelingError(error)
  }
  if (
    localFeatures &&
    current &&
    !localFeatures.every(({ objectId, id }) =>
      current?.operations.some(
        ({ object, featureId, failed, ineffective }) =>
          object === objectId && featureId === id && !failed && !ineffective,
      ),
    )
  ) {
    return failedResult(
      Error(current.measured.warnings.join(' ') || '국소 메시 변위를 확인하지 못했습니다.'),
      '요청한 국소 가공을 적용할 수 없습니다.' +
        (current.measured.warnings.length ? ' ' + current.measured.warnings[0] : ''),
    )
  }

  /** 실제 메시의 바운드와 대응 사진으로 배치 및 누락 부분 검토 */
  const inspect = async (candidate: Candidate | undefined, design: Design): Promise<Assessment> => {
    const budget = stageTime(650, 44000, 6000)
    if (!candidate) return { issues: [] }
    const spatialIssues: Issue[] = [
      ...assemblyIssues(candidate.parts, design.alignments),
      ...detachedParts(candidate),
      ...partGeometryIssues(
        base && !shapeEdit ? undefined : plan,
        candidate.parts,
        candidate.operations,
      ),
      ...requestedGeometryIssues(
        intent.route.requiredFeatures ?? [],
        candidate.parts,
        candidate.operations,
        prompt,
      ),
    ]
    const spatial = !!candidate.parts?.length
    if (localFeatures) return { issues: spatialIssues, spatial }
    if (budget < 4000) return { issues: spatialIssues, spatial }
    const ranked = [...(candidate.visual?.pairs ?? [])].sort(
      (a, b) => (a.shapeScore ?? 0) - (b.shapeScore ?? 0),
    )
    const reviewPairs =
      supportsVision && reference && ranked.length
        ? [ranked[0], ranked.find(({ view }) => view !== ranked[0].view)].filter(
            (pair) => pair !== undefined,
          )
        : []
    try {
      progress('reviewing')
      const inspectionSignal = AbortSignal.any([signal, AbortSignal.timeout(budget)])
      const images = reviewPairs.flatMap(({ index, view }) => {
        const image = candidate.neutral?.[view] ?? candidate.images[view]
        if (!image) throw Error('비교할 시점의 미리보기가 없습니다.')
        return [imageData[index], image.split(',')[1]]
      })
      if (!references.length && visionAddress) {
        try {
          privateEndpoint(visionAddress)
          const info = await request('/api/show', {
            method: 'POST',
            timeout: 2500,
            signal: inspectionSignal,
            body: JSON.stringify({ model }),
          })
          if (info?.capabilities?.includes('vision')) {
            for (const key of ['iso', 'front'] as const) {
              if (candidate.images[key]) images.push(candidate.images[key].split(',')[1])
            }
          }
        } catch {
          signal.throwIfAborted()
        }
      }
      const evidence = await structured<{
        issues: { id: string; problem: string }[]
        review?: string
      }>(
        modelRequest,
        model,
        {
          type: 'object',
          additionalProperties: false,
          properties: {
            review: { type: 'string', maxLength: 300 },
            issues: {
              type: 'array',
              maxItems: 4,
              items: {
                type: 'object',
                additionalProperties: false,
                properties: {
                  id: { type: 'string', maxLength: 48 },
                  problem: { type: 'string', maxLength: 140 },
                },
                required: ['id', 'problem'],
              },
            },
          },
          required: ['review', 'issues'],
        },
        [
          {
            role: 'system',
            content:
              'Check the built model against the request. Coordinates are meters XYZ with Z up and floor at zero. Use the measured bounds to check what is above, below, separated or repeated. Images with named paired views alternate source and render; otherwise they show the generated model from two angles. Report substantial errors in layout or missing parts. Return a short Korean review and exact part IDs with repair advice; an empty issues list is valid.',
          },
          {
            role: 'user',
            content: JSON.stringify({
              request: prompt,
              views: reviewPairs.map(({ view }) => view),
              parts: candidate.parts,
              surfaceEvidence: candidate.operations.filter(({ operation }) =>
                ['surface', 'solidify'].includes(operation),
              ),
              spatialIssues,
              design: design.objects
                .filter(({ helper }) => !helper)
                .map(({ id, type, modifiers }) => ({ id, type, modifiers })),
            }),
            ...(images.length ? { images } : {}),
          },
        ],
        inspectionSignal,
        640,
        contextSize,
      )
      if (!Array.isArray(evidence?.issues)) return { issues: spatialIssues, spatial }
      const ids = new Set(design.objects.map(({ id }) => id))
      const issues = [...spatialIssues]
      for (const issue of evidence.issues.slice(0, 4)) {
        if (
          ids.has(issue?.id) &&
          typeof issue?.problem === 'string' &&
          !issues.some(({ id }) => id === issue.id)
        )
          issues.push({ id: issue.id, problem: issue.problem.slice(0, 140) })
      }
      return {
        reviewed: true,
        spatial,
        review: typeof evidence.review === 'string' ? evidence.review.slice(0, 300) : undefined,
        issues,
      }
    } catch {
      signal.throwIfAborted()
      return { issues: spatialIssues, spatial, reviewUnavailable: true }
    }
  }
  let assessment = await inspect(current, spec)
  const geometryIssue =
    failure?.log?.split(/\r?\n/).findLast((line) => /(?:ValueError|RuntimeError):/.test(line)) ??
    failure?.message
  /** 검토 결과의 비교 기준 반환 */
  const score = (candidate: Candidate) =>
    (candidate.visual?.shapeScore ?? 0) - candidate.measured.warnings.length * 0.15
  /** 목표 치수와 실제 크기 차이 계산 */
  const dimensionGap = (candidate: Candidate) =>
    Math.max(
      0,
      ...Object.entries(dimensions).map(
        ([axis, measured]) =>
          Math.abs(candidate.measured.dimensions[axis as keyof GlbDimensions] - measured) /
          measured,
      ),
    )
  let improved = false
  let repairFailure
  for (
    let attempt = 0;
    attempt < 2 &&
    !localEdit &&
    (!current ||
      assessment.issues.length ||
      current.measured.warnings.length ||
      ['failed', 'fair'].includes(current.visual?.status ?? ''));
    attempt++
  ) {
    const issues = assessment.issues
    const affected = new Set(
      issues.filter(({ global }) => !global).flatMap(({ id, related }) => related ?? [id]),
    )
    for (const { id } of spec.objects) {
      if (geometryIssue?.includes(' ' + id + '/') || geometryIssue?.includes(' ' + id + ':'))
        affected.add(id)
    }
    const affectedPlanIds = new Set(
      spec.objects.filter(({ id }) => affected.has(id)).map((part) => planPartId(part, plan)),
    )
    const focusParts =
      plan?.parts.filter(({ id }) => affected.has(id) || affectedPlanIds.has(id)) ?? []
    const rebuild =
      !base &&
      ((!current && attempt === 1) ||
        (attempt === 0 &&
          current &&
          (dimensionGap(current) > 0.25 ||
            ((current.visual?.shapeScore ?? 1) < 0.55 &&
              (current.visual?.matchCount ?? 0) >= 2 &&
              Object.keys(envelope).length === 2))))
    const evidence = attachment(rebuild ? (plan?.parts ?? []) : focusParts, rebuild ? 3 : 2)
    const renders = evidence.selected
      .map(({ view }) => view && (current?.neutral?.[view] ?? current?.images?.[view]))
      .filter((render) => render !== undefined)
    if (!renders.length && current?.neutral?.iso) renders.push(current.neutral.iso)
    try {
      const repairBudget = stageTime(
        rebuild ? 3600 : 1900,
        rebuild ? 80000 : 65000,
        current ? 22000 : 9000,
      )
      if (repairBudget < 4000) break
      progress('reviewing')
      metrics.repairs++
      // 첫 보정에서는 관통한 부품의 관계만 모델이 판단하고 좌표 계산은 Blender에 위임
      const crossings = issues.filter(
        (issue) =>
          issue.kind === 'penetration' &&
          issue.axis &&
          issue.related?.length === 2 &&
          !spec.alignments?.some((entry) => entry.object === issue.id && entry.axis === issue.axis),
      )
      const alignOnly = attempt === 0 && !base && !rebuild && crossings.length > 0
      const repairSignal = AbortSignal.any([signal, AbortSignal.timeout(repairBudget)])
      let revised: Design
      if (alignOnly) {
        const pairs = crossings.map(({ id, axis, related }) => ({
          moving: id,
          reference: related?.[1],
          axis,
        }))
        const decisions = await structured<Record<string, unknown>>(
          modelRequest,
          model,
          {
            type: 'object',
            additionalProperties: false,
            properties: {
              ...Object.fromEntries(
                pairs.map(({ moving, reference }, i) => [
                  'upperPart' + i,
                  { type: 'string', enum: [moving, reference, 'keep'] },
                ]),
              ),
              fullContact: { type: 'boolean' },
            },
            required: [...pairs.map((_, i) => 'upperPart' + i), 'fullContact'],
          },
          [
            {
              role: 'system',
              content:
                'Identify the intended upper part of each overlapping pair in the assembled product. For Z, return the exact ID of the part resting ON TOP of the other part, farther from the floor. A support goes UNDER the part it carries. For X or Y choose the part toward the positive axis. Use keep for intentional penetration or uncertainty. Current coordinates are incorrect. Decide from the user request and functional roles. Set fullContact=true when the smaller moving faces must fit entirely inside their mating surfaces for stable support. Set false if any deliberate overhang or offset is required.',
            },
            {
              role: 'user',
              content: JSON.stringify({
                request: prompt,
                pairs: Object.fromEntries(pairs.map((pair, i) => ['pair' + i, pair])),
              }),
            },
          ],
          repairSignal,
          256,
          contextSize,
        )
        const alignments = [...(spec.alignments ?? [])]
        for (const [index, { moving, reference, axis }] of pairs.entries()) {
          const decision = decisions?.['upperPart' + index]
          if (!reference || !axis || (decision !== moving && decision !== reference)) continue
          if (alignments.some((entry) => entry.object === moving && entry.axis === axis)) continue
          alignments.push({
            object: moving,
            target: reference,
            axis,
            anchor: decision === reference ? 'max' : 'min',
            targetAnchor: decision === reference ? 'min' : 'max',
            offset: 0,
          })
          const part = current?.parts.find((item) => item.id === moving)
          const target = current?.parts.find((item) => item.id === reference)
          if (decisions.fullContact === true && part && target) {
            for (const constraint of fitContact(part, target, axis)) {
              if (
                !alignments.some(
                  (entry) => entry.object === moving && entry.axis === constraint.axis,
                )
              )
                alignments.push(constraint)
            }
          }
        }
        if (alignments.length === (spec.alignments?.length ?? 0)) continue
        progress('checking')
        revised = validateDesign({ ...spec, alignments })
      } else {
        const patch = await structured<Partial<Design> & Revision>(
          modelRequest,
          model,
          rebuild ? engine.schema : revisionSchema,
          [
            {
              role: 'system',
              content:
                planner +
                (rebuild ? designGuide : operationsGuide) +
                (rebuild
                  ? ' Build a complete alternate assembly to resolve the measured model failure. Recover connected solids and curved shapes. Keep horizontal length along Y and vertical height along Z. Copy evidenced plan IDs. Match the requested physical dimensions before scaling. Source photos are first, previous renders follow.'
                  : ' Repair only failed parts by ID. Source photos appear first, neutral or color renders follow. Preserve other parts and dimensions. Output a minimal patch.'),
            },
            {
              role: 'user',
              content: JSON.stringify({
                request: prompt,
                design: rebuild ? undefined : spec,
                envelope,
                expectedDimensions: dimensions,
                plan: rebuild ? plan : undefined,
                failure: repairFailure ? diagnostic(repairFailure) : geometryIssue?.slice(0, 500),
                dimensions: current?.measured.dimensions,
                warnings: current?.measured.warnings,
                comparison: current?.visual?.pairs,
                projections: rebuild ? projections : undefined,
                issues,
                measuredParts: current?.parts
                  .filter((part) => affected.has(part.id))
                  .slice(0, 12)
                  .map(({ id, lower, upper }) => ({ id, lower, upper })),
                parts: focusParts,
                photoOrder: evidence.selected,
              }),
              ...(supportsVision && references.length
                ? {
                    images: [...evidence.images, ...renders.map((render) => render.split(',')[1])],
                  }
                : {}),
            },
          ],
          repairSignal,
          rebuild ? 4000 : 2200,
          contextSize,
        )
        progress('checking')
        if (rebuild) revised = validateDesign(engine.compile(patch))
        else {
          const scoped = focusRepair(patch, spec, affected)
          assertRemovalIntent(scoped, spec, false)
          revised = validateDesign(revise(spec, scoped))
        }
      }
      if (isDeepStrictEqual(effectiveDesign(revised), effectiveDesign(spec))) break
      {
        const remaining = deadline - Date.now() - 10000
        if (current && remaining < 12000) break
        const repairSignal = current
          ? AbortSignal.any([signal, AbortSignal.timeout(Math.min(60000, remaining))])
          : signal
        const next = await evaluate(revised, 'repair-' + attempt, repairSignal)

        const checked = await inspect(next, revised)
        const improvedGeometry =
          (checked.reviewed || (!assessment.reviewed && checked.spatial)) &&
          checked.issues.length < issues.length
        const improvedEnvelope =
          rebuild &&
          checked.issues.length <= issues.length &&
          current &&
          score(next) - score(current) >= 0.06
        const improvedDimensions =
          rebuild &&
          current &&
          dimensionGap(current) > 0.25 &&
          dimensionGap(next) + 0.05 < dimensionGap(current)
        if (
          !current ||
          improvedDimensions ||
          (dimensionGap(next) <= dimensionGap(current) + 0.05 &&
            (checked.issues.length === 0 || improvedGeometry || improvedEnvelope) &&
            (improvedGeometry ? score(next) >= score(current) : score(next) > score(current)))
        ) {
          spec = revised
          current = next
          assessment = checked
          improved = true
        } else break
      }
    } catch (error) {
      signal.throwIfAborted()
      repairFailure = error
      metrics.recovery.push(diagnostic(error))
      if (modelingError(error).contextOverflow) break
    }
  }
  if (metrics.repairs && !improved && current)
    current.measured.warnings.push('자동 검토 후 추가로 개선된 후보를 확인하지 못했습니다.')
  if (!current) {
    return failedResult(
      repairFailure ?? failure ?? Error('유효한 메시 없음'),
      '요청한 형상을 만들거나 검증하지 못했습니다.',
    )
  }
  if (assessment.reviewUnavailable)
    current.measured.warnings.push('Ollama 시각 검토를 완료하지 못했습니다.')
  if (base && current.digest === base.digest)
    return failedResult(
      Error('GLB 내용 동일'),
      '실제 메시나 재질에서 변경 사항을 확인하지 못했습니다.',
    )
  if (
    rebuilding &&
    source &&
    ((source.info.visual?.shapeScore !== undefined &&
      (current.visual?.shapeScore ?? -1) < source.info.visual.shapeScore) ||
      assessment.issues.length > (source.assessment?.issues.length ?? 0))
  )
    current.measured.warnings.push(
      '이전 버전보다 외형 검토 결과가 낮습니다. 두 버전을 비교해 주세요.',
    )

  current.measured.warnings = [...new Set([...designWarnings, ...current.measured.warnings])]

  if (assessment.issues.length) {
    current.measured.warnings.push(
      ...assessment.issues.map(({ id, problem }) => id + ' · ' + problem),
    )
    if (!current.visual)
      current.visual = {
        status: 'warning',
        pairs: [],
        detail: '요청과 생성 형상을 대조한 결과 검토가 필요한 부품이 있습니다.',
      }
    else if (current.visual.status === 'passed') {
      current.visual.status = 'warning'
      current.visual.detail += ' 요청과 대조한 결과 확인이 필요한 부품이 있습니다.'
    }
  }

  return { spec, current, assessment }
}
export { reviewDesign }
