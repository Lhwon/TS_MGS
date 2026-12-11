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

/** 별도 설계 조건 없이 첨부 도면의 맵 생성을 요청했는지 확인 */
export const isPlainMapGeneration = (prompt: string) =>
  /^(?:(?:(?:첨부한|이)\s*)?도면(?:을|를|으로|기준으로)?\s*)?(?:맵|지도)(?:을|를|으로)?\s*(?:생성|만들어)(?:\s*해)?\s*(?:\s*줘|주세요|주십시오)?[.!\s]*$/i.test(
    prompt.trim(),
  )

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
