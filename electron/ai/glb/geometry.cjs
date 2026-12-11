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
  const neutralViews = [
    ...new Set([
      'iso',
      ...photos.map(({ view }) => view).filter((view) => available.includes(view)),
    ]),
  ].slice(0, 3)
  await runBlender(
    executable,
    [
      ...prefix,
      script('preview.py'),
      '--',
      output,
      ...['width', 'depth', 'height'].map((axis) => String(measured.dimensions[axis])),
      ...(photos.length ? ['multiview'] : []),
      ...neutralViews,
    ],
    { cwd: directory, signal, timeout: 55000 },
  )
  const readImages = async (views, prefix = '') =>
    Object.fromEntries(
      await Promise.all(
        views.map(async (view) => {
          const data = await fs.readFile(path.join(directory, prefix + view + '.png'))
          if (data.length > 512000 || data.readUInt32BE(0) !== 0x89504e47)
            throw Error('미리보기 이미지가 올바르지 않습니다.')
          return [view, 'data:image/png;base64,' + data.toString('base64')]
        }),
      ),
    )
  const [images, neutral] = await Promise.all([
    readImages(available),
    readImages(neutralViews, 'neutral-'),
  ])
  if (!photos.length) return { images, neutral }
  const measuredIndices = new Set(analysis.map(({ index }) => index))
  const comparable = photos.filter(
    ({ index, view }) => photoViews.includes(view) && measuredIndices.has(index),
  )
  let pairs = []
  if (comparable.length) {
    await fs.writeFile(
      path.join(directory, 'comparisons.json'),
      JSON.stringify(
        comparable.map(({ index, view, viewSource }) => ({ index, view, viewSource })),
      ),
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
    neutral,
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
        ? '추정 시점의 윤곽, 경계 일치도, 가로세로 비율과 내부 경계를 비교했습니다.'
        : '전경과 촬영 방향을 모두 확인한 사진이 없습니다. 원본과 미리보기를 직접 확인하세요.',
      pairs,
    },
  }
}

/** 신뢰 가능한 파일명 힌트를 우선하고 Vision 분류를 보조 사용 */
const referenceViews = (references, observed) =>
  references.map(({ name }, index) => {
    const named = namedViews.find(([pattern]) => pattern.test(name))?.[1]
    const inferred = observed?.views?.find(
      (photo) => photo.index === index && photoViews.includes(photo.view),
    )?.view
    return {
      index,
      id: 'photo_' + (index + 1),
      name,
      used: true,
      view: named ?? inferred,
      viewSource: named ? 'filename' : inferred ? 'vision' : undefined,
    }
  })

/** 관련 부품을 잘 보여주는 원본 사진을 우선하고 중복 시점을 줄여 요청 크기 제한 */
const selectPhotoEvidence = (photos, imageData, parts, limit) => {
  const relevant = parts.flatMap(({ evidence = [] }) => evidence)
  const ranked = [...photos].sort((a, b) => {
    const priority = ({ index }) => relevant.filter((item) => item.index === index).length
    return priority(b) - priority(a) || Number(!!b.view) - Number(!!a.view)
  })
  const selected = []
  const images = []
  const views = new Set()
  for (const allowRepeatedView of [false, true]) {
    for (const photo of ranked) {
      if (images.length === limit) break
      const data = imageData[photo.index]
      if (
        !data ||
        images.includes(data) ||
        (!allowRepeatedView && photo.view && views.has(photo.view))
      )
        continue
      images.push(data)
      selected.push({ index: photo.index, id: photo.id, view: photo.view, name: photo.name })
      if (photo.view) views.add(photo.view)
    }
  }
  return { images, selected }
}

/** 축이 알려진 정면 및 측면 사진에서 물리 크기 없이 가로·길이 대비 높이의 비율 산출 */
const projectionRatios = (photos, analysis) => {
  const measured = new Map(analysis.map(({ index, widthHeight }) => [index, widthHeight]))
  return Object.fromEntries(
    [
      ['width', ['front', 'rear']],
      ['depth', ['left', 'side']],
    ].flatMap(([axis, views]) => {
      const values = photos
        .filter(({ view }) => views.includes(view))
        .map(({ index }) => measured.get(index))
        .filter((value) => Number.isFinite(value) && value > 0)
        .sort((a, b) => a - b)
      if (!values.length || values.at(-1) / values[0] > 1.35) return []
      return [
        [
          axis,
          Math.round((values.reduce((sum, value) => sum + value, 0) / values.length) * 100) / 100,
        ],
      ]
    }),
  )
}

module.exports = {
  privateEndpoint,
  analyzePhotos,
  previewGeometry,
  referenceViews,
  selectPhotoEvidence,
  projectionRatios,
}
