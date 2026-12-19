/**
 * 파일명: toolSession.ts
 * 설명: 대화에서 허용한 도구 실행 및 지도와 설비의 실제 변경 증거 수집
 * 작성자: 이희원
 * 작성일자: 2026-12-18
 */

import { commandRejected } from '@/shared/lib/input/commands.ts'
import { registerAsset } from './assetTask.ts'
import { nextTick } from 'vue'
import type { AssistantToolCall } from '@/shared/desktop/assistant.d.ts'
import type { runAgent } from '@/features/ai-assistant/model/agent.ts'
import { policyFor } from '@/shared/lib/agent/toolContracts.ts'
import type { TurnContext } from './turnContext.ts'
import { useEditor } from '@/features/map-editor/model/editor.ts'
import { useFacilityEditor } from '@/features/facility-editor/model/studio.ts'
import { reviewPlacement } from '@/entities/facility/placementReview.ts'
import type { DrawingAttachment } from '@/features/drawing-import/model/types.ts'
import type { useAssistantDrawing } from './useAssistantDrawing.ts'
import type { useAssistantLog } from './useAssistantLog.ts'
import { createWallDraft } from './drawingWalls.ts'
import { reviewMap } from '@/entities/map/model/mapProfile.ts'
import { agentContext, executeAgentTool } from './tools.ts'

type AgentOptions = Parameters<typeof runAgent>[0]

/** 도구 실행 당시의 문서와 취소 범위에 관찰 결과 한정 */
export const createToolSession = (
  turn: TurnContext,
  drawing: ReturnType<typeof useAssistantDrawing>,
  request: AbortController,
  params: {
    incoming?: DrawingAttachment
    ask: AgentOptions['ask']
    progress: AgentOptions['progress']
    diagnostics: ReturnType<typeof useAssistantLog>
    events: { generated: () => void; focus: (point: { x: number; y: number }) => void }
    applied: () => void
    asset: (args: Record<string, unknown>) => Promise<unknown>
  },
) => {
  const { incoming, ask, progress, diagnostics, events } = params
  const { previousImage, priorAttachment, modelName, think, sentImages } = turn
  const { attachment, applyDrawingAttachment, findings, drawingSettings, cadAttachment } = drawing
  const editor = useEditor()
  const facility = useFacilityEditor()

  /** 작업 교체 이후의 상태 반영 차단 */
  const isCurrentRequest = () => !request.signal.aborted && editor.projectToken === turn.project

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

  /** 사용자 응답과 도면 전환을 고려하여 내부 변경 범위 동기화 */
  const internal = (value: boolean) => {
    if (isCurrentRequest()) drawing.internal(value)
  }
  /** 도메인 도구의 공통 실행 환경 구성 */
  const run = (call: AssistantToolCall) =>
    executeAgentTool(call, request, {
      session: {
        register_asset: (args) => registerAsset(turn, args, request.signal, internal),
        generate_asset: (args) => {
          assetRequested = true
          return params.asset(args)
        },
        trace_drawing_walls: async (args) => {
          const source = await drawing.requireDrawing(request.signal)
          request.signal.throwIfAborted()
          return createWallDraft(source, args, {
            ask,
            signal: request.signal,
            internal,
            current: () => isCurrentRequest() && attachment.value === source,
          })
        },
      },
      inspectRoutes: call.function.arguments.routes === true,
      drawingRequest: turn.instruction,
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

  /** 공통 편집기를 통한 실제 변경만 이력과 검토 자료에 반영 */
  const execute: AgentOptions['execute'] = async (call) => {
    request.signal.throwIfAborted()
    const name = call.function.name
    if (sentImages.length > 1 && policyFor(name)?.singleImage)
      throw Error('맵 도면은 한 장씩 선택해 주세요.')
    // 이전 사진은 모델이 참조를 지정한 경우에만 도면으로 사용
    if (name === 'inspect_drawing' && call.function.arguments.source === 'previous') {
      if (!previousImage || attachment.value !== priorAttachment || !isCurrentRequest())
        throw Error('이전 참조 사진을 확인할 수 없습니다.')
      applyDrawingAttachment(previousImage)
      incomingApplied = true
    }
    if (policyFor(name)?.drawing || policyFor(name)?.singleImage) bindDrawing()

    const mapBefore = editor.document
    const sceneBefore = facility.document
    const result = await run(call)
    // 화면 갱신 대기 중 발생한 다른 편집을 이번 명령의 성과로 계산하지 않도록 고정
    const documentChanged = mapBefore !== editor.document || sceneBefore !== facility.document
    request.signal.throwIfAborted()
    if (isCurrentRequest() && documentChanged) {
      if (mapBefore !== editor.document) changes.add('map')
      if (sceneBefore !== facility.document) changes.add('scene')
      params.applied()
      diagnostics.write('반영', call.function.name, {
        map: mapBefore !== editor.document,
        scene: sceneBefore !== facility.document,
      })
    }
    if (call.function.name === 'generate_drawing_map' && isCurrentRequest()) drawing.rememberTrace()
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
    request.signal.throwIfAborted()
    if (!isCurrentRequest()) throw commandRejected('프로젝트가 변경되어 도구 결과를 폐기했습니다.')
    if (result && typeof result === 'object' && !Array.isArray(result))
      return { ...result, review, placementReview, documentChanged }
    return result
  }
  return {
    execute,
    /** 최신 상태와 요청 시점의 고정 자료를 조합한 문맥 반환 */
    context: () => turn.state(changes, incoming, incomingApplied),
    /** 독립 모델 생성용 이미지를 지도에 자동 연결하지 않도록 처리 */
    finish: () => {
      if (!assetRequested) bindDrawing()
    },
  } satisfies Pick<AgentOptions, 'execute' | 'context'> & {
    finish: () => void
  }
}
