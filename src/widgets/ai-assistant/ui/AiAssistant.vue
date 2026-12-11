<!--
  ● 파일명: AiAssistant.vue
  ● 설명: 자연스러운 대화와 관찰 기반 도구 실행을 제공하는 비모달 에이전트 채팅
  ● 작성자: 이희원
  ● 작성일자: 2026-11-17
-->
<script setup lang="ts">
import {
  computed,
  defineAsyncComponent,
  nextTick,
  onBeforeUnmount,
  ref,
  shallowRef,
  watch,
} from 'vue'
import {
  mdiAttachment,
  mdiArrowUp,
  mdiPlus,
  mdiContentCopy,
  mdiCheck,
  mdiChevronDown,
  mdiStop,
  mdiClose,
  mdiChatPlusOutline,
  mdiCreation,
  mdiCogOutline,
  mdiImageEditOutline,
} from '@mdi/js'
import { useEditor } from '@/features/map-editor/model/editor.ts'
import { useFacilityEditor } from '@/features/facility-editor/model/studio.ts'
import {
  checkAssistant,
  type AssistantModel,
  type AssistantStatus,
} from '@/features/ai-assistant/model/transport.ts'
import AssistantSettings from '@/features/ai-assistant/ui/AssistantSettings.vue'
import GlbResultCard from '@/features/ai-assistant/ui/GlbResultCard.vue'
import { glbError, requestGlbTurn } from '@/features/ai-assistant/api/glbApi.ts'
import {
  parseDrawingRequest,
  needsGlbAnalysis,
} from '@/features/ai-assistant/model/turnRouting.ts'
import {
  MAX_GLB_REFERENCE_IMAGES,
  type GlbReferenceImage,
  type GlbResult,
  type GlbStep,
} from '@/features/ai-assistant/model/glbTypes.ts'
import { prepareGlbImage } from '@/features/ai-assistant/model/glbImages.ts'
import { runAgent } from '@/features/ai-assistant/model/agent.ts'
import AgentQuestionCard from '@/features/ai-assistant/ui/AgentQuestionCard.vue'
import {
  validateAgentAnswer,
  type AgentQuestion,
  type AgentAnswer,
} from '@/features/ai-assistant/model/questions.ts'
import { type AssistantHistory } from '@/features/ai-assistant/model/proposal.ts'
import { emptyFacilityDocument } from '@bem/map3d'
import { prepareDrawing, rankedDrawingColors } from '@/features/drawing-import/model/drawing.ts'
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
import DrawingTools from '@/widgets/ai-assistant/ui/DrawingTools.vue'
import { agentContext, executeAgentTool } from '@/widgets/ai-assistant/model/tools.ts'

type PendingImage = Pick<DrawingAttachment, 'name' | 'width' | 'height' | 'visionImage'> & {
  id: string
  file: File
  drawing?: DrawingAttachment
}

// 맵 생성 완료 알림과 지정 좌표로 화면 이동을 부모 컴포넌트에 전달하는 이벤트 정의
const emit = defineEmits<{
  generated: []
  importGlb: [file: File, place: boolean]
  focus: [
    point: {
      x: number
      y: number
    },
  ]
}>()

// 부모 컴포넌트와 동기화하는 AI 대화 패널 표시 여부
const open = defineModel<boolean>({ default: false })

// 외부 편집 작업 진행 상태를 전달받는 컴포넌트 속성 정의
const props = defineProps<{ busy: boolean }>()

// 현재 맵 문서와 편집 기능에 접근하는 맵 편집기 인스턴스
const editor = useEditor()

// 현재 설비 문서와 삼차원 편집 기능에 접근하는 설비 편집기 인스턴스
const facility = useFacilityEditor()

// 사용자가 채팅 입력란에 작성한 요청 또는 확인 질문 답변
const prompt = ref('')

// 대화가 비어 있을 때 무작위로 선택하는 안내 문구 목록
const greetings = [
  '지금 열어 둔 맵에서 무엇부터 살펴볼까요?',
  '손보고 싶은 경로나 노드가 있나요?',
  '맵에서 확인하고 싶은 곳을 알려주세요.',
  '어느 포트에 모델을 배치할까요?',
  '오늘은 어떤 배치를 만들어 볼까요?',
] as const

// 새 대화에서도 안내 문구 선택 감시를 다시 실행하기 위한 변경 카운터
const greetingVersion = ref(0)

// 현재 선택된 전체 안내 문구
const greeting = ref<string>(greetings[0])

// 타이핑 효과에 따라 순차적으로 노출하는 안내 문구
const typedGreeting = ref('')

// 연속으로 동일한 안내 문구가 선택되지 않도록 저장하는 직전 문구 인덱스
let greetingIndex = -1

// 도면 편집 도구 패널 표시 여부
const showTools = ref(false)

// 이미 전송되었거나 기존 맵에서 복원하여 현재 추론에 사용하는 이미지 도면 참조
const attachment = shallowRef<DrawingAttachment>()

// 사용자 메시지에 포함할 사진을 선택 순서대로 보관
const pendingImages = shallowRef<PendingImage[]>([])

// 데스크톱 앱에서 읽은 DWG 도면의 객체 요약 정보
const cadAttachment = shallowRef<CadDrawingSummary>()

// 도면 파일 읽기 또는 분석용 이미지 변환 작업 진행 여부
const attaching = ref(false)

// 첨부 버튼에서 파일 선택 대화상자를 열기 위한 숨겨진 파일 입력 요소 참조
const fileInput = ref<HTMLInputElement>()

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

// 새 대화 이전에 시작된 추론의 이력이 현재 대화에 반영되지 않도록 구분하는 번호
let conversationSequence = 0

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
      error.value = cause instanceof Error ? cause.message : String(cause)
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
    void nextTick(() => {
      // 대기 중 다른 맵 문서로 변경된 경우 오래된 동기화 작업 중단
      if (editor.document !== next) return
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
          editor.message = `도면 3D 동기화 실패 · ${cause instanceof Error ? cause.message : String(cause)}`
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
                const old = oldPorts.get(instance.portId),
                  port = ports.get(instance.portId)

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
    if (attachment.value?.id === updated.drawing?.id)
      attachment.value!.detections = structuredClone(updated.drawing!.objects ?? [])

    // 편집기 상태 메시지에 수정 완료 안내
    editor.message = `${id} 도면 객체 수정 완료`
  } catch (cause) {
    // 도면 객체 수정 실패 원인을 채팅 오류 상태에 반영
    error.value = cause instanceof Error ? cause.message : String(cause)
  }
}

/**
 * 도면 편집 도구에서 선택한 작업을 채팅 요청으로 변환하고 일반 메시지 전송 흐름으로 실행
 *
 * @param message 도면 인식과 곡선 편집 또는 검증 등의 자연어 작업 지시
 */
const drawingTask = (message: string) => {
  // 도구의 작업 지시를 사용자 요청 입력란에 설정
  prompt.value = message
  // 일반 채팅 전송 로직을 재사용하여 도구 실행
  void handleSendMessage()
}

// 에이전트에 다음 요청의 문맥으로 전달하는 구조화된 대화 이력
const history = ref<AssistantHistory[]>([])

// 화면에 표시하는 메시지와 에이전트 작업 및 질문 기록의 데이터 구조 정의
interface ChatMessage {
  // 메시지를 고유하게 구분하는 식별자
  id: string
  // 메시지 작성 주체를 구분하는 역할
  role: 'user' | 'assistant' | 'system'
  // 대화 영역에 표시할 본문
  content: string
  // 사용자 메시지와 함께 전송한 이미지 미리보기
  images?: GlbReferenceImage[]
  glb?: GlbResult
  glbProject?: string
  glbRevision?: number
  // 에이전트 도구 실행 과정에서 발생하는 작업 기록 목록
  tasks?: {
    // 내부 도구 이름을 사용자에게 표시할 제목
    name: string
    // 도구 실행과 질문 대기 및 종료 상태
    state: 'running' | 'waiting' | 'done' | 'error' | 'cancelled'
    // 도구 실행 결과 또는 확인이 필요한 내용
    summary: string
  }[]
  // 추론 도중 생성한 사용자 확인 질문 기록 목록
  questions?: {
    // 질문 카드의 제목과 입력 항목 등 실제 질문 데이터
    question: AgentQuestion
    // 사용자 질문의 응답 상태
    state: 'waiting' | 'answered' | 'skipped' | 'cancelled'
    // 사용자가 제출한 응답을 표시할 요약 내용
    summary?: string
  }[]
  // 메시지 생성과 적용 및 취소 또는 오류 여부를 구분하는 상태
  state?: 'loading' | 'proposal' | 'applied' | 'cancelled' | 'stale' | 'error'
}

// 화면에 순서대로 표시하는 대화 메시지 목록
const messages = ref<ChatMessage[]>([])

// 마지막으로 복사한 메시지 식별자
const copiedMessageId = ref<string>()

// 최신 대화 위치로 스크롤하기 위한 대화 영역 DOM 참조
const conversation = ref<HTMLElement>()

// 현재 추론 결과와 진행 상태를 반영할 AI 응답 메시지 식별자
let activeReplyId: string | undefined

// 내부 메시지 상태를 사용자 화면의 안내 문구로 변환하는 매핑
const messageStates = {
  loading: '응답 생성 중',
  proposal: '적용 대기',
  applied: '적용 완료',
  cancelled: '취소됨',
  stale: '변경안 해제',
  error: '요청 실패',
}

/**
 * 역할과 본문 및 선택적 상태를 가진 채팅 메시지를 생성하여 대화 목록 마지막에 추가
 * 고유 식별자를 반환하여 이후 첨부 이미지와 진행 상태 및 추론 응답을 동일 메시지에 연결
 *
 * @param role 사용자 또는 AI 및 시스템 메시지 역할
 * @param content 화면에 표시할 초기 메시지 내용
 * @param state 응답 생성과 적용 또는 오류 등의 선택적 상태
 * @returns 새롭게 생성한 메시지의 UUID
 */
const addMessage = (role: ChatMessage['role'], content: string, state?: ChatMessage['state']) => {
  // 기존 메시지와 충돌하지 않는 고유 식별자 생성
  const id = crypto.randomUUID()
  // 반응형 메시지 배열 마지막에 새 메시지 추가
  messages.value.push({ id, role, content, state })
  return id
}

/**
 * 메시지 식별자로 기존 대화 항목을 조회하고 본문과 상태 갱신
 * 대상 메시지가 없는 경우 새 항목을 생성하지 않고 기존 목록 유지
 *
 * @param id 내용을 갱신할 메시지 식별자
 * @param content 새롭게 표시할 메시지 본문
 * @param state 응답 생성 또는 처리 결과를 나타내는 선택적 상태
 */
const updateMessage = (id: string, content: string, state?: ChatMessage['state']) => {
  // 고유 식별자로 대화 목록의 갱신 대상 메시지 조회
  const message = messages.value.find((item) => item.id === id)
  // 존재하는 메시지의 참조를 유지하면서 본문 및 상태 변경
  if (message) Object.assign(message, { content, state })
}

/**
 * 메시지와 작업 기록의 DOM 렌더링 완료를 기다린 뒤 대화 목록을 가장 아래로 스크롤
 *
 * @returns DOM 갱신과 스크롤 처리가 완료되는 비동기 작업
 */
const scrollLatest = async () => {
  // DOM 크기가 실제로 갱신된 이후 스크롤 높이를 조회하도록 다음 렌더링 시점 대기
  await nextTick()
  // 대화 영역이 마운트되어 있을 때 최신 대화 위치로 이동
  if (conversation.value) conversation.value.scrollTop = conversation.value.scrollHeight
}

/**
 * 메시지 본문을 클립보드에 복사하고 결과 표시
 *
 * @param message 복사할 대화 메시지
 */
const copyMessage = async (message: ChatMessage) => {
  try {
    await navigator.clipboard.writeText(message.content)

    // 대화가 초기화된 경우 이전 복사 결과 반영 방지
    if (messages.value.some(({ id }) => id === message.id)) {
      copiedMessageId.value = message.id
    }
  } catch {
    error.value = '메시지를 복사하지 못했습니다.'
  }
}

// 채팅 입력 영역에 표시할 서비스 연결 및 첨부 처리 오류
const error = ref('')
const glbAvailable = ref(false)
const glbPreviewOpen = ref(false)
const glbPreview = shallowRef<GlbResult>()
const glbCompare = shallowRef<GlbResult>()
const glbCompareOpen = ref(false)
const GlbComparisonDialog = defineAsyncComponent(
  () => import('@/features/ai-assistant/ui/GlbComparisonDialog.vue'),
)
const latestGlb = shallowRef<GlbResult>()
const GlbPreviewDialog = defineAsyncComponent(
  () => import('@/features/ai-assistant/ui/GlbPreviewDialog.vue'),
)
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
// AI 서비스 연결과 설치 모델 목록 조회 진행 여부
const checking = ref(false)
// 서비스에서 응답한 사용 가능한 AI 추론 모델 목록
const connected = ref(false)
// Ollama에서 확인한 사용 가능한 AI 추론 모델 목록
const models = ref<AssistantModel[]>([])
// 공통 AI 설정 팝업의 표시 여부와 모델 조회 오류
const settingsOpen = ref(false)
const modelError = ref('')

/**
 * 브라우저 로컬 저장소에서 마지막으로 선택한 AI 추론 모델 조회
 * 저장소 접근이 제한되거나 설정이 없는 경우 빈 문자열로 복원
 *
 * @returns 저장한 모델 이름 또는 빈 문자열
 */
const readSelectedModel = () => {
  try {
    // 기존 모델 설정이 없으면 서비스 모델 초기 선택을 유도하는 빈 문자열 반환
    return localStorage.getItem('mgs-ai-model') ?? ''
  } catch {
    // 저장소 접근 예외가 발생해도 패널 초기화가 중단되지 않도록 기본값 반환
    return ''
  }
}
// 현재 추론 요청에서 사용할 모델 이름을 저장소 설정으로 초기화
const selectedModel = ref(readSelectedModel())
/**
 * 사용자가 선택한 모델을 현재 추론 설정에 반영하고 브라우저 로컬 저장소에 저장
 * 저장소 접근 실패 시에도 현재 실행 중인 모델 선택 유지
 *
 * @param name 선택한 AI 추론 모델 이름
 */
const selectModel = (name: string) => {
  // 다음 추론 요청에 사용할 모델 이름 즉시 갱신
  selectedModel.value = name
  try {
    // 앱을 다시 시작해도 같은 모델을 선택할 수 있도록 로컬 저장소에 기록
    localStorage.setItem('mgs-ai-model', name)
  } catch {
    // 저장소 제한 환경에서 현재 실행의 모델 선택을 유지하는 메모리 설정
  }
}
// 대화 실행 흐름을 유휴와 추론 진행 및 질문 응답 대기로 구분하는 상태
const phase = ref<'idle' | 'running' | 'waiting'>('idle')
// 유휴 상태가 아닌 추론 및 사용자 질문 대기를 모두 작업 진행으로 판단하는 파생 상태
const sending = computed(() => phase.value !== 'idle')
// 현재 사용자 답변을 기다리는 원본 질문과 해당 응답 메시지 참조
const awaiting = shallowRef<{ messageId: string; question: AgentQuestion }>()
// 사용자 질문의 비동기 응답을 이어가기 위한 Promise 처리 함수와 이벤트 정리 정보
let pendingAnswer:
  | {
      // 현재 응답 대기 중인 질문 고유 식별자
      questionId: string
      // 검증된 사용자 답변으로 대기 중인 Promise를 완료하는 함수
      resolve: (answer: AgentAnswer) => void
      // 오류 또는 취소로 대기 중인 Promise를 종료하는 함수
      reject: (cause: Error) => void
      // 등록했던 중단 이벤트를 제거하는 정리 함수
      cleanup: () => void
      // 사용자 답변 제출 이후 새 AI 응답을 생성하는 후속 처리 함수
      continued: () => void
    }
  | undefined
// 현재 추론 및 도구 실행을 중단하고 오래된 응답을 구분하는 요청 컨트롤러
let controller: AbortController | undefined
let modelingController: AbortController | undefined

/**
 * 조회 또는 주소 적용으로 확인한 서비스 상태와 모델 선택 동기화
 * @param status Ollama 모델 목록과 연결 상태
 */
const syncAssistantStatus = (status: AssistantStatus) => {
  glbAvailable.value = status.glbAvailable === true
  models.value = status.models
  connected.value = status.ready
  error.value = ''
  modelError.value = ''

  // 새 서버에서 현재 모델을 제공하지 않으면 서버의 기본 모델 우선 적용
  if (!models.value.some(({ name }) => name === selectedModel.value))
    selectModel(
      models.value.find(({ name }) => name === status.defaultModel)?.name ??
        models.value[0]?.name ??
        '',
    )
}

/**
 * AI 서비스 연결 상태 및 사용 가능한 모델 목록 조회
 * 현재 선택된 모델이 목록에 없으면 서비스 기본 모델 또는 첫 번째 모델로 교체하고 오류 상태 갱신
 *
 * @returns 서비스 연결 및 모델 목록 갱신이 완료되는 비동기 작업
 */
const connect = async () => {
  if (checking.value) return
  // 서비스 연결 확인 시작과 이전 오류 초기화
  checking.value = true
  error.value = ''
  modelError.value = ''
  try {
    // AI 서비스의 준비 여부와 설치된 모델 정보를 비동기 조회
    syncAssistantStatus(await checkAssistant())
  } catch (cause) {
    // 연결 실패 상태와 원인을 채팅 영역 및 모델 선택 팝업에 함께 반영
    connected.value = false
    error.value = String(cause instanceof Error ? cause.message : cause)
    modelError.value = error.value
  } finally {
    // 서비스 조회의 성공 여부와 관계없이 연결 확인 상태 해제
    checking.value = false
  }
}

/**
 * 공통 설정 팝업 표시 및 최신 AI 모델 목록 조회
 */
const openSettings = () => {
  settingsOpen.value = true
  void connect()
}

/**
 * 현재 진행 중인 대화의 응답 메시지와 작업 기록을 취소 상태로 변경
 * AbortController를 통해 추론 및 질문 대기를 중단하고 컨트롤러 참조와 실행 상태 초기화
 *
 * @param reason 취소된 응답 메시지에 표시할 중단 사유
 */
const cancel = (reason = '응답 생성을 중단했습니다.') => {
  // 응답이 실제로 진행 중이고 갱신 대상 메시지가 있을 때만 취소 메시지 반영
  if (sending.value && activeReplyId) {
    updateMessage(activeReplyId, reason, 'cancelled')
    // 아직 실행 중이거나 사용자 답변을 기다리는 작업만 취소 상태로 변경
    for (const task of messages.value.find((message) => message.id === activeReplyId)?.tasks ?? [])
      if (task.state === 'running' || task.state === 'waiting') task.state = 'cancelled'
  }
  // 현재 응답 식별자를 해제하여 이후 진행 상태 갱신 차단
  activeReplyId = undefined
  // 중단 신호를 전달하여 연결된 추론과 확인 질문의 비동기 대기 종료
  controller?.abort()
  // 요청 참조와 대화 실행 단계를 해제하여 새 요청 입력 가능 상태 복원
  controller = undefined
  phase.value = 'idle'
}

/**
 * 현재 도면 첨부가 없을 때 맵에 저장된 도면 또는 배경 이미지에서 분석용 원본 파일 복원
 * 도면 식별자와 원본 치수 및 인식 객체를 유지하여 현재 맵과 일관된 도면 정보 제공
 *
 * @returns 기존 또는 복원된 도면 첨부 객체
 * @throws 도면을 찾을 수 없거나 이미지 복원 및 준비에 실패한 경우의 오류
 */
const requireDrawing = async () => {
  // 사용 가능한 도면 첨부가 이미 있으면 중복 디코딩과 준비 작업 생략
  if (attachment.value) return attachment.value

  // 현재 맵과 저장된 도면 또는 배경 도면 데이터 조회
  const map = editor.document,
    data = map.drawing ?? map.layout

  // 복원할 수 있는 도면 정보가 없는 경우 도구 실행 오류 반환
  if (!data) throw new Error('첨부하거나 불러온 도면이 없습니다.')

  // 원본 이미지가 존재하면 우선 사용하고 없으면 저장된 표시용 이미지 사용
  const source = data.sourceImage ?? data.image,
    // Base64 이미지 문자열을 파일 생성에 필요한 바이트 배열로 복원
    bytes = Uint8Array.from(atob(source.split(',')[1]), (character) => character.charCodeAt(0))

  // 복원한 바이트와 기존 파일 이름 및 MIME 타입으로 분석용 도면 준비
  const drawing = await prepareDrawing(
    new File([bytes], data.name, { type: source.slice(5, source.indexOf(';')) }),
  )

  // 새 도면 준비 과정에서 기존 도면 식별자와 원본 치수가 바뀌지 않도록 문서 기준 정보 반영
  Object.assign(drawing, {
    id: data.id,
    width: map.drawing?.width ?? map.layout!.sourceWidth,
    height: map.drawing?.height ?? map.layout!.sourceHeight,
  })

  // 도면 인식 결과를 깊은 복사하여 맵 문서와 첨부 객체 사이의 직접 참조 공유 방지
  drawing.detections = structuredClone(map.drawing?.objects ?? [])

  // 복원한 도면을 이후 도구 실행에 재사용할 수 있도록 현재 첨부 상태에 기록
  attachment.value = drawing

  return drawing
}

/**
 * 에이전트 내부 도구 식별자를 대화 화면에서 이해하기 쉬운 사용자 작업 제목으로 변환
 *
 * @param name 에이전트가 실행하는 내부 도구 이름
 * @returns 등록된 사용자 표시 제목 또는 매핑이 없는 경우 원래 도구 이름
 */
const toolLabel = (name: string) =>
  // 도구별 표시 제목을 매핑하고 등록되지 않은 도구는 기존 식별자 사용
  ({
    ask_user: '사용자 확인',
    get_app_commands: '사용 가능한 기능 확인',
    execute_app_command: '화면 기능 실행',
    search_mgs_training: 'MGS 교육 자료 검색',
    port_approach: '포트 진입 경로 확인 및 설정',
    audit_port_references: '포트 참조 점검',
    edit_selection: '선택 객체 편집',
    subdivide_paths: '노드 간격 적용',
    measure_path: '경로 거리 계산',
    get_map_context: '지도 조회',
    inspect_drawing: '도면 확인',
    layout_drawing: '배경 도면 편집',
    generate_drawing_map: '경로 생성',
    plan_drawing_route: '주행 맵 설계',
    calibrate_drawing: '도면 비율 맞추기',
    recognize_drawing: '시설 인식',
    round_drawing_paths: '곡선 편집',
    validate_drawing: '통로 점검',
    inspect_map: '지도 점검',
    move_nodes: '노드 이동',
    set_path_direction: '경로 방향 편집',
    edit_drawing_objects: '인식 객체 편집',
    place_equipment: '설비 배치',
    edit_map: '지도 객체 편집',
    edit_equipment: '설비 제작',
    rename_equipment: '모델 및 배치 이름 변경',
    history: '편집 이력',
    focus_map: '화면 이동',
  })[name] ?? name

/**
 * 사용자 확인 질문에 제출한 답변을 대화 기록에 표시하기 위한 문자열로 변환
 * 건너뛰기와 자유 입력 및 선택형 답변을 우선 처리하고 다중 입력 필드는 이름과 값 및 단위를 조합
 *
 * @param question 입력 가능한 항목과 선택지를 정의한 원본 질문
 * @param answer 검증을 거친 실제 사용자 응답
 * @returns 질문 카드와 대화 메시지에 표시할 응답 요약
 */
const answerSummary = (question: AgentQuestion, answer: AgentAnswer) => {
  // 건너뛴 질문은 질문에 정의된 건너뛰기 표시 문구 사용
  if (answer.status === 'skipped') return question.skipLabel

  // 자유 입력된 답변은 입력 문자열을 그대로 사용
  if (answer.text) return answer.text

  // 선택형 응답은 내부 선택지 식별자를 사용자 표시 이름으로 변환
  if (answer.choice)
    return question.choices.find((choice) => choice.id === answer.choice)?.label ?? answer.choice

  // 입력값이 전달된 필드만 대상으로 이름과 값 및 단위 조합
  return question.fields
    .filter((field) => answer.values[field.id] !== undefined)
    .map((field) => {
      // 필드의 원본 값과 사용자에게 표시할 값 조회
      const value = answer.values[field.id],
        // 다중 선택은 각 선택지 식별자를 이름으로 변환한 뒤 하나의 문자열로 결합
        selected = Array.isArray(value)
          ? value
              .map((id) => field.options.find((option) => option.id === id)?.label ?? id)
              .join(', ')
          : // 단일 선택과 불리언 및 일반 값은 해당 유형에 맞는 표시 문구로 변환
            (field.options.find((option) => option.id === value)?.label ??
            (typeof value === 'boolean' ? (value ? '예' : '아니요') : String(value)))
      // 필드명과 변환된 값에 선택적인 단위 정보를 붙여 응답 요약 생성
      return `${field.label}: ${selected}${answer.units[field.id] ? ' ' + answer.units[field.id] : ''}`
    })
    .join(' · ')
}

/**
 * 에이전트의 확인 질문을 현재 응답 메시지에 등록하고 사용자 답변이 들어올 때까지 비동기 대기
 * 질문 등록과 작업 상태 전환 및 중단 신호에 따른 Promise 정리를 함께 처리
 *
 * @param question 에이전트가 사용자에게 확인할 질문 정의
 * @param signal 추론 취소 여부를 전달하는 중단 신호
 * @param messageId 질문 카드를 추가할 AI 응답 메시지 식별자
 * @param continued 답변 제출 후 새로운 AI 응답 영역을 생성하는 콜백
 * @returns 사용자 답변이 제출되면 완료되고 작업을 취소하면 거부되는 Promise
 */
const waitForAnswer = (
  question: AgentQuestion,
  signal: AbortSignal,
  messageId: string,
  continued: () => void,
): Promise<AgentAnswer> =>
  new Promise((resolve, reject) => {
    // 이미 취소된 작업이면 질문을 생성하기 전에 중단 오류 발생
    signal.throwIfAborted()

    // 질문을 표시할 현재 응답 메시지 조회
    const message = messages.value.find((message) => message.id === messageId)

    // 질문을 연결할 수 없는 경우 비동기 대기 요청 종료
    if (!message) {
      reject(new Error('질문을 표시할 대화를 찾지 못했습니다.'))
      return
    }

    // 기존 질문 기록이 없는 응답에는 배열을 초기화하여 질문 추가
    message.questions ??= []

    // 사용자 답변 대기 상태로 질문 카드 기록 추가
    message.questions.push({
      question,
      state: 'waiting' as 'waiting' | 'answered' | 'skipped' | 'cancelled',
      summary: '',
    })

    // 방금 생성한 질문 기록과 최근 실행 도구 기록 참조
    const record = message.questions.at(-1)!
    const task = message.tasks?.at(-1)

    // 최근 도구의 실행 상태를 사용자 답변 대기 상태로 변경
    if (task) task.state = 'waiting'

    // 추론 진행 상태를 해제하고 사용자에게 질문 사유 또는 기본 안내 표시
    message.state = undefined
    message.content = question.reason ?? '작업을 이어가기 위해 확인할 내용이 있습니다.'

    // 대화 실행 단계를 질문 대기로 전환하고 현재 질문 정보 저장
    phase.value = 'waiting'
    awaiting.value = { messageId, question }

    /**
     * 추론 중단 신호 수신 시 질문 카드를 취소 상태로 변경
     * 현재 질문의 대기 참조와 중단 이벤트를 정리하고 Promise를 AbortError로 종료
     */
    const abort = () => {
      // 화면에 표시 중인 질문 카드의 상태를 취소로 변경
      record.state = 'cancelled'

      // 현재 대기 질문과 중단 대상이 동일할 때만 전역 질문 참조 초기화
      if (pendingAnswer?.questionId === question.id) {
        pendingAnswer = undefined
        awaiting.value = undefined
      }

      // 더 이상 필요하지 않은 중단 이벤트 리스너 제거
      signal.removeEventListener('abort', abort)

      // 사용자 확인 대기를 취소 오류로 종료하여 에이전트 실행에 전달
      reject(new DOMException('사용자 확인 작업을 중단했습니다.', 'AbortError'))
    }

    // 답변 처리 함수에서 접근할 수 있도록 현재 질문의 Promise와 정리 콜백 저장
    pendingAnswer = {
      questionId: question.id,
      resolve,
      reject,
      cleanup: () => signal.removeEventListener('abort', abort),
      continued,
    }

    // 중단 이벤트를 한 번만 처리하도록 리스너 등록
    signal.addEventListener('abort', abort, { once: true })
  })

/**
 * 대기 질문에 입력한 사용자 답변의 유효성을 검증하고 에이전트 실행에 전달
 * 질문 기록과 대화 상태를 갱신하고 첨부를 사용자 메시지에 연결한 뒤 이어지는 추론 실행
 *
 * @param id 사용자가 응답한 질문 식별자
 * @param answer 질문 카드 또는 채팅 입력란에서 구성한 응답 데이터
 */
const answerQuestion = (id: string, answer: AgentAnswer) => {
  // 현재 화면의 대기 질문 정보와 Promise 처리 정보 참조
  const waiting = awaiting.value,
    pending = pendingAnswer
  // 현재 대기 중인 질문과 일치하지 않거나 이미 처리된 답변은 무시
  if (!waiting || !pending || waiting.question.id !== id || pending.questionId !== id) return

  // 첨부 이미지 준비가 완료되기 전에는 답변 전송을 차단하여 자료 누락 방지
  if (attaching.value) {
    error.value = '첨부 파일을 준비하고 있습니다. 잠시 후 답변을 보내 주세요.'
    return
  }

  try {
    // 질문 정의에 따라 전달된 답변의 필수 입력 및 형식 검증
    const checked = validateAgentAnswer(waiting.question, answer)

    // 응답 메시지 내에서 실제로 갱신할 질문 카드 기록 조회
    const record = messages.value
      .find((message) => message.id === waiting.messageId)
      ?.questions?.find((item) => item.question.id === id)

    // 검증된 답변을 사용자 화면의 요약 문구로 변환
    const summary = answerSummary(waiting.question, checked)

    // 질문 기록이 존재할 때 건너뛰기 또는 답변 완료 상태와 요약 반영
    if (record) {
      record.state = checked.status === 'skipped' ? 'skipped' : 'answered'
      record.summary = summary
    }

    // 답변 완료로 더 이상 필요 없는 중단 이벤트 정리
    pending.cleanup()

    // 대기 중인 질문과 Promise 참조를 해제하고 실행 단계를 추론 진행으로 복원
    pendingAnswer = undefined
    awaiting.value = undefined
    phase.value = 'running'

    // 성공적으로 답변을 제출한 경우 이전 오류 초기화
    error.value = ''

    // 사용자 답변 내용을 새로운 메시지로 추가하고 대기 첨부 연결
    const answerId = addMessage('user', summary)
    const [photo] = consumeAttachments(answerId)
    if (photo?.drawing) applyDrawingAttachment(photo.drawing)

    // 후속 AI 응답 메시지를 준비한 뒤 원래 질문 Promise를 완료하여 도구 실행 재개
    pending.continued()
    pending.resolve(checked)
  } catch (cause) {
    // 답변 검증 또는 처리 실패 원인을 표시하여 재입력 가능 상태 유지
    error.value = cause instanceof Error ? cause.message : String(cause)
  }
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
  if (message) message.images = images.map(({ name, visionImage }) => ({ name, data: visionImage }))

  pendingImages.value = []
  return images
}

/**
 * 채팅 입력 내용을 정리하고 현재 대화 실행 상태에 따라 사용자 확인 질문의 답변 제출 또는 새 추론 요청 실행
 * 빈 입력과 첨부 준비 중인 입력 및 외부 작업 중 새 추론 요청 차단
 *
 * @returns 답변 처리 또는 추론 요청 흐름이 완료되는 비동기 작업
 */
const handleSendMessage = async () => {
  // 입력 앞뒤 공백을 제거한 사용자 요청 문자열
  const question = prompt.value.trim()

  // 유효한 입력이 없거나 첨부가 준비 중이면 전송하지 않도록 검증
  if (!question || attaching.value) return

  // 사용자 확인 질문이 대기 중이면 새 작업이 아닌 기존 질문에 대한 자유 입력 답변으로 처리
  if (awaiting.value) {
    // 중복 답변 전송을 피하기 위해 채팅 입력란 초기화
    prompt.value = ''

    // 자유 입력 내용을 질문 답변 공통 데이터 형식으로 구성하여 검증 함수에 전달
    answerQuestion(awaiting.value.question.id, {
      status: 'answered',
      text: question,
      values: {},
      units: {},
    })

    return
  }

  // 외부 편집 작업 진행 중에는 새로운 에이전트 실행 시작 차단
  if (props.busy) return

  // 입력된 요청으로 새로운 에이전트 추론 시작
  await runConversationTurn(question)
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
  if (controller) cancel('새 메시지를 반영하기 위해 이전 작업을 중단했습니다.')

  // 현재 대화에 속한 요청인지 확인하기 위해 시작 시 대화 번호 보관
  const sequence = conversationSequence
  // 추론과 하위 도구 및 확인 질문에 공유할 새 중단 컨트롤러 생성
  const request = new AbortController()

  // 현재 요청 컨트롤러를 등록하고 대화 실행 상태와 오류 및 입력값 초기화
  controller = request
  phase.value = 'running'
  error.value = ''
  prompt.value = ''

  // 사용자 요청을 대화 기록에 추가하고 도면 연결에 사용할 메시지 식별자 보관
  const context = messages.value
    .slice(-6)
    .filter((item) => item.content)
    .map((item) => `${item.role}: ${item.content}`)
    .join('\n')
    .slice(-3500)
  const project = editor.projectToken
  const revision = editor.mapRevision
  const followsGlb = !!messages.value.at(-1)?.glb
  const userId = addMessage('user', question)

  // 재생성 요청은 기존 결과의 사진을 사용하고 작성 중인 첨부는 보존
  const sentImages = regenerate ? [] : consumeAttachments(userId)

  /**
   * 추론 시작 또는 질문 답변 직후에 새 AI 응답 메시지를 생성
   * 진행 상태를 갱신할 메시지 식별자를 등록하고 도구 실행 기록 초기화
   *
   * @returns 새로 생성되어 대화 목록에 등록된 AI 응답 메시지
   */
  const createLoadingReply = () => {
    // 본문이 비어 있는 응답 생성 중 메시지의 고유 식별자 생성
    const id = addMessage('assistant', '', 'loading')
    // 생성된 반응형 대화 메시지 참조 조회
    const message = messages.value.find((item) => item.id === id)!
    // 현재 실행에서 진행 상태를 반영할 활성 메시지 식별자 등록
    activeReplyId = id
    // 도구별 진행 기록을 누적할 작업 배열 초기화
    message.tasks = []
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
  const isCurrentRequest = () => controller === request && !request.signal.aborted

  /**
   * 유효한 현재 추론 요청에 한하여 응답 메시지의 진행 문구 변경
   * 새 요청을 시작하거나 취소한 뒤 도착한 이전 요청의 진행 알림 반영 방지
   *
   * @param message 현재 추론 또는 도구 실행의 진행 안내 문구
   */
  const progress = (message: string) => {
    // 현재 요청이 유효한 경우에만 AI 응답을 로딩 상태의 진행 문구로 갱신
    if (isCurrentRequest()) updateMessage(reply.id, message, 'loading')
  }

  try {
    const drafts = messages.value.flatMap(({ glb }) => (glb ? [glb] : [])).slice(-8)
    if (
      regenerate ||
      (glbAvailable.value &&
        needsGlbAnalysis(
          question,
          sentImages.length,
          drafts.map(({ name }) => name),
          followsGlb,
        ))
    ) {
      const previous = regenerate ?? latestGlb.value?.id
      const model = await requestGlbTurn(
        {
          prompt: question,
          model: selectedModel.value || undefined,
          context,
          previous,
          drafts: drafts.map(({ id }) => id),
          images: sentImages.length
            ? sentImages.map(({ name, visionImage }) => ({
                name: name.slice(0, 255),
                data: visionImage,
              }))
            : undefined,
          regenerate: !!regenerate,
        },
        request.signal,
        (step) => {
          if (step !== 'routing' && isCurrentRequest()) modelingController = request
          progress(glbSteps[step])
        },
      )
      if (!isCurrentRequest()) return
      if (model) {
        latestGlb.value = model
        const resultMessage =
          model.previous && !regenerate
            ? model.warnings.length
              ? '수정한 GLB를 별도 버전으로 생성했습니다. 확인이 필요한 항목은 결과 카드에 표시했습니다.'
              : '수정한 GLB를 별도 버전으로 생성했습니다.'
            : model.warnings.length
              ? 'GLB를 생성했습니다. 추가로 확인할 형상은 결과 카드에 표시했습니다.'
              : 'GLB 모델을 생성했습니다.'
        reply.glb = model
        reply.glbProject = project
        reply.glbRevision = revision
        updateMessage(reply.id, resultMessage)
        const exchange: AssistantHistory[] = [
          { role: 'user', content: question },
          { role: 'assistant', content: `GLB 생성 완료: ${model.name}` },
        ]
        history.value = [...history.value, ...exchange].slice(-30)
        return
      }
    }
    // 맵 도면 처리에는 명시적으로 선택한 단일 이미지 적용
    if (sentImages.length > 1)
      throw new Error(
        '여러 사진은 GLB 모델 생성 요청에 사용할 수 있습니다. 맵 도면은 한 장만 첨부하세요.',
      )
    const source = sentImages[0]
    if (source) {
      const drawing = source.drawing ?? (await prepareDrawing(source.file))
      if (!isCurrentRequest()) return
      applyDrawingAttachment(drawing)
    }

    // 자동 실행 범위를 이번 대화의 빈 문서와 직접 생성한 미편집 초안으로 제한
    const map = editor.document
    const drawing = traceDocument === map ? attachment.value : undefined
    const trace = drawing ? parseDrawingRequest(question) : undefined
    const [marked, secondary] = drawing && trace ? rankedDrawingColors(drawing) : []
    const blank =
      !map.drawing &&
      !map.layout &&
      !map.areas &&
      !map.nodes.length &&
      !map.edges.length &&
      !map.ports.length &&
      !map.portGroups?.length &&
      !map.shapes?.length
    const traceMarkedRoute =
      drawing &&
      marked &&
      marked.pixels >= drawing.analysisWidth * drawing.analysisHeight * 0.01 &&
      marked.pixels >= (secondary?.pixels ?? 0) * 1.5 &&
      !editor.readOnly &&
      (blank || map.drawing?.id === drawing.id) &&
      !facility.document.instances.length &&
      !facility.document.assets.length &&
      !facility.document.floors?.length &&
      !facility.document.floorMarkings?.length

    // 대화의 치수와 포트 요청은 직접 선택한 도구에만 연결
    const initialTool = traceMarkedRoute && marked
      ? { function: { name: 'generate_drawing_map', arguments: { drawingColor: marked.color } } }
      : undefined

    // 대화 이력과 현재 맵 문맥 및 도구 실행 콜백을 제공하여 에이전트 실행
    const answer = await runAgent({
      // 현재 사용자가 전송한 자연어 요청
      question,
      // 사용자가 선택한 추론 모델 전달 또는 서비스 기본 모델 사용
      model: selectedModel.value || undefined,
      // 기존 대화 문맥을 유지하기 위한 구조화된 이력 전달
      history: history.value,
      // 추론 및 내부 작업에 동일한 중단 신호 전달
      signal: request.signal,
      initialTool,
      // 도구 실행 시점의 최신 맵과 첨부 도면 및 CAD 요약 문맥 조회
      context: () => agentContext(attachment.value, cadAttachment.value),
      // 에이전트의 확인 요청을 질문 카드와 비동기 사용자 응답 대기 흐름으로 연결
      ask: (confirmation, signal) =>
        waitForAnswer(confirmation, signal, reply.id, () => {
          // 사용자 질문 답변 완료 이후 후속 응답을 기록할 메시지 생성
          reply = createLoadingReply()
        }),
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
        // 공통 도구 실행 모듈에 현재 요청과 편집 기능 연결 정보 전달
        const result = await executeAgentTool(call, request, {
          trace: call === initialTool ? trace : undefined,
          // 도구 실행 중 최신 맵과 이미지 및 CAD 첨부 문맥 조회
          context: () => agentContext(attachment.value, cadAttachment.value),
          // 원본 도면이 필요한 도구에서만 현재 도면 첨부를 조회하거나 복원
          drawing: requireDrawing,
          // 에이전트에서 발생한 내부 맵 변경을 사용자 직접 편집과 구분하는 플래그 제어
          internal: (value) => {
            internalDrawingChange = value
          },
          // 맵 생성 완료와 화면 좌표 이동을 부모 컴포넌트 이벤트로 전달
          generated: () => emit('generated'),
          focus: (point) => emit('focus', point),
          // 진행 안내 및 검증 결과와 도면 설정을 도구 실행 문맥에 제공
          progress,
          findings,
          settings: drawingSettings.value,
        })
        if (call === initialTool) traceDocument = editor.document
        // 도구 실행 결과에 따른 화면 갱신을 기다린 이후 에이전트에 결과 전달
        await nextTick()
        return result
      },
      progress,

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
        // 도구 실행 시작 시 작업 기록을 추가하고 현재 작업 참조 갱신
        if (state === 'running') {
          reply.tasks!.push({ name: toolLabel(name), state, summary: '' })
          activeTask = reply.tasks!.at(-1)
          // 사용자가 이해할 수 있는 제목으로 실행 중인 작업 안내 표시
          progress(`${toolLabel(name)} 중…`)
          // 후속 상태 알림에 따라 최근 작업의 실행 상태와 결과 요약 변경
        } else if (activeTask) {
          activeTask.state = state
          activeTask.summary = summary ?? ''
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
        if (sequence === conversationSequence && (controller === request || !controller))
          history.value = conversationHistory
      },
    })
    // 추론 도중 취소되거나 새 요청으로 교체된 응답은 화면에 반영하지 않도록 확인
    if (!isCurrentRequest()) return
    // 정상적인 응답을 수신한 경우 서비스 연결 성공 상태 반영
    connected.value = true
    // 현재 AI 응답의 본문을 최종 추론 결과로 교체
    updateMessage(reply.id, answer)
  } catch (cause) {
    // 현재 요청에 해당하는 오류만 대화 내역에 표시하고 이전 요청의 오류는 무시
    if (isCurrentRequest())
      updateMessage(reply.id, cause instanceof Error ? cause.message : String(cause), 'error')
  } finally {
    if (modelingController === request) modelingController = undefined
    // 현재 컨트롤러가 종료되는 요청과 동일할 때만 실행 상태와 응답 참조 초기화
    if (controller === request) {
      controller = undefined
      activeReplyId = undefined
      phase.value = 'idle'
    }
  }
}

/** 현재 프로젝트에서 생성한 모델만 기존 등록 화면으로 전달 */
const canApplyGlb = (message: ChatMessage) =>
  !editor.readOnly &&
  editor.document.units !== 'px' &&
  message.glbProject === editor.projectToken &&
  message.glbRevision === editor.mapRevision

/** 저장 및 등록 작업의 오류를 사용자에게 표시 */
const useGlbResult = async (message: ChatMessage, action: 'save' | 'register' | 'place') => {
  if (!message.glb || !window.desktop) return
  error.value = ''
  try {
    if (action === 'save') {
      await window.desktop.glbSave?.(message.glb.id)
      return
    }
    if (!canApplyGlb(message) || props.busy) return
    const data = await window.desktop.glbRead?.(message.glb.id)
    if (data && canApplyGlb(message) && !props.busy)
      emit(
        'importGlb',
        new File([data.bytes], message.glb.fileName, { type: 'model/gltf-binary' }),
        action === 'place',
      )
  } catch (cause) {
    error.value = glbError(cause)
  }
}

/** 이전 요청과 참조 이미지를 사용해 모델 재생성 */
const rerunGlb = (result?: GlbResult) => {
  if (result) void runConversationTurn(`${result.name} 다시 생성`, result.id)
}

/** 단일 미리보기 팝업을 선택 모델 결과에 연결 */
const openGlbPreview = (result: GlbResult) => {
  glbPreview.value = result
  glbPreviewOpen.value = true
}

/** 선택한 생성 결과의 참조 사진 비교 창 표시 */
const openGlbComparison = (result: GlbResult) => {
  glbCompare.value = result
  glbCompareOpen.value = true
}

/**
 * 맵이나 설비 상태를 사용자가 직접 변경한 경우 진행 중인 추론 중단
 * 에이전트 및 도면 동기화에서 발생한 내부 변경은 취소 대상으로 처리하지 않도록 구분
 */
const invalidate = () => {
  if (traceDocument !== editor.document) traceDocument = undefined
  if (controller && controller === modelingController) return
  // 내부 편집 표시가 없는 문서 변경은 기존 관찰 문맥이 오래된 것으로 판단하여 실행 취소
  if (!internalDrawingChange)
    cancel('맵이 변경되어 진행 중인 작업을 중단했습니다. 현재 상태에서 이어서 요청할 수 있습니다.')
}

/**
 * 현재 대화와 추론 및 첨부 작업을 초기화하여 새로운 채팅 시작
 * 대화 및 첨부 요청 번호를 증가시켜 종료되지 않은 이전 비동기 작업의 결과 반영 방지
 */
const newConversation = () => {
  // 기존 추론의 대화 이력 반영을 차단하고 새 안내 문구 선택을 유도하는 카운터 증가
  conversationSequence++
  greetingVersion.value++
  // 기존 추론 및 사용자 확인 질문 취소
  cancel()
  // 화면 메시지와 에이전트 대화 이력 및 입력 오류 초기화
  messages.value = []
  copiedMessageId.value = undefined
  latestGlb.value = undefined
  glbPreviewOpen.value = false
  glbCompareOpen.value = false
  history.value = []
  prompt.value = ''
  error.value = ''
  // 진행 중이던 이전 첨부 결과를 무효화하고 이미지 및 CAD 첨부 상태 초기화
  attachmentSequence++
  traceDocument = undefined
  attachment.value = undefined
  pendingImages.value = []
  cadAttachment.value = undefined
  attaching.value = false
}

/**
 * 채팅 입력란의 Enter 키를 메시지 전송으로 연결
 * 한글 IME 조합 중이거나 Shift 키로 줄바꿈을 입력하는 경우 기본 동작 보존
 *
 * @param event 채팅 입력란에서 발생한 키보드 이벤트
 */
const composeKey = (event: KeyboardEvent) => {
  // IME 조합 상태와 조합 관련 키 코드 및 Shift 조합을 확인하여 전송 이벤트 제외
  if (event.isComposing || event.keyCode === 229 || event.shiftKey) return
  // 일반 Enter 입력은 기본 줄바꿈 대신 채팅 전송으로 처리
  event.preventDefault()
  void handleSendMessage()
}

// 맵 문서와 설비 문서 및 읽기 전용 여부가 변경되는 즉시 진행 중인 추론의 관찰 문맥 무효화
watch(() => [editor.document, facility.document, editor.readOnly], invalidate, { flush: 'sync' })

// 다른 프로젝트에서는 이전 대화의 설계 문맥과 배치 권한 사용 차단
watch(
  () => [editor.projectToken, editor.mapRevision],
  () => {
    latestGlb.value = undefined
    if (controller && controller === modelingController)
      cancel('프로젝트가 변경되어 모델 생성을 중단했습니다.')
  },
  { flush: 'sync' },
)

// AI 패널이 열리는 시점에 서비스 연결 및 모델 정보 확인
watch(open, (value) => {
  if (value) void connect()
})

// 대화 목록이 비어 있고 패널이 열린 경우 안내 문구를 선택하고 타이핑 효과를 실행하는 감시 등록
watch(
  [open, () => messages.value.length === 0, greetingVersion],
  ([visible, empty], _, onCleanup) => {
    // 패널이 닫혀 있거나 대화 기록이 존재하면 안내 문구 갱신 생략
    if (!visible || !empty) return
    // 직전에 표시한 문구를 선택 후보에서 제외하기 위한 후보 개수 계산
    const choices = greetings.length - Number(greetingIndex >= 0)
    // 유효한 후보 범위에서 무작위 문구 인덱스 선택
    const index = Math.floor(Math.random() * choices)
    // 직전 문구 인덱스를 건너뛰도록 선택 위치 보정
    greetingIndex = greetingIndex >= 0 && index >= greetingIndex ? index + 1 : index
    // 현재 표시할 전체 안내 문구와 문자 단위 배열 생성
    greeting.value = greetings[greetingIndex]!
    const characters = Array.from(greeting.value)
    // 시스템의 모션 감소 설정을 존중하여 타이핑 효과 없이 전체 안내 문구 표시
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      typedGreeting.value = greeting.value
      return
    }

    // 타이핑 효과 시작 전에 출력 문구 초기화
    typedGreeting.value = ''
    // 다음에 출력할 문자 위치를 추적하는 카운터
    let count = 0
    // 일정한 간격마다 한 문자씩 출력하고 모든 문자가 표시되면 타이머 종료
    const timer = window.setInterval(() => {
      typedGreeting.value += characters[count++]
      if (count === characters.length) window.clearInterval(timer)
    }, 45)
    // 감시 대상 변경 또는 컴포넌트 정리 시 남은 타이머 제거
    onCleanup(() => window.clearInterval(timer))
  },
  { immediate: true },
)

// 메시지 본문과 상태 및 도구 진행 기록과 패널 표시 상태가 변경되면 최신 대화 위치로 자동 스크롤
watch(
  () => [
    messages.value.map(
      (message) => `${message.content}${message.state}${message.tasks?.map((task) => task.state)}`,
    ),
    sending.value,
    awaiting.value?.question.id,
    open.value,
  ],
  scrollLatest,
  // 메시지 렌더링이 반영된 이후 스크롤 처리가 실행되도록 후처리 감시 적용
  { flush: 'post' },
)

// 컴포넌트 해제 시 진행 중인 추론과 질문 대기를 중단하여 비동기 작업 정리
onBeforeUnmount(() => {
  attachmentSequence++
  cancel()
})
</script>

<template>
  <!-- 맵 편집 화면과 함께 사용하는 비모달 AI 대화 패널이며 키보드 이벤트 전파 차단과 도면 붙여넣기 및 드롭 처리 -->
  <v-sheet
    v-show="open"
    tag="aside"
    class="assistant-panel flex-column flex-shrink-0"
    data-testid="ai-assistant"
    aria-label="AI 작업 도우미"
    @keydown.stop
    @paste="pasteDrawing"
    @dragover.prevent
    @drop="dropDrawing"
  >
    <!-- 서비스 상태와 대화 관리 도구 -->
    <v-sheet
      tag="header"
      class="assistant-header d-flex align-center ga-2 px-3 py-2 flex-shrink-0 border-b"
    >
      <v-sheet
        color="transparent"
        class="flex-grow-1 overflow-hidden"
      >
        <strong class="d-block text-truncate text-body-2 font-weight-medium">AI 에이전트</strong>

        <span
          class="connection-state d-block text-caption"
          :class="connected ? 'connected text-success' : 'text-medium-emphasis'"
          role="status"
        >
          {{ checking ? '연결 확인 중' : connected ? '사용 가능' : '연결 확인 필요' }}
        </span>
      </v-sheet>

      <v-btn
        class="chat-icon-button flex-shrink-0"
        variant="text"
        size="small"
        width="32"
        height="32"
        rounded="circle"
        :icon="[mdiCogOutline]"
        title="AI 에이전트 설정"
        aria-label="AI 에이전트 설정"
        data-testid="ai-settings"
        :disabled="sending"
        @click="openSettings"
      />

      <v-btn
        class="chat-icon-button flex-shrink-0"
        variant="text"
        size="small"
        width="32"
        height="32"
        rounded="circle"
        :icon="[mdiChatPlusOutline]"
        title="새 대화"
        aria-label="새 대화"
        data-testid="ai-new-chat"
        @click="newConversation"
      />

      <v-btn
        class="chat-icon-button flex-shrink-0"
        variant="text"
        size="small"
        width="32"
        height="32"
        rounded="circle"
        :icon="[mdiClose]"
        title="닫기"
        aria-label="AI 대화 닫기"
        @click="open = false"
      />
    </v-sheet>

    <!-- 대화 목록의 스크롤과 화면 낭독용 요소의 위치 기준 관리 -->
    <div
      ref="conversation"
      class="conversation position-relative flex-grow-1 px-4 py-5 overflow-y-auto overflow-x-hidden"
      :class="{ 'conversation-empty d-flex align-center justify-center': !messages.length }"
      role="log"
      aria-label="AI 대화 내용"
      aria-live="polite"
      aria-relevant="additions text"
      data-testid="ai-conversation"
    >
      <!-- 대화 기록이 없는 경우에만 표시하는 초기 안내 및 타이핑 효과 -->
      <v-sheet
        v-if="!messages.length"
        color="transparent"
        class="empty-chat d-flex flex-column align-center text-center ga-3 py-3 px-1"
        data-testid="ai-greeting"
      >
        <v-icon
          class="empty-chat-icon"
          color="primary"
          :icon="[mdiCreation]"
          size="32"
          aria-hidden="true"
        />
        <strong class="empty-chat-greeting">
          <span class="d-sr-only">{{ greeting }}</span>
          <span
            class="empty-chat-placeholder"
            aria-hidden="true"
          >
            {{ greeting }}
          </span>
          <span
            class="empty-chat-typed"
            aria-hidden="true"
          >
            {{ typedGreeting }}
          </span>
        </strong>
      </v-sheet>

      <!-- 메시지의 역할과 처리 상태를 기준으로 구분하여 대화 내역 렌더링 -->
      <v-sheet
        v-for="message in messages"
        :key="message.id"
        tag="article"
        class="chat-message mb-5"
        :class="[
          message.role,
          {
            'w-100': message.role === 'assistant',
            'ms-auto py-2 px-3 rounded-xl': message.role === 'user',
            'text-caption text-medium-emphasis': message.role === 'system',
          },
        ]"
        :data-role="message.role"
        :data-state="message.state"
      >
        <!-- 시스템 메시지를 제외한 사용자 및 에이전트 작성자 표시 -->
        <span
          v-if="message.role !== 'system'"
          class="message-author d-sr-only"
        >
          {{ message.role === 'user' ? '나' : 'AI 에이전트' }}
        </span>

        <!-- 사용자 메시지와 함께 전송된 사진 미리보기 -->
        <v-sheet
          v-if="message.images?.length"
          class="d-flex flex-wrap ga-2 mb-2"
          color="transparent"
        >
          <v-img
            v-for="(image, index) in message.images"
            :key="index"
            :src="image.data"
            :alt="image.name"
            :title="image.name"
            :max-width="message.images.length === 1 ? undefined : 76"
            :max-height="message.images.length === 1 ? 160 : 64"
            class="drawing-thumbnail rounded-md bg-white"
            data-testid="sent-ai-image"
          />
        </v-sheet>

        <!-- 현재 작업의 진행 상태 표시 -->
        <v-progress-linear
          v-if="message.state === 'loading'"
          color="primary"
          height="2"
          indeterminate
          rounded
          class="mb-2"
          aria-label="응답 생성 중"
        />

        <!-- 응답 본문과 로딩 및 오류 메시지 표시 -->
        <p
          class="message-content ma-0 text-body-2"
          :class="{ 'message-error text-error': message.state === 'error' }"
          :data-testid="
            message.role === 'assistant'
              ? message.state === 'error'
                ? 'ai-error'
                : 'ai-answer'
              : undefined
          "
        >
          {{ message.content || (message.state === 'loading' ? '요청을 분석하고 있습니다…' : '') }}
        </p>
        <GlbResultCard
          v-if="message.glb"
          class="mt-3"
          :result="message.glb"
          :busy="props.busy || phase === 'running'"
          :can-apply="canApplyGlb(message)"
          @preview="openGlbPreview(message.glb)"
          @save="useGlbResult(message, 'save')"
          @compare="openGlbComparison(message.glb)"
          @regenerate="rerunGlb(message.glb)"
          @apply="useGlbResult(message, $event ? 'place' : 'register')"
        />

        <!-- 에이전트가 추가 정보 확인을 위해 요청한 질문 카드 및 사용자 응답 처리 -->
        <AgentQuestionCard
          v-for="record in message.questions ?? []"
          :key="record.question.id"
          :question="record.question"
          :state="record.state"
          :summary="record.summary"
          @answer="answerQuestion(record.question.id, $event)"
          @cancel="cancel()"
        />
        <!-- 에이전트 내부 도구 실행 단계와 결과를 펼쳐 볼 수 있는 작업 내역 -->
        <details
          v-if="message.tasks?.length"
          class="task-log mt-2 text-caption text-medium-emphasis"
        >
          <summary>작업 내역 {{ message.tasks.length }}건</summary>
          <p
            v-for="(task, index) in message.tasks"
            :key="index"
            class="text-caption mt-2"
          >
            <strong>{{ task.name }}</strong>
            ·
            {{
              task.state === 'cancelled'
                ? '중단됨'
                : task.state === 'waiting'
                  ? '답변 대기'
                  : task.state === 'running'
                    ? '진행 중'
                    : task.state === 'error'
                      ? '확인 필요'
                      : '완료'
            }}
            <span
              v-if="task.summary"
              class="d-block"
            >
              {{ task.summary }}
            </span>
          </p>
        </details>
        <!-- 로딩 이외의 메시지 처리 상태에 대한 사용자 안내 -->
        <span
          v-if="message.state && message.state !== 'loading'"
          class="message-state text-caption text-medium-emphasis d-block mt-2"
        >
          {{ messageStates[message.state] }}
        </span>

        <!-- 완료된 AI 응답의 본문 복사 -->
        <v-sheet
          v-if="message.role === 'assistant' && message.content && message.state !== 'loading'"
          color="transparent"
          class="d-flex align-center ga-1 mt-1"
        >
          <v-btn
            class="chat-icon-button flex-shrink-0"
            variant="text"
            size="x-small"
            width="28"
            height="28"
            rounded="circle"
            :icon="[copiedMessageId === message.id ? mdiCheck : mdiContentCopy]"
            :title="copiedMessageId === message.id ? '복사 완료' : '응답 복사'"
            :aria-label="copiedMessageId === message.id ? '복사 완료' : '응답 복사'"
            @click="copyMessage(message)"
          />
        </v-sheet>
      </v-sheet>
    </div>

    <!-- 도면 첨부 또는 맵 도면이 존재하는 경우 노출되는 인식 객체 수정과 곡선 편집 및 검증 도구 -->
    <DrawingTools
      v-if="showTools && (attachment || editor.document.drawing)"
      v-model="drawingSettings"
      :map="editor.document"
      :findings="findings"
      :disabled="sending || busy || editor.readOnly"
      @patch="patchDrawingObject"
      @recognize="drawingTask('도면의 설비와 포트 및 문자를 다시 인식해줘')"
      @round="drawingTask('도면 경로의 모서리에 곡선을 만들어줘')"
      @verify="drawingTask('도면 맵의 통로 폭과 설비 간섭을 검사해줘')"
      @focus="emit('focus', $event)"
    />
    <!-- 오류 및 첨부 정보와 채팅 작성 및 전송 버튼을 포함하는 입력 영역 -->
    <v-sheet
      color="transparent"
      class="chat-composer px-3 pb-3 pt-2 flex-shrink-0"
    >
      <!-- 서비스 연결과 사용자 요청 또는 도면 준비 중 발생한 오류 표시 -->
      <v-alert
        v-if="error"
        type="error"
        variant="tonal"
        density="compact"
        class="connection-error text-caption mb-2"
        role="alert"
      >
        {{ error }}
      </v-alert>

      <!-- 이미지 또는 DWG 도면을 선택하기 위한 숨겨진 파일 입력 요소 -->
      <input
        ref="fileInput"
        type="file"
        accept="image/png,image/jpeg,image/webp,.dwg"
        multiple
        class="d-none"
        data-testid="drawing-file"
        @change="chooseDrawing"
      />

      <!-- 파일 분석 준비가 완료되기 전까지 표시하는 작업 안내 -->
      <v-sheet
        v-if="attaching"
        color="transparent"
        class="text-caption mb-2"
        role="status"
      >
        <v-progress-linear
          indeterminate
          color="primary"
          class="mb-1"
          rounded
        />
        첨부 파일을 준비하고 있습니다…
      </v-sheet>

      <!-- 첨부 미리보기와 메시지 입력 및 실행 도구를 하나의 패널로 구성 -->
      <v-sheet
        class="chat-input d-flex flex-column rounded-xl pa-2 ga-1"
        role="group"
        aria-label="AI 메시지 작성"
      >
        <!-- 사진 이름과 미리보기 및 개별 첨부 제거 -->
        <v-sheet
          v-if="pendingImages.length"
          class="d-flex flex-column ga-1 overflow-y-auto mb-2"
          color="transparent"
          max-height="168"
          aria-label="첨부할 이미지"
        >
          <v-sheet
            v-for="image in pendingImages"
            :key="image.id"
            class="drawing-attachment d-flex align-center ga-2 px-2 py-1"
            color="transparent"
            border
            rounded="lg"
            data-testid="drawing-attachment"
          >
            <v-img
              :src="image.visionImage"
              :alt="image.name"
              class="attachment-preview flex-shrink-0 bg-white"
              width="42"
              height="42"
              max-width="42"
              rounded="md"
              eager
            />
            <v-sheet
              class="flex-grow-1 overflow-hidden"
              color="transparent"
            >
              <span
                class="d-block text-truncate text-caption"
                :title="image.name"
              >
                {{ image.name }}
              </span>
              <span class="text-caption text-medium-emphasis">
                {{ image.width }} × {{ image.height }}
              </span>
            </v-sheet>
            <v-btn
              class="chat-icon-button flex-shrink-0"
              variant="text"
              rounded="circle"
              size="small"
              :icon="[mdiClose]"
              :title="`${image.name} 첨부 제거`"
              :aria-label="`${image.name} 첨부 제거`"
              :disabled="attaching"
              @click="removePendingImage(image.id)"
            />
          </v-sheet>
        </v-sheet>
        <!-- DWG 파일의 객체 요약 정보와 첨부 해제 기능 표시 -->
        <v-sheet
          v-if="cadAttachment"
          class="drawing-attachment d-flex align-center ga-3 mb-3 pa-2"
          color="transparent"
          border
          rounded="lg"
          data-testid="cad-attachment"
        >
          <v-icon
            :icon="[mdiAttachment]"
            size="24"
          />
          <v-sheet
            class="flex-grow-1 overflow-hidden"
            color="transparent"
          >
            <span
              class="d-block text-truncate text-caption"
              :title="cadAttachment.name"
            >
              {{ cadAttachment.name }}
            </span>
            <span class="text-caption text-medium-emphasis">
              DWG · 객체 {{ cadAttachment.entityCount.toLocaleString() }}개 · 전송 시 도면 요약 포함
            </span>
          </v-sheet>
          <v-btn
            class="chat-icon-button flex-shrink-0"
            variant="text"
            rounded="circle"
            size="small"
            width="32"
            height="32"
            :icon="[mdiClose]"
            title="DWG 첨부 제거"
            aria-label="DWG 첨부 제거"
            :disabled="sending"
            @click="cadAttachment = undefined"
          />
        </v-sheet>

        <!-- 공통 입력 필드 스타일과 분리하고 한글 조합 및 Enter 전송을 유지하는 입력창 -->
        <textarea
          id="ai-request"
          v-model="prompt"
          class="chat-textarea d-block w-100 px-2 py-2 ma-0 text-body-2"
          data-testid="ai-prompt"
          aria-label="AI 메시지 입력"
          rows="1"
          maxlength="4000"
          :placeholder="
            awaiting
              ? '답변하거나 요청을 바꿔 주세요'
              : sending
                ? '추가 지시 입력 시 현재 작업을 중단합니다'
                : '메시지를 입력하세요'
          "
          @keydown.enter="composeKey"
        />

        <!-- 첨부와 도면 도구 및 현재 모델과 전송 제어 -->
        <v-sheet
          color="transparent"
          class="d-flex align-center ga-1"
          role="group"
          aria-label="메시지 작성 도구"
        >
          <v-btn
            type="button"
            class="chat-icon-button flex-shrink-0"
            variant="text"
            rounded="circle"
            size="small"
            width="32"
            height="32"
            :icon="[mdiPlus]"
            :title="`파일 첨부 · GLB 사진 최대 ${MAX_GLB_REFERENCE_IMAGES}장`"
            aria-label="파일 첨부"
            :disabled="(sending && !awaiting) || attaching"
            data-testid="attach-drawing"
            @click="fileInput?.click()"
          />

          <v-btn
            v-if="attachment || pendingImages.length === 1 || editor.document.drawing"
            type="button"
            class="chat-icon-button flex-shrink-0"
            :variant="showTools ? 'tonal' : 'text'"
            :color="showTools ? 'primary' : undefined"
            rounded="circle"
            size="small"
            width="32"
            height="32"
            :icon="[mdiImageEditOutline]"
            title="도면 편집 도구"
            aria-label="도면 편집 도구"
            :aria-pressed="showTools"
            @click="showTools = !showTools"
          />

          <v-spacer />

          <v-btn
            type="button"
            class="chat-model-button text-none text-caption px-2"
            variant="text"
            rounded="pill"
            size="small"
            :append-icon="[mdiChevronDown]"
            :disabled="sending"
            :title="selectedModel || 'AI 모델 설정'"
            aria-label="AI 모델 설정"
            @click="openSettings"
          >
            <span
              class="text-truncate"
              data-testid="ai-selected-model"
            >
              {{ selectedModel || '모델 선택' }}
            </span>
          </v-btn>

          <v-btn
            v-if="sending"
            type="button"
            class="chat-round-action flex-shrink-0"
            variant="tonal"
            color="error"
            rounded="circle"
            size="small"
            width="36"
            height="36"
            :icon="[mdiStop]"
            title="작업 중단"
            aria-label="작업 중단"
            data-testid="ai-cancel"
            @click="cancel()"
          />

          <v-btn
            v-show="!sending || prompt.trim()"
            type="button"
            class="chat-round-action flex-shrink-0"
            color="primary"
            variant="flat"
            rounded="circle"
            size="small"
            width="36"
            height="36"
            :icon="[mdiArrowUp]"
            title="메시지 보내기"
            aria-label="보내기"
            data-testid="ai-send"
            :disabled="!prompt.trim() || (busy && !awaiting) || attaching"
            @click="handleSendMessage"
          />
        </v-sheet>
      </v-sheet>
    </v-sheet>
  </v-sheet>
  <!-- 헤더 설정 버튼과 연결하는 공통 AI 설정 팝업 -->
  <AssistantSettings
    v-if="settingsOpen"
    v-model="settingsOpen"
    :models="models"
    :selected="selectedModel"
    :loading="checking"
    :model-error="modelError"
    @select="selectModel"
    @server-applied="syncAssistantStatus"
  />
  <GlbComparisonDialog
    v-if="glbCompareOpen && glbCompare"
    v-model="glbCompareOpen"
    :result="glbCompare"
  />
  <GlbPreviewDialog
    v-if="glbPreviewOpen"
    v-model="glbPreviewOpen"
    :result="glbPreview"
    :dark="editor.colorMode === 'dark'"
  />
</template>

<style scoped lang="scss">
// 패널의 가변 너비 및 기존 애플리케이션 테마 유지
// v-show의 인라인 display 제어를 보존하기 위한 일반 display 설정
.assistant-panel {
  display: flex;
  width: clamp(340px, 27vw, 420px);
  min-height: 0;
  color: var(--text);
  background: var(--surface);
  border-left: 1px solid var(--app-border);
  box-shadow: -8px 0 32px color-mix(in srgb, var(--app-background) 24%, transparent);
}

// 기존 애플리케이션 헤더 배경 유지
.assistant-header {
  background: var(--surface-muted);
}

// AI 서비스 연결 상태에 따라 같은 색상으로 표시하는 원형 안내 표시
.connection-state::before {
  content: '';
  display: inline-block;
  width: 6px;
  height: 6px;
  margin-right: 5px;
  border-radius: 50%;
  background: currentColor;
}

// 플렉스 영역 내부 대화 목록의 높이 축소 및 본문 줄 간격 유지
.conversation {
  min-height: 0;
  line-height: 1.7;
}

// 초기 안내 문구의 문자 단위 최대 너비 제한
.empty-chat {
  max-inline-size: 28ch;
}

// 전체 안내 문구와 타이핑 문구 중첩 배치
.empty-chat-greeting {
  display: grid;
}

.empty-chat-placeholder,
.empty-chat-typed {
  grid-area: 1 / 1;
}

// 전체 문구의 공간만 유지하여 타이핑 효과 중 레이아웃 변경 방지
.empty-chat-placeholder {
  visibility: hidden;
}

// 타이핑 안내 문구의 커서 표시
.empty-chat-typed::after {
  content: '';
  display: inline-block;
  width: 2px;
  height: 0.95em;
  margin-left: 3px;
  vertical-align: -0.12em;
  background: var(--accent);
}

// 시스템의 모션 감소 설정에 따른 커서 숨김
@media (prefers-reduced-motion: reduce) {
  .empty-chat-typed::after {
    display: none;
  }
}

// 긴 메시지에 의한 최소 너비 확장 방지 및 기존 텍스트 색상 상속
.chat-message {
  min-width: 0;
  color: inherit;
}

// AI 응답은 별도 말풍선 없이 패널 배경에서 표시
.chat-message.assistant {
  background: transparent;
}

// 사용자 메시지의 내용에 맞춰 말풍선 너비 조정
.chat-message.user {
  width: fit-content;
  max-width: 86%;
  background: var(--accent-soft);
}

.chat-message.user:has(.drawing-thumbnail) {
  width: 86%;
}

.chat-message.system {
  background: transparent;
}

// AI 응답의 줄바꿈 보존 및 긴 문자열 자동 줄바꿈
.message-content {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

// 입력창과 도구 버튼을 감싸는 공통 배경 및 테두리
.chat-input {
  min-width: 0;
  border: 1px solid var(--app-border);
  background: var(--input-bg);
  box-shadow: none;
}

// 메시지 작성 중 입력창 전체 테두리 강조
.chat-input:focus-within {
  border-color: var(--accent);
}

// 전역 폼 스타일과 분리하고 내용에 따라 세로로 확장되는 채팅 전용 입력창
.assistant-panel .chat-input .chat-textarea {
  --field-state-face: transparent;
  --field-border: transparent;
  --field-inset: none;
  box-sizing: border-box;
  min-width: 0;
  min-height: 36px;
  max-height: 150px;
  max-width: 100%;
  field-sizing: content;
  overflow-y: auto;
  resize: none;
  background: transparent;
  border: 0;
  box-shadow: none;
  outline: none;
  color: inherit;
  line-height: 1.5;
}

// 입력 안내 문구의 테마 색상 유지
.chat-textarea::placeholder {
  color: currentColor;
  opacity: 0.6;
}

// 프로젝트의 공통 버튼 테두리와 배경을 채팅 전용 도구에서 제거
.assistant-panel .chat-icon-button.v-btn:not([aria-pressed='true']),
.assistant-panel .chat-model-button.v-btn {
  background: transparent;
  border: 0;
  box-shadow: none;
}

// 활성 도면 도구의 기존 테마 강조 색상 유지
.assistant-panel .chat-icon-button.v-btn[aria-pressed='true'] {
  background: var(--accent-soft);
  border: 0;
  box-shadow: none;
}

// 모델명이 긴 경우 전송 버튼을 밀어내지 않도록 너비 제한
.assistant-panel .chat-model-button.v-btn {
  flex: 0 1 auto;
  min-width: 0;
  max-width: 128px;
}

.chat-model-button :deep(.v-btn__content) {
  min-width: 0;
  overflow: hidden;
}

// 아이콘 버튼의 정사각형 크기와 원형 모서리 유지
.assistant-panel .chat-icon-button.v-btn,
.assistant-panel .chat-round-action.v-btn {
  min-width: 0;
  padding: 0;
  border-radius: 50%;
}

// 기본 상세 내역 펼치기 요소의 포인터 표시
.task-log summary {
  cursor: pointer;
}
</style>
