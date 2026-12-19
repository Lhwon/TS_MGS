/**
 * 파일명: useAssistantTurn.ts
 * 설명: 대화 요청 단위의 실행 및 취소와 현재 문서 검증
 * 작성자: 이희원
 * 작성일자: 2026-12-12
 */

import { userMessage } from '@/shared/lib/feedback.ts'
import { watch, onScopeDispose } from 'vue'
import { useEditor } from '@/features/map-editor/model/editor.ts'
import { useFacilityEditor } from '@/features/facility-editor/model/studio.ts'
import { runAgent } from '@/features/ai-assistant/model/agent.ts'
import type { Conversation, ChatMessage } from '@/features/ai-assistant/model/useConversation.ts'
import type { useAssistantConnection } from './useAssistantConnection.ts'
import type { useAssistantDrawing } from './useAssistantDrawing.ts'
import { useAssistantLog } from './useAssistantLog.ts'
import { useAssistantQuestions } from './useAssistantQuestions.ts'
import type { AgentQuestion } from '@/features/ai-assistant/model/questions.ts'

import { captureTurn, type AssetReference } from './turnContext.ts'
import { generateAsset } from './assetTask.ts'
import { createToolSession } from './toolSession.ts'
/** 요청 교체와 도면 실행 및 생성 모델 연결
 * @param conversation 대화에 연결된 메시지와 작업 상태
 * @param connection 서버와 사용자 모델 선택
 * @param drawing 첨부 도면 및 편집 상태
 * @param events 업무 완료와 위치 이동 처리
 * @returns 요청과 확인 및 취소 명령
 */
export const useAssistantTurn = (
  conversation: Conversation,
  connection: ReturnType<typeof useAssistantConnection>,
  drawing: ReturnType<typeof useAssistantDrawing>,
  events: { generated: () => void; focus: (point: { x: number; y: number }) => void },
) => {
  const editor = useEditor()
  const facility = useFacilityEditor()

  const { messages, phase, prompt, sending, history, updateMessage, error, beginReply, toolLabel } =
    conversation

  // 현재 선택 모델과 연결 상태, GLB 생성 가능 여부를 참조

  const { selectedModel, connected } = connection
  const { waitForAnswer, answerQuestion } = useAssistantQuestions(conversation, drawing)
  const diagnostics = useAssistantLog(phase, () => [editor.message, facility.message])

  let activeReplyId: string | undefined
  let controller: AbortController | undefined
  let sequence = 0
  let contextStart = 0
  let applied = 0

  // 도면 첨부와 분리하여 직전 모델에 사용한 단일 원본만 보관

  let reference: AssetReference | undefined

  /**
   * 현재 진행 중인 대화의 응답 메시지와 작업 기록을 취소 상태로 변경
   * AbortController를 통해 추론 및 질문 대기를 중단하고 컨트롤러 참조와 실행 상태 초기화
   *
   * @param reason 취소된 응답 메시지에 표시할 중단 사유
   */
  const cancel = (reason = '응답 생성을 중단했습니다.') => {
    // 응답이 실제로 진행 중이고 갱신 대상 메시지가 있을 때만 취소 메시지 반영
    if (sending.value && activeReplyId) {
      const notice = applied ? ' 이미 반영된 작업 ' + applied + '건은 유지됩니다.' : ''

      updateMessage(activeReplyId, reason + notice, 'cancelled')
      // 아직 실행 중이거나 사용자 답변을 기다리는 작업만 취소 상태로 변경

      for (const task of messages.value.find((message) => message.id === activeReplyId)?.tasks ??
        []) {
        if (task.state === 'running' || task.state === 'waiting') {
          task.state = 'cancelled'
        }
      }
    }

    // 현재 응답 식별자를 해제하여 이후 진행 상태 갱신 차단
    activeReplyId = undefined

    // 중단 신호를 전달하여 연결된 추론과 확인 질문의 비동기 대기 종료
    if (controller)
      diagnostics.finish(controller.signal, '취소', reason + ' · 반영 ' + applied + '건')

    controller?.abort()
    drawing.internal(false)

    // 요청 참조와 대화 실행 단계를 해제하여 새 요청 입력 가능 상태 복원
    controller = undefined
    phase.value = 'idle'
  }

  /** 채팅 표시와 진단 기록을 현재 요청에만 연결 */
  const createFeedback = (request: AbortController, generation: number) => {
    /** 확인 질문 후 새 메시지에 작업 내역 연결 */
    const createLoadingReply = () => {
      const message = beginReply()
      activeReplyId = message.id
      return message
    }
    // 현재 에이전트 응답과 가장 최근 실행 작업을 추적하는 참조
    let reply = createLoadingReply()
    // 실행을 시작한 도구의 상태 및 결과 요약을 갱신하기 위한 작업 참조
    let activeTask: NonNullable<ChatMessage['tasks']>[number] | undefined

    /**
     * 현재 요청 컨트롤러와 시작 시 생성한 컨트롤러의 일치 여부 및 중단 신호 검증
     *
     * @returns 동일한 요청이 아직 취소되지 않았을 때 참
     */
    const isCurrentRequest = () =>
      controller === request && !request.signal.aborted && generation === sequence

    /**
     * 유효한 현재 추론 요청에 한하여 응답 메시지의 진행 문구 변경
     * 새 요청을 시작하거나 취소한 뒤 도착한 이전 요청의 진행 알림 반영 방지
     *
     * @param message 현재 추론 또는 도구 실행의 진행 안내 문구
     */
    const progress = (message: string) => {
      // 현재 요청이 유효한 경우에만 AI 응답을 로딩 상태의 진행 문구로 갱신
      if (isCurrentRequest()) {
        diagnostics.write('진행', message)
        updateMessage(reply.id, message, 'loading')
      }
    }

    /** 질문 카드의 응답 완료 후 기록할 답변 변경 */
    const ask = (confirmation: AgentQuestion, signal: AbortSignal) =>
      waitForAnswer(confirmation, signal, reply.id, () => {
        if (isCurrentRequest()) reply = createLoadingReply()
      })
    /** 도구 관찰을 표시하고 작업 이력에 실제 종료 상태 기록 */
    const step: Parameters<typeof runAgent>[0]['step'] = (name, state, summary) => {
      // 현재 실행이 아닌 요청에서 수신한 작업 상태 변경 무시
      if (!isCurrentRequest()) return
      if (state !== 'running')
        diagnostics.write(
          state === 'error' ? '오류' : '도구',
          name + ' · ' + state + (summary ? ' · ' + summary : ''),
        )
      // 도구 실행 시작 시 작업 기록을 추가하고 현재 작업 참조 갱신
      if (state === 'running') {
        reply.tasks ??= []
        reply.tasks.push({ name: toolLabel(name), state, summary: '' })
        activeTask = reply.tasks.at(-1)
        // 사용자가 이해할 수 있는 제목으로 실행 중인 작업 안내 표시
        progress(`${toolLabel(name)} 중…`)
        // 후속 상태 알림에 따라 최근 작업의 실행 상태와 결과 요약 변경
      } else if (activeTask) {
        activeTask.state = state
        activeTask.summary = state === 'error' && summary ? userMessage(summary) : (summary ?? '')
        if (name === 'inspect_drawing' && state === 'done')
          progress('도면 분석 결과를 바탕으로 다음 작업을 판단하고 있습니다.')
      }
    }
    return {
      ask,
      step,
      progress,
      isCurrentRequest,
      /** 확인 질문 이후의 활성 메시지 반환 */
      reply: () => reply,
      /** 취소 이후 이력 덮어쓰기 방지 */
      remember: (next: typeof history.value) => {
        if (isCurrentRequest()) history.value = next
      },
      /** 최종 결과의 실패 상태 기록 */
      failed: () => {
        if (isCurrentRequest()) reply.state = 'error'
      },
      /** 스트리밍 본문은 진단에 중복 기록하지 않고 표시 */
      stream: (message: string) => {
        if (isCurrentRequest()) updateMessage(reply.id, message, 'loading')
      },
    }
  }

  /** 요청 교체와 실행 및 결과 연결의 생명주기 관리 */
  const runConversationTurn = async (question: string, regenerate?: string) => {
    if (
      connection.modelError.value &&
      selectedModel.value &&
      !connection.models.value.some((item) => item.name === selectedModel.value)
    ) {
      diagnostics.write('오류', connection.modelError.value)
      error.value = connection.modelError.value
      return
    }

    if (controller) cancel('새 메시지를 반영하기 위해 이전 작업을 중단했습니다.')

    // 현재 대화에 속한 요청인지 확인하기 위해 시작 시 대화 번호 보관
    const generation = ++sequence

    applied = 0

    // 추론과 하위 도구 및 확인 질문에 공유할 새 중단 컨트롤러 생성
    const request = new AbortController()

    // 현재 요청 컨트롤러를 등록하고 대화 실행 상태와 오류 및 입력값 초기화
    controller = request
    phase.value = 'running'
    error.value = ''
    prompt.value = ''

    const turn = captureTurn(
      conversation,
      connection,
      drawing,
      contextStart,
      question,
      reference,
      regenerate,
    )
    const { modelName, think, sentImages, cad } = turn
    diagnostics.begin(
      request.signal,
      [
        modelName || '기본 모델',
        think ?? '기본 추론',
        question.length + '자',
        '이미지 ' + sentImages.length + '개',
        cad ? 'CAD 첨부' : '',
        regenerate ? 'GLB 재생성' : '',
      ]
        .filter(Boolean)
        .join(' · '),
    )

    const feedback = createFeedback(request, generation)
    const { ask, progress, step, isCurrentRequest } = feedback
    try {
      const incoming = await turn.prepare(request.signal)
      // 재생성 버튼의 요청은 첫 실행에서만 소비하고 후속 작업에는 모델이 선택한 명세 사용
      let replay = turn.regenerate
      /** 신규 제작과 사용자가 명시한 재생성의 실행 조건 공유 */
      const asset = (args?: Record<string, unknown>) => {
        const source = replay
        replay = undefined
        return generateAsset(
          { ...turn, regenerate: source },
          {
            request,
            diagnostics,
            incoming,
            attachment: drawing.attachment.value,
            progress,
            reply: feedback.reply,
            remember: (value) => {
              if (isCurrentRequest()) reference = value
            },
          },
          args,
        )
      }
      // 결과 카드에서 지정한 대상은 별도 의도 추론 없이 재생성
      const session = createToolSession(turn, drawing, request, {
        incoming,
        ask,
        progress,
        diagnostics,
        events,
        asset,
        applied: () => {
          applied++
        },
      })
      const answer = await runAgent({
        question,
        model: modelName || undefined,
        think,
        signal: request.signal,
        history: history.value,
        ask,
        step,
        failed: feedback.failed,
        progress: feedback.stream,
        remember: feedback.remember,
        context: session.context,
        initial: regenerate
          ? {
              function: {
                name: 'generate_asset',
                arguments: { action: 'revise', draftId: regenerate },
              },
            }
          : undefined,
        execute: session.execute,
      })
      if (!isCurrentRequest()) return
      session.finish()
      const reply = feedback.reply()
      // 정상적인 응답을 수신한 경우 서비스 연결 성공 상태 반영
      connected.value = true
      // 현재 AI 응답의 본문을 최종 추론 결과로 교체
      updateMessage(
        reply.id,
        reply.state === 'error' ? userMessage(answer) : answer,
        reply.state === 'error' ? 'error' : undefined,
      )
    } catch (cause) {
      const reply = feedback.reply()
      if (isCurrentRequest())
        diagnostics.write('오류', cause instanceof Error ? cause.message : String(cause))
      // 현재 요청에 해당하는 오류만 대화 내역에 표시하고 이전 요청의 오류는 무시
      if (isCurrentRequest())
        updateMessage(
          reply.id,
          userMessage(
            cause,
            '요청을 완료할 수 없습니다. 서버 연결 상태와 요청 내용을 확인해 주세요.',
          ),
          'error',
        )
    } finally {
      // 현재 컨트롤러가 종료되는 요청과 동일할 때만 실행 상태와 응답 참조 초기화
      if (controller === request) {
        const reply = feedback.reply()
        diagnostics.finish(
          request.signal,
          reply.state === 'error' ? '오류' : '응답 종료',
          '문서 반영 ' + applied + '건 · 응답 ' + reply.content.length + '자',
        )
        controller = undefined
        activeReplyId = undefined
        phase.value = 'idle'
      }
    }
  }

  /** 편집 문맥 교체 시 대기 중인 요청과 이전 원본의 적용 권한 해제 */
  const invalidate = () => {
    drawing.invalidate()
    if (!drawing.isInternal())
      cancel(
        '맵이 변경되어 진행 중인 작업을 중단했습니다. 현재 상태에서 이어서 요청할 수 있습니다.',
      )
  }
  /** 새 대화로 넘어간 뒤 이전 요청의 후속 이력 저장 차단 */
  const reset = () => {
    sequence++
    cancel()
    drawing.clear()
    reference = undefined
    contextStart = 0
    diagnostics.clear()
    conversation.clear()
  }
  watch(() => [editor.document, facility.document, editor.readOnly], invalidate, { flush: 'sync' })
  watch(
    [() => editor.projectToken, () => editor.mapRevision],
    ([project], [previous]) => {
      // 도면 생성과 실행 이력 이동이 직접 갱신한 지도 번호는 동일 작업의 결과로 처리
      if (project === previous && drawing.isInternal()) return
      reference = undefined
      contextStart = messages.value.length
      cancel('프로젝트가 변경되어 작업을 중단했습니다.')
      drawing.clear()
      history.value = []
      sequence++
    },
    { flush: 'sync' },
  )
  watch(
    [selectedModel, connection.serverRevision],
    ([, server], [, previous]) => {
      cancel('서버 또는 모델 변경으로 진행 중인 요청을 중단했습니다.')
      sequence++
      if (server !== previous) {
        reference = undefined
        contextStart = messages.value.length
        history.value = []
      }
    },
    {
      flush: 'sync',
    },
  )
  onScopeDispose(() => {
    sequence++
    cancel()
  })
  return { runConversationTurn, answerQuestion, cancel, reset, diagnostics }
}
