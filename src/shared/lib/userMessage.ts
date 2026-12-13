/**
 * 파일명: userMessage.ts
 * 설명: 화면 출력용 오류 원인 구분과 민감한 정보 제외
 * 작성자: 이희원
 * 작성일자: 2026-12-12
 */
/** 내부 예외 정보와 파일 경로를 제외하고 복구 가능한 원인 안내 */
export const userMessage = (
  cause: unknown,
  fallback = '작업을 완료할 수 없습니다. 입력값과 설정을 확인해 주세요.',
) => {
  const raw = cause instanceof Error ? cause.message : typeof cause === 'string' ? cause : ''
  const text = raw.replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '').trim()
  if (/\b(EPERM|EACCES)\b/.test(text))
    return '파일에 접근할 수 없습니다. 폴더 권한과 다른 프로그램의 사용 여부를 확인해 주세요.'
  if (/\bENOSPC\b/.test(text))
    return '저장 공간이 부족합니다. 여유 공간을 확보한 후 다시 시도해 주세요.'
  if (/\bENOENT\b/.test(text))
    return '파일 또는 폴더를 찾을 수 없습니다. 저장 위치를 확인해 주세요.'
  if (/ECONNREFUSED|Failed to fetch|fetch failed/i.test(text))
    return '서버에 연결할 수 없습니다. 서버 주소와 연결 상태를 확인해 주세요.'
  if (
    !/[가-힣]/.test(text) ||
    /^\[|[{}]|\b[a-z]:[\\/]|\\\\|(?:^|\s)\/[^ ]+\/|\n\s*at |https?:\/\/(?!로(?:\s|$))\S|bearer|password|api[_-]?key|token\s*[=:]|authorization|비밀번호|인증키|secret\s*[=:]/i.test(
      text,
    )
  )
    return fallback
  return text
}
