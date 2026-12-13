/**
 * 파일명: test-glb-geometry.cjs
 * 설명: 형상 연산과 내보낸 GLB 검증
 * 작성자: hwlee
 * 작성일자: 2026-12-08
 */
/** 범용 연산 명세가 Blender 메시와 Three.js GLB에 적용되는지 검증 */
const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const os = require('node:os')
const path = require('node:path')
const { discover, runBlender } = require('../dist-electron/ai/glb/blender.cjs')
const { validateSpecification } = require('../dist-electron/ai/glb/specification.cjs')
const {
  assertFormedGeometry,
  compileSinglePanel,
  modelingEngine,
  selectModelingFamily,
} = require('../dist-electron/ai/glb/modeling.cjs')
const {
  detachedParts,
  assemblyIssues,
  fitContact,
  partGeometryIssues,
  requestedGeometryIssues,
  verifyGlb,
} = require('../dist-electron/ai/glb/validation.cjs')

/** 절곡 검증용 연산 구성 */
const bend = (amount, range) => ({
  type: 'deform',
  method: 'bend',
  axis: 'X',
  direction: 'Z',
  amount,
  range,
})
/** 가공 기준 부재 구성 */
const bar = (id, modifiers) => ({ id, type: 'box', dimensions: [1.5, 0.18, 0.04], modifiers })
/** 단면의 직사각형 윤곽 구성 */
const rectangle = (x, y) => [
  [-x, -y],
  [x, -y],
  [x, y],
  [-x, y],
]
const circularSection = { kind: 'circle', size: [0.075, 0.075] }
/** 경로 가공용 명세 구성 */
const sweep = (id, path, crossSection = circularSection) => ({
  id,
  type: 'sweep',
  path,
  crossSection,
})
const shell = { type: 'solidify', thickness: 0.018 }
const grid = [
  [
    [-0.55, -0.35, 0.1],
    [0, -0.35, 0],
    [0.55, -0.35, 0.1],
  ],
  [
    [-0.55, 0, 0.1],
    [0, 0, -0.1],
    [0.55, 0, 0.1],
  ],
  [
    [-0.55, 0.35, 0.1],
    [0, 0.35, 0],
    [0.55, 0.35, 0.1],
  ],
]
/** 기준값 대비 편차 계산 */
const relative = (a, b) => Math.abs(a - b)
const localEdge = {
  type: 'edgeBevel',
  id: 'front_edge',
  style: 'fillet',
  axis: 'X',
  sides: ['min', 'max'],
  radius: 0.012,
  segments: 6,
}
const straight = [
  [0.18, 0.46],
  [0.82, 0.46],
]
const sPath = [
  [0.16, 0.24],
  [0.72, 0.2],
  [0.28, 0.79],
  [0.84, 0.76],
]
/** 곡면 가공 기준 형상 구성 */
const surfaceForm = (id, line, kind = 'ridge') => ({
  type: 'surfaceForm',
  id,
  kind,
  line,
  interpolation: line.length === 4 ? 'bezier' : 'polyline',
  face: 'positiveZ',
  widthMeters: 0.09,
  amount: 0.012,
})
const flatGrid = grid.map((row) => row.map(([x, y]) => [x, y, 0]))
const surfaceFixtures = [
  bar('LocalEdge', [localEdge]),
  {
    id: 'ExistingFlatMesh',
    type: 'box',
    dimensions: [0.72, 0.5, 0.05],
    modifiers: [surfaceForm('flat_s', sPath)],
  },
  ...[
    ['FlatStraight', flatGrid, [surfaceForm('straight', straight)]],
    ['FlatS', flatGrid, [surfaceForm('s', sPath)]],
    ['CurvedStraight', grid, [surfaceForm('straight', straight)]],
    ['CurvedS', grid, [surfaceForm('s', sPath)]],
    ['CurvedGroove', grid, [surfaceForm('groove', sPath, 'groove')]],
    [
      'CurvedCombined',
      grid,
      [
        surfaceForm(
          'groove',
          [
            [0.16, 0.2],
            [0.84, 0.2],
          ],
          'groove',
        ),
        surfaceForm('ridge', [
          [0.16, 0.76],
          [0.84, 0.76],
        ]),
      ],
    ],
  ].map(([id, grid, edits]) => ({ id, type: 'surface', grid, modifiers: [...edits, shell] })),
]
const fixtures = [
  bar('Beveled', [{ type: 'bevel', width: 0.012, segments: 3 }]),
  bar('FoldL', [bend(90, [0.43, 0.57])]),
  bar('FoldU', [bend(78, [0.66, 0.83]), bend(78, [0.2, 0.4])]),
  bar('FoldZ', [bend(-49, [0.64, 0.82]), bend(42, [0.2, 0.39])]),
  sweep('Spipe', {
    kind: 'bezier',
    points: [
      [-0.55, 0, 0],
      [-0.2, 0, 0],
      [-0.3, 0.5, 0.15],
      [0.55, 0.5, 0.15],
    ],
  }),
  sweep(
    'ArcRail',
    {
      kind: 'arc',
      points: [
        [-0.4, 0, 0],
        [0, 0.44, 0],
        [0.4, 0, 0],
      ],
    },
    { kind: 'rectangle', size: [0.055, 0.04] },
  ),
  sweep(
    'Composite',
    {
      kind: 'composite',
      closed: true,
      segments: [
        {
          kind: 'arc',
          points: [
            [-0.6, 0, 0],
            [0, 0.5, 0],
            [0.6, 0, 0],
          ],
        },
        {
          kind: 'arc',
          points: [
            [0.6, 0, 0],
            [0, -0.5, 0],
            [-0.6, 0, 0],
          ],
        },
      ],
    },
    { kind: 'rectangle', size: [0.04, 0.03] },
  ),
  ...['bspline', 'nurbs'].map((kind) =>
    sweep(
      kind,
      {
        kind,
        points: [
          [-0.5, 0, 0],
          [-0.1, 0.35, 0.15],
          [0.1, 0.45, 0.08],
          [0.5, 0.55, 0],
        ],
        ...(kind === 'nurbs' ? { weights: [1, 4, 1, 1] } : {}),
      },
      { kind: 'ellipse', size: [0.08, 0.05] },
    ),
  ),
  {
    id: 'Duct',
    type: 'loft',
    interpolation: 'smooth',
    sections: [
      { depth: -0.6, profile: rectangle(0.32, 0.21) },
      { depth: 0, profile: rectangle(0.23, 0.18), offset: [0.12, 0.16], roll: 12 },
      { depth: 0.55, profile: rectangle(0.19, 0.19), offset: [0.25, 0.05] },
    ],
  },
  {
    id: 'Turned',
    type: 'revolve',
    profile: [
      [0, 0],
      [0.32, 0],
      [0.32, 0.12],
      [0.19, 0.15],
      [0.19, 0.5],
      [0, 0.5],
      [0, 0],
    ],
  },
  { id: 'Concave', type: 'surface', grid, modifiers: [shell] },
  {
    id: 'Narrow',
    type: 'surface',
    grid,
    features: [
      {
        line: [
          [0.1, 0.21],
          [0.8, 0.73],
        ],
        width: 0.008,
        amount: 0.025,
      },
    ],
  },
  {
    id: 'ProfileTransition',
    type: 'loft',
    interpolation: 'smooth',
    sections: [
      {
        depth: 0,
        profile: Array.from({ length: 12 }, (_, index) => [
          Math.cos((index * Math.PI) / 6) / 4,
          Math.sin((index * Math.PI) / 6) / 4,
        ]),
      },
      { depth: 0.5, profile: rectangle(0.19, 0.22) },
      { depth: 1, profile: rectangle(0.23, 0.18) },
    ],
  },
  ...[
    [-0.045, 'Recess'],
    [0.055, 'Rib'],
    [0.012, 'Crease'],
  ].map(([amount, id]) => ({
    id,
    type: 'surface',
    grid,
    features: [
      {
        line: [
          [0.15, 0.5],
          [0.5, 0.5],
          [0.85, 0.5],
        ],
        width: 0.13,
        amount,
      },
    ],
    modifiers: [shell],
  })),
  { id: 'CutTool', type: 'cylinder', dimensions: [0.2, 0.2, 1], helper: true },
  {
    id: 'ThroughCut',
    type: 'box',
    dimensions: [0.8, 0.55, 0.32],
    modifiers: [{ type: 'boolean', target: 'CutTool', operation: 'DIFFERENCE' }],
  },
  bar('Lattice', [
    {
      type: 'lattice',
      offsets: Array.from({ length: 8 }, (_, index) => [
        0,
        0,
        (index % 2 ? 0.1 : -0.1) * Math.floor(index / 4),
      ]),
    },
  ]),
  ...[
    ['twist', 65],
    ['taper', 0.65],
    ['stretch', 0.28],
    ['shear', 0.35],
    ['local', 0.12],
  ].map(([method, amount]) =>
    bar(method, [
      { type: 'deform', method, axis: 'X', direction: 'Z', amount, range: [0.2, 0.85] },
    ]),
  ),
  {
    id: 'Radial',
    type: 'extrude',
    dimensions: [0.6, 0.6, 0.04],
    profile: [
      [0.3, -0.04],
      [0.47, -0.04],
      [0.47, 0.04],
      [0.3, 0.04],
    ],
    modifiers: [{ type: 'radialArray', axis: 'Z', count: 6, angle: 360 }],
  },
  { id: 'JoinHelper', type: 'box', dimensions: [0.18, 0.18, 0.18], helper: true },
  bar('Joined', [{ type: 'join', target: 'JoinHelper' }]),
  bar('Separated', [{ type: 'split', axis: 'X', at: 0.45, gap: 0.1 }]),
  {
    id: 'Skinned',
    type: 'skin',
    points: [
      [0, 0, 0],
      [0, 0, 0.4],
      [0.35, 0, 0.65],
      [-0.35, 0, 0.65],
      [0, 0.35, 0.65],
    ],
    edges: [
      [0, 1],
      [1, 2],
      [1, 3],
      [1, 4],
    ],
    radii: [
      [0.045, 0.04],
      [0.04, 0.035],
      [0.025, 0.02],
      [0.025, 0.02],
      [0.025, 0.02],
    ],
  },
]

/** 실제 Blender 실행 진입점과 Three.js 파서를 통해 연산 결과 검증 */
const run = async () => {
  assert.equal(
    selectModelingFamily({ name: '자동차', form: 'planarAssembly' }, undefined, undefined, []),
    'rectilinear',
  )
  assert.equal(
    selectModelingFamily({ name: '책상', form: 'formedSurface' }, undefined, undefined, []),
    'curved',
  )
  assert.throws(
    () => assertFormedGeometry({ objects: [{ type: 'box' }, { type: 'box' }] }),
    /실제 단면/,
  )
  const engine = modelingEngine('curved', [
    {
      index: 0,
      view: 'front',
      viewSource: 'filename',
      profile: {
        usable: true,
        points: [
          [0, 0.25],
          [0.16, 0.06],
          [0.84, 0.06],
          [1, 0.25],
          [0.85, 1],
          [0.15, 1],
        ],
      },
    },
  ])
  const sheet = {
    type: 'formedPanel',
    id: 'FormedSheet',
    size: [0.7, 0.48],
    rise: [0.05, 0.035],
    thickness: 0.004,
    orientation: 'horizontal',
    relief: [
      {
        id: 'Groove',
        kind: 'recess',
        direction: 'longitudinal',
        region: [0.2, 0.1, 0.36, 0.9],
        depth: 0.012,
      },
      {
        id: 'Ridge',
        kind: 'ridge',
        direction: 'longitudinal',
        region: [0.62, 0.1, 0.78, 0.9],
        height: 0.008,
        boundary: 'sharp',
      },
    ],
  }
  const requestedPanel = compileSinglePanel(
    {
      size: [0.7, 0.48],
      rise: [-0.05, -0.035],
      thickness: 0.006,
      orientation: 'upright',
      relief: [],
    },
    { id: 'RequestedPanel', intent: 'Panel' },
    { width: 0.7, depth: 0.48 },
    '단일 패널. 폭 방향 50mm와 깊이 방향 35mm만큼 각각 볼록하다. 두께 4mm.',
  ).objects[0]
  assert.deepEqual(requestedPanel.rise, [0.05, 0.035])
  assert.equal(requestedPanel.thickness, 0.004)
  assert.equal(requestedPanel.orientation, 'horizontal')
  const overallCurve = compileSinglePanel(
    {
      size: [0.48, 0.55],
      rise: [-0.04, 0.025],
      thickness: 0.005,
      orientation: 'upright',
      relief: [
        {
          id: 'Extra',
          kind: 'recess',
          direction: 'longitudinal',
          region: [0.2, 0.1, 0.4, 0.9],
          depth: 0.04,
        },
      ],
    },
    { id: 'OverallPanel', intent: 'Panel' },
    { width: 0.48, height: 0.55 },
    '등받이 부품만. 가로 방향으로 40mm 오목하며 세로 방향 굴곡은 25mm. 두께 5mm.',
  ).objects[0]
  assert.deepEqual(overallCurve.rise, [-0.04, 0.025])
  assert.deepEqual(overallCurve.relief, [])
  const shaped = engine.compile({
    objects: [
      sheet,
      {
        ...sheet,
        id: 'UprightSheet',
        size: [0.48, 0.55],
        orientation: 'upright',
        rise: [-0.04, 0.025],
        relief: [],
      },
      { ...sheet, id: 'FoldedSheet', profileType: 'fold', rise: [0.06, 0], relief: [] },
      {
        type: 'photoLoft',
        id: 'TracedLoft',
        photoIndex: 0,
        dimensions: [0.9, 0.6, 0.55],
        sectionScales: [
          [0.65, 0.6],
          [1, 1],
          [0.7, 0.8],
        ],
      },
    ],
  }).objects
  assert.throws(() => engine.compile({ objects: [{ ...sheet, rise: [0.4, 0] }] }), /솟음량/)
  assert.throws(
    () =>
      engine.compile({
        objects: [
          {
            type: 'photoLoft',
            id: 'InvalidPhoto',
            photoIndex: 2,
            dimensions: [1, 1, 1],
            sectionScales: [
              [1, 1],
              [0.8, 0.8],
            ],
          },
        ],
      }),
    /정면 단일 윤곽/,
  )
  const base = { id: 'base', lower: [0, 0, 0], upper: [1, 1, 0.3] }
  const upper = { id: 'upper', lower: [0, 0, 0.8], upper: [1, 1, 0.9] }
  const detail = { id: 'detail', lower: [0, 0, 0.9], upper: [0.1, 0.1, 1] }
  const measuredBounds = { dimensions: { height: 1 } }
  assert.deepEqual(
    detachedParts({ parts: [base, upper, detail], measured: measuredBounds }).map(
      ({ related }) => related,
    ),
    [['upper', 'detail']],
  )
  assert.deepEqual(
    detachedParts({
      parts: [{ ...base, upper: [1, 1, 0.8] }, upper, detail],
      measured: measuredBounds,
    }),
    [],
  )
  // 단순 외곽 연결 검사로 구별되지 않는 관통과 잘못된 지지 관계 검증
  const upright = { id: 'upright', lower: [0, 0, 0], upper: [0.1, 0.1, 1] }
  const contact = {
    object: 'upper',
    target: 'upright',
    axis: 'Z',
    anchor: 'min',
    targetAnchor: 'max',
  }
  assert.equal(assemblyIssues([upright, upper])[0].kind, 'penetration')
  const offsetPart = { ...upright, lower: [-0.05, 0.95, 0], upper: [0.05, 1.05, 1] }
  assert.deepEqual(
    fitContact(offsetPart, upper, 'Z').map(({ axis, anchor }) => [axis, anchor]),
    [
      ['X', 'min'],
      ['Y', 'max'],
    ],
  )
  assert.deepEqual(fitContact(upright, upper, 'Z'), [])
  assert.equal(assemblyIssues([{ ...upright, lower: [-0.05, -0.05, 0] }, upper])[0].axis, 'Z')
  assert.equal(assemblyIssues([upright, upper], [contact])[0].kind, 'contact')
  const flush = { ...upright, upper: [0.1, 0.1, 0.8] }
  assert.deepEqual(assemblyIssues([flush, upper], [contact]), [])
  assert.equal(
    assemblyIssues([flush, { ...upper, lower: [0.2, 0.2, 0.8] }], [contact])[0].kind,
    'contact',
  )
  assert.deepEqual(
    assemblyIssues([flush, { ...upper, lower: [0, 0, 0.85] }], [{ ...contact, offset: 0.05 }]),
    [],
  )
  assert.deepEqual(
    assemblyIssues([upright, { ...upper, lower: [1, 0, 0.8], upper: [2, 1, 0.9] }]),
    [],
  )
  const blender = process.env.TS_MGS_TEST_BLENDER ?? (await discover())
  assert.ok(blender, 'Blender 실행 환경 필요')
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'ts-mgs-geometry-'))
  const input = path.join(folder, 'spec.json')
  const output = path.join(folder, 'model.glb')
  const specification = {
    schemaVersion: 1,
    name: 'Geometry operation fixtures',
    description: 'Operator fixtures',
    unit: 'meter',
    coordinateSystem: 'Z_UP',
    materials: [],
    assumptions: [],
    expectedDimensions: {},
    alignments: [
      { object: 'Separated', target: 'Joined', axis: 'Z', anchor: 'min', targetAnchor: 'max' },
    ],
    objects: [...fixtures, ...shaped].map((item, index) => ({
      ...item,
      position: [
        (index + Number(item.id === 'CutTool')) * 1.7,
        0,
        item.id === 'JoinHelper' ? 0.3 : 0,
      ],
    })),
  }
  const normalized = validateSpecification(specification)
  const script = path.resolve(__dirname, '../electron/ai/glb/scripts/generate_glb.py')
  /** 형상 검증용 생성 실행 */
  const generate = (...flags) =>
    runBlender(blender, [
      '--background',
      '--factory-startup',
      '--disable-autoexec',
      '--python-exit-code',
      '1',
      '--threads',
      '4',
      '--python',
      script,
      '--',
      input,
      output,
      ...flags,
    ])
  try {
    await fs.writeFile(input, JSON.stringify(normalized))
    await generate()
    const measured = await verifyGlb(output, specification)
    const { operations, parts } = JSON.parse(
      await fs.readFile(path.join(folder, 'model.json'), 'utf8'),
    )
    /** 검증할 결과 검색 */
    const find = (name, operation) =>
      operations.find((trace) => trace.object === name && trace.operation === operation)
    const formed = find('FormedSheet', 'surface')
    assert.ok(formed.after.vertices > 25)
    assert.ok(formed.reliefFeatures.some(({ id, amount }) => id === 'Groove' && amount < -0.0119))
    assert.ok(formed.reliefFeatures.some(({ id, amount }) => id === 'Ridge' && amount > 0.0079))
    assert.ok(Math.abs(find('FormedSheet', 'solidify').thickness - 0.004) < 0.00004)
    assert.ok(find('UprightSheet', 'surface').after.extent[2] > 0.54)
    assert.ok(find('FoldedSheet', 'surface').after.extent[2] > 0.059)
    assert.ok(find('TracedLoft', 'loft').after.vertices > 18)
    /** 형상 연산 결과 검증 */
    const testGeometry = (name, operation) =>
      assert.ok(find(name, operation)?.after.vertices > 16, name)
    /** 절곡 부위의 변형 검증 */
    const checkFold = (name, count) => {
      const folds = operations.filter(
        ({ object, operation }) => object === name && operation === 'bend',
      )
      assert.equal(folds.length, count)
      for (const fold of folds)
        assert.ok(relative(fold.before.extent[2], fold.after.extent[2]) > 0.015)
    }
    checkFold('FoldL', 1)
    checkFold('FoldU', 2)
    checkFold('FoldZ', 2)
    for (const name of ['Spipe', 'ArcRail', 'Composite', 'bspline', 'nurbs'])
      testGeometry(name, 'sweep')
    testGeometry('Duct', 'loft')
    testGeometry('ProfileTransition', 'loft')
    testGeometry('Turned', 'revolve')
    /** 가공 대상 형상 구성 */
    const shape = (name) => find(name, 'surface').after
    assert.ok(Math.abs(find('Narrow', 'surface').relief[0] - 0.025) < 0.0005)
    assert.ok(parts.find(({ id }) => id === 'ThroughCut').throughTopology)
    assert.deepEqual(
      requestedGeometryIssues(
        ['opening'],
        parts.filter(({ id }) => id === 'FoldL'),
        operations,
      ).map(({ kind }) => kind),
      ['opening'],
    )
    assert.deepEqual(
      requestedGeometryIssues(
        ['ridge'],
        parts.filter(({ id }) => id === 'Narrow'),
        operations,
      ),
      [],
    )
    /** 표면 가공 조건 구성 */
    const feature = (id, kind, value) => ({ id, kind, value, unit: 'meter', source: 'observed' })
    assert.deepEqual(
      partGeometryIssues(
        {
          parts: [
            { id: 'Narrow', features: [feature('rib', 'ridge', 0.025)] },
            { id: 'ThroughCut', features: [feature('bore', 'opening')] },
          ],
        },
        parts,
        operations,
      ),
      [],
    )
    assert.deepEqual(
      partGeometryIssues(
        { parts: [{ id: 'FoldL', features: [feature('hole', 'opening')] }] },
        parts,
        operations,
      ).map(({ id }) => id),
      ['FoldL'],
    )
    for (const name of ['Recess', 'Rib', 'Crease'])
      assert.ok(relative(shape(name).area, shape('Concave').area) > 0.0005, name)
    assert.ok(find('Concave', 'solidify').after.extent[2] > shape('Concave').extent[2])
    assert.ok(
      find('ThroughCut', 'boolean').before.volume - find('ThroughCut', 'boolean').after.volume >
        0.005,
    )
    assert.ok(find('Beveled', 'bevel').after.faces > 6)
    /** 곡면 영역 계산 */
    const curvedArea = (id) => parts.find((part) => part.id === id).curvedArea
    assert.ok(
      curvedArea('Concave') > curvedArea('Beveled'),
      'Surface curvature exceeds edge-only bevel',
    )
    for (const name of ['twist', 'taper', 'stretch', 'shear', 'local', 'Lattice']) {
      const operator = find(name, name.toLowerCase())
      assert.ok(
        operator?.after.vertices &&
          operator.before.extent.some(
            (n, axis) => relative(n, operator.after.extent[axis]) > 0.001,
          ),
        name,
      )
    }
    assert.equal(
      find('Radial', 'radialArray').after.vertices,
      find('Radial', 'radialArray').before.vertices * 6,
    )
    assert.equal(find('Joined', 'join').after.faces, 12)
    const split = find('Separated', 'split')
    assert.equal(
      parts.find(({ id }) => id === 'Separated').lower[2],
      parts.find(({ id }) => id === 'Joined').upper[2],
    )
    assert.ok(find('Separated', 'align').after > find('Separated', 'align').before)
    testGeometry('Skinned', 'skin')
    assert.ok(relative(split.after.extent[0] - split.before.extent[0], 0.1) < 0.00001)
    assert.ok(relative(split.before.volume, split.after.volume) < 0.00001)
    const visibleCount = specification.objects.filter(({ helper }) => !helper).length
    assert.ok(measured.polygons > 500 && measured.objects >= visibleCount)
    console.log(
      `${visibleCount} fixtures, ${operations.length} operations, ${measured.polygons} triangles loaded in Three.js`,
    )

    const localSpec = validateSpecification({
      ...specification,
      alignments: [],
      objects: surfaceFixtures.map((item, index) => ({ ...item, position: [index * 2, 0, 0] })),
    })
    await fs.writeFile(input, JSON.stringify(localSpec))
    await generate()
    assert.equal((await verifyGlb(output, localSpec)).objects, surfaceFixtures.length)
    const surfaceRun = JSON.parse(await fs.readFile(path.join(folder, 'model.json'), 'utf8'))
    /** 검사 대상 표면 탐색 */
    const findSurface = (name, operation) =>
      surfaceRun.operations.find((trace) => trace.object === name && trace.operation === operation)
    const edge = findSurface('LocalEdge', 'edgeBevel')
    assert.equal(edge.edges, 1)
    assert.ok(relative(edge.measuredRadius, localEdge.radius) < 0.0001)
    assert.ok(edge.after.faces > edge.before.faces)
    edge.after.extent.forEach((value, axis) =>
      assert.ok(relative(value, edge.before.extent[axis]) < 0.0001),
    )
    for (const fixture of surfaceFixtures.slice(1)) {
      const traces = surfaceRun.operations.filter(
        ({ object, operation }) => object === fixture.id && operation === 'surfaceForm',
      )
      assert.equal(
        traces.length,
        fixture.modifiers.filter(({ type }) => type === 'surfaceForm').length,
      )
      assert.equal(surfaceRun.parts.filter(({ id }) => id === fixture.id).length, 1)
      for (const trace of traces) {
        assert.equal(trace.requestedWidth, 0.09)
        assert.ok(relative(trace.measuredAmount, trace.requestedAmount) < 0.002, fixture.id)
        assert.ok(trace.affectedVertices > 10, fixture.id)
        if (fixture.type === 'surface') {
          assert.ok(relative(trace.measuredProjectedWidth, 0.09) < 0.009, fixture.id)
          assert.ok(trace.boundaryDisplacement < 1e-7, fixture.id)
        }
      }
      if (fixture.type === 'surface')
        assert.ok(
          relative(findSurface(fixture.id, 'solidify').thickness, shell.thickness) < 0.001,
          fixture.id,
        )
    }
    console.log('Selective edge and local mesh relief verified on eight fixtures')
    if (process.env.TS_MGS_GEOMETRY_ARTIFACT) {
      const directory = path.resolve(process.env.TS_MGS_GEOMETRY_ARTIFACT)
      await fs.mkdir(directory, { recursive: true })
      await fs.copyFile(output, path.join(directory, 'direct-fixtures.glb'))
      await fs.writeFile(
        path.join(directory, 'direct-fixtures.json'),
        JSON.stringify(surfaceRun, null, 2),
      )
    }

    const bad = {
      ...specification,
      alignments: [],
      objects: specification.objects.filter(({ id }) => ['CutTool', 'ThroughCut'].includes(id)),
    }
    bad.objects[0].position = [0, 0, 0]
    await fs.writeFile(input, JSON.stringify(bad))
    await assert.rejects(generate(), (error) => error.log?.includes('did not change solid volume'))
    console.log('Non-intersecting Boolean rejected')
    await generate('partial')
    const partial = JSON.parse(await fs.readFile(path.join(folder, 'model.json'), 'utf8'))
    assert.ok(partial.operations.some(({ failed, operation }) => failed && operation === 'boolean'))
    assert.ok(partial.warnings.length)
    assert.ok((await verifyGlb(output, bad)).polygons > 0)
  } finally {
    await fs.rm(folder, { recursive: true, force: true, maxRetries: 3 })
  }
}

run().catch((error) => {
  console.error(error.log ?? error)
  process.exitCode = 1
})
