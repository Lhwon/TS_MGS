/** 범용 연산 명세가 Blender 메시와 Three.js GLB에 적용되는지 검증 */
const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const os = require('node:os')
const path = require('node:path')
const { discover, runBlender } = require('../electron/ai/glb/blender.cjs')
const { validateSpecification } = require('../electron/ai/glb/specification.cjs')
const {
  detachedParts,
  partGeometryIssues,
  requestedGeometryIssues,
  verifyGlb,
} = require('../electron/ai/glb/validation.cjs')

const bend = (amount, range) => ({
  type: 'deform',
  method: 'bend',
  axis: 'X',
  direction: 'Z',
  amount,
  range,
})
const bar = (id, modifiers) => ({ id, type: 'box', dimensions: [1.5, 0.18, 0.04], modifiers })
const rectangle = (x, y) => [
  [-x, -y],
  [x, -y],
  [x, y],
  [-x, y],
]
const circularSection = { kind: 'circle', size: [0.075, 0.075] }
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
const relative = (a, b) => Math.abs(a - b)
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
    objects: fixtures.map((item, index) => ({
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
  const generate = () =>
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
    ])
  try {
    await fs.writeFile(input, JSON.stringify(normalized))
    await generate()
    const measured = await verifyGlb(output, specification)
    const { operations, parts } = JSON.parse(
      await fs.readFile(path.join(folder, 'model.json'), 'utf8'),
    )
    const find = (name, operation) =>
      operations.find((trace) => trace.object === name && trace.operation === operation)
    const testGeometry = (name, operation) =>
      assert.ok(find(name, operation)?.after.vertices > 16, name)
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
    const shape = (name) => find(name, 'surface').after
    assert.ok(Math.abs(find('Narrow', 'surface').relief[0] - 0.025) < 0.0005)
    assert.ok(parts.find(({ id }) => id === 'ThroughCut').throughTopology)
    assert.deepEqual(
      requestedGeometryIssues(
        '관통 구멍을 만들어 줘',
        parts.filter(({ id }) => id === 'FoldL'),
        operations,
      ).map(({ kind }) => kind),
      ['opening'],
    )
    assert.deepEqual(
      requestedGeometryIssues(
        '돌출 리브',
        parts.filter(({ id }) => id === 'Narrow'),
        operations,
      ),
      [],
    )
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
    const visibleCount = fixtures.filter(({ helper }) => !helper).length
    assert.ok(measured.polygons > 500 && measured.objects >= visibleCount)
    console.log(
      `${visibleCount} fixtures, ${operations.length} operations, ${measured.polygons} triangles loaded in Three.js`,
    )

    const bad = {
      ...specification,
      alignments: [],
      objects: specification.objects.filter(({ id }) => ['CutTool', 'ThroughCut'].includes(id)),
    }
    bad.objects[0].position = [0, 0, 0]
    await fs.writeFile(input, JSON.stringify(bad))
    await assert.rejects(generate(), (error) => error.log?.includes('did not change solid volume'))
    console.log('Non-intersecting Boolean rejected')
  } finally {
    await fs.rm(folder, { recursive: true, force: true, maxRetries: 3 })
  }
}

run().catch((error) => {
  console.error(error.log ?? error)
  process.exitCode = 1
})
