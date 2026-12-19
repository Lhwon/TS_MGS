/**
 * 파일명: toolContracts.ts
 * 설명: 모델에 공개할 도구 인수와 실행 권한 및 문맥별 노출 조건의 공통 계약
 * 작성자: 이희원
 * 작성일자: 2026-12-18
 */
// 색상 마스크 추출기가 지원하는 채널 계약
export const routeColors = ['green', 'magenta', 'cyan', 'blue', 'red', 'black']
const number = { type: 'number' }
// 초기 설계와 후속 작도에서 동일한 연속 경로 입력 규격 공유
export const pathParameters = {
  points: {
    type: 'array',
    minItems: 2,
    maxItems: 100,
    items: {
      type: 'object',
      properties: { x: number, y: number },
      required: ['x', 'y'],
      additionalProperties: false,
    },
  },
  closed: { type: 'boolean' },
  direction: { type: 'integer', enum: [0, 1] },
  unit: { type: 'string', enum: ['mm', 'px'] },
}
const text = { type: 'string' }
const ids = { type: 'array', items: { type: 'integer' }, maxItems: 200 }
const names = { type: 'array', items: text, maxItems: 200 }
const region = { type: 'string', enum: ['all', 'left', 'right', 'top', 'bottom', 'selection'] }
const point = {
  type: 'object',
  additionalProperties: false,
  properties: { x: number, y: number },
  required: ['x', 'y'],
}
const rectangle = {
  type: 'object',
  additionalProperties: false,
  properties: { x: number, y: number, width: number, height: number },
  required: ['x', 'y', 'width', 'height'],
}
/** 도구마다 필요한 매개변수만 선언하는 함수 계약 구성 */
export const tool = (
  name: string,
  description: string,
  properties: Record<string, unknown> = {},
  required: string[] = [],
) => ({
  type: 'function',
  function: {
    name,
    description,
    parameters: { type: 'object', additionalProperties: false, properties, required },
  },
})

interface Policy {
  resolves?: string[]
  effect: 'observation' | 'read' | 'question' | 'command' | 'edit' | 'mixed' | 'view'
  drawing?: boolean
  requiresMap?: boolean
  singleImage?: boolean
  preview?: boolean
  fieldLabels?: Record<string, string>
  repeatable?: boolean
  // 실제 편집 상태에 입력 후보가 있는 도구는 상세 명세 선제 제공
  direct?: boolean
  context?: 'models' | 'drafts' | 'attachment'
}

/** 모델용 스키마와 내부 실행 권한의 등록 단위 구성 */
const define = <Name extends string>(
  policy: Policy,
  name: Name,
  description: string,
  properties?: Record<string, unknown>,
  required?: string[],
) => ({
  name,
  policy,
  // 조회 요청의 변경 권한은 업무 종류와 무관하게 유지
  schema: tool(
    name,
    description,
    policy.effect === 'read' || policy.effect === 'observation'
      ? {
          ...properties,
          purpose: {
            type: 'string',
            enum: ['edit', 'explain'],
            description:
              '사용자가 원하는 최종 결과. 새 결과물 생성 또는 변경이면 조회 단계도 edit. 설명만 요청한 경우에만 explain으로 지정. explain은 이후 모든 편집을 차단합니다.',
          },
        }
      : properties,
    required,
  ),
})

const definitions = [
  define(
    { direct: true, effect: 'read' },
    'get_tool_contracts',
    'Look up tool schemas and effects by exact names. Omit names for the index.',
    { names: { type: 'array', items: text, maxItems: 6 } },
  ),
  define(
    { effect: 'edit', context: 'drafts' },
    'register_asset',
    'Register a generated GLB in the active 3D catalog. Use the returned assetId for placement.',
    { draftId: text, name: text },
    ['draftId'],
  ),
  define(
    { direct: true, effect: 'command' },
    'generate_asset',
    'Create a standalone GLB or revise an identified draft. Returns draft ID, dimensions and warnings. For overall sizes quote only final absolute dimensions. Use relative for increments.',
    {
      action: { type: 'string', enum: ['create', 'revise'] },
      draftId: text,
      name: text,
      sizeScope: { type: 'string', enum: ['overall', 'relative', 'stock', 'feature'] },
      dimensionQuote: text,
      preserveMaterials: { type: 'boolean' },
      removalQuote: text,
      complexity: { type: 'string', enum: ['regular', 'complex'] },
      form: {
        type: 'string',
        enum: [
          'planarAssembly',
          'formedSurface',
          'changingProfile',
          'bentProfile',
          'surfaceRelief',
          'roundedEnvelope',
        ],
      },
      edit: {
        type: 'string',
        enum: ['appearance', 'geometry', 'redesign', 'edgeBevel', 'surfaceForm', 'mixedMesh'],
      },
      requiredFeatures: { type: 'array', items: text, maxItems: 7 },
      requiredOperations: { type: 'array', items: text, maxItems: 8 },
    },
    ['action'],
  ),
  define(
    { effect: 'edit', singleImage: true },
    'trace_drawing_walls',
    'Prepare a wall outline from an attached plan and show it for approval.',
    { widthMm: number, depthMm: number, heightMm: number, thicknessMm: number },
  ),

  define(
    { direct: true, effect: 'read' },
    'get_app_commands',
    'Use scope=all to discover commands across workspaces. Discover actual functions connected to the current UI, their availability and required inputs. Use id for exact input schema or query/category with pagination. Use scope=all to discover other workspaces. Activate workspace.mode before executing inactive commands. Includes existing ribbon commands, display settings, 3D property editing, lighting and building creation. A dialog or interactive command only starts UI input; it does not complete an edit.',
    {
      scope: { type: 'string', enum: ['all', 'current'] },
      id: text,
      query: text,
      category: text,
      offset: number,
      limit: number,
    },
  ),
  define(
    { direct: true, effect: 'command' },
    'execute_app_command',
    'Execute an existing UI function by its discovered exact id and validated arguments. First obtain its contract from get_app_commands; respect availability, required inputs and current units. Reuses the same implementation as manual controls. Do not use a dialog-opening or interactive command as proof of task completion. No arbitrary code, shell, selectors or invented commands are accepted.',
    { id: text, arguments: { type: 'object', additionalProperties: true } },
    ['id'],
  ),
  define(
    { effect: 'read' },
    'audit_port_references',
    'Read-only check for missing parent port IDs, standby node UIDs and reservation port UIDs. Use exact portId for a single port, omit for the full map. Returns a page of issues.',
    { portId: text, offset: number },
  ),
  define(
    { direct: true, effect: 'read' },
    'search_mgs_training',
    'Search local MGS training material for a specific operation or concept. Use Korean or English terms or a related knowledge ID. Results distinguish video examples, current behavior, limitations and source references. No match means no evidence.',
    { query: text },
    ['query'],
  ),
  define(
    { effect: 'mixed' },
    'port_approach',
    'Inspect legal incoming routes to a port and direction-specific Reverse and Vehicle Degree. Use selected port when portId is omitted. For set_reverse, inspect first, use the exact incoming edge ID and a user-requested or confirmed travel mode. This changes only that direction’s Reverse flag; edge direction and opposite controls stay intact.',
    {
      operation: { type: 'string', enum: ['inspect', 'set_reverse'] },
      portId: text,
      edgeId: text,
      reverse: { type: 'boolean' },
    },
    ['operation'],
  ),
  define(
    { direct: true, effect: 'question', drawing: true },
    'ask_user',
    'Call this tool to ask the user for missing facts in ANY conversation including ordinary questions, calculations and editing, after checking available context and tools. Pauses work and shows an inline input/selection card; the real user answer is returned as a tool result and work resumes. Use for dimensions, targets, direction, scope, preferences, names, missing attachments or ambiguous intent. Do not guess essential unknown values. Every field MUST have id (ASCII key), label (display text), and type. Never use name instead of id/label. Omit unnecessary fields; ask only what is needed now. Choices are alternative answers that bypass the form. allowSkip is only for optional information where draft work can continue.',
    {
      question: text,
      reason: text,
      fields: {
        type: 'array',
        maxItems: 6,
        items: {
          type: 'object',
          additionalProperties: false,
          properties: {
            id: {
              type: 'string',
              description: 'Stable ASCII field key, e.g. width, height, targetPort',
            },
            label: text,
            type: { type: 'string', enum: ['text', 'number', 'select', 'multiselect', 'boolean'] },
            required: { type: 'boolean' },
            placeholder: text,
            unit: text,
            units: { type: 'array', items: text, maxItems: 8 },
            min: number,
            max: number,
            options: {
              type: 'array',
              maxItems: 200,
              items: {
                type: 'object',
                properties: { id: text, label: text },
                required: ['id', 'label'],
                additionalProperties: false,
              },
            },
            defaultValue: {
              anyOf: [text, number, { type: 'boolean' }, { type: 'array', items: text }],
            },
          },
          required: ['id', 'label', 'type'],
        },
      },
      choices: {
        type: 'array',
        maxItems: 6,
        items: {
          type: 'object',
          properties: { id: text, label: text },
          required: ['id', 'label'],
          additionalProperties: false,
        },
      },
      allowSkip: { type: 'boolean' },
      skipLabel: text,
      submitLabel: text,
    },
    ['question'],
  ),
  define(
    { effect: 'read', drawing: true },
    'inspect_map_profile',
    'Read saved project sample and current document statistics: spacing, numbering, direction and driving type frequencies, components, ports and areas. Observations only. Never infer scale or required settings from a sample. Optional versionOffset reads one archived map from the active desktop project (0 newest).',
    { versionOffset: { type: 'integer', minimum: 0 } },
  ),
  define(
    { direct: true, effect: 'read', drawing: true },
    'get_map_context',
    'Read active drawing/curve options and selection via summary. Read parts by assetId. Use id for an exact row, area number (starts at 1) or fillet corner. Inspect IDs and existing values before editing.',
    {
      entity: {
        type: 'string',
        enum: [
          'summary',
          'nodes',
          'edges',
          'ports',
          'objects',
          'models',
          'instances',
          'floors',
          'shapes',
          'portGroups',
          'parts',
          'bays',
          'groups',
          'zones',
          'limits',
          'offsets',
          'fillets',
        ],
      },
      assetId: text,
      id: text,
      query: text,
      offset: number,
      limit: number,
    },
    ['entity'],
  ),
  define(
    { direct: true, effect: 'observation', drawing: true, singleImage: true },
    'inspect_drawing',
    'Look at an available drawing only when its contents are relevant. Overview describes it; objects reads detailed equipment/text. Does NOT modify the map or apply a background.',
    {
      routes: { type: 'boolean' },
      source: { type: 'string', enum: ['current', 'previous'] },
      detail: { type: 'string', enum: ['overview', 'objects'] },
      tiles: { type: 'integer', enum: [4, 12, 32] },
    },
  ),
  define(
    { effect: 'edit', drawing: true },
    'layout_drawing',
    'MGS Layout Load: explicitly apply, position, crop, rotate, fade, show/hide or remove a reference drawing behind the existing map. Does NOT generate nodes or scale/move existing objects. Without known physical width, fit a temporary visual reference and report that it is approximate. Width is optional; ask naturally only when accurate alignment is needed.',
    {
      mode: { type: 'string', enum: ['apply', 'update', 'show', 'hide', 'remove'] },
      widthMm: number,
      x: number,
      y: number,
      rotation: number,
      opacity: number,
      autoTrim: { type: 'boolean' },
      crop: {
        type: 'object',
        properties: { x: number, y: number, width: number, height: number },
        required: ['x', 'y', 'width', 'height'],
        additionalProperties: false,
      },
    },
    ['mode'],
  ),
  define(
    { effect: 'edit' },
    'subdivide_paths',
    'Densify existing straight map paths using physical spacing in mm. Keeps endpoints, junctions, ports, directions and control values; inserts nodes without regenerating the drawing. Last segment can be shorter than spacing. Curves are preserved, not altered. Requires calibrated mm scale; if current map is px, ask for known actual width/distance and calibrate_drawing FIRST. Specify scope all, selection, or edges with edgeIds. Never manufacture scale from requested spacing.',
    {
      spacingMm: number,
      scope: { type: 'string', enum: ['all', 'selection', 'edges'] },
      edgeIds: names,
    },
    ['spacingMm', 'scope'],
  ),
  define(
    { effect: 'read' },
    'measure_path',
    'Read IDs first. Default editor checks UI path test from edge.from to edge.to. Use planning for plan_drawing_route or JMAPX planning direction computed from current edges (edge.to to edge.from for one-way).',
    { from: number, to: number, basis: { type: 'string', enum: ['editor', 'planning'] } },
    ['from', 'to'],
  ),
  define(
    { effect: 'edit', drawing: true, singleImage: true },
    'plan_drawing_route',
    'Design a new directed editable map on an attached drawing, with ordered centerline waypoints and segmentDirections where travel direction varies. Include turns at zero-based routeIndex and stops only when supported. All points and rectangles use the same 0..1000 top-left normalized coordinates as inspect_drawing. A rack routeIndex is a zero-based waypoint index, and its approach must be outside the rack. Use reference spans only when supported by an actual measurement or a legible dimension. This edits the in-memory document only.',
    {
      waypoints: { type: 'array', minItems: 2, maxItems: 80, items: point },
      references: {
        type: 'array',
        maxItems: 2,
        items: {
          type: 'object',
          additionalProperties: false,
          properties: {
            axis: { type: 'string', enum: ['x', 'y'] },
            start: number,
            end: number,
            cross: number,
            mm: number,
          },
          required: ['axis', 'start', 'end', 'mm'],
        },
      },
      obstacles: { type: 'array', maxItems: 100, items: rectangle },
      ports: {
        type: 'array',
        maxItems: 1000,
        description:
          'Explicit ports only. Use zero-based waypoint routeIndex and optional matching rackIndex for approach stops. Optional position in normalized coordinates. Width/height in map units.',
        items: {
          type: 'object',
          additionalProperties: false,
          properties: {
            id: text,
            routeIndex: number,
            rackIndex: number,
            position: point,
            width: number,
            height: number,
            floor: number,
          },
          required: ['id', 'routeIndex', 'width', 'height', 'floor'],
        },
      },
      racks: {
        type: 'array',
        maxItems: 40,
        items: {
          type: 'object',
          additionalProperties: false,
          properties: {
            label: text,
            bounds: rectangle,
            approach: point,
            routeIndex: number,
            levels: number,
          },
          required: ['bounds', 'approach', 'routeIndex', 'levels'],
        },
      },
      spacingMm: number,
      direction: {
        type: 'integer',
        enum: [0, 1],
        description:
          'Uniform travel direction. 0 follows waypoint order, 1 permits both directions.',
      },
      segmentDirections: {
        type: 'array',
        minItems: 1,
        maxItems: 79,
        items: { type: 'integer', enum: [0, 1] },
        description:
          'Instead of direction, supply one value per consecutive pair of waypoints. 0 permits travel to the next point only, 1 permits both directions.',
      },
      turns: {
        type: 'array',
        maxItems: 78,
        items: {
          type: 'object',
          additionalProperties: false,
          properties: {
            routeIndex: { type: 'integer' },
            radiusMm: { type: 'integer', minimum: 1 },
          },
          required: ['routeIndex', 'radiusMm'],
        },
        description:
          'Optional individual corners, indexed from zero. Mutually exclusive with global radiusMm.',
      },
      radiusMm: number,
      vehicleWidthMm: number,
      clearanceMm: number,
      applyBackground: { type: 'boolean' },
    },
    ['waypoints'],
  ),
  define(
    {
      effect: 'edit',
      drawing: true,
      singleImage: true,
      context: 'attachment',
      fieldLabels: { drawingColor: '경로 색상' },
    },
    'generate_drawing_map',
    '첨부 도면에 표시된 경로를 따라 편집 가능한 맵 생성 및 미확정 축척의 초안 작성. 경로의 근거는 첨부 자료나 inspect_drawing에서 확인. widthMm OR heightMm alone sets the scale for both axes, omit the other. Replaces the document for region all. Does NOT apply a drawing background by default, detect equipment or round corners unless explicitly enabled here. Unknown scale may remain a draft; do not demand px/mm input before starting useful work.',
    {
      drawingColor: {
        description:
          'Select the marked route color from the request or drawing evidence. Use vision for visually identified paths without a color mask.',
        type: 'string',
        enum: [...routeColors, 'vision'],
      },
      widthMm: {
        ...number,
        description:
          'Total real width in mm; sufficient alone. Do not request or infer the other dimension.',
      },
      heightMm: { ...number, description: 'Alternative to widthMm. Omit when widthMm is known.' },
      terminalPorts: {
        type: 'boolean',
        description:
          'Only when the user requests provisional ports at path endpoints. Omit otherwise.',
      },
      region,
      includeObjects: { type: 'boolean' },
      curves: { type: 'boolean' },
    },
    ['drawingColor'],
  ),
  define(
    { effect: 'edit', drawing: true },
    'calibrate_drawing',
    'Set real scale using a known total drawing width OR actual distance between two existing node IDs. Ask the user for a familiar physical dimension only if necessary; never require mm-per-pixel. Converts metres to mm in arguments.',
    { realWidthMm: number, nodeIds: ids, referenceDistanceMm: number },
  ),
  define(
    { effect: 'edit', drawing: true, requiresMap: true, singleImage: true },
    'recognize_drawing',
    'Apply recognized equipment, text and ports to an existing generated drawing map. Use inspect_drawing for read-only analysis. Does not automatically apply a background.',
    { tiles: { type: 'integer', enum: [4, 12, 32] } },
  ),
  define(
    { effect: 'edit', preview: true, drawing: true, requiresMap: true },
    'round_drawing_paths',
    'Inspect eligible drawing corners and radius limits with preview:true. For specific turns pass corners only. To round ALL eligible turns pass curveRadiusMm explicitly (0 = automatic fit). Never override requested radius.',
    {
      preview: { type: 'boolean' },
      curveRadiusMm: number,
      corners: {
        type: 'array',
        minItems: 1,
        maxItems: 200,
        items: {
          type: 'object',
          additionalProperties: false,
          properties: { nodeId: { type: 'integer' }, radiusMm: { type: 'integer', minimum: 1 } },
          required: ['nodeId', 'radiusMm'],
        },
      },
    },
  ),
  define(
    { effect: 'observation', drawing: true, requiresMap: true, singleImage: true },
    'validate_drawing',
    'Inspect path widths, obstacle overlaps, confidence and connectivity. Optional vehicle dimensions may be omitted for a preliminary report.',
    { vehicleWidthMm: number, clearanceMm: number },
  ),
  define(
    { effect: 'observation' },
    'inspect_map',
    '기존 지도 데이터의 무결성, 좌표 중복, 포트 참조 검사 전용. 첨부한 도면 내용은 inspect_drawing으로 확인하세요.',
  ),
  define(
    { effect: 'mixed', direct: true },
    'edit_selection',
    'Inspect or edit the CURRENT UI selection directly using operation=move with dx and dy for relative offsets, x and y only for absolute targets. Supports deleting selected nodes with incident edges/ports, translating nodes and dependent ports together, or duplicating selected nodes with internal connections and ports preserved. Also supports selected port and placed 3D instance. Use inspect/current selection.details for coordinates, bounding box, center and boundary connections; never ask users to type IDs that the selection already provides. x/y set the selection center target, dx/dy translate; preserve relative arrangement. Use duplicate to add a copy; arbitrary additional nodes/edges use edit_map with measured coordinates. unit map means current map units; m/mm require a calibrated mm map. If multiple kinds are selected specify target. Missing essential distances should use ask_user, not guessed offsets.',
    {
      operation: { type: 'string', enum: ['inspect', 'move', 'delete', 'duplicate'] },
      target: { type: 'string', enum: ['nodes', 'port', 'instance'] },
      x: number,
      y: number,
      dx: {
        ...number,
        description:
          'Signed horizontal offset in millimetres for calibrated maps, otherwise map units.',
      },
      dy: {
        ...number,
        description:
          'Signed vertical offset in millimetres for calibrated maps, otherwise map units.',
      },
      unit: {
        type: 'string',
        enum: ['map', 'mm', 'm'],
        description:
          'Prefer mm on calibrated maps. With unit mm, supply millimetres for all coordinates. With unit m, supply metres for all coordinates.',
      },
    },
    ['operation'],
  ),
  define(
    { effect: 'edit' },
    'move_nodes',
    'Translate known nodes and connected ports by an explicit vector in current map units.',
    { nodeIds: ids, dx: number, dy: number },
    ['nodeIds', 'dx', 'dy'],
  ),
  define(
    { effect: 'edit' },
    'set_path_direction',
    'Set paths to direction 0 along their existing orientation, or 1 both ways. Specify exactly one scope: edgeIds for exact paths, nodeIds for all internal paths, or region (selection uses UI selection). Only explicit region all changes the entire map.',
    { edgeIds: names, nodeIds: ids, direction: { type: 'integer', enum: [0, 1] }, region },
    ['direction'],
  ),
  define(
    { effect: 'edit', drawing: true, requiresMap: true },
    'edit_drawing_objects',
    'Change observed objects. Recognition is review only. Accept confirmed objects by ID only when placement is requested. For one object reuse an existing portId or first create a port at the chosen node via edit_map. Only choose autoConnect:true to explicitly create nearest-path ports (may split edges). Height is required for a new 3D envelope. Use existing model tools for detailed geometry.',
    {
      objectIds: names,
      portId: text,
      autoConnect: { type: 'boolean' },
      operation: {
        type: 'string',
        enum: ['move', 'resize', 'rename', 'rotate', 'classify', 'height', 'accept', 'reject'],
      },
      dx: number,
      dy: number,
      width: number,
      height: number,
      heightMm: number,
      rotation: number,
      label: text,
      objectKind: {
        type: 'string',
        enum: ['rack', 'shelf', 'equipment', 'conveyor', 'port', 'obstacle', 'text'],
      },
    },
    ['objectIds', 'operation'],
  ),
  define(
    { effect: 'edit', context: 'models', resolves: ['scene.catalog', 'scene.model-select'] },
    'place_equipment',
    'Place an existing model at explicit ports or a given map position. Rotation may use the current neutral orientation when unspecified.',
    { assetId: text, portIds: names, x: number, y: number, rotation: number },
    ['assetId'],
  ),
  define(
    { effect: 'edit', drawing: true },
    'draw_map',
    'For a new path use operation polyline with ordered distinct points [{x,y}], closed boolean, unit and direction (0 one way, 1 bidirectional). Create all nodes and straight links in one undo. No repeated end point. For editor settings: add at x,y (optional connection node, preview:true for snap and curve). connect from to. fit connects from to with click x,y and moveCurrent boolean. insert at offsets along edgeId from startId. align nodeIds to anchor on axis x (vertical) or y (horizontal).',
    {
      operation: { type: 'string', enum: ['add', 'connect', 'fit', 'insert', 'align', 'polyline'] },
      ...pathParameters,
      x: number,
      y: number,
      connection: number,
      preview: { type: 'boolean' },
      from: number,
      to: number,
      moveCurrent: { type: 'boolean' },
      edgeId: text,
      startId: number,
      offsets: { type: 'array', items: number, maxItems: 200 },
      nodeIds: ids,
      anchor: number,
      axis: { type: 'string', enum: ['x', 'y'] },
    },
    ['operation'],
  ),
  define(
    { effect: 'edit', drawing: true },
    'edit_map',
    'Exact coordinates without snapping. Use draw_map for canvas gestures. Atomically edit map objects using entity-specific value fields only (node x,y,name; straight edge from,to,direction 0 one-way or 1 both ways, never width or name; port nodeId,x,y,name,width,height,fillColor; shape x1,y1,x2,y2,type). Read existing IDs first. Use returned IDs for dependent operations and verify route connectivity with measure_path. New IDs may be omitted; returned IDs can be used in later tools. A node deletion also removes incident edges and dependent ports. Existing native curved geometry is protected by the original writer.',
    {
      operations: {
        type: 'array',
        maxItems: 200,
        items: {
          type: 'object',
          additionalProperties: false,
          properties: {
            entity: { type: 'string', enum: ['node', 'edge', 'port', 'shape'] },
            operation: { type: 'string', enum: ['create', 'update', 'delete'] },
            id: text,
            value: {
              type: 'object',
              properties: {
                x: number,
                y: number,
                name: text,
                from: number,
                to: number,
                nodeId: number,
                direction: number,
                width: number,
                height: number,
                x1: number,
                y1: number,
                x2: number,
                y2: number,
                type: number,
                text,
                strokeColor: number,
                fillColor: number,
                fontColor: number,
              },
              additionalProperties: false,
            },
          },
          required: ['entity', 'operation'],
        },
      },
    },
    ['operations'],
  ),
  define(
    { effect: 'edit' },
    'rename_equipment',
    'Rename existing library models or placed 3D instances without changing IDs, GLB files, geometry or transforms. For all placed objects named after their existing models use target=instances, mode=model_names, scope=all; this assigns model names with sequential numbers for repeated models in one undoable batch. Do not emit hundreds of explicit IDs/names for this mode. For user-specified names use mode=explicit with changes containing exact IDs and names. Renaming library models does not rename placed objects automatically. Inspect names first when their meaning is unclear. Feasibility questions require only a short answer and no changes.',
    {
      target: { type: 'string', enum: ['models', 'instances'] },
      mode: { type: 'string', enum: ['explicit', 'model_names'] },
      scope: { type: 'string', enum: ['all', 'ids'] },
      ids: names,
      changes: {
        type: 'array',
        maxItems: 200,
        items: {
          type: 'object',
          additionalProperties: false,
          properties: { id: text, name: text },
          required: ['id', 'name'],
        },
      },
    },
    ['target', 'mode'],
  ),
  define(
    { effect: 'edit', resolves: ['scene.designer'] },
    'edit_equipment',
    'Create an editable rack/shelf/conveyor/equipment model using dimensions, or update/delete an existing library model. Provide parts for geometry. Parametric rack or shelf creation requires explicit width, depth, height, levels, bays and frame thickness. Do not fabricate required physical dimensions; use ask_user when they matter.',
    {
      operation: { type: 'string', enum: ['create', 'update', 'delete'] },
      assetId: text,
      name: text,
      kind: { type: 'string', enum: ['rack', 'shelf', 'conveyor', 'equipment'] },
      width: number,
      depth: number,
      height: number,
      levels: number,
      bays: number,
      frame: number,
      color: text,
      parts: {
        type: 'array',
        maxItems: 500,
        items: {
          type: 'object',
          properties: {
            name: text,
            shape: { type: 'string', enum: ['box', 'cylinder'] },
            x: number,
            y: number,
            z: number,
            width: number,
            depth: number,
            height: number,
            rotation: number,
            color: text,
          },
          required: ['shape', 'x', 'y', 'z', 'width', 'depth', 'height'],
          additionalProperties: false,
        },
      },
    },
    ['operation'],
  ),
  define(
    { effect: 'edit', repeatable: true, direct: true },
    'history',
    'Undo or redo one current 2D map edit or one 3D library edit. Only use in response to a user request or to recover a failed operation.',
    {
      direction: { type: 'string', enum: ['undo', 'redo'] },
      target: { type: 'string', enum: ['map', 'equipment'] },
    },
    ['direction'],
  ),
  define({ effect: 'view' }, 'focus_map', 'Show the whole map or focus a known node.', {
    nodeId: number,
  }),
]

// 도구 추가 시 실행 함수가 빠지면 컴파일 단계에서 확인
export type ToolName = (typeof definitions)[number]['name']
export const tools = definitions.map((entry) => entry.schema)
const catalog = new Map<string, (typeof definitions)[number]>()

// 중복 식별자에 의한 기존 권한 덮어쓰기 차단
for (const entry of definitions) {
  if (catalog.has(entry.name)) throw Error('도구 식별자가 중복되었습니다.')
  catalog.set(entry.name, entry)
}

/** 관찰과 변경 권한을 동일 등록 정보에서 조회 */
export const policyFor = (name: string) => catalog.get(name)?.policy

/** 실행 전 이름과 인수 계약이 모두 있는 도구인지 확인 */
export const registeredTool = (name: string) => catalog.get(name)

// 잘못된 원본 값은 재전송하지 않고 수정에 필요한 계약과 실제 자료형만 보관
export interface InputIssue {
  field: string
  code: string
  expected: Record<string, unknown>
  actualType: string
  reason: string
}

/**
 * 도구 명세만으로 판별할 수 없는 실행 시점의 제약 전달
 * @param issue 관측값에 따라 결정된 실패 위치와 허용 범위
 * @returns 사용자용 설명과 교정 근거를 함께 유지하는 오류
 */
export const toolInputError = (issue: InputIssue) => Object.assign(Error(issue.reason), { issue })

/**
 * 실행 계약의 첫 위반 위치와 해당 필드에 적용되는 제약 반환
 * @param rule 등록된 입력 스키마
 * @param value 모델이 제안한 입력
 * @param field 중첩 필드 및 배열 위치
 * @param depth 재귀 한도 검사용 깊이
 * @returns 유효하면 undefined, 위반 시 교정 근거
 */
const diagnose = (rule: unknown, value: unknown, field = '', depth = 0): InputIssue | undefined => {
  const schema: Record<string, unknown> = rule && typeof rule === 'object' ? { ...rule } : {}
  const actualType = Array.isArray(value) ? 'array' : value === null ? 'null' : typeof value
  /** 위반한 필드의 허용 범위만 추출하여 긴 명세에 의한 오류 유실 방지 */
  const issue = (code: string, reason: string): InputIssue => ({
    field: field || 'arguments',
    code,
    actualType,
    reason,
    expected: Object.fromEntries(
      Object.entries(schema).filter(([key]) =>
        [
          'type',
          'enum',
          'minimum',
          'maximum',
          'minLength',
          'maxLength',
          'minItems',
          'maxItems',
          'anyOf',
          'description',
        ].includes(key),
      ),
    ),
  })
  if (depth > 12) return issue('depth', '허용된 중첩 깊이 초과')
  if (value === undefined) return issue('required', '필수 입력 누락')
  if (Array.isArray(schema.anyOf))
    return schema.anyOf.some((choice) => !diagnose(choice, value, field, depth + 1))
      ? undefined
      : issue('anyOf', '허용된 입력 형식 중 일치하는 형식 없음')

  // 자료형 오류와 범위 오류를 구별하여 임의 형 변환 방지
  const type = schema.type
  if (actualType !== (type === 'integer' ? 'number' : type)) return issue('type', '자료형 불일치')
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return issue('finite', '유한한 수 필요')
    if (type === 'integer' && !Number.isInteger(value)) return issue('integer', '정수 필요')
    if (value < Number(schema.minimum) || value > Number(schema.maximum))
      return issue('range', '허용 수치 범위 초과')
  }
  if (Array.isArray(schema.enum) && !schema.enum.includes(value))
    return issue('enum', '허용 목록에 없는 값 또는 대소문자 불일치')
  if (
    typeof value === 'string' &&
    (value.length < Number(schema.minLength) || value.length > Number(schema.maxLength))
  )
    return issue('length', '허용 문자열 길이 위반')
  if (Array.isArray(value)) {
    if (value.length < Number(schema.minItems) || value.length > Number(schema.maxItems))
      return issue('items', '허용 목록 개수 위반')
    for (const [index, item] of value.entries()) {
      const failure = diagnose(schema.items, item, field + '[' + index + ']', depth + 1)
      if (failure) return failure
    }
    return
  }
  if (!value || typeof value !== 'object') return

  // 필수 항목부터 검사하고 동적 인수는 실제 명령의 검증기로 전달
  const props = schema.properties && typeof schema.properties === 'object' ? schema.properties : {}
  const required = Array.isArray(schema.required) ? schema.required : []
  for (const key of new Set([...required, ...Object.keys(value)])) {
    const path = field ? field + '.' + key : key
    if (!Object.hasOwn(props, key)) {
      if (schema.additionalProperties === true) continue
      return {
        ...issue('unknown', '등록되지 않은 입력 항목'),
        field: path,
        expected: { keys: Object.keys(props) },
      }
    }
    const failure = diagnose(
      Reflect.get(props, key),
      Object.hasOwn(value, key) ? Reflect.get(value, key) : undefined,
      path,
      depth + 1,
    )
    if (failure) {
      // 선택 인수의 형식 오류를 필수 정보 부족으로 해석하지 않도록 생략 가능 여부 전달
      if (failure.field === path) {
        failure.expected.required = required.includes(key)
        if (!failure.expected.required && failure.actualType === 'null')
          failure.reason =
            '선택 항목에는 null을 사용할 수 없습니다. 값이 없으면 이 키를 생략하세요.'
      }
      return failure
    }
  }
}

/**
 * 실행 시점의 등록 정보와 인수 계약 대조
 * @param name 도구 식별자
 * @param args 모델이 제안한 인수
 * @returns 검증을 통과한 도구
 * @throws 미등록 도구 또는 필드별 입력 오류
 */
export const requireTool = (name: string, args: Record<string, unknown>) => {
  const entry = registeredTool(name)
  if (!entry)
    throw Object.assign(Error('등록되지 않은 도구입니다. ' + name), { code: 'COMMAND_REJECTED' })
  const issue = diagnose(entry.schema.function.parameters, args)
  if (issue) {
    // 사용자 안내에는 현장 용어를 유지하고 모델에는 정확한 키와 원인을 전달
    const label = entry.policy.fieldLabels?.[issue.field] || issue.field
    throw Object.assign(Error(label + ' 입력 오류 · ' + issue.reason), {
      issue,
      contract: entry.schema.function,
    })
  }
  return entry
}

/** 조회 권한과 추가 질문을 제외한 편집 또는 화면 명령의 실행 차단 기준 */
export const isObservation = (name: string, args: Record<string, unknown>) => {
  const policy = policyFor(name)
  const effect = policy?.effect
  return (
    effect === 'read' ||
    effect === 'observation' ||
    (policy?.preview === true && args.preview === true) ||
    (effect === 'mixed' && args.operation === 'inspect')
  )
}

/** 중첩 인수의 키 순서를 정규화하고 배열 순서는 보존 */
export const executionKey = (call: {
  function: { name: string; arguments: Record<string, unknown> }
}) =>
  JSON.stringify(call.function, (_key, value: unknown) =>
    value && typeof value === 'object' && !Array.isArray(value)
      ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)))
      : value,
  )
