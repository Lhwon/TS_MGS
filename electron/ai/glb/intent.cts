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
import { routeSchema, verify } from './specification.cjs'
import { selectDraft } from './mesh-edit.cjs'
import type { Metrics } from './inference.cjs'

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

/** 자연어에서 축 이름과 절대 치수가 나란히 명시된 경우 원문 수치를 검증 기준으로 적용 */
const explicitDimensions = (prompt: string) => {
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
  for (const [, label, amount, unit] of prompt.matchAll(
    /(?:^|[\s,(])(가로|폭|깊이|높이|width\b|depth\b|height\b)\s*(?:는|을|를|이|가|:|=|of)?\s*(\d+(?:,\d{3})*(?:\.\d+)?)\s*(mm|cm|m|밀리미터|센티미터|미터)(?![a-z])/gi,
  )) {
    dimensions[axes[label.toLowerCase()]] ??=
      Number(amount.replaceAll(',', '')) * units[unit.toLowerCase()]
  }
  if (dimensions.width && !dimensions.depth) {
    const length =
      /(?:^|[\s,(])(?:길이|length\b)\s*(?:는|를|가|:|=|of)?\s*(\d+(?:,\d{3})*(?:\.\d+)?)\s*(mm|cm|m|밀리미터|센티미터|미터)(?![a-z])/i.exec(
        prompt,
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

/**
 * 에이전트가 선택한 모델 연산과 유효한 참조를 결합하고 치수 근거 확인
 * @param payload 명시적인 생성 또는 수정 요청
 * @param submittedImages 이번 요청의 원본 사진
 * @param results 접근 가능한 결과 목록
 * @returns 독립 모델링에 필요한 정보 또는 실행 대상 없음
 */
export const resolveIntent = (
  payload: GlbTurn,
  submittedImages: readonly GlbReferenceImage[],
  results: ReadonlyMap<string, Artifact>,
) => {
  const previous = payload.previous ? results.get(payload.previous) : undefined
  const drafts = [...new Set([payload.previous, ...(payload.drafts ?? [])])]
    .map((id) => (id ? results.get(id) : undefined))
    .filter((draft) => draft !== undefined)
  if (payload.regenerate && !previous) throw Error('다시 생성할 결과가 만료되었습니다.')
  const prompt = payload.regenerate && previous ? previous.originalPrompt : payload.prompt

  // 독립 모델링은 전달된 계약만 실행하고 일반 대화를 재분류하지 않음
  if (!payload.plan && !payload.regenerate) return null
  const route: Route = payload.plan
    ? { ...payload.plan, request: prompt }
    : {
        action: 'create',
        request: prompt,
        form: previous?.metrics.engine === 'curved' ? 'formedSurface' : 'planarAssembly',
      }
  const editing: Artifact | undefined =
    route.action === 'revise' ? selectDraft(route.draftId, drafts) : undefined
  if (route.action === 'revise' && !editing) throw Error('수정할 생성 모델이 없습니다.')
  // 국소 가공은 원본 객체의 가공 이력만 변경하고 조립 설계와 분리
  const localEdit =
    editing &&
    (route.edit === 'edgeBevel' || route.edit === 'surfaceForm' || route.edit === 'mixedMesh')
      ? route.edit
      : undefined
  const redesign = !!editing && route.edit === 'redesign'
  const shapeEdit = !!editing && (redesign || route.edit === 'geometry' || !!localEdit)
  const base = redesign ? undefined : editing
  const keepMaterials = !!base && (route.preserveMaterials === true || !!localEdit)
  const removal = route.removalQuote?.trim()
  const allowRemoval =
    !!base && !localEdit && route.edit === 'geometry' && !!removal && prompt.includes(removal)

  const source = payload.regenerate ? previous : editing
  const rebuilding = !!(payload.regenerate || redesign)
  // 증분이나 부품 치수가 전체 모델 크기를 덮어쓰지 않도록 원문 근거 검증
  const quote = route.dimensionQuote?.trim()
  const overall =
    route.sizeScope && route.sizeScope !== 'overall'
      ? undefined
      : quote
        ? prompt.includes(quote)
          ? quote
          : undefined
        : !editing && !route.sizeScope
          ? prompt
          : undefined

  const dimensions = {
    ...source?.spec.expectedDimensions,
    ...(!localEdit && overall ? explicitDimensions(overall) : {}),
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
    allowRemoval,
    source,
    rebuilding,
    dimensions,
    references,
  }
}
