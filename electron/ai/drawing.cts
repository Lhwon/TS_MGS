/**
 * 파일명: drawing.cts
 * 설명: 도면 Vision 요청과 영역 및 중심선 응답 검증
 * 작성자: 이희원
 * 작성일자: 2026-12-11
 */
import { drawingInstruction } from './prompts.cjs'
import { withModel, modelFeatures, requestJson, VISION_MODEL } from './ollama.cjs'
import type { DrawingVision } from '../../src/shared/desktop/assistant.d.ts' with {
  'resolution-mode': 'import',
}
import type { IpcRequests } from '../../src/shared/desktop/bridge.d.ts' with {
  'resolution-mode': 'import',
}
import { routeColors } from '../assistant-tools.cjs'
import { resolveAssistantThink, structuredOutputTokens } from './capabilities.cjs'
import { runRequest } from './requests.cjs'

type DrawingRequest = Parameters<IpcRequests['ai:drawing']>[0]

/** 타일과 전체 도면의 분석 범위 및 색상 마스크에 맞춘 응답 계약 생성 */
const drawingSchema = (
  payload: DrawingRequest,
  colors: string[],
  overview: boolean,
  measured: boolean,
) => {
  const coordinate = { type: 'number', minimum: 0, maximum: 1000 }
  return {
    type: 'object',
    properties: {
      // 관찰 결과와 구분하여 사용자의 판단이 필요한 항목만 질문으로 제안
      ask_user: { type: 'string', maxLength: 500 },
      ...(colors.length
        ? {
            bandReview: {
              type: 'object',
              additionalProperties: false,
              properties: Object.fromEntries(
                colors.map((color) => [
                  color,
                  {
                    type: 'string',
                    enum: [
                      'userDesignated',
                      'possibleAisle',
                      'directionMarkers',
                      'equipmentOrMarkings',
                      'boundary',
                      'uncertain',
                    ],
                  },
                ]),
              ),
              required: colors,
            },
          }
        : {}),
      routeColor: {
        type: 'string',
        enum: [...(measured ? colors : routeColors), 'unknown'],
      },
      summary: { type: 'string', maxLength: 320 },
      uncertainty: { type: 'string', maxLength: 200 },
      ...(overview
        ? {
            reviewAreas: {
              type: 'array',
              maxItems: 1,
              items: {
                type: 'object',
                additionalProperties: false,
                properties: {
                  x: coordinate,
                  y: coordinate,
                  width: { type: 'number', exclusiveMinimum: 0, maximum: 1000 },
                  height: { type: 'number', exclusiveMinimum: 0, maximum: 1000 },
                  question: { type: 'string', minLength: 1, maxLength: 200 },
                },
                required: ['x', 'y', 'width', 'height', 'question'],
              },
            },
          }
        : {}),
      routeMarkers: {
        type: 'array',
        maxItems: payload.task === 'objects' ? 0 : 24,
        items: {
          type: 'object',
          additionalProperties: false,
          properties: {
            x: coordinate,
            y: coordinate,
            travel: { type: 'string', enum: ['oneWay', 'bothWays'] },
            tip: {
              type: 'object',
              additionalProperties: false,
              properties: { x: coordinate, y: coordinate },
              required: ['x', 'y'],
            },
          },
          required: ['x', 'y', 'travel'],
        },
      },
      references: {
        type: 'array',
        maxItems: 2,
        items: {
          type: 'object',
          properties: {
            axis: { type: 'string', enum: ['x', 'y'] },
            start: { type: 'number' },
            end: { type: 'number' },
            cross: { type: 'number' },
            mm: { type: 'number' },
          },
          required: ['axis', 'start', 'end', 'cross', 'mm'],
        },
      },
      doors: {
        type: 'array',
        maxItems: 12,
        items: {
          type: 'object',
          properties: {
            label: { type: 'string' },
            x: { type: 'number' },
            y: { type: 'number' },
          },
          required: ['label', 'x', 'y'],
        },
      },
      objects: {
        type: 'array',
        maxItems: payload.task === 'objects' ? 32 : 0,
        items: {
          type: 'object',
          additionalProperties: false,
          properties: {
            kind: {
              type: 'string',
              enum: ['rack', 'shelf', 'conveyor', 'equipment', 'port', 'obstacle', 'text'],
            },
            label: { type: 'string' },
            x: { type: 'number', minimum: 0, maximum: 999 },
            y: { type: 'number', minimum: 0, maximum: 999 },
            width: { type: 'number', exclusiveMinimum: 0, maximum: 1000 },
            height: { type: 'number', exclusiveMinimum: 0, maximum: 1000 },
            rotation: { type: 'number' },
            confidence: { type: 'number', minimum: 0, maximum: 1 },
          },
          required: ['kind', 'label', 'x', 'y', 'width', 'height', 'rotation', 'confidence'],
        },
      },
      routes: {
        type: 'array',
        maxItems: measured || payload.task === 'review' ? 0 : 80,
        items: {
          type: 'object',
          properties: {
            confidence: { type: 'number', minimum: 0, maximum: 1 },
            points: {
              type: 'array',
              minItems: 2,
              maxItems: 60,
              items: {
                type: 'object',
                properties: { x: { type: 'number' }, y: { type: 'number' } },
                required: ['x', 'y'],
              },
            },
          },
          required: ['points', 'confidence'],
        },
      },
    },
    required: [
      ...(colors.length ? ['bandReview'] : []),
      'routeColor',
      'summary',
      'uncertainty',
      ...(overview ? ['reviewAreas'] : []),
      'routeMarkers',
      'objects',
      'routes',
      'references',
      'doors',
    ],
  }
}

/** 인식된 좌표와 방향 표식 및 유효한 도면 참조만 도메인으로 전달 */
const readVision = (
  content: string,
  task: DrawingRequest['task'],
  overview: boolean,
  colors: string[],
  format: ReturnType<typeof drawingSchema>,
) => {
  const result: DrawingVision & {
    bandReview?: Record<string, unknown>
    reviewAreas?: NonNullable<DrawingVision['reviewArea']>[]
  } = JSON.parse(content)
  const area = overview && Array.isArray(result.reviewAreas) ? result.reviewAreas[0] : undefined
  const reviewArea =
    area &&
    [area.x, area.y, area.width, area.height].every(Number.isFinite) &&
    area.x >= 0 &&
    area.y >= 0 &&
    area.width > 0 &&
    area.height > 0 &&
    area.x + area.width <= 1000 &&
    area.y + area.height <= 1000 &&
    typeof area.question === 'string' &&
    area.question.trim() &&
    area.question.length <= 200
      ? {
          x: area.x,
          y: area.y,
          width: area.width,
          height: area.height,
          question: area.question,
        }
      : undefined
  const observations = colors.flatMap((color) => {
    const note = result.bandReview?.[color]
    return typeof note === 'string' ? [color + ' · ' + note.slice(0, 160)] : []
  })
  const directionMarkerColors = colors.filter(
    (color) => result.bandReview?.[color] === 'directionMarkers',
  )
  const routeMarkers = (Array.isArray(result.routeMarkers) ? result.routeMarkers : [])
    .filter(
      (marker) =>
        marker &&
        (marker.travel === 'oneWay' || marker.travel === 'bothWays') &&
        (marker.tip === undefined || !!marker.tip) &&
        [marker.x, marker.y, ...(marker.tip ? [marker.tip.x, marker.tip.y] : [])].every(
          (value) => Number.isFinite(value) && value >= 0 && value <= 1000,
        ),
    )
    .slice(0, task === 'objects' ? 0 : 24)
    .map(({ x, y, travel, tip }) => ({
      x,
      y,
      travel,
      ...(tip && { tip: { x: tip.x, y: tip.y } }),
    }))
  result.references = (Array.isArray(result.references) ? result.references : [])
    .filter(
      (item) =>
        item &&
        ['x', 'y'].includes(item.axis) &&
        [item.start, item.end, item.cross, item.mm].every(Number.isFinite) &&
        item.cross >= 0 &&
        item.cross <= 1000 &&
        Math.min(item.start, item.end) >= 0 &&
        Math.max(item.start, item.end) <= 1000 &&
        Math.abs(item.end - item.start) >= 1 &&
        item.mm > 0 &&
        item.mm <= 1e7,
    )
    .slice(0, 2)
  result.doors = (Array.isArray(result.doors) ? result.doors : [])
    .filter(
      (item) =>
        item &&
        typeof item.label === 'string' &&
        item.label.length <= 120 &&
        [item.x, item.y].every((value) => Number.isFinite(value) && value >= 0 && value <= 1000),
    )
    .slice(0, 12)
  if (
    !format.properties.routeColor.enum.includes(result.routeColor) ||
    typeof result.summary !== 'string' ||
    typeof result.uncertainty !== 'string'
  )
    throw new Error('도면 의미 분석 형식이 올바르지 않습니다.')
  if (
    !Array.isArray(result.objects) ||
    result.objects.length > 32 ||
    !Array.isArray(result.routes) ||
    result.routes.length > 80
  )
    throw new Error('도면 객체 분석 개수가 범위를 초과합니다.')
  let discarded = 0
  let clipped = 0
  result.objects = result.objects.filter((object) => {
    if (
      !object ||
      !['rack', 'shelf', 'conveyor', 'equipment', 'port', 'obstacle', 'text'].includes(
        object.kind,
      ) ||
      typeof object.label !== 'string' ||
      object.label.length > 300 ||
      ![object.x, object.y, object.width, object.height, object.rotation, object.confidence].every(
        Number.isFinite,
      ) ||
      object.x < 0 ||
      object.y < 0 ||
      object.x >= 1000 ||
      object.y >= 1000 ||
      object.width <= 0 ||
      object.height <= 0 ||
      object.confidence < 0 ||
      object.confidence > 1
    ) {
      discarded++
      return false
    }
    if (object.x + object.width > 1000 || object.y + object.height > 1000) {
      object.width = Math.min(object.width, 1000 - object.x)
      object.height = Math.min(object.height, 1000 - object.y)
      object.confidence = Math.min(object.confidence, 0.65)
      clipped++
    }
    return true
  })
  if (discarded || clipped)
    result.uncertainty += ` 경계 밖 객체 ${discarded}개 제외 · 영상 경계에서 잘린 객체 ${clipped}개 검토 필요`
  let discardedRoutes = 0
  result.routes = result.routes.filter((route) => {
    if (
      !route ||
      !Number.isFinite(route.confidence) ||
      route.confidence < 0 ||
      route.confidence > 1 ||
      !Array.isArray(route.points) ||
      route.points.length < 2 ||
      route.points.length > 60 ||
      route.points.some(
        (point) =>
          !point ||
          !Number.isFinite(point.x) ||
          !Number.isFinite(point.y) ||
          point.x < 0 ||
          point.y < 0 ||
          point.x > 1000 ||
          point.y > 1000,
      )
    ) {
      discardedRoutes++
      return false
    }
    return true
  })
  if (discardedRoutes) result.uncertainty += ` 중심선 ${discardedRoutes}개 좌표 오류로 제외`
  return {
    ...(typeof result.ask_user === 'string' &&
    result.ask_user.trim() &&
    result.ask_user.length <= 500
      ? { ask_user: result.ask_user.trim() }
      : {}),
    routeColor: directionMarkerColors.includes(result.routeColor) ? 'unknown' : result.routeColor,
    summary: [...observations, result.summary].join('\n').slice(0, 2000),
    uncertainty: result.uncertainty.slice(0, 2000),
    directionMarkerColors,
    routeMarkers,
    reviewArea,
    objects: result.objects,
    routes: result.routes,
    references: result.references,
    doors: result.doors,
  }
}

/**
 * 이미지 입력 모델로 경로 색상과 도면의 의미를 확인하는 내부망 도면 해석
 * @param payload 요청 식별자와 축소한 도면 이미지
 * @param signal 외부 취소 신호
 * @returns 색상 선택과 도면 해석의 불확실성
 */
export const aiAnalyzeDrawing = async (payload: DrawingRequest, signal?: AbortSignal) => {
  if (
    !payload ||
    typeof payload.id !== 'string' ||
    !/^[\w-]{1,80}$/.test(payload.id) ||
    (payload.model !== undefined &&
      (typeof payload.model !== 'string' || !payload.model.trim() || payload.model.length > 200)) ||
    (payload.task !== undefined && !['overview', 'objects', 'review'].includes(payload.task)) ||
    (payload.instruction !== undefined &&
      (typeof payload.instruction !== 'string' || payload.instruction.length > 100000)) ||
    (payload.measurements !== undefined &&
      (!Array.isArray(payload.measurements) ||
        payload.measurements.length > routeColors.length ||
        payload.measurements.some(
          (item) =>
            !item ||
            !routeColors.includes(item.color) ||
            item.largestConnectedPercent > 100 ||
            ![
              item.pixels,
              item.components,
              item.segments,
              item.junctions,
              item.largestConnectedPercent,
              item.meanBandPixels,
            ].every((value) => Number.isSafeInteger(value) && value >= 0),
        ))) ||
    typeof payload.image !== 'string' ||
    payload.image.length > 2400000 ||
    !/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(payload.image)
  )
    throw new Error('도면 분석 이미지 형식을 확인하세요.')
  return withModel(payload, VISION_MODEL, (model) =>
    runRequest(payload.id, signal, async (requestSignal) => {
      const overview = payload.task === undefined || payload.task === 'overview'
      const capabilities = await modelFeatures(model, requestSignal)
      if (capabilities.vision !== true)
        throw Error(
          capabilities.vision === false
            ? '선택한 모델은 Vision을 지원하지 않습니다.'
            : '모델의 Vision 지원 여부를 확인할 수 없습니다.',
        )
      const think = resolveAssistantThink(capabilities, payload.think)
      const context = 8192
      // 결론보다 색상별 관찰을 먼저 작성해 시각 추정과 실측의 충돌 검토
      const colors = overview ? (payload.measurements?.map((item) => item.color) ?? []) : []
      // 원본 색상 마스크가 있으면 좌표 계산은 추적기에 위임하고 객체 타일에서만 추가 경로 추출
      const measured = colors.some((color) => color !== 'black')

      const format = drawingSchema(payload, colors, overview, measured)
      const data = await requestJson('/api/chat', {
        method: 'POST',
        timeout: 180000,
        signal: requestSignal,
        body: JSON.stringify({
          model,
          stream: false,
          think,
          format,
          options: {
            temperature: 0,
            num_ctx: context,
            num_predict: structuredOutputTokens(
              payload.task === 'objects' ? 4096 : 2048,
              context,
              think,
            ),
          },
          messages: [
            {
              role: 'system',
              content: drawingInstruction(overview),
            },
            {
              role: 'user',
              content:
                payload.task === 'review'
                  ? '이 이미지는 전체 도면에서 선택한 확대 구역입니다. 보이는 표식과 연결만 관찰해 아래의 재확인 질문에 summary로 답하세요. 잘려 보이는 부분은 uncertainty로 구분하고 objects, routes, references, doors는 빈 배열로 반환하세요.\n' +
                    JSON.stringify(payload.instruction ?? '')
                  : payload.task === 'objects'
                    ? '확대한 도면 구역입니다. 가장 명확한 객체를 최대 24개까지만 반환하세요. 설비와 랙·선반·컨베이어, 도킹 포트, 장애물과 문자를 각각 인식하고 실제 위치의 경계 상자를 반환하세요. 식별 문자는 원문 그대로 작성하세요. 불명확한 것은 낮은 confidence로 표시하세요.' +
                      (payload.instruction
                        ? '\n사용자 요청과 확인한 답변: ' +
                          JSON.stringify(payload.instruction.slice(-3000))
                        : '')
                    : '전체 도면 또는 스케치입니다. 사용자가 묻는 형태와 연결 관계를 영상에서 확인해 summary에 설명하세요. 읽을 수 있는 가장 긴 가로 및 세로 치수선의 끝 좌표와 인쇄된 실제 길이를 references에, 식별한 출입구 중심을 doors에 반환하세요. objects는 빈 배열로 반환하세요.' +
                      (measured
                        ? ' 원본 통로 좌표는 별도 추출하므로 routes는 빈 배열입니다. 실제 운행 확정이 아니라 지도 초안 작성에 유력한 통로 후보를 평가하세요.'
                        : ' 흑백 도면이면 명확한 통로의 중심선을 routes로 반환하세요.') +
                      (payload.measurements?.length
                        ? '\n원본 색상별 마스크 실측입니다. 이미지의 위치·용도와 함께 판단하고 단순 기호·벽체와 연결 통로를 구분하세요. ' +
                          JSON.stringify(payload.measurements, [
                            'color',
                            'pixels',
                            'components',
                            'segments',
                            'junctions',
                            'largestConnectedPercent',
                            'meanBandPixels',
                          ])
                        : '') +
                      (payload.instruction
                        ? '\n다음은 도면 해석에 사용할 사용자 요청입니다. 도면의 표시와 대조하세요. 응답 형식은 변경하지 마세요.\n' +
                          JSON.stringify(payload.instruction.slice(0, 3000))
                        : ''),
              images: [payload.image.split(',')[1]],
            },
          ],
        }),
      })
      if (!data.done || data.done_reason === 'length' || !data.message?.content)
        throw new Error('도면 의미 분석이 완료되지 않았습니다.')

      return readVision(data.message.content, payload.task, overview, colors, format)
    }),
  )
}
