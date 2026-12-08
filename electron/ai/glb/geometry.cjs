/**
 * 파일명: geometry.cjs
 * 설명: 참조 사진의 전경 분석 및 렌더링 비교
 * 작성자: 이희원
 * 작성일자: 2026-12-07
 */
const fs = require('node:fs/promises')
const path = require('node:path')
const { runBlender } = require('./blender.cjs')

const privateEndpoint = (value) => {
  const url = new URL(value)
  if (
    !['http:', 'https:'].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.pathname !== '/' ||
    url.search ||
    url.hash
  )
    throw Error('사내 생성 서버의 HTTP 또는 HTTPS 루트 주소를 입력하세요.')
  const octets = url.hostname.split('.').map(Number)
  const [a, b] = octets
  if (
    url.hostname !== 'localhost' &&
    url.hostname !== '[::1]' &&
    !(
      octets.length === 4 &&
      octets.every((part) => Number.isInteger(part) && part >= 0 && part <= 255) &&
      (a === 127 || a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168))
    )
  )
    throw Error('루프백 또는 사설 IPv4 주소의 생성 서버만 사용할 수 있습니다.')
  return url.origin
}

const basicViews = ['iso', 'front', 'side', 'top']
const photoViews = [...basicViews, 'left', 'rear', 'frontLeft', 'rearLeft', 'rearRight', 'bottom']
const namedViews = [
  [/front[-_ ]left|정면[-_ ]좌|전면[-_ ]좌/i, 'frontLeft'],
  [/front[-_ ]right|정면[-_ ]우|전면[-_ ]우/i, 'iso'],
  [/rear[-_ ]left|후면[-_ ]좌/i, 'rearLeft'],
  [/rear[-_ ]right|후면[-_ ]우/i, 'rearRight'],
  [/(?:^|\W)(?:front|정면|전면)(?:\W|$)/i, 'front'],
  [/(?:^|\W)(?:rear|back|후면)(?:\W|$)/i, 'rear'],
  [/(?:^|\W)(?:right|side|우측)(?:\W|$)/i, 'side'],
  [/(?:^|\W)(?:left|좌측)(?:\W|$)/i, 'left'],
  [/(?:^|\W)(?:top|상단)(?:\W|$)/i, 'top'],
]

/** 로컬 Blender로 전경과 사진별 투영 단서 추출 */
const analyzePhotos = async (references, directory, executable, prefix, script, signal) => {
  await fs.writeFile(
    path.join(directory, 'references.json'),
    JSON.stringify(references.map(({ name }) => ({ name }))),
  )
  await Promise.all(
    references.map(({ data }, index) =>
      fs.writeFile(
        path.join(directory, 'reference-' + index + '.image'),
        Buffer.from(data.slice(data.indexOf(',') + 1), 'base64'),
        { flag: 'wx' },
      ),
    ),
  )
  await runBlender(executable, [...prefix, script('analyze_geometry.py'), '--', directory], {
    signal,
    cwd: directory,
    timeout: 30000,
  })
  return JSON.parse(await fs.readFile(path.join(directory, 'photo-analysis.json'), 'utf8'))
}

/** 동일 축을 향한 다각도 렌더링과 사진 비교를 생성 */
const previewGeometry = async ({
  output,
  measured,
  directory,
  executable,
  prefix,
  script,
  signal,
  photos,
  analysis,
}) => {
  const available = photos.length ? photoViews : basicViews
  await runBlender(
    executable,
    [
      ...prefix,
      script('preview.py'),
      '--',
      output,
      ...['width', 'depth', 'height'].map((axis) => String(measured.dimensions[axis])),
      ...(photos.length ? ['multiview'] : []),
    ],
    { cwd: directory, signal, timeout: 55000 },
  )
  const images = Object.fromEntries(
    await Promise.all(
      available.map(async (view) => {
        const data = await fs.readFile(path.join(directory, view + '.png'))
        if (data.length > 512000 || data.readUInt32BE(0) !== 0x89504e47)
          throw Error('미리보기 이미지가 올바르지 않습니다.')
        return [view, 'data:image/png;base64,' + data.toString('base64')]
      }),
    ),
  )
  if (!photos.length) return { images }
  const measuredIndices = new Set(analysis.map(({ index }) => index))
  const comparable = photos.filter(
    ({ index, view }) => photoViews.includes(view) && measuredIndices.has(index),
  )
  let pairs = []
  if (comparable.length) {
    await fs.writeFile(
      path.join(directory, 'comparisons.json'),
      JSON.stringify(comparable.map(({ index, view }) => ({ index, view }))),
    )
    await runBlender(executable, [...prefix, script('compare_views.py'), '--', directory], {
      cwd: directory,
      signal,
      timeout: 25000,
    })
    pairs = JSON.parse(await fs.readFile(path.join(directory, 'comparison.json'), 'utf8'))
  }
  const average = (field) =>
    pairs.length ? pairs.reduce((total, pair) => total + pair[field], 0) / pairs.length : undefined
  const shapeScore = average('shapeScore')
  return {
    images,
    visual: {
      status: !pairs.length
        ? 'unavailable'
        : shapeScore < 0.64
          ? 'failed'
          : new Set(pairs.map(({ view }) => view)).size < 2
            ? 'warning'
            : shapeScore < 0.84
              ? 'fair'
              : 'passed',
      mean: average('iou'),
      shapeScore,
      ratioError: pairs.length ? Math.max(...pairs.map(({ ratioError }) => ratioError)) : undefined,
      matchCount: pairs.length,
      referenceCount: photos.length,
      detail: pairs.length
        ? '방향이 파악된 사진의 윤곽, 가로세로 비율 및 내부 경계 분포를 비교했습니다.'
        : '전경과 촬영 방향을 모두 확인한 사진이 없습니다. 원본과 미리보기를 직접 확인하세요.',
      pairs,
    },
  }
}

/** 신뢰 가능한 파일명 힌트를 우선하고 Vision 분류를 보조 사용 */
const referenceViews = (references, observed) =>
  references.map(({ name }, index) => ({
    index,
    name,
    used: true,
    view:
      namedViews.find(([pattern]) => pattern.test(name))?.[1] ??
      observed?.views?.find((photo) => photo.index === index && photoViews.includes(photo.view))
        ?.view,
  }))

module.exports = { privateEndpoint, analyzePhotos, previewGeometry, referenceViews }
