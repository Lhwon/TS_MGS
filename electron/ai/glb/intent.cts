/**
 * 파일명: intent.cts
 * 설명: 생성 입력과 첨부 이미지 검증 및 대화 내 수정 대상 결정
 * 작성자: 이희원
 * 작성일자: 2026-12-11
 */
import type {
  GlbTurn,
  GlbReferenceImage,
  GlbDimensions,
  GlbResult,
  GlbPreview,
} from '../../../src/shared/desktop/glb.d.ts' with { 'resolution-mode': 'import' }

import type { Route, Design, Assessment, Observation, Plan, MeshPart, Operation } from './types.cjs'
import { geometryIntent } from './modeling.cjs'
import { routeSchema, verify } from './specification.cjs'
import { meshEditKind, selectDraft } from './mesh-edit.cjs'
import { structured, type createInference, type Metrics } from './inference.cjs'

export interface Artifact {
  directory: string
  output: string
  info: GlbResult
  metrics: Metrics
  originalPrompt: string
  images: GlbPreview['images']
  neutral?: GlbPreview['neutral']
  referenceImages: readonly GlbReferenceImage[]
  spec: Design
  assessment: Assessment
  plan?: Plan
  reference?: Observation
  parts: MeshPart[]
  operations: Operation[]
  digest: string
  revisionRequest?: string
}

/** 대화 내 생성 결과와 요청 식별자의 UUID 형식 검증 */
export const validId = (id: unknown): id is string =>
  typeof id === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id)
const maxReferenceImages = 8
/** 기존 단일 사진과 다각도 사진을 공통 형식으로 정규화하고 IPC 전송 범위 검증 */
const getReferenceImages = ({ image, images }: GlbTurn): readonly GlbReferenceImage[] => {
  if (image !== undefined && images !== undefined) throw Error('사진 요청 형식을 확인하세요.')
  const references =
    images === undefined ? (image === undefined ? [] : [{ name: '', data: image }]) : images
  if (
    !Array.isArray(references) ||
    references.length > maxReferenceImages ||
    !references.every(
      (reference) =>
        reference &&
        typeof reference.name === 'string' &&
        reference.name.length <= 255 &&
        typeof reference.data === 'string' &&
        reference.data.length <= 2400000 &&
        /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(reference.data),
    ) ||
    references.reduce((length, { data }) => length + data.length, 0) > 10000000
  )
    throw Error(
      `사진 형식 또는 용량을 확인하세요. 사진은 최대 ${maxReferenceImages}장까지 첨부할 수 있습니다.`,
    )
  return references
}

/** 삭제가 명시된 수정 요청에서만 본 모델 부품의 삭제 허용 */
export const requestsRemoval = (prompt: string) =>
  /삭제|제거|빼\s*줘|없애|떼어|\b(?:remove|delete|without|replace)\b/i.test(prompt) &&
  !/삭제하지|제거하지|\b(?:don.t|do not|never)\s+(?:remove|delete)\b/i.test(prompt)

/** 자연어에서 축 이름과 절대 치수가 나란히 명시된 경우 원문 수치를 검증 기준으로 적용 */
const explicitDimensions = (prompt: string) => {
  if (/늘려|줄여|높여|낮춰|증가|감소|더\s*크게|shorten|increase|decrease|extend by/i.test(prompt))
    return {}
  const stock = /(?:절곡|가공|성형|변형)\s*전|before\s+(?:bending|forming|deformation)/i
  if (stock.test(prompt)) {
    const finished =
      /(?:절곡|가공|성형|변형)\s*후|완성\s*치수|after\s+(?:bending|forming|deformation)/i.exec(
        prompt,
      )
    if (!finished) return {}
    prompt = prompt.slice(finished.index + finished[0].length)
  }
  const axes: Record<string, keyof GlbDimensions> = {
    가로: 'width',
    폭: 'width',
    깊이: 'depth',
    높이: 'height',
    width: 'width',
    depth: 'depth',
    height: 'height',
  }
  const dimensions: Partial<GlbDimensions> = {}
  const units: Record<string, number> = {
    mm: 0.001,
    cm: 0.01,
    m: 1,
    밀리미터: 0.001,
    센티미터: 0.01,
    미터: 1,
  }
  const tuple =
    /(?:^|[\s(])(?<width>\d+(?:\.\d+)?)\s*[×xX]\s*(?<depth>\d+(?:\.\d+)?)(?:\s*[×xX]\s*(?<height>\d+(?:\.\d+)?))?\s*(?<unit>mm|cm|m)(?![a-z])/i.exec(
      prompt,
    )?.groups
  if (tuple) {
    const unit = units[tuple.unit.toLowerCase()]
    for (const axis of ['width', 'depth', 'height'] as const)
      if (tuple[axis]) dimensions[axis] = Number(tuple[axis]) * unit
  }
  const reliefStart =
    /표면\s*(?:중앙|위|에)|(?:돌출\s*리브|돌출\s*라인|홈|리브)의?\s*(?:폭|가로)|\bsurface\s+(?:ridge|groove)\b/i.exec(
      prompt,
    )
  const text = prompt.includes('전체')
    ? prompt.slice(prompt.indexOf('전체')).split(/,(?!\d{3})(?!\s*(?:전체|가로|깊이|높이))|\n/)[0]
    : reliefStart
      ? prompt.slice(0, reliefStart.index)
      : prompt
  for (const [, label, amount, unit] of text.matchAll(
    /(?:^|[\s,(])(가로|폭|깊이|높이|width\b|depth\b|height\b)\s*(?:는|을|를|이|가|:|=|of)?\s*(\d+(?:,\d{3})*(?:\.\d+)?)\s*(mm|cm|m|밀리미터|센티미터|미터)(?![a-z])/gi,
  )) {
    dimensions[axes[label.toLowerCase()]] ??=
      Number(amount.replaceAll(',', '')) * units[unit.toLowerCase()]
  }
  if (dimensions.width && !dimensions.depth) {
    const length =
      /(?:^|[\s,(])(?:길이|length\b)\s*(?:는|를|가|:|=|of)?\s*(\d+(?:,\d{3})*(?:\.\d+)?)\s*(mm|cm|m|밀리미터|센티미터|미터)(?![a-z])/i.exec(
        text,
      )
    if (length)
      dimensions.depth = Number(length[1].replaceAll(',', '')) * units[length[2].toLowerCase()]
  }
  return dimensions
}

/** IPC 요청과 동시 실행 중인 식별자를 검증하고 참조 이미지 반환 */
export const validateTurn = (payload: GlbTurn, jobs: ReadonlyMap<string, AbortController>) => {
  if (
    !payload ||
    !validId(payload.id) ||
    jobs.has(payload.id) ||
    typeof payload.prompt !== 'string' ||
    !payload.prompt.trim() ||
    payload.prompt.length > 4000 ||
    (payload.model !== undefined &&
      (typeof payload.model !== 'string' || payload.model.length > 200 || !payload.model.trim())) ||
    (payload.context !== undefined &&
      (typeof payload.context !== 'string' || payload.context.length > 3500)) ||
    (payload.previous !== undefined && !validId(payload.previous)) ||
    (payload.drafts !== undefined &&
      (!Array.isArray(payload.drafts) ||
        payload.drafts.length > 8 ||
        !payload.drafts.every(validId))) ||
    (payload.regenerate !== undefined && typeof payload.regenerate !== 'boolean')
  )
    throw Error('모델 생성 요청 형식을 확인하세요.')
  if (payload.plan !== undefined) {
    if (payload.regenerate || !payload.plan || !['create', 'revise'].includes(payload.plan.action))
      throw Error('독립 모델 작업 종류를 확인하세요.')
    verify(routeSchema, { ...payload.plan, request: payload.prompt }, '모델 작업')
  }
  const submittedImages = getReferenceImages(payload)
  return submittedImages
}

/** 일반 대화와 지도 요청을 제외하고 모델 생성 및 수정에 필요한 정보 반환 */
export const resolveIntent = async (
  payload: GlbTurn,
  submittedImages: readonly GlbReferenceImage[],
  results: ReadonlyMap<string, Artifact>,
  model: string,
  modelRequest: ReturnType<typeof createInference>['modelRequest'],
  signal: AbortSignal,
) => {
  const previous = payload.previous ? results.get(payload.previous) : undefined
  const drafts = [...new Set([payload.previous, ...(payload.drafts ?? [])])]
    .map((id) => (id ? results.get(id) : undefined))
    .filter((draft) => draft !== undefined)
  if (payload.regenerate && !previous) throw Error('다시 생성할 결과가 만료되었습니다.')
  const prompt = payload.regenerate && previous ? previous.originalPrompt : payload.prompt

  const routed: Route =
    payload.regenerate && previous
      ? {
          action: 'create',
          request: prompt,
          form: previous.metrics.engine === 'curved' ? 'formedSurface' : 'planarAssembly',
        }
      : payload.plan
        ? { ...payload.plan, request: prompt }
        : await structured<Route>(
            modelRequest,
            model,
            routeSchema,
            [
              {
                role: 'system',
                content:
                  'Classify the latest user message. create creates a standalone 3D asset. revise changes a previously generated asset. Delegate map or floor-plan creation, edits to map nodes, ports, routes, drawing import, placement of existing assets, and ordinary questions. A photo or a previous draft alone does not turn a map request into an asset request. ' +
                  'Use the actual user request for request and a short object name for name. Keep explicit measurements. ' +
                  'Set complexity to complex only if curved parts, folds, variable sections or recesses are required. Simple rectangular assemblies and repeated straight parts are regular. ' +
                  'Set form from the main geometry: planarAssembly for straight panels and repetition; formedSurface for meaningful face curvature; changingProfile for swept or varying sections; bentProfile for folds; surfaceRelief for a physical recess or ridge; roundedEnvelope for intentional rounded outer proportions. Classify features, not the subject name. Small edge bevels and straight round stock do not change a planar assembly. ' +
                  'For revise set edit: appearance for explicitly cosmetic changes, geometry for a named local shape change, redesign for broad requests. If the user specifies an earlier model by name, ID or ordinal, set draftId to the exact listed result ID. Return draftId="unknown" if a named target does not match. Omit draftId for the current model only.',
              },
              {
                role: 'user',
                content: JSON.stringify({
                  prompt: payload.prompt,
                  hasImage: submittedImages.length > 0,
                  imageCount: submittedImages.length,
                  currentDraft: previous?.info.id,
                  drafts: drafts.map(({ info }) => ({ id: info.id, name: info.name })),
                  ...(payload.context ? { recentConversation: payload.context } : {}),
                }),
              },
            ],
            signal,
            1024,
          )
            .then((value) => {
              verify(routeSchema, value)
              return value
            })
            .catch((cause) => {
              signal.throwIfAborted()
              console.warn('GLB 요청 분기 실패:', cause.message)
              return { action: 'delegate' } as const
            })
  const route = geometryIntent(routed, prompt)
  if (route.action === 'delegate') return null

  const editing: Artifact | undefined =
    route.action === 'revise'
      ? selectDraft({ prompt, draftId: route.draftId }, drafts, previous)
      : undefined
  if (route.action === 'revise' && !editing) throw Error('수정할 생성 모델이 없습니다.')
  const broadRequest =
    /실사|원본.{0,18}비슷|전체.{0,16}정교|photoreal|more realistic|closer.{0,24}(?:original|reference)/i.test(
      prompt,
    )
  const cosmeticOnly =
    /(?:색상|재질|텍스처)만\s|\bonly\b.{0,20}\b(?:color|material|texture)\b/i.test(prompt)
  const localEdit = editing && !cosmeticOnly && meshEditKind(prompt)
  const redesign =
    !!editing && !localEdit && !cosmeticOnly && (route.edit === 'redesign' || broadRequest)
  const shapeEdit =
    !!editing &&
    !cosmeticOnly &&
    (redesign || route.edit === 'geometry' || /굴곡|절곡|곡면|\bcurvature\b/i.test(prompt))
  const base = redesign ? undefined : editing
  const keepMaterials =
    !!base &&
    /(?:재질|색상|텍스처)(?:(?:과|와|·|,|\s)*(?:재질|색상|텍스처))*\s*(?:은|는|을|를)?\s*(?:그대로|유지|변경하지)/i.test(
      prompt,
    )
  // 기존 모서리만 가공하는 요청에서는 복제본 생성 차단
  const edgeEditIds =
    base &&
    keepMaterials &&
    !requestsRemoval(prompt) &&
    !/추가|복제|새로|\b(?:add|copy|duplicate)\b/i.test(prompt) &&
    /모서리.{0,22}(?:둥글|라운드|반경|모따기)|\b(?:round|fillet|bevel)\b.{0,20}\b(?:corner|edge)/i.test(
      prompt,
    )
      ? base.spec.objects
          .filter(({ type, helper }) => type !== 'group' && !helper)
          .map(({ id }) => id)
      : undefined
  const source = payload.regenerate ? previous : editing
  const rebuilding = !!(payload.regenerate || redesign)
  const dimensions = {
    ...source?.spec.expectedDimensions,
    ...(!localEdit ? explicitDimensions(prompt) : {}),
  }
  const references = submittedImages.length ? submittedImages : (source?.referenceImages ?? [])

  return {
    prompt,
    route,
    localEdit,
    redesign,
    shapeEdit,
    base,
    keepMaterials,
    edgeEditIds,
    source,
    rebuilding,
    dimensions,
    references,
  }
}
