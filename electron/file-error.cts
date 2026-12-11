/**
 * 파일명: file-error.cts
 * 설명: 파일 작업 오류의 운영체제 코드 확인
 * 작성자: 이희원
 * 작성일자: 2026-12-11
 */
/** 오류 객체의 파일 시스템 코드 일치 여부 반환 */
export const hasCode = (error: unknown, code: string) =>
  error instanceof Error && 'code' in error && error.code === code
