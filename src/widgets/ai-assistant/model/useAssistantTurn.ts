/**
 * 파일명: useAssistantTurn.ts
 * 설명: 대화 요청 단위의 실행 및 취소와 현재 문서 검증
 * 작성자: 이희원
 * 작성일자: 2026-12-12
 */

import { userMessage } from '@/shared/lib/feedback.ts'
import { nextTick, watch, onScopeDispose } from 'vue'
import { useEditor } from '@/features/map-editor/model/editor.ts'
import { useFacilityEditor } from '@/features/facility-editor/model/studio.ts'
import { reviewPlacement } from '@/entities/facility/placementReview.ts'

import type { DrawingAttachment } from '@/features/drawing-import/model/types.ts'
import { prepareDrawing } from '@/features/drawing-import/model/drawing.ts'
import { runAgent, compactAgentHistory } from '@/features/ai-assistant/model/agent.ts'
import type { Conversation, ChatMessage } from '@/features/ai-assistant/model/useConversation.ts'
import { requestGlbTurn } from '@/features/ai-assistant/api/glbApi.ts'
import type { GlbStep } from '@/features/ai-assistant/model/glbTypes.ts'
import type { useAssistantConnection } from './useAssistantConnection.ts'
import type { useAssistantDrawing } from './useAssistantDrawing.ts'
import { useAssistantLog } from './useAssistantLog.ts'
import { useAssistantQuestions } from './useAssistantQuestions.ts'
import { createWallDraft } from './drawingWalls.ts'
import type { AgentQuestion } from '@/features/ai-assistant/model/questions.ts'
import { searchMgsTraining } from '@/features/ai-assistant/model/mgsTraining.ts'
import { reviewMap } from '@/entities/map/model/mapProfile.ts'
import { agentContext, executeAgentTool, trainingCommands } from './tools.ts'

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

  const {
    messages,
    phase,
    prompt,
    sending,
    history,
    addMessage,
    updateMessage,
    error,
    beginReply,
    toolLabel,
  } = conversation

  // 현재 선택 모델과 연결 상태, GLB 생성 가능 여부를 참조
  const { selectedModel, connected, glbAvailable } = connection

  const {
    applyDrawingAttachment,
    consumeAttachments,
    cadAttachment,
    attachment,
    drawingSettings,
    findings,
  } = drawing

  const { waitForAnswer, answerQuestion } = useAssistantQuestions(conversation, drawing)
  const diagnostics = useAssistantLog(phase, () => [editor.message, facility.message])

  let activeReplyId: string | undefined
  let controller: AbortController | undefined
  let sequence = 0
  let contextStart = 0
  let applied = 0

  // 도면 첨부와 분리하여 직전 모델에 사용한 단일 원본만 보관
  let reference: { id: string; image: DrawingAttachment } | undefined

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

      for (const task of messages.value.find((message) => message.id === activeReplyId)?.tasks ?? []) {
        if (task.state === 'running' || task.state === 'waiting') {
          task.state = 'cancelled'
        }
      }
    }

    // 현재 응답 식별자를 해제하여 이후 진행 상태 갱신 차단
    activeReplyId = undefined

    // 중단 신호를 전달하여 연결된 추론과 확인 질문의 비동기 대기 종료
    if (controller) diagnostics.finish(controller.signal, '취소', reason + ' · 반영 ' + applied + '건')
    
    controller?.abort()
    drawing.internal(false)
    
    // 요청 참조와 대화 실행 단계를 해제하여 새 요청 입력 가능 상태 복원
    controller = undefined
    phase.value = 'idle'
  }

  /**
   * 사용자 요청과 첨부 도면을 대화에 기록하고 에이전트의 추론 및 도구 실행 흐름 제어
   * 새 요청 이전의 추론은 취소하며 진행 상태와 사용자 확인 질문 및 작업 이력을 현재 응답에 연결
   * 요청과 대화 번호를 검증하여 오래된 응답이 새 대화에 반영되지 않도록 보호
   *
   * @param question 입력란의 앞뒤 공백을 제거한 사용자 요청
   * @returns 에이전트 실행과 응답 또는 오류 반영 및 실행 상태 정리가 완료되는 비동기 작업
   */
  const runConversationTurn = async (question: string, regenerate?: string) => {
    // 새 지시가 들어오면 기존 추론의 컨트롤러를 취소하여 요청 간 상태 충돌 방지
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

    const modelName = selectedModel.value
    const think = connection.requestedThink.value

    // 추론과 하위 도구 및 확인 질문에 공유할 새 중단 컨트롤러 생성
    const request = new AbortController()

    // 현재 요청 컨트롤러를 등록하고 대화 실행 상태와 오류 및 입력값 초기화
    controller = request
    phase.value = 'running'
    error.value = ''
    prompt.value = ''

    // 사용자 요청을 대화 기록에 추가하고 도면 연결에 사용할 메시지 식별자 보관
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
    const sentImages = regenerate ? [] : consumeAttachments(userId)
    
    diagnostics.begin(
      request.signal,
      [
        modelName || '기본 모델',
        think ?? '기본 추론',
        question.length + '자',
        '이미지 ' + sentImages.length + '개',
        cadAttachment.value ? 'CAD 첨부' : '',
        regenerate ? 'GLB 재생성' : '',
      ]
        .filter(Boolean)
        .join(' · '),
    )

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

    try {
      const drafts = messages.value
        .slice(contextStart)
        .filter((m) => m.glbProject === project && m.glbRevision === revision)
        .flatMap(({ glb }) => (glb ? [glb] : []))
        .slice(-8)
      const source = sentImages.length === 1 ? sentImages[0] : undefined
      // 사진을 도면 상태에 바로 반영하지 않고 이번 요청의 분석 문맥으로만 전달
      if (source) diagnostics.write('첨부', '이미지 준비')
      const incoming = source ? (source.drawing ?? (await prepareDrawing(source.file))) : undefined
      if (!isCurrentRequest()) return
      const priorAttachment = attachment.value
      const previousImage =
        followsGlb && !sentImages.length && !cadAttachment.value && reference?.id === last?.glb?.id
          ? reference?.image
          : undefined
      let target: 'map' | 'scene' | 'answer' | undefined
      const changes = new Set<'map' | 'scene'>()
      let assetRequested = false
      let incomingApplied = false
      /** 도면으로 사용한 이미지와 질문 답변으로 교체된 이미지의 우선순위 유지 */
      const bindDrawing = () => {
        if (
          !incomingApplied &&
          incoming &&
          attachment.value === priorAttachment &&
          isCurrentRequest()
        ) {
          applyDrawingAttachment(incoming)
          incomingApplied = true
        }
      }
      /** 독립 모델 명령과 사용자가 직접 선택한 재생성의 공통 실행 및 결과 연결 */
      const generateAsset = async (args?: Record<string, unknown>) => {
        const action = args?.action
        if (!glbAvailable.value || (!regenerate && action !== 'create' && action !== 'revise'))
          throw Error('독립 모델 작업 종류와 사용 가능 상태를 확인하세요.')
        assetRequested = true
        const previous = regenerate ?? (action === 'revise' ? drafts.at(-1)?.id : undefined)
        const inputs = messages.value
          .slice(messages.value.findIndex((m) => m.id === userId) + 1)
          .filter((m) => m.role === 'user')
        const answers = inputs.map((m) => m.content).join('\n')
        const updatedImages = inputs
          .slice()
          .reverse()
          .find((m) => m.images?.length)?.images
        const model = await requestGlbTurn(
          {
            prompt: answers ? [question, answers].join('\n') : question,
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
            plan: action === 'create' || action === 'revise' ? { ...args, action } : undefined,
          },
          request.signal,
          (step) => progress(glbSteps[step]),
        )
        request.signal.throwIfAborted()
        if (
          !model ||
          !isCurrentRequest() ||
          editor.projectToken !== project ||
          editor.mapRevision !== revision
        )
          throw Error('생성한 모델을 현재 작업에 연결할 수 없습니다.')
        const image = updatedImages
          ? attachment.value
          : (incoming ?? (model.previous === reference?.id ? reference?.image : undefined))
        reference = image ? { id: model.id, image } : undefined
        diagnostics.write('GLB', '모델 검증 결과', {
          bytes: model.bytes,
          objects: model.objects,
          dimensions: model.dimensions,
          warnings: model.warnings,
        })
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
          message:
            message +
            (model.warnings.length ? ' 확인이 필요한 항목은 결과 카드에 표시했습니다.' : ''),
        }
      }
      if (regenerate) {
        const model = await generateAsset()
        if (!isCurrentRequest()) return
        updateMessage(reply.id, model.message)
        history.value = compactAgentHistory([
          ...history.value,
          { role: 'user', content: question },
          { role: 'assistant', content: model.message + ' ' + model.name },
        ])
        return
      }
      // 동일 요청의 후속 조회에서도 최초 사용자 입력에 근거한 자료 유지
      const topic = question.slice(0, 500)
      const training = /[\p{L}\p{N}]/u.test(topic) ? searchMgsTraining(topic) : []
      diagnostics.write(
        '문맥',
        '관련 업무 자료 ' + training.length + '건 · 이전 모델 ' + drafts.length + '개',
      )
      /** 모델 판단에 필요한 현재 작업 범위와 이용 가능한 결과 식별자만 전달 */
      const currentContext = () => {
        const current = agentContext(
          attachment.value === priorAttachment && incoming ? incoming : attachment.value,
          cadAttachment.value,
        )
        // 입력 인수가 없어 기본 목록에서 빠진 표시 기능도 등록된 계약으로만 제안
        const related = trainingCommands(training)
        for (const command of related) {
          if (
            command.effect === 'view' &&
            !current.capabilities.commands.some((item) => item.id === command.id)
          )
            current.capabilities.commands.push(command)
        }
        return {
          training,
          task: {
            relatedActions: related.map(({ id, label, available, effect }) => ({
              id,
              label,
              available,
              effect,
            })),
            wallTrace: true,
            canGenerateAsset: glbAvailable.value,
            target,
            changed: target && target !== 'answer' ? changes.has(target) : false,
            referenceImage: !incomingApplied ? previousImage?.name : undefined,
            workspace: current.capabilities.commands.some((command) =>
              command.id.startsWith('scene.'),
            )
              ? 'scene'
              : 'map',
            images: sentImages.map((image) => image.name.slice(0, 255)),
            drafts: drafts.map(({ id, name }) => ({ id, name })),
            currentDraft: followsGlb ? last?.glb?.id : undefined,
          },
          ...current,
        }
      }
      /** 공통 질문을 현재 대화에 표시한 뒤 새 응답 메시지로 실행 재개 */
      const ask = (confirmation: AgentQuestion, signal: AbortSignal) =>
        waitForAnswer(confirmation, signal, reply.id, () => {
          // 사용자 질문 답변 완료 이후 후속 응답을 기록할 메시지 생성
          reply = createLoadingReply()
        })
      // 대화 이력과 현재 맵 문맥 및 도구 실행 콜백을 제공하여 에이전트 실행
      const answer = await runAgent({
        // 현재 사용자가 전송한 자연어 요청
        question,
        // 사용자가 선택한 추론 모델 전달 또는 서비스 기본 모델 사용
        model: modelName || undefined,
        think,
        // 기존 대화 문맥을 유지하기 위한 구조화된 이력 전달
        history: history.value,
        // 추론 및 내부 작업에 동일한 중단 신호 전달
        signal: request.signal,
        failed: () => {
          if (isCurrentRequest()) reply.state = 'error'
        },
        // 도구 실행 시점의 최신 맵과 첨부 도면 및 CAD 요약 문맥 조회
        context: currentContext,
        planned: (destination, reuse) => {
          diagnostics.write('계획', destination + (reuse ? ' · 참조 이미지 재사용' : ''))
          target = destination
          if (
            reuse &&
            previousImage &&
            attachment.value === priorAttachment &&
            isCurrentRequest()
          ) {
            applyDrawingAttachment(previousImage)
            incomingApplied = true
          }
        },
        changed: (destination) => changes.has(destination),
        // 에이전트의 확인 요청을 질문 카드와 비동기 사용자 응답 대기 흐름으로 연결
        ask,
        /**
         * 에이전트에서 요청한 도구를 현재 요청의 중단 신호와 실행 문맥을 사용하여 수행
         * 도면 준비 및 내부 편집 상태와 화면 이동 및 생성 이벤트를 연결하고 DOM 갱신 후 실행 결과 반환
         *
         * @param call 에이전트가 요청한 도구 실행 정보
         * @returns 도구 실행 결과
         */
        execute: async (call) => {
          // 이미 취소된 요청에서는 실제 도구 실행 시작 방지
          request.signal.throwIfAborted()
          if (call.function.name === 'generate_asset') return generateAsset(call.function.arguments)
          if (sentImages.length > 1 && call.function.name.includes('drawing'))
            throw Error('맵 도면은 한 장씩 선택해 주세요.')
          bindDrawing()
          // 공통 도구 실행 모듈에 현재 요청과 편집 기능 연결 정보 전달
          const mapBefore = editor.document
          const sceneBefore = facility.document
          const internal = (value: boolean) => {
            if (isCurrentRequest()) drawing.internal(value)
          }
          const source =
            call.function.name === 'trace_drawing_walls'
              ? await drawing.requireDrawing(request.signal)
              : undefined
          const result = source
            ? await createWallDraft(source, call.function.arguments, {
                ask,
                signal: request.signal,
                internal,
                current: () => isCurrentRequest() && attachment.value === source,
              })
            : await executeAgentTool(call, request, {
                inspectRoutes: target === 'map',
                drawingRequest: question,
                reuseTrace: drawing.canReuseTrace(),
                // 도구 실행 중 최신 맵과 이미지 및 CAD 첨부 문맥 조회
                context: () => agentContext(attachment.value, cadAttachment.value),
                // 원본 도면이 필요한 도구에서만 현재 도면 첨부를 조회하거나 복원
                drawing: () => drawing.requireDrawing(request.signal),
                model: modelName,
                think,
                // 에이전트에서 발생한 내부 맵 변경을 사용자 직접 편집과 구분하는 플래그 제어
                internal,
                // 맵 생성 완료와 화면 좌표 이동을 부모 컴포넌트 이벤트로 전달
                generated: events.generated,
                focus: events.focus,
                // 진행 안내 및 검증 결과와 도면 설정을 도구 실행 문맥에 제공
                progress,
                findings,
                settings: drawingSettings.value,
              })
          if (
            isCurrentRequest() &&
            (mapBefore !== editor.document || sceneBefore !== facility.document)
          ) {
            if (mapBefore !== editor.document) changes.add('map')
            if (sceneBefore !== facility.document) changes.add('scene')
            applied++
            diagnostics.write('반영', call.function.name, {
              map: mapBefore !== editor.document,
              scene: sceneBefore !== facility.document,
            })
          }
          if (call.function.name === 'generate_drawing_map' && isCurrentRequest())
            drawing.rememberTrace()
          // 도구 실행 결과에 따른 화면 갱신을 기다린 이후 에이전트에 결과 전달
          // 도구 호출 직후의 문서를 사용해 외부 편집과 분리된 관찰 결과 전달
          const review =
            isCurrentRequest() && mapBefore !== editor.document
              ? reviewMap(mapBefore, editor.document, editor.projectProfile)
              : undefined
          const placementReview =
            isCurrentRequest() && sceneBefore !== facility.document
              ? reviewPlacement(sceneBefore, facility.document, editor.document.ports)
              : undefined
          await nextTick()
          if (
            (review || placementReview) &&
            result &&
            typeof result === 'object' &&
            !Array.isArray(result)
          )
            return { review, placementReview, ...result }
          return result
        },
        // 스트리밍 본문은 채팅에서만 갱신하고 콘솔에 누적 복제 방지
        progress: (message) => {
          if (isCurrentRequest()) updateMessage(reply.id, message, 'loading')
        },

        /**
         * 에이전트 도구의 실행 시작 및 종료 상태를 현재 응답 작업 기록에 반영
         * 이전 요청의 지연된 작업 알림은 무시하고 실행 중인 도구의 사용자 표시 제목과 처리 결과 갱신
         *
         * @param name 도구 내부 식별자
         * @param state 도구 실행 상태
         * @param summary 도구 실행 결과 또는 오류의 요약
         */
        step: (name, state, summary) => {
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
            activeTask.summary =
              state === 'error' && summary ? userMessage(summary) : (summary ?? '')
            if (name === 'inspect_drawing' && state === 'done')
              progress('도면 분석 결과를 바탕으로 다음 작업을 판단하고 있습니다.')
          }
        },
        /**
         * 에이전트가 갱신한 대화 이력을 다음 추론에 사용할 상태에 반영
         * 기존 대화 번호와 요청 컨트롤러를 비교하여 새 대화 또는 다른 실행의 이력 덮어쓰기 방지
         *
         * @param conversationHistory 에이전트에서 전달한 최신 대화 이력
         */
        remember: (conversationHistory) => {
          // 동일 대화에서 현재 요청이거나 새 요청이 없는 경우에만 전달된 대화 이력 반영
          if (sequence === generation) history.value = conversationHistory
        },
      })
      // 추론 도중 취소되거나 새 요청으로 교체된 응답은 화면에 반영하지 않도록 확인
      if (!isCurrentRequest()) return
      if (!assetRequested) bindDrawing()
      // 정상적인 응답을 수신한 경우 서비스 연결 성공 상태 반영
      connected.value = true
      // 현재 AI 응답의 본문을 최종 추론 결과로 교체
      updateMessage(
        reply.id,
        reply.state === 'error' ? userMessage(answer) : answer,
        reply.state === 'error' ? 'error' : undefined,
      )
    } catch (cause) {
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
