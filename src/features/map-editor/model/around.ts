/**
 * 파일명: around.ts
 * 설명: 원본 MGS와 같은 정수 직선 거리 및 정렬로 주변 노드 데이터를 생성하는 변환
 * 작성자: 이희원
 * 작성일자: 2026-11-17
 */
import type { MapDocument } from '@/entities/map/model/map.ts'

interface Neighbor {
  id: number
  distance: number
}

/** 원본 List.Sort의 중간값 분할과 작은 구간 삽입 정렬로 같은 거리의 노드 순서까지 재현 */
const sortNeighbors = (rows: Neighbor[]) => {
  // 원본은 노드 ID 순서로 거리를 수집한 뒤 거리만 비교
  rows.sort((a, b) => a.id - b.id)
  /** 정렬 대상의 위치 교환 */
  const swap = (left: number, right: number) => {
    const item = rows[left]
    rows[left] = rows[right]
    rows[right] = item
  }
  /** 주변 데이터의 정렬 우선순위 비교 */
  const compare = (a: number, b: number) => {
    if (rows[a].distance > rows[b].distance) swap(a, b)
  }
  /** 주변 데이터 순서 정렬 */
  const sort = (start: number, end: number, depth: number) => {
    if (end - start < 16) {
      if (end - start === 2) {
        compare(start, start + 1)
        compare(start, end)
        compare(start + 1, end)
        return
      }
      for (let i = start + 1; i <= end; i++) {
        const item = rows[i]
        let j = i
        while (j > start && item.distance < rows[j - 1].distance) {
          rows[j] = rows[j - 1]
          j--
        }
        rows[j] = item
      }
      return
    }
    if (!depth) {
      const tail = rows.slice(start, end + 1).sort((a, b) => a.distance - b.distance)
      tail.forEach((item, index) => {
        rows[start + index] = item
      })
      return
    }
    const middle = (start + end) >>> 1
    compare(start, middle)
    compare(start, end)
    compare(middle, end)
    const pivot = rows[middle].distance
    swap(middle, end - 1)
    let left = start
    let right = end - 1
    while (left < right) {
      do {
        left++
      } while (rows[left].distance < pivot)
      do {
        right--
      } while (rows[right].distance > pivot)
      if (left < right) swap(left, right)
    }
    swap(left, end - 1)
    sort(left + 1, end, depth - 1)
    sort(start, left - 1, depth - 1)
  }
  sort(0, rows.length - 1, 2 * (32 - Math.clz32(rows.length)))
}

/** 거리 반경의 공간 구역을 사용하며 원본 주변 노드 파일을 구성하는 주변 조회 */
export const makeAroundData = (map: MapDocument, radius: number) => {
  if (map.units !== 'mm') throw new Error('주변 거리 데이터에는 실제 mm 축척이 필요합니다.')
  if (!Number.isSafeInteger(radius) || radius < 1 || radius > 1e8)
    throw new Error('주변 반경은 양의 정수 mm로 입력하세요.')
  const sorted = [...map.nodes].sort((a, b) => a.id - b.id)
  if (sorted.some((node, index) => node.id !== index + 1))
    throw new Error('주변 데이터 생성 전에 연속 노드 ID를 적용하세요.')
  const cells = new Map<string, typeof sorted>()
  for (const node of sorted) {
    const key = `${Math.floor(node.x / radius)},${Math.floor(node.y / radius)}`
    if (!cells.has(key)) cells.set(key, [])
    cells.get(key)!.push(node)
  }
  let pairs = 0
  const rows = [`${radius}\t`]
  for (const node of sorted) {
    const near: Neighbor[] = []
    const x = Math.floor(node.x / radius)
    const y = Math.floor(node.y / radius)
    for (let dx = -1; dx <= 1; dx++)
      for (let dy = -1; dy <= 1; dy++)
        for (const other of cells.get(`${x + dx},${y + dy}`) ?? []) {
          if (other.id === node.id) continue
          const distance = Math.trunc(Math.sqrt((node.x - other.x) ** 2 + (node.y - other.y) ** 2))
          if (distance < radius) near.push({ id: other.id, distance })
        }
    sortNeighbors(near)
    pairs += near.length
    rows.push(near.map((item) => `${item.id}\t${item.distance}\t`).join(''))
  }
  return { content: rows.join('\r\n') + '\r\n', nodes: sorted.length, pairs, radius }
}
