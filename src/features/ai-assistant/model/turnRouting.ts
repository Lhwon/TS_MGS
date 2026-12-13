/**
 * 파일명: turnRouting.ts
 * 설명: 표시된 통로를 직접 복원하는 도면 요청과 치수 해석
 * 작성자: 이희원
 * 작성일자: 2026-12-10
 */

export interface DrawingRequest {
  widthMm?: number
  heightMm?: number
  ports: boolean
}

// 도면 전체 치수와 생성 명령을 구분하여 임의의 좌표나 부품 치수 적용 방지
const dimensions =
  /^(?:가로|폭|너비)(?:는|가)?[:=]?(\d{1,3}(?:,\d{3})+|\d+)(mm|cm|m)?(?:,|x|×|와|이고)?(?:세로|높이)(?:는|가)?[:=]?(\d{1,3}(?:,\d{3})+|\d+)(mm|cm|m)(?:사이즈|크기)?(?:의|로|으로)?,?/
const reference =
  /^(?:첨부한|첨부된|첨부|이|해당|현재)?(?:도면(?:이미지|사진)?|이미지|배치도|사진)(?:을|를|으로|로|기준으로|기반으로)?(?:분석해서|분석하여|분석하고|분석후|보고|읽어서|참고해서)?/
const generate =
  /^(?:(?:맵|지도)(?:을|를|으로)?|(?:노드|경로|포트)(?:(?:,|와|과|및)?(?:노드|경로|포트))+(?:을|를|로|으로)?)(?:생성해?|만들어|그려)(?:줘|주세요|주십시오|주면된다|주면돼|주면됩니다)?$/

/**
 * 도면의 표시선을 그대로 복원할 요청에서 전체 치수와 포트 생성 여부 추출
 * @param prompt 현재 메시지
 * @returns 명확한 실행 요청 또는 별도 해석이 필요한 경우 미지정
 */
export const parseDrawingRequest = (prompt: string): DrawingRequest | undefined => {
  // 공백과 종결 부호만 정리하고 질문, 부정문, 별도 설계 조건은 일반 추론으로 전달
  const text = prompt
    .normalize('NFKC')
    .toLowerCase()
    .replace(/\s+/g, '')
    .replace(/[.!]+$/, '')
  const command = text.replace(reference, '')
  const size = command.match(dimensions)
  const action = command
    .slice(size?.[0].length ?? 0)
    .replace(
      /^(?:맵|지도)(?:을|를)?(?:그려달라고|만들어달라고|생성해달라고)?,?(?=노드|포트|경로)/,
      '',
    )
  if (!generate.test(action)) return

  const ports = action.includes('포트')
  if (!size) return { ports }

  /** 천 단위 구분 기호를 제거하고 공통 단위를 밀리미터로 변환 */
  const mm = (value: string, unit: string) =>
    Number(value.replaceAll(',', '')) * (unit === 'm' ? 1000 : unit === 'cm' ? 10 : 1)
  return {
    widthMm: mm(size[1], size[2] ?? size[4]),
    heightMm: mm(size[3], size[4]),
    ports,
  }
}
