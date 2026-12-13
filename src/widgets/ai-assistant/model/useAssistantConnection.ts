/**
 * 파일명: useAssistantConnection.ts
 * 설명: 연결 조회와 사용자가 선택한 모델의 수명 관리
 * 작성자: 이희원
 * 작성일자: 2026-12-12
 */
import { userMessage } from '@/shared/lib/feedback.ts'
import { ref, onScopeDispose, type Ref } from 'vue'
import {
  checkAssistant,
  type AssistantModel,
  type AssistantStatus,
} from '@/features/ai-assistant/model/transport.ts'
/** 서버 적용 후 이전 상태 조회 응답이 새 선택을 덮지 않도록 연결 상태 관리
 * @param error 입력창에 전달할 연결 오류
 * @returns 연결 표시와 모델 선택 명령
 */
export const useAssistantConnection = (error: Ref<string>) => {
  let revision = 0
  const glbAvailable = ref(false)
  // AI 서비스 연결과 설치 모델 목록 조회 진행 여부
  const checking = ref(false)
  // 서비스에서 응답한 사용 가능한 AI 추론 모델 목록
  const connected = ref(false)
  const serverRevision = ref(0)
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
  let explicit = !!selectedModel.value
  /**
   * 사용자가 선택한 모델을 현재 추론 설정에 반영하고 브라우저 로컬 저장소에 저장
   * 저장소 접근 실패 시에도 현재 실행 중인 모델 선택 유지
   *
   * @param name 선택한 AI 추론 모델 이름
   */
  const selectModel = (name: string) => {
    // 다음 추론 요청에 사용할 모델 이름 즉시 갱신
    explicit = true
    selectedModel.value = name
    if (models.value.some((item) => item.name === name)) {
      connected.value = true
      modelError.value = ''
    }
    try {
      // 앱을 다시 시작해도 같은 모델을 선택할 수 있도록 로컬 저장소에 기록
      localStorage.setItem('mgs-ai-model', name)
    } catch {
      // 저장소 제한 환경에서 현재 실행의 모델 선택을 유지하는 메모리 설정
    }
  }
  /**
   * 조회 또는 주소 적용으로 확인한 서비스 상태와 모델 선택 동기화
   * @param status Ollama 모델 목록과 연결 상태
   */
  const syncAssistantStatus = (status: AssistantStatus) => {
    serverRevision.value++
    applyStatus(status)
  }
  /** 조회 결과를 현재 연결에만 적용 */
  const applyStatus = (status: AssistantStatus) => {
    revision++
    checking.value = false
    glbAvailable.value = status.glbAvailable === true && !!window.desktop?.glbTurn
    models.value = status.models
    connected.value = status.ready
    error.value = ''
    modelError.value = ''

    // 직접 선택한 모델이 사라지면 묵시적으로 다른 모델을 실행하지 않도록 차단
    if (models.value.some(({ name }) => name === selectedModel.value)) return
    if (explicit) {
      modelError.value = '선택한 모델이 이 서버에 없습니다. 사용할 모델을 선택해 주세요.'
      connected.value = false
      return
    }
    selectedModel.value =
      models.value.find(({ name }) => name === status.defaultModel)?.name ??
      models.value[0]?.name ??
      ''
  }

  /**
   * AI 서비스 연결 상태 및 사용 가능한 모델 목록 조회
   * 미선택 시에만 기본 모델을 적용하고 기존 선택이 없어진 경우 재선택 안내
   *
   * @returns 서비스 연결 및 모델 목록 갱신이 완료되는 비동기 작업
   */
  const connect = async () => {
    if (checking.value) return
    // 서비스 연결 확인 시작과 이전 오류 초기화
    const current = ++revision
    checking.value = true
    error.value = ''
    modelError.value = ''
    try {
      // AI 서비스의 준비 여부와 설치된 모델 정보를 비동기 조회
      const result = await checkAssistant()
      if (current === revision) applyStatus(result)
    } catch (cause) {
      // 연결 실패 상태와 원인을 채팅 영역 및 모델 선택 팝업에 함께 반영
      if (current !== revision) return
      connected.value = false
      models.value = []
      error.value = userMessage(
        cause,
        '서버에 연결할 수 없습니다. 서버 주소와 연결 상태를 확인해 주세요.',
      )
      modelError.value = error.value
    } finally {
      // 서비스 조회의 성공 여부와 관계없이 연결 확인 상태 해제
      if (current === revision) checking.value = false
    }
  }

  /**
   * 공통 설정 팝업 표시 및 최신 AI 모델 목록 조회
   */
  const openSettings = () => {
    settingsOpen.value = true
    void connect()
  }

  onScopeDispose(() => {
    revision++
  })
  return {
    checking,
    connected,
    models,
    serverRevision,
    selectedModel,
    modelError,
    glbAvailable,
    settingsOpen,
    selectModel,
    syncAssistantStatus,
    connect,
    openSettings,
  }
}
