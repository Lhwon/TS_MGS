/**
 * 파일명: contourFiles.ts
 * 설명: Carrier와 차량 LU 및 ODS 필드의 순서와 좌표를 보존하는 BEM 직렬화
 * 작성자: 이희원
 * 작성일자: 2026-12-13
 */
import { nativeInteger } from './contextFiles.ts'

export type ContourKind = 'carrier' | 'contour' | 'ods'
export interface Outline {
  id: string
  attribute: string
  fields: { id: string; areas: string[] }[]
  loads: string[][]
}
export const outlineLabels = ['외곽선', 'OBS', '스핀턴', '스핀턴 OBS']

/** 도형 편집 중에만 허용하는 미입력 외곽선 초기화 */
export const blankOutline = (kind: ContourKind): Outline => ({
  id: '',
  attribute: kind === 'contour' ? '0' : '',
  loads: [],
  fields: kind === 'ods' ? [] : [{ id: '', areas: outlineLabels.map(() => '') }],
})

/** 좌표 편집기의 각 행을 X와 Y 정수 쌍으로 변환 */
export const pointPairs = (text: string) =>
  text
    .trim()
    .split(/\r?\n/)
    .map((line) => {
      const pair = line.trim().split(/[\s,]+/)
      if (pair.length !== 2) throw Error('한 줄에 X와 Y 좌표를 한 쌍씩 입력하세요.')
      return pair.map(nativeInteger)
    })

/** AGV 설정의 세미콜론 구분 좌표를 차량 기준점 상대 좌표로 변환 */
export const vehicleContour = (text: string) => {
  const values = text.trim().replace(/;$/, '').split(';')
  if (values.length % 2) throw Error('AGV 설정 좌표가 올바르지 않습니다.')
  return Array.from({ length: values.length / 2 }, (_, i) => [
    nativeInteger(values[i * 2]),
    nativeInteger(values[i * 2 + 1]),
  ])
}

/** 외곽선을 파일의 좌표 순서 그대로 편집기 입력으로 변환 */
export const pointText = (pairs: number[][]) => pairs.map((pair) => pair.join('\t')).join('\n')

/** 각 좌표의 부호별로 검출 거리를 더하고 원점 축 위 좌표 보존 */
export const obstacleContour = (text: string, distance: number) => {
  if (!Number.isSafeInteger(distance) || distance < 0)
    throw Error('검출 거리는 0 이상의 정수로 입력하세요.')
  return pointText(
    pointPairs(text).map((pair) => pair.map((value) => value + Math.sign(value) * distance)),
  )
}

/** 원본 정수 나눗셈과 마지막 점 처리 순서를 유지하고 인접 격자에서만 10mm 이내 중복 검사 */
export const divideContour = (text: string, length: number) => {
  if (!Number.isSafeInteger(length) || length <= 0)
    throw Error('분할 길이는 양의 정수로 입력하세요.')
  const pairs = pointPairs(text)
  const cells = new Map<string, number[][]>()
  const result: number[][] = []
  const append = (x: number, y: number, last = false) => {
    const col = Math.floor(x / 10)
    const row = Math.floor(y / 10)
    for (let i = col - 1; i <= col + 1; i++) {
      for (let j = row - 1; j <= row + 1; j++) {
        const near = cells.get(i + ',' + j)
        if (
          near?.some(([a, b]) =>
            last ? a === x && b === y : Math.abs(a - x) < 10 && Math.abs(b - y) < 10,
          )
        )
          return
      }
    }
    const key = col + ',' + row
    const bin = cells.get(key) ?? []
    bin.push([x, y])
    cells.set(key, bin)
    result.push([x, y])
  }

  let steps = 0
  pairs.forEach(([x, y], index) => {
    const [u, v] = pairs[(index + 1) % pairs.length]
    const count = Math.trunc(Math.sqrt((u - x) ** 2 + (v - y) ** 2) / length)
    steps += count + 1
    if (steps > 100000) throw Error('분할 계산이 10만 회를 넘습니다. 분할 길이를 늘려 주세요.')
    append(x, y, index === pairs.length - 1)
    if (!count) return
    const dx = Math.trunc((u - x) / count)
    const dy = Math.trunc((v - y) / count)
    for (let j = 1; j <= count; j++) append(x + j * dx, y + j * dy)
  })
  return pointText(result)
}

/** 차량 OBS와 LU에 연결된 Carrier의 외곽점 중 제어 원점에서 가장 먼 거리 계산 */
export const longAxis = (vehicle: Outline, carriers: Outline[]) => {
  const byId = new Map(carriers.map((carrier) => [carrier.id, carrier]))
  let radius = 0
  const measure = (item: Outline, x: number, y: number) => {
    for (const [a, b] of pointPairs(item.fields[0].areas[1])) {
      radius = Math.max(radius, Math.trunc(Math.sqrt((x + a) ** 2 + (y + b) ** 2)))
    }
  }
  measure(vehicle, 0, 0)
  for (const load of vehicle.loads) {
    for (let i = 5; i < load.length; i += 4) {
      const carrier = byId.get(load[i])
      if (!carrier) throw Error('Carrier 파일의 ID를 확인하세요. ' + load[i])
      checkNumber(load[2])
      checkNumber(load[3])
      measure(carrier, Math.trunc(Number(load[2])), Math.trunc(Number(load[3])))
    }
  }
  return String(radius)
}

/** 필드 개수 오류로 다음 도형까지 읽지 않도록 범위 검증 */
const size = (value: string, remaining: number) => {
  const n = nativeInteger(value)
  if (n < 0 || n > remaining) throw Error('필드 또는 영역 개수를 확인하세요.')
  return n
}

/** C# 파일의 끝 탭을 제외하고 좌표 행 및 LU 가변 길이 레코드 복원 */
export const readOutlines = (content: string, kind: ContourKind) => {
  if (!content) return []
  const lines = content
    .replace(/^\uFEFF/, '')
    .replace(/[\r\n]+$/, '')
    .split(/\r?\n/)
    .map((row) => row.replace(/\t$/, '').split('\t'))
  let cursor = 0
  const next = (length?: number) => {
    const row = lines[cursor++]
    if (!row || (length !== undefined && row.length !== length))
      throw Error(cursor + '행의 열 수를 확인하세요.')
    return row
  }
  const coordinates = () => {
    const values = next()
    if (values.length % 2 !== 0) throw Error(cursor + '행의 좌표 개수를 확인하세요.')
    return Array.from(
      { length: values.length / 2 },
      (_, i) => nativeInteger(values[i * 2]) + '\t' + nativeInteger(values[i * 2 + 1]),
    ).join('\n')
  }
  const total = kind === 'ods' ? size(next(1)[0], lines.length - 1) : undefined
  const result: Outline[] = []
  while (cursor < lines.length) {
    const [id, attribute] = next(2)
    const entry = blankOutline(kind)
    entry.id = id
    if (kind === 'ods') {
      entry.fields = Array.from({ length: size(attribute, lines.length - cursor) }, () => {
        const [field, count] = next(2)
        return {
          id: field,
          areas: Array.from({ length: size(count, lines.length - cursor) }, coordinates),
        }
      })
    } else {
      entry.attribute = attribute
      entry.fields[0].areas = outlineLabels.map(coordinates)
      if (kind === 'contour') {
        while (cursor < lines.length && lines[cursor].length !== 2) {
          const load = next()
          if (load.length < 5 || (load.length - 5) % 4 !== 0)
            throw Error(cursor + '행의 LU와 Carrier 열 수를 확인하세요.')
          entry.loads.push(load)
        }
      }
    }
    result.push(entry)
  }
  if (total !== undefined && total !== result.length)
    throw Error('ODS 수와 실제 데이터가 다릅니다.')
  return result
}

/** 파일 필드에 행 구분자와 비어 있는 참조가 섞이지 않도록 검증 */
const checkId = (value: string, ids?: Set<string>) => {
  if (!value.trim() || /[\t\r\n]/.test(value) || ids?.has(value))
    throw Error('이름과 중복 ID를 확인하세요. ' + value)
  ids?.add(value)
}

/** 장축과 오프셋에 사용하는 원본 실수 형식 검증 */
const checkNumber = (text: string) => {
  if (
    !/^[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(text) ||
    !Number.isFinite(Number(text))
  )
    throw Error('장축 또는 오프셋을 확인하세요.')
}

/** 원본의 일반 및 OBS와 회전 윤곽 순서, LU별 적재 가능 Carrier 참조 유지 */
export const writeOutlines = (entries: Outline[], kind: ContourKind, carriers?: Set<string>) => {
  const lines: string[] = []
  if (kind === 'ods') lines.push(String(entries.length))
  else if (!entries.length) throw Error('최소 한 개의 외곽선 항목이 필요합니다.')
  const ids = new Set<string>()
  for (const entry of entries) {
    checkId(entry.id, ids)
    if (kind === 'carrier') checkId(entry.attribute)
    if (kind === 'contour') checkNumber(entry.attribute)
    lines.push(entry.id + '\t' + (kind === 'ods' ? entry.fields.length : entry.attribute))
    const fields = new Set<string>()
    for (const field of entry.fields) {
      if (kind === 'ods') {
        checkId(field.id, fields)
        lines.push(field.id + '\t' + field.areas.length)
      } else if (field.areas.length !== outlineLabels.length)
        throw Error('네 종류의 외곽선이 모두 필요합니다.')
      for (const area of field.areas) lines.push(pointPairs(area).flat().join('\t'))
    }
    if (kind !== 'contour') continue
    if (!entry.loads.length) throw Error('차량 LU를 추가하세요.')
    const loads = new Set<string>()
    for (const load of entry.loads) {
      if (load.length < 9 || (load.length - 5) % 4 !== 0) throw Error('LU에 Carrier를 등록하세요.')
      checkId(load[0], loads)
      checkId(load[1])
      const used = new Set<string>()
      for (let i = 2; i < load.length; i++) {
        if (i >= 5 && (i - 5) % 4 === 0) {
          checkId(load[i], used)
          if (carriers && !carriers.has(load[i]))
            throw Error('등록되지 않은 Carrier ID입니다. ' + load[i])
        } else checkNumber(load[i])
      }
      lines.push(load.join('\t'))
    }
  }
  return lines.join('\t\r\n') + '\t\r\n'
}
