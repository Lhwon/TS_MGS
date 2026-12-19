/**
 * 파일명: test-ai-glb.cjs
 * 설명: 실제 Blender 및 Three.js를 사용하는 범용 모델링과 작업 관리 검증
 * 작성자: 이희원
 * 작성일자: 2026-12-07
 */
const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const path = require('node:path')
const { tmpdir } = require('node:os')
const { randomUUID } = require('node:crypto')
const { runBlender } = require('../dist-electron/ai/glb/blender.cjs')
const { createGlbService } = require('../dist-electron/ai/glb/service.cjs')
const { revise, validateSpecification } = require('../dist-electron/ai/glb/specification.cjs')
const {
  partGeometryIssues,
  planPartId,
  verifyGlb,
} = require('../dist-electron/ai/glb/validation.cjs')

const wood = {
  id: 'wood',
  color: '#926034',
  metalness: 0,
  roughness: 0.6,
  opacity: 1,
  finish: 'wood',
}
const metal = {
  id: 'steel',
  color: '#A0A9B4',
  metalness: 0.8,
  roughness: 0.35,
  opacity: 1,
  finish: 'brushed_metal',
}
/** 검증용 직육면체 명세 구성 */
const box = (id, dimensions, position, materialId = 'steel', modifiers) => ({
  id,
  type: 'box',
  dimensions,
  position,
  materialId,
  ...(modifiers ? { modifiers } : {}),
})
/** 반복 형상 명세 구성 */
const array = (count, offset) => ({ type: 'array', count, offset })
/** 원통 명세 구성 */
const cylinder = (id, dimensions, position, rotation = [0, 0, 0], modifiers) => ({
  ...box(id, dimensions, position, 'steel', modifiers),
  type: 'cylinder',
  rotation,
})
/** 생성 검증용 설계 구성 */
const spec = (name, [width, depth, height], objects, materials = [metal]) => ({
  schemaVersion: 1,
  name,
  description: name,
  unit: 'meter',
  coordinateSystem: 'Z_UP',
  assumptions: [],
  expectedDimensions: { width, depth, height },
  materials,
  objects,
})

const fixtures = [
  spec(
    '목재 파렛트',
    [1.2, 1, 0.15],
    [
      box('plank', [1.2, 0.12, 0.028], [0, -0.44, 0.136], 'wood', [array(5, [0, 0.22, 0])]),
      box('support', [0.1, 1, 0.122], [-0.55, 0, 0.061], 'wood', [array(3, [0.55, 0, 0])]),
    ],
    [wood],
  ),
  spec(
    '철제 랙',
    [1.8, 0.75, 3],
    [
      { id: 'frame', type: 'group' },
      {
        ...box('uprights', [0.08, 0.08, 3], [-0.86, -0.335, 1.5], 'steel', [
          array(2, [1.72, 0, 0]),
          array(2, [0, 0.67, 0]),
        ]),
        parentId: 'frame',
      },
      box('shelf', [1.64, 0.75, 0.05], [0, 0, 0.3], 'steel', [array(4, [0, 0, 0.72])]),
    ],
  ),
  spec(
    '롤러 컨베이어',
    [5, 0.8, 0.9],
    [
      box('rail', [5, 0.06, 0.16], [0, -0.37, 0.82], 'steel', [array(2, [0, 0.74, 0])]),
      cylinder('roller', [0.1, 0.1, 0.68], [-2.4, 0, 0.85], [90, 0, 0], [array(25, [0.2, 0, 0])]),
      box('legs', [0.08, 0.08, 0.74], [-2.3, -0.35, 0.37], 'steel', [
        array(3, [2.3, 0, 0]),
        array(2, [0, 0.7, 0]),
      ]),
    ],
  ),
  spec(
    '산업용 안전 펜스',
    [2.1, 0.1, 2],
    [
      box('posts', [0.1, 0.1, 2], [-1, 0, 1], 'steel', [array(2, [2, 0, 0])]),
      box('pickets', [0.025, 0.025, 1.8], [-0.912, 0, 1], 'steel', [array(20, [0.096, 0, 0])]),
      box('rails', [2, 0.045, 0.05], [0, 0, 0.09], 'steel', [array(2, [0, 0, 1.82])]),
    ],
    [{ ...metal, color: '#F3C310' }],
  ),
  spec(
    '산업용 작업대',
    [1.5, 0.75, 0.9],
    [
      {
        id: 'top',
        type: 'extrude',
        profile: [
          [-0.75, -0.375],
          [0.75, -0.375],
          [0.75, 0.375],
          [-0.75, 0.375],
        ],
        dimensions: [1.5, 0.75, 0.06],
        position: [0, 0, 0.87],
        materialId: 'wood',
      },
      box('legs', [0.07, 0.07, 0.84], [-0.68, -0.31, 0.42], 'steel', [
        array(2, [1.36, 0, 0]),
        array(2, [0, 0.62, 0]),
      ]),
      {
        id: 'brace',
        type: 'curve',
        points: [
          [-0.67, 0.31, 0.12],
          [0.67, 0.31, 0.72],
        ],
        radius: 0.014,
      },
    ],
    [wood, metal],
  ),
  spec(
    '단순 AGV',
    [1.2, 0.8, 0.33],
    [
      { ...cylinder('cutout', [0.08, 0.08, 0.2], [0, 0, 0.28]), helper: true },
      box('body', [1.2, 0.8, 0.26], [0, 0, 0.2], 'steel', [
        { type: 'boolean', target: 'cutout', operation: 'DIFFERENCE' },
        { type: 'bevel', width: 0.025, segments: 2 },
      ]),
      cylinder(
        'wheel',
        [0.2, 0.2, 0.06],
        [-0.42, -0.34, 0.1],
        [90, 0, 0],
        [array(2, [0.84, 0, 0])],
      ),
      cylinder(
        'wheelBack',
        [0.2, 0.2, 0.06],
        [-0.42, 0.34, 0.1],
        [90, 0, 0],
        [array(2, [0.84, 0, 0])],
      ),
    ],
  ),
]

/** 고정된 Ollama 응답으로 실제 Blender 및 Three.js 경계의 회귀 검사 */
const run = async () => {
  const userData = await fs.mkdtemp(path.join(tmpdir(), 'ts-mgs-ai-glb-test-'))
  let payload = fixtures[0]
  let action = 'create'
  let invalid = 0
  let vision = false
  let sawImage = false
  let observationFails = false
  let observationCount = 0
  let checkLayout = false
  let imagePlan
  let planResponse
  let designResponse
  let observation = {
    subject: '검증 대상',
    parts: [{ name: '몸체', count: 1, cue: '단순 외곽' }],
    hasOpenSpace: false,
    silhouette: '단순한 외곽',
  }
  const service = createGlbService({
    userData,
    defaultModel: 'test-model',
    request: async (route, options) => {
      if (route === '/api/show') return { capabilities: vision ? ['vision'] : ['completion'] }
      const body = JSON.parse(options.body)
      if (body.messages.some((message) => message.images?.length)) sawImage = true
      const properties = body.format.properties
      if (properties.schemaVersion) imagePlan = body.messages.find(({ images }) => images)
      if (properties.subject) observationCount++
      if (properties.subject && observationFails) return { done: true, message: { content: '{}' } }
      if (properties.parts?.minItems === 1 && !properties.subject)
        return {
          done: true,
          message: {
            content: JSON.stringify({
              parts: planResponse?.(body) ?? [
                { id: 'top', intent: 'flat plate', construction: 'box', operations: [] },
              ],
            }),
          },
        }
      if (!properties.action && !properties.review && !properties.subject && invalid-- > 0)
        return { done: true, message: { content: 'bad json' } }
      if (checkLayout && properties.review) {
        const { parts } = JSON.parse(body.messages.at(-1).content)
        const top = parts.find(({ id }) => id === 'top')
        return {
          done: true,
          message: {
            content: JSON.stringify({
              review: '측정된 부품 높이 검토',
              issues: top.lower[2] < 0.8 ? [{ id: 'top', problem: '상판을 지지대 위에 배치' }] : [],
            }),
          },
        }
      }
      if (checkLayout && properties.removeObjects)
        return {
          done: true,
          message: {
            content: JSON.stringify({
              objects: [
                { id: 'top', position: [0, 0, 0.87] },
                { id: 'legs', position: [0, 0, 0.25] },
              ],
            }),
          },
        }
      assert.equal(properties.action, undefined, '모델링 중 업무 재분류 금지')
      const answer = properties.review
        ? { review: '형상 검토 완료', issues: [] }
        : properties.subject
          ? observation
          : (designResponse?.(body) ?? payload)
      return { done: true, message: { content: JSON.stringify(answer) } }
    },
  })
  /** 모델 응답 차례 구성 */
  const turn = (options = {}, callback = () => {}) =>
    service.turn(
      {
        id: randomUUID(),
        prompt: '검증',
        plan: options.regenerate || action === 'delegate' ? undefined : { action },
        ...options,
      },
      callback,
    )
  /** 오류의 예상 원인 확인 */
  const causedBy = (pattern) => (error) => pattern.test(error.cause?.message ?? error.message)
  try {
    assert.throws(() => validateSpecification({ ...fixtures[0], script: 'deny' }), /형식/)

    const crossSection = [
      [-0.8, 0],
      [0.8, 0],
      [0.7, 0.65],
      [-0.7, 0.65],
    ]
    const loft = {
      id: 'shell',
      type: 'loft',
      sections: [
        { depth: -2, profile: crossSection },
        { depth: 2, profile: crossSection },
      ],
    }
    const repairedOrder = validateSpecification({
      ...fixtures[0],
      objects: [{ ...loft, sections: [...loft.sections].reverse() }],
    })
    assert.deepEqual(repairedOrder.objects[0].sections, loft.sections)
    assert.throws(
      () =>
        validateSpecification({
          ...fixtures[0],
          objects: [{ ...loft, sections: [loft.sections[0], loft.sections[0]] }],
        }),
      /깊이 순서/,
    )

    assert.throws(
      () => validateSpecification({ ...fixtures[0], objects: [{ id: 'unsafe', type: 'python' }] }),
      /형식/,
    )
    const installed = process.env.TS_MGS_TEST_BLENDER
      ? await service.configure(process.env.TS_MGS_TEST_BLENDER)
      : await service.status()
    assert.ok(installed.version, 'Blender 4.2+가 필요합니다. ' + installed.error)
    await service.configure(installed.path)
    assert.equal(
      JSON.parse(await fs.readFile(path.join(userData, 'blender.json'), 'utf8')).path,
      installed.path,
    )
    assert.equal((await service.test()).version, installed.version)
    await assert.rejects(runBlender(path.join(userData, 'missing.exe'), ['--version']), /ENOENT/)
    await assert.rejects(runBlender(installed.path, ['--background'], { timeout: 10 }), /시간/)
    action = 'delegate'
    assert.equal(await turn(), null)
    // 공통 계획이 결정한 모델 작업의 중복 분류 방지와 명세 검증
    await assert.rejects(turn({ plan: { action: 'delegate' } }), /작업 종류/)
    const planned = await turn({ plan: { action: 'create' } })
    assert.ok(planned?.id && planned.polygons > 0)
    // 부품 계획의 시간 만료는 같은 문의를 반복하지 않고 검증 가능한 후보 생성으로 진행
    let planningCalls = 0
    planResponse = () => {
      planningCalls++
      throw new DOMException('계획 제한 시간', 'TimeoutError')
    }
    const recoveredPlan = await turn({ plan: { action: 'create', complexity: 'complex' } })
    planResponse = undefined
    assert.equal(planningCalls, 1)
    assert.ok(recoveredPlan?.id && recoveredPlan.polygons > 0 && recoveredPlan.warnings.length > 0)
    await assert.rejects(turn({ plan: { action: 'create', script: 'deny' } }), /형식/)
    const single = { name: '정면.png', data: 'data:image/png;base64,YWJj' }
    const multi = [single, { name: '후면.png', data: 'data:image/png;base64,ZGVm' }]
    await assert.rejects(turn({ images: Array(9).fill(single) }), /최대 8장/)
    await assert.rejects(turn({ images: [{ name: '손상.png', data: 'invalid' }] }), /사진 형식/)
    await assert.rejects(turn({ image: single.data, images: multi }), /사진 요청 형식/)
    action = 'create'
    await assert.rejects(turn({ image: 'data:image/png;base64,YWJj' }), /Vision/)
    await assert.rejects(service.read('../../other.glb'), /만료/)

    invalid = 3
    await assert.rejects(turn(), causedBy(/JSON/))

    // 기본 박스 치수가 누락되어도 원문의 전체 치수 보존
    const boxWithoutDimensions = { id: 'box_body', type: 'box', materialId: 'wood' }
    payload = {
      ...spec('나무 상자', [0.6, 0.4, 0.3], [boxWithoutDimensions], [wood]),
      expectedDimensions: {},
    }
    assert.throws(() => validateSpecification(payload), /objects\[0\]\.dimensions/)
    const prompt = '가로 600mm, 깊이 400mm, 높이 300mm인 밝은 갈색 나무 상자를 GLB로 만들어 줘.'
    const simpleBox = await turn({ prompt })
    assert.deepEqual(service.file(simpleBox.id).spec.objects[0].dimensions, [0.6, 0.4, 0.3])
    assert.deepEqual(
      Object.values(simpleBox.dimensions).map((size) => Math.round(size * 1000)),
      [600, 400, 300],
    )
    assert.ok(!simpleBox.warnings.some((warning) => warning.includes('허용 오차')))

    // 여러 부품의 개별 치수에 전체 치수 대입 방지
    payload = {
      ...payload,
      objects: [boxWithoutDimensions, { ...boxWithoutDimensions, id: 'lid' }],
    }
    await assert.rejects(turn({ prompt }), causedBy(/objects\[0\]\.dimensions/))

    // 상판의 가로와 깊이 및 두께를 유지하면서 평면 모서리 가공 검증
    const roundedTop = {
      ...box('top', [0.6, 0.4, 0.025], [0, 0, 0.0125], 'wood'),
      cornerRadius: 0.018,
    }
    payload = spec('라운드 상판', [0.6, 0.4, 0.025], [roundedTop], [wood])
    assert.throws(
      () => validateSpecification({ ...payload, objects: [{ ...roundedTop, cornerRadius: 0.2 }] }),
      /절반보다/,
    )
    const rounded = await turn()
    assert.deepEqual(
      Object.values(rounded.dimensions).map((size) => Math.round(size * 1000)),
      [600, 400, 25],
    )
    assert.ok(rounded.polygons > 100)

    payload = spec('단면 연결 형상', [1.6, 4, 0.65], [loft])
    const loftResult = await turn()
    assert.ok(loftResult.polygons >= 12)
    assert.deepEqual(
      Object.values(loftResult.dimensions).map((size) => Math.round(size * 1000)),
      [1600, 4000, 650],
    )

    invalid = 1
    let first
    for (const fixture of fixtures) {
      payload = fixture
      const stages = []
      const result = await turn({}, ({ state }) => stages.push(state))
      first ??= result
      assert.ok(result.polygons > 0 && result.vertices > 0)
      assert.deepEqual(
        result.warnings.filter((warning) => warning.includes('허용 오차')),
        [],
      )
      assert.ok(stages.includes('exporting') && stages.includes('validating'))
      assert.ok((await service.read(result.id)).bytes.byteLength === result.bytes)
      console.log(
        result.name,
        result.dimensions,
        result.polygons,
        result.iso ? '4면 미리보기' : '미리보기 생략',
      )
    }
    const before = service.file(first.id).spec
    const ambiguousPlan = { parts: [{ id: 'part-001' }, { id: 'part_001' }] }
    assert.equal(planPartId({ id: 'part_001_shell' }, { parts: [{ id: 'part-001' }] }), 'part-001')
    assert.equal(planPartId({ id: 'part_001_shell' }, ambiguousPlan), undefined)
    assert.equal(planPartId({ id: 'part_001_shell', planId: 'foreign' }, ambiguousPlan), undefined)
    const merged = revise(before, {
      objects: [
        { id: 'plank', position: ['0', '-44cm', '136mm'] },
        { id: 'plank', position: [0, -0.44, 0.136], rotation: [0, 0, 1] },
      ],
    })
    assert.deepEqual(merged.objects[0].position, [0, -0.44, 0.136])
    assert.deepEqual(merged.objects[0].rotation, [0, 0, 1])
    assert.throws(
      () => revise(before, { objects: [{ id: 'plank', rotation: ['1mm', 0, 0] }] }),
      /rotation/,
    )
    assert.throws(
      () => revise(before, { objects: [{ id: 'absent', position: [0, 0, 0] }] }),
      /존재하지 않는/,
    )
    assert.throws(() => revise(fixtures[1], { removeObjects: ['frame'] }), {
      code: 'GLB_REFERENCE',
      ids: ['frame'],
    })
    assert.throws(
      () =>
        revise(
          {
            ...fixtures[1],
            objects: [{ id: 'second_group', type: 'group' }, ...fixtures[1].objects],
          },
          {
            objects: [
              { id: 'frame', parentId: 'second_group' },
              { id: 'second_group', parentId: 'frame' },
            ],
          },
        ),
      /순환/,
    )
    assert.throws(
      () => validateSpecification({ ...before, objects: [before.objects[0], before.objects[0]] }),
      /중복/,
    )
    const conflict = { objects: [{ id: 'plank', rotation: [0, 0, 8] }], removeObjects: ['plank'] }
    assert.throws(() => revise(before, conflict), { code: 'GLB_EDIT_CONFLICT' })
    assert.throws(
      () =>
        revise(before, { objects: [...conflict.objects, { id: 'plank', rotation: [0, 0, 9] }] }),
      { code: 'GLB_EDIT_CONFLICT' },
    )
    action = 'revise'
    payload = { materials: [{ ...wood, id: 'unused_gray', color: '#808080' }] }
    await assert.rejects(turn({ previous: first.id }), /새 결과가 생성되지 않아 기존 모델을 보존/)
    payload = conflict
    await assert.rejects(turn({ previous: first.id }), causedBy(/수정과 삭제/))
    payload = { removeObjects: ['plank'] }
    await assert.rejects(turn({ previous: first.id }), causedBy(/삭제 의도/))
    assert.deepEqual(service.file(first.id).spec, before)
    let corrections = 0
    designResponse = (body) => {
      if (body.messages.some(({ content }) => content.includes('GLB_EDIT_CONFLICT'))) {
        corrections++
        return { materials: [{ id: wood.id, color: '#808080' }] }
      }
      return conflict
    }
    const revised = await turn({ previous: first.id })
    designResponse = undefined
    const after = service.file(revised.id).spec
    assert.equal(corrections, 1)
    assert.equal(revised.previous, first.id)
    assert.deepEqual(after.objects, before.objects)
    assert.equal(after.materials[0].color, '#808080')
    assert.equal(after.materials[0].roughness, before.materials[0].roughness)
    assert.equal(before.materials[0].color, wood.color)

    // 기술 검증을 통과한 부분 재설계를 새로운 버전으로 제공하고 원본 유지
    payload = { ...before, materials: [{ ...wood, color: '#111111' }] }
    const partialRedesign = await turn({
      plan: { action: 'revise', edit: 'redesign' },
      previous: first.id,
      prompt: '전체적으로 더 정교하고 원본과 비슷하게 만들어 줘.',
    })
    assert.notEqual(partialRedesign.id, first.id)
    assert.equal(partialRedesign.previous, first.id)
    assert.ok(partialRedesign.warnings.length)
    assert.deepEqual(service.file(first.id).spec, before)
    /** 내장 PBR 텍스처의 용도와 변경된 색상 리소스 확인 */
    const glbMaterial = async (id) => {
      const bytes = Buffer.from((await service.read(id)).bytes)
      const jsonEnd = bytes.readUInt32LE(12) + 20
      const gltf = JSON.parse(bytes.toString('utf8', 20, jsonEnd))
      const material = gltf.materials[0]
      const { baseColorTexture, metallicRoughnessTexture } = material.pbrMetallicRoughness
      assert.ok(baseColorTexture && metallicRoughnessTexture && material.normalTexture)
      assert.ok(gltf.images.every(({ mimeType, uri }) => mimeType === 'image/png' && !uri))
      const image = gltf.images[gltf.textures[baseColorTexture.index].source]
      const view = gltf.bufferViews[image.bufferView]
      const start = jsonEnd + 8 + (view.byteOffset ?? 0)
      return { bytes, start, color: bytes.subarray(start, start + view.byteLength) }
    }
    const originalMaterial = await glbMaterial(first.id)
    assert.equal(originalMaterial.bytes.readUInt32BE(originalMaterial.start + 16), 256)
    assert.notDeepEqual(originalMaterial.color, (await glbMaterial(revised.id)).color)

    // 제한을 벗어난 내장 텍스처가 브라우저로 전달되기 전 차단
    const oversizedTexture = path.join(userData, 'oversized-texture.glb')
    originalMaterial.bytes.writeUInt32BE(4096, originalMaterial.start + 16)
    await fs.writeFile(oversizedTexture, originalMaterial.bytes)
    await assert.rejects(verifyGlb(oversizedTexture, before), /512픽셀/)

    const cancelId = randomUUID()
    action = 'create'
    payload = fixtures[0]
    await assert.rejects(
      turn({ id: cancelId }, ({ state }) => {
        if (state === 'exporting') service.cancel(cancelId)
      }),
      /취소/,
    )
    // 관찰 결과의 유효 여부와 관계없이 절차가 원본 사진을 참조하는지 검증
    vision = true
    observationFails = true
    payload = { ...fixtures[0], objects: [] }
    await assert.rejects(turn({ images: multi }), causedBy(/objects/))
    assert.deepEqual(imagePlan.images, ['YWJj', 'ZGVm'])
    assert.ok(imagePlan.content.includes(JSON.stringify(['정면.png', '후면.png'])))
    observationFails = false
    payload = fixtures[0]
    const reference = (await service.read(first.id)).images
    if (reference.iso) {
      assert.deepEqual(Object.keys(reference), ['iso', 'front', 'side', 'top'])
      vision = true
      const fromImage = await turn({ image: reference.iso })
      assert.equal(fromImage.visual.status, 'unavailable')
      assert.ok(sawImage)
      assert.ok(imagePlan.images.length)
      assert.ok((await service.read(fromImage.id)).neutral.iso)
      assert.deepEqual(service.file(fromImage.id).spec.expectedDimensions, {})

      // 이미지의 잘못 추정된 전체 치수보다 사용자 입력을 우선 적용
      payload = { ...fixtures[0], expectedDimensions: { width: '1200mm' } }
      const sizedImage = await turn({
        image: reference.iso,
        prompt: '사진의 파렛트 가로 1200mm로 생성해 줘.',
      })
      assert.deepEqual(service.file(sizedImage.id).spec.expectedDimensions, { width: 1.2 })
      const previousObservations = observationCount
      payload = { ...fixtures[0], materials: [{ ...wood, color: '#A36644' }] }
      const rebuilt = await turn({ previous: sizedImage.id, regenerate: true, prompt: '다시 생성' })
      assert.equal(rebuilt.previous, sizedImage.id)
      assert.equal(observationCount, previousObservations)
      assert.deepEqual(service.file(rebuilt.id).spec.expectedDimensions, { width: 1.2 })
      assert.equal(service.file(rebuilt.id).spec.materials[0].color, '#A36644')
      assert.ok(imagePlan.images.length)

      // 이전 사진이 있더라도 텍스트 전용 모델에서 기존 모델의 채팅 수정 검증
      vision = false
      action = 'revise'
      payload = { materials: [{ id: wood.id, color: '#775533' }] }
      const edited = await turn({
        previous: rebuilt.id,
        prompt: '목재 색상을 진한 갈색으로 변경해 줘.',
      })
      assert.equal(service.file(edited.id).spec.materials[0].color, '#775533')
      assert.equal(observationCount, previousObservations)
      vision = true
      action = 'create'

      // 여러 지지부와 개구 공간이 누락된 경우에도 기술 검증된 GLB와 경고 확인
      observation = {
        subject: '개방형 테이블',
        parts: [
          { name: '상판', count: 1, cue: '얇은 수평 판' },
          { name: '다리', count: 4, cue: '모서리의 수직 원통' },
        ],
        hasOpenSpace: true,
        silhouette: '얇은 상판과 열린 하부',
      }
      payload = spec('단일 박스', [1, 1, 1], [box('body', [1, 1, 1], [0, 0, 0])])
      const draftWithoutOpening = await turn({ image: reference.iso })
      assert.ok(draftWithoutOpening.warnings.some((warning) => /단일 박스/.test(warning)))

      // 반복 부품 누락 경고와 실행 가능한 메시 확인
      payload = spec(
        '지지대 누락',
        [1, 1, 1],
        [
          box('top', [1, 1, 0.03], [0, 0, 0.985]),
          box('leg', [0.03, 0.03, 0.97], [0.4, 0.4, 0.485]),
        ],
      )
      const draftWithMissingSupports = await turn({ image: reference.iso })
      assert.ok(draftWithMissingSupports.warnings.some((warning) => /반복 부품 4개/.test(warning)))

      // 부품 겹침이 발생한 신규 결과에서 경고 유지
      payload = spec(
        '중복 패널',
        [1, 1, 1],
        [box('cover', [1, 1, 1], [0, 0, 0]), box('display', [1, 1, 1], [0, 0, 0])],
      )
      const draftWithOverlap = await turn({ image: reference.iso })
      assert.ok(draftWithOverlap.warnings.some((warning) => /occupy the same volume/.test(warning)))

      // 관찰 ID와 플랜 ID 오류 복구 및 실제 메시의 곡면 연결 검사
      observation = {
        subject: '곡면 시험체',
        parts: [
          {
            id: 'ref-part-1',
            name: '외피',
            count: 1,
            cue: '연결된 곡면',
            evidence: [{ index: 0 }],
            features: [{ id: 'side-curve', kind: 'curvature', source: 'observed' }],
          },
        ],
        hasOpenSpace: false,
        silhouette: '곡면 외형',
      }
      planResponse = (body) => [
        {
          id: 'part-001',
          intent: '외피',
          construction: 'sphere',
          operations: [],
          referenceId: body.messages.at(-1).content.includes('GLB_PART_REFERENCE')
            ? 'ref_part_1'
            : 'foreign',
        },
      ]
      designResponse = (body) => {
        if (body.format.properties.removeObjects) {
          assert.ok(body.messages.some(({ content }) => content.includes('GLB_PART_REFERENCE')))
          return { objects: [{ id: 'part_001_shell', planId: 'part_001' }] }
        }
        return spec(
          '곡면 시험체',
          [1, 1, 1],
          [
            {
              ...box('part_001_shell', [1, 1, 1], [0, 0, 0.5]),
              type: 'sphere',
              planId: 'foreign',
            },
          ],
        )
      }
      const linked = await turn({ image: reference.iso })
      const linkedDesign = service.file(linked.id)
      assert.equal(linkedDesign.spec.objects[0].planId, 'plan_part_1')
      assert.equal(linkedDesign.plan.parts[0].evidence[0].photoId, 'photo_1')
      assert.ok(linkedDesign.parts[0].meshId)
      assert.deepEqual(
        partGeometryIssues(linkedDesign.plan, linkedDesign.parts, linkedDesign.operations),
        [],
      )
      assert.equal(
        linkedDesign.metrics.recovery.filter(({ code }) => code === 'GLB_PART_REFERENCE').length,
        2,
      )
      planResponse = undefined
      designResponse = undefined
    }
    const workbench = fixtures[4]
    payload = {
      ...workbench,
      objects: workbench.objects.map((item) =>
        item.id === 'top' ? { ...item, position: [0, 0, 0.03] } : item,
      ),
    }
    checkLayout = true
    const fixedLayout = await turn({
      prompt: '상판이 다리 위에 놓인 산업용 작업대 GLB를 만들어 줘.',
    })
    const built = service.file(fixedLayout.id)
    assert.deepEqual(built.spec.objects.find(({ id }) => id === 'top').position, [0, 0, 0.87])
    assert.deepEqual(
      built.spec.objects.find(({ id }) => id === 'legs'),
      workbench.objects[1],
    )
    assert.ok(built.parts.find(({ id }) => id === 'top').lower[2] >= 0.8)
    checkLayout = false
    payload = spec(
      '부분 연산 검증',
      [1, 1, 1],
      [
        {
          ...box('keep', [1, 1, 1], [0, 0, 0.5]),
          modifiers: [
            {
              type: 'edgeBevel',
              id: 'large_fillet',
              style: 'fillet',
              axis: 'X',
              sides: ['min', 'max'],
              radius: 0.9,
              segments: 6,
            },
            { type: 'array', count: 0, offset: [1, 0, 0] },
          ],
        },
        { id: 'invalid_part', type: 'box' },
      ],
    )
    const partial = await turn({ prompt: '독립 부품과 모서리 가공이 있는 GLB를 만들어 줘.' })
    assert.equal(partial.objects, 1)
    assert.ok(partial.warnings.some((warning) => warning.includes('invalid_part')))
    assert.ok(partial.warnings.some((warning) => warning.includes('array')))
    assert.ok(
      service
        .file(partial.id)
        .operations.some(({ operation, failed }) => operation === 'edgeBevel' && failed),
    )
    console.log(
      '구조화 요청 분기, JSON 재시도, 실행 실패·시간 제한·취소, 부품 단위 자동 수정·변경 보존 통과',
    )
  } finally {
    await service.dispose()
    await fs.rm(userData, { recursive: true, force: true })
  }
}

run().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
