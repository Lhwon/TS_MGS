/**
 * 파일명: turnRouting.ts
 * 설명: 맵 에이전트와 GLB 생성 사이의 요청 분기
 * 작성자: 이희원
 * 작성일자: 2026-12-10
 */

// 지도 자체와 편집 요소를 지칭하는 명시적 맵 문맥
const mapTerms =
  /맵|지도|도면|배치도|노드|경로|포트|통로|주행선|\b(?:floor\s*plan|map|drawing|nodes?|routes?|paths?|ports?|aisles?)\b/i

// 맵 배치를 위한 에셋 신규 생성과 기존 모델 배치 요청 구분
const assetTerms = /\bglb\b|(?:3\s*d|삼차원)\s*(?:모델|model)|모델링/i
const creation = /생성|만들|제작|재생성|빌드|\b(?:generate|create|build|make|recreate)\b/i
const mapCreation =
  /(?:맵|지도|도면|배치도|노드|경로|포트|통로|주행선)(?:을|를)?\s*(?:새로\s*)?(?:생성|만들|제작)|\b(?:create|generate|build)\s+(?:a\s+)?(?:map|floor\s*plan|route)\b/i
const existingPlacement =
  /(?:기존|생성한|만든|첨부한)\s*(?:glb|모델).*?(?:배치|등록)|\b(?:place|import)\b.*?\b(?:existing|generated|attached)\b/i
const revision =
  /수정|변경|바[꿔꾸]|추가|삭제|제거|조정|늘려|줄여|높여|낮춰|깎|열어|닫아|\b(?:revise|modify|update|change|add|remove|adjust|increase|decrease)\b/i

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

/**
 * 대상이 분명한 맵 요청과 일반 대화를 바로 맵 에이전트로 전달할 조건 판단
 * @param prompt 현재 사용자 요청
 * @param imageCount 해당 요청에 사용한 사진 수
 * @param draftNames 현재 대화에서 수정할 수 있는 모델 이름
 * @param followsGlb 직전 응답이 GLB 결과인지 여부
 * @returns GLB 의도 분석이 필요한 경우 참
 */
export const needsGlbAnalysis = (
  prompt: string,
  imageCount: number,
  draftNames: readonly string[],
  followsGlb: boolean,
) => {
  if (mapTerms.test(prompt))
    return (
      assetTerms.test(prompt) &&
      creation.test(prompt) &&
      !mapCreation.test(prompt) &&
      !existingPlacement.test(prompt)
    )

  if (assetTerms.test(prompt) || imageCount > 1 || creation.test(prompt)) return true
  if (!revision.test(prompt)) return false

  const text = prompt.normalize('NFKC').toLowerCase()
  return (
    followsGlb ||
    draftNames.some(
      (name) => name.length > 1 && text.includes(name.normalize('NFKC').toLowerCase()),
    )
  )
}
