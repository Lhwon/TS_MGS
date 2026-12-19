/**
 * 파일명: turnContext.ts
 * 설명: 요청 시점의 모델과 대화 및 첨부 자료 보존과 실행 중 문서 문맥 갱신
 * 작성자: 이희원
 * 작성일자: 2026-12-18
 */
import { useEditor } from '@/features/map-editor/model/editor.ts'
import type { DrawingAttachment } from '@/features/drawing-import/model/types.ts'
import { prepareDrawing } from '@/features/drawing-import/model/drawing.ts'
import type { Conversation } from '@/features/ai-assistant/model/useConversation.ts'
import type { useAssistantConnection } from './useAssistantConnection.ts'
import type { useAssistantDrawing } from './useAssistantDrawing.ts'
import { agentContext } from './tools.ts'

export type AssetReference = { id: string; image: DrawingAttachment }

/** 현재 프로젝트에서 생성한 결과만 새 요청의 수정 후보로 제공 */
export const captureTurn = (
  conversation: Conversation,
  connection: ReturnType<typeof useAssistantConnection>,
  drawing: ReturnType<typeof useAssistantDrawing>,
  contextStart: number,
  question: string,
  reference?: AssetReference,
  regenerate?: string,
) => {
  const editor = useEditor()
  const { messages, addMessage } = conversation
  const { attachment, consumeAttachments, cadAttachment } = drawing
  const modelName = connection.selectedModel.value
  const think = connection.requestedThink.value
  const context = messages.value
    .slice(contextStart)
    .filter(
      (item) =>
        !item.glb ||
        (item.glbProject === editor.projectToken && item.glbRevision === editor.mapRevision),
    )
    .slice(-6)
    .filter((item) => item.content)
    .map((item) => `${item.role}: ${item.content}`)
    .join('\n')
    .slice(-3500)

  const project = editor.projectToken
  const revision = editor.mapRevision
  const last = messages.value.at(-1)
  const followsGlb =
    messages.value.length > contextStart &&
    !!last?.glb &&
    last.glbProject === project &&
    last.glbRevision === revision

  const userId = addMessage('user', question)
  /** 동일 요청에서 질문 카드 제출 이후 추가된 실제 사용자 입력만 조회 */
  const responses = () => {
    const start = messages.value.findIndex((message) => message.id === userId)
    return start < 0
      ? []
      : messages.value.slice(start + 1).filter((message) => message.role === 'user')
  }
  const sentImages = regenerate ? [] : consumeAttachments(userId)
  const drafts = messages.value
    .slice(contextStart)
    .filter((m) => m.glbProject === project && m.glbRevision === revision)
    .flatMap(({ glb }) => (glb ? [glb] : []))
    .slice(-8)
  // 초안 목록 상한에 도달해도 새로 생성한 결과를 식별하기 위한 마지막 참조 보존
  const originalDraft = drafts.at(-1)?.id
  const source = sentImages.length === 1 ? sentImages[0] : undefined
  const priorAttachment = attachment.value
  const previousImage =
    followsGlb && !sentImages.length && !cadAttachment.value && reference?.id === last?.glb?.id
      ? reference?.image
      : undefined

  const cad = cadAttachment.value
  const canGenerate = connection.glbAvailable.value
  return {
    modelName,
    think,
    project,
    revision,
    responses,
    /** 도면 및 모델링 도구 재실행 시 새로 확인된 값과 원래 지시 결합 */
    get instruction() {
      return [question, ...responses().map((message) => message.content)].join('\n')
    },
    sentImages,
    regenerate,
    drafts,
    context,
    previousImage,
    priorAttachment,
    reference,
    canGenerate,
    cad,
    /** 지연 처리 중 원본 자료가 교체되어도 해당 실행에만 연결 */
    prepare: async (signal: AbortSignal) => {
      const incoming = source ? (source.drawing ?? (await prepareDrawing(source.file))) : undefined
      signal.throwIfAborted()
      return incoming
    },

    /** 도구가 반영한 최신 문서 상태와 참조 가능한 에셋 목록 반환 */
    state: (
      changes: ReadonlySet<string>,
      incoming?: DrawingAttachment,
      incomingApplied = false,
    ) => {
      const current = agentContext(
        attachment.value === priorAttachment && incoming ? incoming : attachment.value,
        cad,
      )

      return {
        task: {
          changes: [...changes],
          wallTrace: true,
          canGenerateAsset: canGenerate,
          referenceImage: !incomingApplied ? previousImage?.name : undefined,
          workspace: current.capabilities.commands.some((command) =>
            command.id.startsWith('scene.'),
          )
            ? 'scene'
            : 'map',
          images: sentImages.map((image) => image.name.slice(0, 255)),
          drafts: drafts.map(({ id, name }) => ({ id, name })),
          currentDraft:
            drafts.at(-1)?.id !== originalDraft
              ? drafts.at(-1)?.id
              : followsGlb
                ? last?.glb?.id
                : undefined,
        },
        ...current,
      }
    },
  }
}
export type TurnContext = ReturnType<typeof captureTurn>
