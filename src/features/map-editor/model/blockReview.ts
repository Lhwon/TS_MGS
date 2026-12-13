/**
 * 파일명: blockReview.ts
 * 설명: 원본 FMD와 BLK 레코드의 검토 열과 지도 참조 추출
 * 작성자: 이희원
 * 작성일자: 2026-11-23
 */
export type BlockReviewType = 'fmd' | 'blk'
export const blockingTypes = ['NONE', 'PRE_O', 'OPPOSITE', 'SIGNAL', 'DEPTH', 'AVOID']

const blockHeaders = [
  'IDX',
  'BLOCK TYPE',
  'DIR. TYPE',
  'START',
  'END',
  'ENTRY',
  'COLL. END',
  'LIMIT NUM. VHL',
  'BLOCK WEIGHT',
  'PUSH',
  'AVOID',
  'WAIT',
  'START DEGREE',
  'END DEGREE',
]

const blockingHeaders = ['IDX', 'TYPE', 'PORT', 'ENTRY NODE', 'END BLOCK', 'COLL. END BLOCK']

/**
 * 원본의 개수 접두사와 동적 목록 범위를 검사하고 파일별 검토 행 구성
 * @param content FMD 또는 BLK 원본 파일 내용
 * @param type Block 또는 Blocking 구분
 * @returns 검토표 열과 행 및 지도 표시용 노드 식별자
 * @throws 헤더 개수나 필수 레코드 또는 목록 길이가 원본 형식과 다른 경우
 */
export const readBlockReview = (content: string, type: BlockReviewType) => {
  const [header, ...lines] = content
    .replace(/^\uFEFF/, '')
    .trimEnd()
    .split(/\r?\n/)
  const size = Number(header.split('\t')[0])
  if (!Number.isSafeInteger(size) || size < 1 || size > 150001 || lines.length !== size - 1)
    throw new Error('원본 Block 자료의 레코드 개수가 맞지 않습니다.')

  const rows = lines.map((line, index) => {
    const fields = line.trimEnd().split('\t')
    let offset = 0
    /** 블록 자료의 형식 오류 처리 */
    const malformed = () => new Error(`Block 자료 ${index + 2}행의 형식을 확인하세요.`)
    /** 블록 수치 항목 검증 */
    const readNumber = (integer = true) => {
      const raw = fields[offset++]
      const value = Number(raw)
      if (!raw?.trim() || !Number.isFinite(value) || (integer && !Number.isSafeInteger(value)))
        throw malformed()
      return value
    }
    /** 블록 목록 검증 */
    const readList = (pairs = false, values?: number[]) => {
      const count = readNumber()
      if (count < 0 || count > 150000 || offset + count * (pairs ? 2 : 1) > fields.length)
        throw malformed()
      return Array.from({ length: count }, () => {
        const id = readNumber()
        if (pairs) {
          const value = readNumber(false)
          if (values) values.push(value)
        }
        return id
      })
    }

    const id = index + 1
    if (type === 'blk') {
      const code = readNumber()
      const portCount = readNumber()
      const endCount = readNumber()
      const collided = readNumber()
      const blocks = readList()
      const entry = readList()
      const nodes = readList()
      readList()
      readList()
      const uids = readList()
      return {
        id,
        cells: [
          id,
          blockingTypes[code] ?? code,
          portCount,
          entry.length,
          endCount,
          collided ? 'Yes' : 'No',
        ],
        description: `Include Block IDX · ${blocks.join(', ') || '—'}`,
        entry,
        nodes,
        code,
        nodeIds: [...new Set([...entry, ...nodes])],
        nodeUids: uids,
        blockIds: blocks,
      }
    }

    const head = Array.from({ length: 18 }, () => readNumber())
    const distances: number[] = []
    const angles: number[] = []
    const nodes = readList(true, distances)
    const groups = Array.from({ length: 5 }, (_, index) =>
      readList(true, index === 3 ? angles : undefined),
    )
    const links = groups.flat()
    const bays = readList()
    return {
      id,
      cells: [
        id,
        head[2],
        head[7],
        head[0],
        head[1],
        head[8],
        head[15] ? 'Yes' : 'No',
        head[12],
        head[13],
        head[9],
        head[10],
        head[11],
        head[16],
        head[17],
      ],
      description: `Bay · ${bays.join(', ') || '—'}`,
      settings: head.slice(9, 14),
      // 노드 강조용 중복 제거 목록과 원본 경로의 통과 순서 구분
      traversal: {
        type: head[2],
        entry: head[8],
        start: head[0],
        end: head[1],
        nodes,
        distances,
        weight: head[13],
        out: groups[3],
        angles,
        bays,
        degree: head[16] / 1000,
        exitDegree: head[17] / 1000,
      },
      nodeIds: [...new Set([head[0], head[1], ...nodes])],
      nodeUids: [],
      blockIds: links,
    }
  })

  return { headers: type === 'fmd' ? blockHeaders : blockingHeaders, rows }
}

/** Block 설정 또는 Blocking 유형만 교체하고 미해석 원본 열과 끝 탭 보존 */
export const editBlocks = (
  content: string,
  format: BlockReviewType,
  ids: number[],
  values: number[],
  field = 0,
) => {
  const start = format === 'blk' ? 0 : 9 + field
  if (
    !ids.length ||
    !values.length ||
    field < 0 ||
    field + values.length > (format === 'blk' ? 1 : 5)
  )
    throw Error('변경할 Block과 항목을 확인하세요.')
  if (
    values.some(
      (n, i) =>
        !Number.isInteger(n) ||
        n < (start + i === 9 ? -1 : 0) ||
        n > (format === 'blk' ? blockingTypes.length - 1 : 2147483647),
    )
  )
    throw Error('Block 설정 범위를 확인하세요.')
  const separator = content.includes('\r\n') ? '\r\n' : '\n'
  const lines = content.split(separator)
  for (const id of ids) {
    if (!Number.isSafeInteger(id) || id < 1 || id >= Number(lines[0]) || !lines[id])
      throw Error('원본 Block 번호가 일치하지 않습니다.')
    const row = lines[id].split('\t')
    row.splice(start, values.length, ...values.map(String))
    lines[id] = row.join('\t')
  }
  const result = lines.join(separator)
  readBlockReview(result, format)
  return result
}

/** 정방향 End Block에서 진입 노드와 NEXT 충돌이 해소되는 첫 경로 이후의 선점 제외 노드 반환 */
export const occupationExceptions = (
  rows: ReturnType<typeof readBlockReview>['rows'],
  paths: ReadonlyArray<{ index: number; head: number; target: number; paths: number[][] }>,
) => {
  const byIndex = new Map(paths.map((p) => [p.index, p]))
  const byPair = new Map(paths.map((p) => [p.head + ',' + p.target, p]))
  const ids = new Set<number>()
  for (const { traversal: block } of rows) {
    if (!block || block.type !== 2 || block.entry !== block.start) continue
    const { nodes, entry } = block
    if (nodes[0] !== entry || nodes.at(-1) !== block.end)
      throw Error('지도와 End Block의 시작 및 종료 노드를 확인하세요.')
    let excluded = false
    for (let i = 1; i < nodes.length; i++) {
      const path = byPair.get(nodes[i - 1] + ',' + nodes[i])
      if (!path) throw Error('현재 지도의 AES 경로와 FMD가 일치하지 않습니다.')
      if (!excluded) {
        let incoming = 0
        let outgoing = 0
        for (const id of path.paths[1]) {
          const other = byIndex.get(id)
          if (!other) throw Error('AES 경로 참조를 확인하세요.')
          if (other.target === entry) incoming++
          if (other.head === entry) outgoing++
          if (incoming >= 2 || outgoing >= 2) break
        }
        excluded = incoming < 2 && outgoing < 2
      }
      if (excluded) ids.add(nodes[i])
    }
  }
  return [...ids]
}
