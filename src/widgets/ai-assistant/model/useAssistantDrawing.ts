/**
 * 파일명: useAssistantDrawing.ts
 * 설명: 첨부 및 도면 원본과 지도 변경에 연계된 설비 세션 관리
 * 작성자: 이희원
 * 작성일자: 2026-12-12
 */
import { userMessage } from '@/shared/lib/feedback.ts'
import { ref, shallowRef, nextTick, watch, onScopeDispose } from 'vue'
import { useEditor } from '@/features/map-editor/model/editor.ts'
import { useFacilityEditor } from '@/features/facility-editor/model/studio.ts'

import type { Conversation } from '@/features/ai-assistant/model/useConversation.ts'
import { parseDrawingRequest } from '@/features/ai-assistant/model/turnRouting.ts'
import { MAX_GLB_REFERENCE_IMAGES } from '@/features/ai-assistant/model/glbTypes.ts'
import { prepareGlbImage } from '@/features/ai-assistant/model/glbImages.ts'
import { emptyFacilityDocument } from '@bem/map3d'
import { prepareDrawing } from '@/features/drawing-import/model/drawing.ts'
import {
  patchDrawingObjects,
  drawingFacility,
  validateDrawingMap,
  type DrawingFinding,
} from '@/features/drawing-import/model/enrichment.ts'
import {
  type DrawingAttachment,
  type CadDrawingSummary,
} from '@/features/drawing-import/model/types.ts'
import type { DrawingObject, MapDocument } from '@/entities/map/model/map.ts'
type PendingImage = Pick<DrawingAttachment, 'name' | 'width' | 'height' | 'visionImage'> & {
  id: string
  file: File
  drawing?: DrawingAttachment
}

/** 첨부 원본과 지도별 설비 복원 및 도면 도구 문맥 반환
 * @param conversation 대화별 메시지와 작업 상태
 * @param props 작업 화면의 편집 제한
 */
export const useAssistantDrawing = (conversation: Conversation, props: { busy: boolean }) => {
  const editor = useEditor()
  const facility = useFacilityEditor()

  const { messages, sending, awaiting, error } = conversation
  // 이미 전송되었거나 기존 맵에서 복원하여 현재 추론에 사용하는 이미지 도면 참조
  const attachment = shallowRef<DrawingAttachment>()

  // 사용자 메시지에 포함할 사진을 선택 순서대로 보관
  const pendingImages = shallowRef<PendingImage[]>([])

  // 데스크톱 앱에서 읽은 DWG 도면의 객체 요약 정보
  const cadAttachment = shallowRef<CadDrawingSummary>()

  // 도면 파일 읽기 또는 분석용 이미지 변환 작업 진행 여부
  const attaching = ref(false)

  /**
   * 도면 인식과 주행 경로 생성 및 통로 검증에 전달하는 편집 설정
   *
   * @property {boolean} recognize 도면 인식 기능 활성화 여부
   * @property {boolean} curves 경로 모서리의 곡선 처리 활성화 여부
   * @property {number} tiles 도면 분석 타일 설정값
   * @property {number} radius 곡선 편집의 기본 반경
   * @property {number} vehicleWidth 통로 검증에 사용하는 차량 폭
   * @property {number} clearance 차량과 설비 사이의 여유 간격
   */
  const drawingSettings = ref({
    recognize: true,
    curves: true,
    tiles: 12,
    radius: 0,
    vehicleWidth: 900,
    clearance: 150,
  })

  // 도면 및 맵 검증에서 발견한 문제 목록의 얕은 반응형 참조
  const findings = shallowRef<DrawingFinding[]>([])

  // 비동기 첨부 작업의 최신 결과를 식별하여 이전 응답의 상태 덮어쓰기를 방지하는 번호
  let attachmentSequence = 0

  // 에이전트 및 도면 동기화에서 발생한 내부 편집을 사용자 직접 편집과 구분하는 플래그
  let internalDrawingChange = false

  // 도면 첨부 또는 자동 생성 직후의 문서에 한정한 후속 요청 연결
  let traceDocument: MapDocument | undefined

  // 맵 문서 객체별 삼차원 편집 세션을 보관하여 동일 문서 복귀 시 설비 편집 상태를 복원하는 약한 참조 맵
  const sceneSessions = new WeakMap<MapDocument, ReturnType<typeof facility.captureSession>>()

  /**
   * 선택 순서를 유지하며 사진을 준비하고 DWG 요약은 한 파일씩 적용
   * @param files 선택하거나 붙여넣은 사진과 도면 파일 목록
   */
  const attachFiles = async (files: ReadonlyArray<File>) => {
    if (!files.length || attaching.value || (sending.value && !awaiting.value)) return

    const sequence = ++attachmentSequence
    attaching.value = true
    error.value = ''
    try {
      const dwg = files.find((file) => /\.dwg$/i.test(file.name))
      if (dwg) {
        if (files.length !== 1) throw new Error('DWG 도면은 한 파일씩 첨부하세요.')
        if (!window.desktop?.aiReadCad)
          throw new Error('DWG 첨부는 데스크톱 앱에서 사용할 수 있습니다.')

        const summary = await window.desktop.aiReadCad(dwg)
        if (sequence !== attachmentSequence) return
        cadAttachment.value = summary
        pendingImages.value = []
        attachment.value = undefined
        return
      }

      const total = pendingImages.value.length + files.length
      if (total > MAX_GLB_REFERENCE_IMAGES)
        throw new Error(`사진은 최대 ${MAX_GLB_REFERENCE_IMAGES}장까지 첨부할 수 있습니다.`)
      if (total > 1 && (awaiting.value || !window.desktop?.glbTurn))
        throw new Error('여러 사진 첨부는 데스크톱의 새 GLB 생성 요청에서 사용할 수 있습니다.')

      // 단일 이미지는 기존 도면 도구에 필요한 분석 데이터 준비
      const prepared: PendingImage[] = []
      for (const file of files) {
        const id = crypto.randomUUID()
        if (total === 1) {
          const drawing = await prepareDrawing(file)
          const { name, width, height, visionImage } = drawing
          prepared.push({ id, file, name, width, height, visionImage, drawing })
        } else {
          prepared.push({ id, file, ...(await prepareGlbImage(file)) })
        }
        if (sequence !== attachmentSequence) return
      }

      pendingImages.value = [...pendingImages.value, ...prepared]
    } catch (cause) {
      if (sequence === attachmentSequence)
        error.value = userMessage(cause, '도면을 분석할 수 없습니다. 첨부 파일을 확인해 주세요.')
    } finally {
      if (sequence === attachmentSequence) attaching.value = false
    }
  }

  /** 파일 선택 목록을 읽고 동일 파일을 다시 고를 수 있도록 입력 초기화 */
  const chooseDrawing = (event: Event) => {
    if (!(event.target instanceof HTMLInputElement)) return

    void attachFiles(Array.from(event.target.files ?? []))
    event.target.value = ''
  }

  /** 클립보드의 이미지 파일을 첨부 목록에 추가 */
  const pasteDrawing = (event: ClipboardEvent) => {
    const files = Array.from(event.clipboardData?.files ?? []).filter((file) =>
      file.type.startsWith('image/'),
    )
    if (!files.length) return

    event.preventDefault()
    void attachFiles(files)
  }

  /** 채팅 영역에 놓은 파일을 첨부 목록에 추가 */
  const dropDrawing = (event: DragEvent) => {
    event.preventDefault()
    void attachFiles(Array.from(event.dataTransfer?.files ?? []))
  }

  /** 선택한 사진만 전송 대기 목록에서 제거 */
  const removePendingImage = (id: string) => {
    pendingImages.value = pendingImages.value.filter((image) => image.id !== id)
    error.value = ''
  }

  /**
   * 도면 인식 객체 속성을 수정하고 맵 편집기의 변경 이력에 반영
   * 현재 첨부 도면과 변경한 맵 도면이 일치하는 경우 인식 결과도 함께 동기화
   *
   * @param id 수정할 도면 인식 객체 식별자
   * @param patch 변경할 객체의 일부 속성
   */
  const patchDrawingObject = (id: string, patch: Partial<DrawingObject>) => {
    // 추론 진행 중이거나 외부 작업 또는 읽기 전용 상태인 경우 수동 수정 방지
    if (sending.value || props.busy || editor.readOnly) return

    try {
      // 대상 객체에 패치 속성을 적용한 새로운 맵 문서 생성
      const updated = patchDrawingObjects(editor.document, [id], () => patch)
      // 계산된 맵을 기존 편집 흐름에 적용하여 변경 이력 반영
      editor.applyComputedMap(updated)

      // 현재 추론에 사용하는 첨부 도면이 수정된 맵 도면과 동일한 경우에만 인식 결과 복제
      if (attachment.value && updated.drawing && attachment.value.id === updated.drawing.id)
        attachment.value.detections = structuredClone(updated.drawing.objects ?? [])

      // 편집기 상태 메시지에 수정 완료 안내
      editor.message = `${id} 도면 객체 수정 완료`
    } catch (cause) {
      // 도면 객체 수정 실패 원인을 채팅 오류 상태에 반영
      error.value = userMessage(cause, '도면을 분석할 수 없습니다. 첨부 파일을 확인해 주세요.')
    }
  }

  /**
   * 현재 도면 첨부가 없을 때 맵에 저장된 도면 또는 배경 이미지에서 분석용 원본 파일 복원
   * 도면 식별자와 원본 치수 및 인식 객체를 유지하여 현재 맵과 일관된 도면 정보 제공
   *
   * @returns 기존 또는 복원된 도면 첨부 객체
   * @throws 도면을 찾을 수 없거나 이미지 복원 및 준비에 실패한 경우의 오류
   */
  const requireDrawing = async (signal: AbortSignal) => {
    const valid = editor.captureMapContext()
    // 사용 가능한 도면 첨부가 이미 있으면 중복 디코딩과 준비 작업 생략
    if (attachment.value) return attachment.value

    // 현재 맵과 저장된 도면 또는 배경 도면 데이터 조회
    const map = editor.document
    const data = map.drawing ?? map.layout

    // 복원할 수 있는 도면 정보가 없는 경우 도구 실행 오류 반환
    if (!data) throw new Error('첨부하거나 불러온 도면이 없습니다.')

    // 원본 이미지가 존재하면 우선 사용하고 없으면 저장된 표시용 이미지 사용
    const source = data.sourceImage ?? data.image
    // Base64 이미지 문자열을 파일 생성에 필요한 바이트 배열로 복원
    const bytes = Uint8Array.from(atob(source.split(',')[1]), (character) =>
      character.charCodeAt(0),
    )

    // 복원한 바이트와 기존 파일 이름 및 MIME 타입으로 분석용 도면 준비
    const drawing = await prepareDrawing(
      new File([bytes], data.name, { type: source.slice(5, source.indexOf(';')) }),
    )

    // 새 도면 준비 과정에서 기존 도면 식별자와 원본 치수가 바뀌지 않도록 문서 기준 정보 반영
    signal.throwIfAborted()
    if (!valid()) throw Error('도면을 준비하는 동안 지도가 변경되었습니다.')
    const width = map.drawing?.width ?? map.layout?.sourceWidth
    const height = map.drawing?.height ?? map.layout?.sourceHeight
    if (!width || !height) throw Error('도면 크기를 확인하세요.')
    Object.assign(drawing, {
      id: data.id,
      width,
      height,
    })

    // 도면 인식 결과를 깊은 복사하여 맵 문서와 첨부 객체 사이의 직접 참조 공유 방지
    drawing.detections = structuredClone(map.drawing?.objects ?? [])

    // 복원한 도면을 이후 도구 실행에 재사용할 수 있도록 현재 첨부 상태에 기록
    attachment.value = drawing

    return drawing
  }

  /** 기존 도면 분석에 사용할 원본과 해상도에 맞는 타일 수 적용 */
  const applyDrawingAttachment = (drawing: DrawingAttachment) => {
    attachment.value = drawing
    traceDocument = editor.document.drawing ? undefined : editor.document
    cadAttachment.value = undefined
    drawingSettings.value.tiles = Math.max(drawing.width, drawing.height) > 8000 ? 32 : 12
  }

  /** 대기 사진을 사용자 메시지에 기록하고 해당 요청에서 사용할 사진 목록 반환 */
  const consumeAttachments = (messageId: string) => {
    const images = pendingImages.value
    if (!images.length) return images

    const message = messages.value.find((item) => item.id === messageId)
    if (message)
      message.images = images.map(({ name, visionImage }) => ({ name, data: visionImage }))

    pendingImages.value = []
    return images
  }

  /**
   * 모델이 선택한 경로 복원에 한해 이번 대화의 명시적 치수와 포트 조건 보존
   * @param question 사용자 입력 원문
   * @returns 동일 문서와 첨부에서 확인한 보조 인수
   */
  const traceParameters = (question: string) => {
    const map = editor.document
    if (traceDocument !== map || !attachment.value) return
    if (map.drawing && map.drawing.id !== attachment.value.id) return
    return parseDrawingRequest(question)
  }

  /** 세션 변경 시 미완료 읽기와 원본 연결 해제 */
  const clear = () => {
    attachmentSequence++
    traceDocument = undefined
    attachment.value = undefined
    pendingImages.value = []
    cadAttachment.value = undefined
    attaching.value = false
    findings.value = []
  }
  /** 내부 동기 변경과 사용자 변경 구분 */
  const internal = (value: boolean) => {
    internalDrawingChange = value
  }
  /** 지도 교체 시 후속 도면 요청의 대상 해제 */
  const invalidate = () => {
    if (traceDocument !== editor.document) traceDocument = undefined
  }
  // 맵 문서 교체 시 인식 도면 및 포트 위치 변경을 삼차원 설비 편집 상태와 동기화하는 감시 등록
  watch(
    () => editor.document,
    (next, previous) => {
      // 변경 전 포트의 식별자와 좌표를 빠르게 조회하기 위한 맵
      const oldPorts = new Map(previous.ports.map((port) => [port.id, port]))

      // 포트 개수와 식별자별 좌표를 비교하여 설비 위치 재계산이 필요한지 판별
      const portsChanged =
        next.ports.length !== previous.ports.length ||
        next.ports.some((port) => {
          // 현재 포트와 동일한 식별자를 가진 이전 포트 정보 조회
          const old = oldPorts.get(port.id)
          return !old || old.x !== port.x || old.y !== port.y
        })

      // 도면과 포트 변경 및 복원 대상 세션이 모두 없는 경우 불필요한 동기화 생략
      if (!previous.drawing && !next.drawing && !portsChanged && !sceneSessions.has(next)) return

      // 기존 맵 문서로 복귀할 때 사용할 현재 설비 편집 세션 보관
      sceneSessions.set(previous, facility.captureSession())

      // 새 맵 문서에 연결된 기존 설비 편집 세션 조회
      const snapshot = sceneSessions.get(next)
      // 동일 도면이면 현재 설비 문서를 유지하고 다른 도면이면 빈 설비 문서를 기준으로 선택
      const baseline =
        next.drawing?.id === previous.drawing?.id ? facility.document : emptyFacilityDocument()

      // Vue의 다음 갱신 시점에 삼차원 문서 변경을 처리하여 현재 맵 상태와 동기화

      const contextValid = editor.captureMapContext()
      void nextTick(() => {
        // 대기 중 다른 맵 문서로 변경된 경우 오래된 동기화 작업 중단
        if (!contextValid() || editor.document !== next || !active) return
        // 저장된 설비 세션이 있는 맵은 새로 생성하지 않고 이전 편집 상태 복원
        if (snapshot) {
          // 복원 과정에서 발생하는 설비 변경을 내부 편집으로 표시하여 진행 중인 추론 취소 방지
          internalDrawingChange = true
          facility.restoreSession(snapshot)
          internalDrawingChange = false
        } else if (next.drawing?.objects) {
          // 복원할 세션이 없고 인식 객체가 존재하면 도면을 기준으로 설비 문서 재구성
          try {
            // 도면 기반 설비 생성에 따른 내부 변경 상태 활성화
            internalDrawingChange = true

            facility.commit((document) => {
              // 현재 도면과 기존 설비 문서를 기준으로 삼차원 배치 데이터 생성
              const generated = drawingFacility(
                next,
                baseline,
                next.drawing?.id === previous.drawing?.id ? previous : undefined,
              )

              // 생성된 설비 문서에 현재 편집 중인 맵의 파일명 참조 설정
              generated.mapRef.name = editor.sourceName

              // 설비 편집기의 커밋 흐름을 통해 생성한 데이터를 기존 문서에 반영
              Object.assign(document, generated)
            })

            // 내부 설비 변경 처리 완료 후 사용자 편집 감시 정상화
            internalDrawingChange = false

            // 생성된 설비 편집 상태를 현재 맵 문서의 복원 세션으로 보관
            sceneSessions.set(next, facility.captureSession())
          } catch (cause) {
            // 설비 생성 실패 시 내부 변경 표시 해제 및 오류 내용 전달
            internalDrawingChange = false
            editor.message = `도면 3D 동기화 실패 · ${userMessage(cause, '도면을 분석할 수 없습니다. 첨부 파일을 확인해 주세요.')}`
          }
        }

        // 도면 없이 포트만 편집된 경우 포트에 연결된 설비의 위치와 참조 관계 갱신
        if (!snapshot && !next.drawing && portsChanged) {
          // 변경된 맵 문서의 포트 식별자별 최신 좌표 조회용 맵
          const ports = new Map(next.ports.map((port) => [port.id, port]))

          // 이전 맵에 존재했던 포트와 연결된 설비 인스턴스만 동기화 대상으로 확인
          const attached = facility.document.instances.filter(
            (instance) => instance.portId && oldPorts.has(instance.portId),
          )

          // 연결된 설비가 있을 때만 설비 문서 커밋과 좌표 갱신 수행
          if (attached.length) {
            internalDrawingChange = true

            try {
              facility.commit((document) => {
                // 설비 인스턴스별 포트 연결 관계를 확인하여 위치 갱신
                for (const instance of document.instances) {
                  // 포트와 연결되지 않은 일반 설비는 자동 위치 변경 대상에서 제외
                  if (!instance.portId) continue

                  // 연결 포트의 변경 전 정보와 변경 후 정보 조회
                  const old = oldPorts.get(instance.portId)
                  const port = ports.get(instance.portId)

                  // 이전 맵에서 해당 포트를 찾지 못하면 기존 설비 상태 유지
                  if (!old) continue

                  // 참조하던 포트가 삭제된 경우 설비 자체는 유지하고 연결 정보와 오프셋만 제거
                  if (!port) {
                    delete instance.portId
                    delete instance.portOffset
                    continue
                  }

                  // 기존 오프셋이 없으면 변경 전 포트 좌표와 설비 위치의 차이를 상대 위치로 계산
                  const offset = instance.portOffset ?? {
                    x: instance.position.x - old.x,
                    y: instance.position.y - old.y,
                    z: instance.position.z,
                  }

                  // 포트 기준 상대 위치를 저장하여 이후 포트 이동 시에도 배치 간격 유지
                  instance.portOffset = offset

                  // 최신 포트 좌표에 상대 오프셋을 합산하여 설비의 평면 위치 갱신
                  instance.position.x = port.x + offset.x
                  instance.position.y = port.y + offset.y
                }
              })
            } finally {
              // 동기화 도중 오류가 발생하더라도 내부 편집 상태 해제
              internalDrawingChange = false
            }
          }
          // 포트 변경이 반영된 설비 편집 세션을 현재 맵 문서에 연결
          sceneSessions.set(next, facility.captureSession())
        }
        // 현재 맵과 동일한 도면 첨부만 검증에 사용하고 차량 폭 및 여유 간격 기준으로 문제 목록 재계산
        findings.value = validateDrawingMap(
          next,
          attachment.value?.id === next.drawing?.id ? attachment.value : undefined,
          drawingSettings.value.vehicleWidth,
          drawingSettings.value.clearance,
        )
      })
    },
    // 맵 문서 참조가 변경되는 즉시 이전 세션을 기록할 수 있도록 동기 감시 적용
    { flush: 'sync' },
  )

  let active = true
  onScopeDispose(() => {
    active = false
    attachmentSequence++
  })
  return {
    pendingImages,
    attachment,
    cadAttachment,
    attaching,
    drawingSettings,
    findings,
    chooseDrawing,
    pasteDrawing,
    dropDrawing,
    removePendingImage,
    patchDrawingObject,
    requireDrawing,
    consumeAttachments,
    applyDrawingAttachment,
    traceParameters,
    clear,
    internal,
    invalidate,
    isInternal: () => internalDrawingChange,
    rememberTrace: () => {
      traceDocument = editor.document
    },
  }
}
