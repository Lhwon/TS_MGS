/**
 * 파일명: useConversation.ts
 * 설명: 대화 메시지와 추론 기록 및 응답별 작업 내역 관리
 * 작성자: 이희원
 * 작성일자: 2026-12-12
 */
import { ref, shallowRef, computed } from 'vue'
import type { AssistantHistory } from './proposal.ts'
import type { AgentQuestion } from './questions.ts'
import type { GlbReferenceImage, GlbResult } from './glbTypes.ts'
// 화면에 표시하는 메시지와 에이전트 작업 및 질문 기록의 데이터 구조 정의
export interface ChatMessage {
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
    trace_drawing_walls: '도면 외곽 분석 및 벽체 배치',
    generate_asset: '독립 3D 모델 생성 및 수정',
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
    inspect_map_profile: '지도 배치 통계 확인',
    inspect_map: '지도 점검',
    move_nodes: '노드 이동',
    set_path_direction: '경로 방향 편집',
    edit_drawing_objects: '인식 객체 편집',
    place_equipment: '설비 배치',
    edit_map: '지도 객체 편집',
    draw_map: '지도 작도',
    edit_equipment: '설비 제작',
    rename_equipment: '모델 및 배치 이름 변경',
    history: '편집 이력',
    focus_map: '화면 이동',
  })[name] ?? name

/** 화면에 유지할 대화와 추론용 이력을 분리하여 반환 */
export const useConversation = () => {
  // 사용자가 채팅 입력란에 작성한 요청 또는 확인 질문 답변
  const prompt = ref('')

  // 에이전트에 다음 요청의 문맥으로 전달하는 구조화된 대화 이력
  const history = ref<AssistantHistory[]>([])

  // 화면에 순서대로 표시하는 대화 메시지 목록
  const messages = ref<ChatMessage[]>([])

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

  // 채팅 입력 영역에 표시할 서비스 연결 및 첨부 처리 오류
  const error = ref('')
  // 대화 실행 흐름을 유휴와 추론 진행 및 질문 응답 대기로 구분하는 상태
  const phase = ref<'idle' | 'running' | 'waiting'>('idle')
  // 유휴 상태가 아닌 추론 및 사용자 질문 대기를 모두 작업 진행으로 판단하는 파생 상태
  const sending = computed(() => phase.value !== 'idle')
  // 현재 사용자 답변을 기다리는 원본 질문과 해당 응답 메시지 참조
  const awaiting = shallowRef<{ messageId: string; question: AgentQuestion }>()

  /** 응답과 도구 기록을 같은 메시지에 연결
   * @returns 현재 응답
   */
  const beginReply = () => {
    const id = addMessage('assistant', '', 'loading')
    const reply = messages.value.find((item) => item.id === id)
    if (!reply) throw new Error('응답 메시지를 초기화하지 못했습니다.')
    reply.tasks = []
    return reply
  }
  
  /** 세션 전환에 따른 대화 및 작성 상태 초기화 */
  const clear = () => {
    messages.value = []
    history.value = []
    prompt.value = ''
    error.value = ''
  }

  return {
    messages,
    history,
    prompt,
    error,
    phase,
    sending,
    awaiting,
    addMessage,
    updateMessage,
    beginReply,
    clear,
    toolLabel,
  }
}
export type Conversation = ReturnType<typeof useConversation>
