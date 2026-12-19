/**
 * 파일명: mgsTraining.ts
 * 설명: 교육 슬라이드와 실습 영상에서 확인한 작업 근거의 폐쇄망 검색
 * 작성자: 이희원
 * 작성일자: 2026-11-18
 */
// 제품과 함께 검토한 기본 자료만 번들에 포함
const sources = import.meta.glob<string>('/agent-knowledge/**/*.md', {
  eager: true,
  query: '?raw',
  import: 'default',
})

/**
 * 공백과 구두점에 무관한 한영 검색 키 반환
 * @param value 검색어 또는 입력 문장
 */
const normalize = (value: string) =>
  value
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, '')

// 영문 약어와 일반 문장의 부분 일치를 막기 위한 단어 경계
const boundary = (value: string) =>
  value
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')

// 기존 슬라이드 항목도 같은 반환 계약으로 유지
const training = Object.entries(sources).flatMap(([file, markdown]) =>
  markdown
    // 별도 절이 없는 문서와 첫 절 앞의 검토된 설계 지침도 검색 대상에 포함
    .replace(/^# ([^\r\n]+)\r?\n(?=\s*[^#\s])/, '## $1\n')
    .split(/^## /m)
    .slice(1)
    .map((section) => {
      const [title, ...lines] = section.split(/\r?\n/)
      const fields = new Map<string, string>()
      const guidance = lines
        .filter((line) => {
          const match = /^(ID|검색어|출처|분류|검증|근거|도구|명령|관련):\s*(.+)$/.exec(line)
          if (!match) return true
          fields.set(match[1], match[2].trim())
          return false
        })
        .join('\n')
        .trim()
      const entry = {
        id: fields.get('ID') ?? title.trim(),
        title: title.trim(),
        category: fields.get('분류'),
        source: fields.get('출처') ?? file.split('/').pop(),
        verification: fields.get('검증') ?? '기존 자료 · 현행 적용 별도 확인',
        code: fields.get('근거'),
        commands: fields.get('명령'),
        tools: fields.get('도구'),
        related: fields.get('관련')?.split(/,\s*/),
        guidance,
      }
      const aliases = fields.get('검색어')?.split(',') ?? title.split(/\s+/)
      const terms = [...new Set([...aliases, title].map(normalize))].filter(
        (key) => key.length >= 2,
      )
      return { entry, terms }
    }),
)

/**
 * 직접 일치하는 기능과 절차를 우선하고 연관 항목은 검색 근거가 있을 때만 추가
 * @param query 사용자 요청 또는 참조한 항목 식별자
 * @returns 문맥 예산 이내의 상위 교육 자료
 * @throws 유효한 주제가 없는 경우 입력 오류
 */
export const searchMgsTraining = (query: string) => {
  const input = normalize(query)
  if (!input || query.length > 500) throw new Error('교육 자료에서 찾을 주제를 입력하세요.')
  const words = ' ' + boundary(query) + ' '
  const ranked = training
    .map(({ entry, terms }) => {
      const matches = terms.filter(
        (term) =>
          input.includes(term) &&
          (!/^[a-z]+$/.test(term) || words.includes(' ' + term + ' ') || term.length >= 6),
      )
      // 짧은 동의어가 긴 표현 안에서 중복 가산되는 현상 방지
      const score = matches.reduce(
        (sum, key) =>
          matches.some((other) => other !== key && other.includes(key))
            ? sum
            : sum + Math.min(10, key.length),
        0,
      )
      return { entry, score: normalize(entry.id) === input ? 100 : score }
    })
    .filter(({ score }) => score > 0)
    .sort((a, b) => b.score - a.score)
  const first = ranked[0]
  if (!first) return []
  const results = []
  let remaining = 3600
  for (const { entry, score } of ranked) {
    const related = first.entry.related?.includes(entry.id)
    if (score < first.score * (related ? 0.25 : 0.5)) continue
    const cost = JSON.stringify(entry).length
    if (cost > remaining) continue
    results.push(entry)
    remaining -= cost
    if (results.length === 5) break
  }
  return results
}
