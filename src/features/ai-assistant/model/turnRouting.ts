/**
 * 파일명: turnRouting.ts
 * 설명: 표시된 통로를 직접 복원하는 도면 도구의 척도와 부가 작업 검증
 * 작성자: 이희원
 * 작성일자: 2026-12-10
 */

/**
 * 대화 문장 재해석 없이 모델이 전달한 전체 치수와 포트 요청 검증
 * @param args 도면 복원 도구의 구조화 인수
 * @returns 축척 계산에 사용할 치수와 끝점 포트 생성 여부
 * @throws 잘못된 치수 또는 활성화 값
 */
export const readDrawingOptions = (args: Record<string, unknown>) => {
  /** 생략과 잘못된 치수 구분 */
  const dimension = (value: unknown) => {
    if (value === undefined) return
    if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0)
      throw new Error('도면 전체 치수는 양수 mm로 지정하세요.')
    return value
  }

  if (args.terminalPorts !== undefined && typeof args.terminalPorts !== 'boolean')
    throw new Error('끝점 포트 생성 여부를 확인하세요.')

  return {
    widthMm: dimension(args.widthMm),
    heightMm: dimension(args.heightMm),
    ports: args.terminalPorts === true,
  }
}
