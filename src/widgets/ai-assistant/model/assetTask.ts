/**
 * 파일명: assetTask.ts
 * 설명: 에셋 생성과 재생성의 참조 선택 및 검증된 결과 연결
 * 작성자: 이희원
 * 작성일자: 2026-12-18
 */
import { commandRejected } from '@/shared/lib/input/commands.ts'
import { useEditor } from '@/features/map-editor/model/editor.ts'
import type { DrawingAttachment } from '@/features/drawing-import/model/types.ts'
import type { Conversation, ChatMessage } from '@/features/ai-assistant/model/useConversation.ts'
import { confirmAction, notify } from '@/shared/lib/feedback.ts'
import { useFacilityEditor } from '@/features/facility-editor/model/studio.ts'
import { glbNameIssue, prepareGlbAsset } from '@/features/facility-editor/api/stageGlbModel.ts'
import { mapGeometryKey, validateGlbBytes } from '@bem/map3d'
import { glbError, requestGlbTurn } from '@/features/ai-assistant/api/glbApi.ts'
import type { GlbStep } from '@/features/ai-assistant/model/glbTypes.ts'
import type { useAssistantLog } from './useAssistantLog.ts'

import type { TurnContext, AssetReference } from './turnContext.ts'

// 실제 모델 생성 작업 이벤트별 표시 문구
const glbSteps: Record<GlbStep, string> = {
  routing: '요청 분석 중',
  preprocessing: '이미지 전처리 중',
  planning: '모델링 설계 중',
  checking: '설계 데이터 검증 중',
  queued: '생성 작업 대기 중',
  generating: 'Blender 모델 생성 중',
  exporting: 'GLB 추출 중',
  validating: '모델 검증 중',
  previewing: '미리보기 생성 중',
  reviewing: '미리보기 형상 검토 중',
}

/** 에셋 요청과 추가 답변을 결합하고 프로젝트 변경 전의 결과 연결 차단 */
export const generateAsset = async (
  turn: TurnContext,
  options: {
    request: AbortController
    diagnostics: ReturnType<typeof useAssistantLog>
    incoming?: DrawingAttachment
    attachment?: DrawingAttachment
    progress: (value: string) => void
    reply: () => ChatMessage
    remember: (value?: AssetReference) => void
  },
  args?: Record<string, unknown>,
) => {
  const {
    context,
    modelName,
    think,
    project,
    revision,
    regenerate,
    drafts,
    sentImages,
    reference,
  } = turn
  const { request, diagnostics, incoming, progress } = options
  const editor = useEditor()
  const action = args?.action
  if (!turn.canGenerate || (!regenerate && action !== 'create' && action !== 'revise'))
    throw Error('독립 모델 작업 종류와 사용 가능 상태를 확인하세요.')

  const previous =
    regenerate ??
    (action === 'revise'
      ? typeof args?.draftId === 'string' && drafts.some((item) => item.id === args.draftId)
        ? args.draftId
        : args?.draftId === undefined && drafts.length === 1
          ? drafts[0].id
          : undefined
      : undefined)
  if (action === 'revise' && !previous) throw Error('수정할 모델의 draftId를 확인하세요.')
  const updatedImages = turn
    .responses()
    .slice()
    .reverse()
    .find((m) => m.images?.length)?.images
  const model = await requestGlbTurn(
    {
      prompt: turn.instruction,
      think,
      model: modelName || undefined,
      context,
      previous,
      drafts: drafts.map(({ id }) => id),
      images: updatedImages
        ? updatedImages.map(({ name, data }) => ({ name: name.slice(0, 255), data }))
        : sentImages.length
          ? sentImages.map(({ name, visionImage }) => ({
              name: name.slice(0, 255),
              data: visionImage,
            }))
          : undefined,
      regenerate: !!regenerate,
      plan:
        !regenerate && (action === 'create' || action === 'revise')
          ? { ...args, action }
          : undefined,
    },
    request.signal,
    (step) => progress(glbSteps[step]),
  )
  request.signal.throwIfAborted()
  if (!model || editor.projectToken !== project || editor.mapRevision !== revision)
    throw commandRejected('생성한 모델을 현재 작업에 연결할 수 없습니다.')
  const image = updatedImages
    ? options.attachment
    : (incoming ?? (model.previous === reference?.id ? reference?.image : undefined))
  options.remember(image ? { id: model.id, image } : undefined)
  diagnostics.write('GLB', '모델 검증 결과', {
    bytes: model.bytes,
    objects: model.objects,
    dimensions: model.dimensions,
    warnings: model.warnings,
  })
  const reply = options.reply()
  // 같은 요청 안에서도 방금 생성한 초안을 후속 수정에 사용
  drafts.push(model)
  // IPC에서 허용하는 최근 결과 범위를 대화 문맥과 동일하게 유지
  if (drafts.length > 8) drafts.shift()
  reply.glb = model
  reply.glbProject = project
  reply.glbRevision = revision
  const message =
    model.previous && !regenerate
      ? '수정한 GLB를 별도 버전으로 생성했습니다.'
      : 'GLB 모델을 생성했습니다.'
  return {
    id: model.id,
    name: model.name,
    dimensions: model.dimensions,
    bytes: model.bytes,
    warnings: model.warnings,
    message:
      message + (model.warnings.length ? ' 확인이 필요한 항목은 결과 카드에 표시했습니다.' : ''),
  }
}

/**
 * 대화에 속한 모델만 실제 파일과 치수 확인 후 카탈로그에 반영
 * @param turn 원본 문서와 생성 이력
 * @param args 등록 요청
 * @param signal 요청 취소 신호
 * @param internal 편집 구간 시작과 종료
 * @returns 배치용 자산 식별자 또는 사용자 취소
 */
export const registerAsset = async (
  turn: TurnContext,
  args: Record<string, unknown>,
  signal: AbortSignal,
  internal: (active: boolean) => void,
) => {
  const editor = useEditor()
  const studio = useFacilityEditor()
  const target = studio.document
  const draft = turn.drafts.find((item) => item.id === args.draftId)
  if (!draft) throw Error('현재 지도에서 생성한 모델 ID를 확인하세요.')
  const name = typeof args.name === 'string' ? args.name.trim() : draft.name
  /** 대기 중 취소 및 대상 변경 검증 */
  const check = () => {
    signal.throwIfAborted()
    editor.requireEditable()
    if (
      editor.projectToken !== turn.project ||
      editor.mapRevision !== turn.revision ||
      editor.document.units !== 'mm' ||
      target !== studio.document ||
      studio.busy
    )
      throw commandRejected('등록 대상 지도와 설비 상태를 확인하세요.')
    const issue = glbNameIssue(name, target.assets)
    if (issue) throw Error(issue)
  }
  check()
  if (
    draft.warnings.length &&
    !(await confirmAction({
      title: '모델 등록 확인',
      message: name,
      detail: draft.warnings.join('\n'),
      action: '등록',
    }))
  )
    return { status: 'cancelled' }
  check()
  const data = await window.desktop?.glbRead?.(draft.id)
  if (!data || data.bytes.byteLength !== draft.bytes) throw Error('모델 크기가 일치하지 않습니다.')
  validateGlbBytes(data.bytes)
  const { GlbModelCache, glbModelSize } = await import('@bem/map3d/glb')
  const cache = new GlbModelCache()
  try {
    const size = glbModelSize(await cache.load(data.bytes), 'm')
    check()
    const file = new File([data.bytes], draft.fileName, { type: 'model/gltf-binary' })
    const asset = await prepareGlbAsset(file, data.bytes, name, size, 'equipment')
    check()
    // 실제 문서 반영 시점만 내부 편집으로 보호
    internal(true)
    try {
      studio.setAsset(asset, {
        name: editor.sourceName,
        geometryKey: mapGeometryKey(editor.document.nodes),
      })
    } finally {
      internal(false)
    }
    if (!studio.document.assets.some((item) => item.id === asset.id))
      throw Error('모델이 반영되지 않았습니다.')
    return { assetId: asset.id, name, size }
  } finally {
    cache.dispose()
  }
}

/** 생성된 파일과 현재 문서의 일치 여부를 확인한 뒤 저장 또는 등록 처리 */
export const useAssetActions = (
  chat: Conversation,
  busy: () => boolean,
  importGlb: (file: File, place: boolean) => void,
) => {
  // 재생성과 지도 적용에 동일한 문서 식별 규칙 사용
  const editor = useEditor()
  const { messages, error } = chat
  /** 현재 프로젝트에서 생성한 결과인지 확인 */
  const currentAsset = (message: ChatMessage) =>
    message.glbProject === editor.projectToken && message.glbRevision === editor.mapRevision

  /** 현재 프로젝트에서 생성한 모델만 기존 등록 화면으로 전달 */
  const canApplyGlb = (message: ChatMessage) =>
    !editor.readOnly && editor.document.units !== 'px' && currentAsset(message)

  /** 저장 및 등록 작업의 오류를 사용자에게 표시 */
  const useGlbResult = async (message: ChatMessage, action: 'save' | 'register' | 'place') => {
    if (!message.glb || !window.desktop) return
    error.value = ''
    try {
      if (action === 'save') {
        if (await window.desktop.glbSave?.(message.glb.id)) notify('GLB 파일을 저장했습니다.')
        return
      }
      if (!canApplyGlb(message) || busy()) return
      const valid = editor.captureMapContext()
      const data = await window.desktop.glbRead?.(message.glb.id)
      if (!valid() || !messages.value.includes(message)) return
      if (!data || data.bytes.byteLength < 20 || data.bytes.byteLength !== message.glb.bytes)
        throw new Error('모델 파일의 크기가 일치하지 않습니다.')
      validateGlbBytes(data.bytes)
      if (canApplyGlb(message) && !busy())
        importGlb(
          new File([data.bytes], message.glb.fileName, { type: 'model/gltf-binary' }),
          action === 'place',
        )
    } catch (cause) {
      error.value = glbError(cause)
    }
  }

  return { canApplyGlb, useGlbResult, currentAsset }
}
