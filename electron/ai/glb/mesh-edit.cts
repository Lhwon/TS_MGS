/**
 * 파일명: mesh-edit.cts
 * 설명: 대화 속 수정 대상 확인 및 기존 부품의 국소 메시 가공 명세 작성
 * 작성자: 이희원
 * 작성일자: 2026-12-08
 */
import type { Design, Shape, Modifier } from './types.cjs'
import { meshEdit, normalizeValues, prepareReliefPath, revise, verify } from './specification.cjs'

/**
 * 대화 내 결과로 제한한 수정 대상 식별
 * @param draftId 모델이 선택한 버전 식별자
 * @param records 현재 대화에서 접근 가능한 결과 목록
 * @throws 대상이 모호하거나 만료된 경우 수정 중단
 */
const selectDraft = <T extends { info: { id: string } }>(
  draftId: string | undefined,
  records: readonly T[],
) => {
  if (!draftId && records.length === 1) return records[0]
  if (!draftId || draftId === 'unknown')
    throw Error('수정 대상을 특정할 수 없습니다. 모델 이름과 버전 ID를 지정해 주세요.')
  const match = records.find(({ info }) => info.id === draftId)
  if (!match) throw Error('수정할 모델이 이 대화에 없거나 결과가 만료되었습니다.')
  return match
}

/** 수정 가능한 기존 부품과 이번 작업에서 허용한 형상 연산만 응답 스키마에 노출 */
const meshEditSchema = (kind: string, ids: string[]) => {
  const operation =
    kind === 'mixedMesh'
      ? meshEdit
      : meshEdit.anyOf.find(({ properties }) => properties.type.enum[0] === kind)
  if (!operation) throw Error('지원하지 않는 가공 유형입니다.')
  return {
    type: 'object',
    properties: {
      edits: {
        type: 'array',
        minItems: 1,
        maxItems: 6,
        items: {
          type: 'object',
          properties: {
            objectId: { type: 'string', enum: ids },
            operation,
          },
          required: ['objectId', 'operation'],
          additionalProperties: false,
        },
      },
    },
    required: ['edits'],
    additionalProperties: false,
  }
}

const meshEditGuide =
  'Machine the existing mesh only. Select an exact visible objectId. No new shapes, parts, materials, transforms or texture substitutes. Return only the requested edits. ' +
  'edgeBevel.axis follows the edge; sides map to the other TWO local axes ordered X,Y,Z, with min/max/any. The front is Y min and the top is Z max. Fillet uses a physical radius in meters and 4–8 segments; chamfer one. ' +
  'surfaceForm.face selects an outward face in local coordinates. Map normalized UV to the remaining two axes in X,Y,Z order. WidthMeters means full width, and amount is positive relief depth/height in meters. ' +
  'For an S use pathShape=sCurve and supply all four UV Bezier points with controls on opposite sides of the endpoint chord. Use distinct operation IDs. Provide line with two normalized points for a straight path, or four normalized UV controls for a custom cubic Bezier. Keep the width and depth exact. Do not propose a separate rib or cutter.'

/** 격자 양 끝 방향에서 기본 가공면의 로컬 방향 계산 */
const surfaceFace = (object?: Shape) => {
  if (object?.type !== 'surface' || !object.grid?.length) return undefined
  const grid = object.grid
  const origin = grid[0][0]
  const u = grid[0][grid[0].length - 1].map((value, i) => value - origin[i])
  const v = grid[grid.length - 1][0].map((value, i) => value - origin[i])
  const normal = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]]
  const dominant = normal.reduce(
    (axis, value, i) => (Math.abs(value) > Math.abs(normal[axis]) ? i : axis),
    0,
  )
  if (Math.abs(normal[dominant]) < 1e-8) return undefined
  return (normal[dominant] > 0 ? 'positive' : 'negative') + 'XYZ'[dominant]
}

/**
 * 원본 이름, 형상, 재질 및 이전 가공을 보존하며 유효한 국소 연산 추가
 * @param original 수정 대상 명세
 * @param schema 대상 부품과 작업 유형이 제한된 응답 형식
 * @param raw LLM이 반환한 가공 목록
 * @param warnings 일부 가공이 계획에 누락된 이유
 * @param kind 계획에서 확정한 가공 범위
 * @returns 실행 가능한 수정 명세와 이번 가공의 식별자
 */
const applyMeshPlan = (
  original: Design,
  schema: ReturnType<typeof meshEditSchema>,
  raw: { edits?: unknown[] },
  warnings: string[],
  kind: string,
) => {
  const edits = raw?.edits
  if (!Array.isArray(edits) || edits.length > 6 || !edits.length)
    throw Error('기존 부품에 적용할 가공 계획이 없습니다.')
  let spec = original
  const applied: { objectId: string; id: string; type: string }[] = []
  const itemSchema = schema.properties.edits.items
  for (const rawEdit of edits) {
    try {
      const edit = normalizeValues(itemSchema, rawEdit) as {
        objectId: string
        operation: Modifier & { id: string; amount: number; face?: string }
      }
      const { objectId } = edit
      const object = spec.objects.find(({ id }) => id === objectId)
      if (!object) throw Error('수정할 기존 부품을 확인하세요.')
      const outward = surfaceFace(object)
      if (
        edit.operation?.type === 'surfaceForm' &&
        outward &&
        edit.operation.face?.at(-1) !== outward.at(-1)
      )
        throw Error('패널 표면의 로컬 축을 확인하세요. 표면 방향 ' + outward)
      const operation =
        edit.operation?.type === 'surfaceForm' ? prepareReliefPath(edit.operation) : edit.operation
      verify(itemSchema, { ...edit, operation }, '국소 가공')
      if (applied.some((item) => item.objectId === objectId && item.id === operation.id))
        throw Error('동일한 부품 가공 ID가 중복되었습니다.')
      const modifiers = [...(object.modifiers ?? [])]
      const prior = modifiers.findIndex(({ id }) => id === operation.id)
      if (prior >= 0 && modifiers[prior].type !== operation.type)
        throw Error('다른 종류의 가공 ID를 덮어쓸 수 없습니다. 새 ID를 지정하세요.')
      if (prior >= 0) modifiers[prior] = operation
      else {
        const shell =
          object.type === 'surface' && operation.type === 'surfaceForm'
            ? modifiers.findIndex(({ type }) => type === 'solidify')
            : -1
        modifiers.splice(shell < 0 ? modifiers.length : shell, 0, operation)
      }
      spec = revise(spec, { objects: [{ id: objectId, modifiers }] })
      applied.push({ objectId, id: operation.id, type: operation.type })
    } catch (error) {
      warnings.push(
        (rawEdit && typeof rawEdit === 'object' && 'objectId' in rawEdit
          ? String(rawEdit.objectId)
          : '국소 가공') +
          ' · ' +
          (error instanceof Error ? error.message : String(error)),
      )
    }
  }
  if (applied.length !== edits.length) throw Error(warnings.at(-1) ?? '가공 계획을 확인하세요.')
  if (
    kind === 'mixedMesh' &&
    new Set(applied.map((item) => item.type)).size !== meshEdit.anyOf.length
  )
    throw Error('모서리와 표면 가공이 모두 필요합니다.')
  return { spec, applied }
}

export { selectDraft, meshEditSchema, meshEditGuide, applyMeshPlan }
