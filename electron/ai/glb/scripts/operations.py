"""파일명: operations.py
설명: 형상 연산의 실행과 평가 메시 검사
작성자: hwlee
작성일자: 2026-12-08
"""
from math import ceil, cos, radians, sin

import bmesh
import bpy
from mathutils import Matrix, Vector

from surface_edit import bevel_edges, form_grid_surface, form_surface


def signature(obj):
    """면적과 체적 등 메시 연산의 전후 수치 계산."""
    mesh = obj.data
    if not mesh.vertices or not mesh.polygons:
        raise ValueError(f"{obj.name}: operation left an empty mesh")
    extent = tuple(max(v.co[i] for v in mesh.vertices)-min(v.co[i] for v in mesh.vertices)
                   for i in range(3))
    mesh.calc_loop_triangles()
    volume = sum(mesh.vertices[a].co.dot(mesh.vertices[b].co.cross(mesh.vertices[c].co))
                 for a,b,c in (triangle.vertices for triangle in mesh.loop_triangles))/6
    return {"vertices":len(mesh.vertices), "faces":len(mesh.polygons),
            "area":sum(face.area for face in mesh.polygons), "volume":abs(volume),
            "extent": extent}


def mesh_evidence(mesh):
    """유효한 완성 메시에서 완만한 인접 면 변화와 관통 위상 측정."""
    editable = bmesh.new()
    try:
        editable.from_mesh(mesh)
        smooth_edges = 0
        areas = {face: face.calc_area() for face in editable.faces}
        weighted = {}
        closed = bool(editable.edges)
        for edge in editable.edges:
            if not edge.is_manifold:
                closed = False
                continue
            angle = edge.calc_face_angle(0.0)
            if radians(0.35) < angle < radians(42):
                smooth_edges += 1
                # 모서리의 작은 베벨에서 맞닿은 큰 평면 전체가 곡면으로 집계되는 상황 방지
                shared = min(areas[face] for face in edge.link_faces)
                for face in edge.link_faces:
                    weighted[face] = max(shared, weighted.get(face, 0))
        area = sum(areas.values())
        euler = len(editable.verts) - len(editable.edges) + len(editable.faces)
        return {"curvedEdges": smooth_edges,
                "curvedArea": sum(weighted.values()) / area if area else 0,
                "throughTopology": closed and euler <= 0}
    finally:
        editable.free()


def deform(obj, operation):
    """국소 축 범위에서 절곡 또는 변형을 적용하며 필요한 단면 수만 분할."""
    axis, transverse = ("XYZ".index(operation[key]) for key in ("axis","direction"))
    third = 3-axis-transverse
    method = operation["method"]
    strength = operation["amount"]
    limits = operation.get("range", (0,1))
    editable = bmesh.new()
    try:
        editable.from_mesh(obj.data)
        first = min(v.co[axis] for v in editable.verts)
        last = max(v.co[axis] for v in editable.verts)
        start, end = (first+limit*(last-first) for limit in limits)
        length = end-start
        if length < 1e-7:
            raise ValueError("Deformation axis has no usable length.")
        angle = radians(strength)

        intervals = min(28,max(8,ceil(abs(strength)/7))) if method in {"bend","twist"} else 8
        direction = Vector(tuple(int(k==axis) for k in range(3)))
        for i in range(intervals+1):
            coord = start+i*length/intervals
            if not first+1e-7 < coord < last-1e-7:
                continue
            geometry = [*editable.verts,*editable.edges,*editable.faces]
            bmesh.ops.bisect_plane(editable,geom=geometry,dist=1e-7,plane_co=direction*coord,
                                  plane_no=direction,clear_outer=False,clear_inner=False)
            if len(editable.verts)>180000:
                raise ValueError("Deformation vertex budget exceeded.")

        active = [v.co for v in editable.verts if start-1e-6 <= v.co[axis] <= end+1e-6]
        if not active:
            raise ValueError("The requested deformation range contains no surface.")
        center = [(min(p[k] for p in active)+max(p[k] for p in active))/2 for k in range(3)]
        if method == "bend" and max(abs(p[transverse]-center[transverse]) for p in active) >= abs(length/angle):
            raise ValueError("Bend radius intersects the active cross-section.")

        for vertex in editable.verts:
            p = vertex.co
            if p[axis] <= start:
                continue
            t = min(1,(p[axis]-start)/length)
            along = max(0,p[axis]-end)
            cross = p[transverse]-center[transverse]
            other = p[third]-center[third]
            theta = angle*t
            if method == "bend":
                radius = length/angle
                p[axis] = start + sin(theta)*(radius-cross) + cos(theta)*along
                p[transverse] = center[transverse]+radius*(1-cos(theta))+cos(theta)*cross+sin(theta)*along
            elif method == "twist":
                p[transverse] = center[transverse]+cos(theta)*cross-sin(theta)*other
                p[third] = center[third]+sin(theta)*cross+cos(theta)*other
            elif method == "taper":
                factor = 1+strength*t
                if factor < .05:
                    raise ValueError("Taper inverts its cross-section.")
                p[transverse] = center[transverse]+cross*factor
                p[third] = center[third]+other*factor
            elif method == "stretch":
                if strength <= -.95:
                    raise ValueError("Stretch inverts its axis.")
                p[axis] += strength*length*t
            elif method == "shear":
                p[transverse] += strength*length*t
            elif method == "local":
                p[transverse] += strength*length*sin(3.141592653589793*t)**2
        editable.normal_update()
        editable.to_mesh(obj.data)
        obj.data.update()
    finally:
        editable.free()


def radial_array(obj, operation):
    """현재 메시를 복제하여 원점 기준 회전 배열을 구성."""
    editable = bmesh.new()
    try:
        editable.from_mesh(obj.data)
        source = [*editable.verts, *editable.edges, *editable.faces]
        count = operation["count"]
        angle = operation["angle"]
        step = angle/(count if angle == 360 else count-1)
        for index in range(1,count):
            copies = bmesh.ops.duplicate(editable,geom=source)["geom"]
            rotation = Matrix.Rotation(radians(step*index),3,operation["axis"])
            for item in copies:
                if isinstance(item,bmesh.types.BMVert):
                    item.co = rotation @ item.co
        editable.normal_update()
        editable.to_mesh(obj.data)
        obj.data.update()
    finally:
        editable.free()


def lattice(obj, operation):
    """로컬 바운드에 맞춘 2×2×2 격자의 모서리별 변위 적용."""
    lower = Vector(tuple(min(v.co[axis] for v in obj.data.vertices) for axis in range(3)))
    upper = Vector(tuple(max(v.co[axis] for v in obj.data.vertices) for axis in range(3)))
    extent = upper - lower
    if min(extent) <= 1e-7:
        raise ValueError("Lattice needs volume. Add thickness before lattice deformation.")
    data = bpy.data.lattices.new("Geometry controls")
    cage = bpy.data.objects.new("Geometry controls", data)
    bpy.context.collection.objects.link(cage)
    try:
        data.points_u = data.points_v = data.points_w = 2
        data.interpolation_type_u = data.interpolation_type_v = data.interpolation_type_w = "KEY_LINEAR"
        bpy.context.view_layer.update()
        cage.matrix_world = obj.matrix_world @ Matrix.Translation((lower + upper) / 2) @ Matrix.Diagonal((*extent, 1))
        for point, offset in zip(data.points, operation["offsets"]):
            point.co_deform = point.co + Vector(offset)
        modifier = obj.modifiers.new("lattice", "LATTICE")
        modifier.object = cage
        bpy.context.view_layer.objects.active = obj
        bpy.context.view_layer.update()
        bpy.ops.object.modifier_apply(modifier=modifier.name)
    finally:
        bpy.data.objects.remove(cage, do_unlink=True)
        bpy.data.lattices.remove(data)


def join(obj, target):
    """선행 보조 메시를 현재 메시와 결합하며 보조 객체와 재질 보존."""
    bpy.context.view_layer.update()
    source = target.copy()
    copied_mesh = target.data.copy()
    source.data = copied_mesh
    source.modifiers.clear()
    bpy.context.collection.objects.link(source)
    source_name = source.name
    source.parent = None
    source.matrix_world = target.matrix_world.copy()
    bpy.ops.object.select_all(action="DESELECT")
    source.select_set(True)
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    bpy.context.view_layer.update()
    try:
        bpy.ops.object.join()
    finally:
        if source_name in bpy.data.objects:
            bpy.data.objects.remove(bpy.data.objects[source_name], do_unlink=True)
        if not copied_mesh.users:
            bpy.data.meshes.remove(copied_mesh)


def split(obj, operation):
    """축 방향으로 절단한 닫힌 메시의 두 부분을 지정 간격만큼 분리."""
    axis = "XYZ".index(operation["axis"])
    normal = Vector(tuple(int(i == axis) for i in range(3)))
    first = min(vertex.co[axis] for vertex in obj.data.vertices)
    last = max(vertex.co[axis] for vertex in obj.data.vertices)
    point = normal * (first + (last - first) * operation["at"])
    result = bmesh.new()
    try:
        for positive in (False, True):
            half = bmesh.new()
            temp = bpy.data.meshes.new("Split half")
            try:
                half.from_mesh(obj.data)
                if any(not edge.is_manifold for edge in half.edges):
                    raise ValueError("Split requires a closed manifold mesh.")
                cut = bmesh.ops.bisect_plane(half, geom=[*half.verts, *half.edges, *half.faces],
                                            dist=1e-7, plane_co=point, plane_no=normal,
                                            clear_outer=not positive, clear_inner=positive)
                opening = [item for item in cut["geom_cut"]
                           if isinstance(item, bmesh.types.BMEdge) and item.is_boundary]
                if not opening or not bmesh.ops.holes_fill(half, edges=opening)["faces"]:
                    raise ValueError("Split plane did not intersect the closed mesh.")
                if any(not edge.is_manifold for edge in half.edges):
                    raise ValueError("Split opening could not be capped.")
                bmesh.ops.recalc_face_normals(half, faces=list(half.faces))
                offset = normal * (operation["gap"] / 2) * (1 if positive else -1)
                bmesh.ops.translate(half, vec=offset, verts=list(half.verts))
                half.to_mesh(temp)
                result.from_mesh(temp)
            finally:
                half.free()
                bpy.data.meshes.remove(temp)
        result.to_mesh(obj.data)
        obj.data.update()
    finally:
        result.free()


def align_objects(alignments, objects):
    """실제 월드 바운드에 맞춰 형상 간 중심과 모서리의 축 방향 정렬."""
    by_key = {(entry["object"], entry["axis"]): entry for entry in alignments}
    solved = set()
    active = set()
    trace = []

    def anchor_value(obj, axis, anchor):
        evaluated = obj.evaluated_get(bpy.context.evaluated_depsgraph_get())
        world = evaluated.matrix_world
        values = [(world @ point.co)[axis] for point in evaluated.data.vertices]
        if anchor == "min":
            return min(values)
        if anchor == "max":
            return max(values)
        return (min(values) + max(values)) / 2

    def solve(key):
        if key in solved or key not in by_key:
            return
        if key in active:
            raise ValueError("Part alignment constraints contain a cycle.")
        active.add(key)
        entry = by_key[key]
        solve((entry["target"], entry["axis"]))
        obj = objects[entry["object"]]
        target = objects[entry["target"]]
        axis = "XYZ".index(entry["axis"])
        before = anchor_value(obj, axis, entry["anchor"])
        after = anchor_value(target, axis, entry["targetAnchor"]) + entry.get("offset", 0)
        world = obj.matrix_world.copy()
        world.translation[axis] += after - before
        obj.matrix_world = world
        bpy.context.view_layer.update()
        trace.append({"object": obj.name, "operation": "align", "axis": entry["axis"],
                      "before": before, "after": anchor_value(obj, axis, entry["anchor"])})
        active.remove(key)
        solved.add(key)

    for key in by_key:
        solve(key)
    return trace


def apply(obj, item, objects, surface=None):
    """표면 수정자 또는 결정적 기하 연산을 실행하고 변화 측정."""
    kind = item["type"]
    before = signature(obj)
    evidence = {}
    if kind == "edgeBevel":
        evidence = bevel_edges(obj, item)
    elif kind == "surfaceForm" and surface is not None:
        features = surface["features"]
        surface["features"], evidence = form_grid_surface(obj, item, surface["grid"], features, surface["linear"])
    elif kind == "surfaceForm":
        evidence = form_surface(obj, item)
    elif kind == "deform":
        deform(obj,item)
    elif kind == "radialArray":
        radial_array(obj,item)
    elif kind == "lattice":
        lattice(obj, item)
    elif kind == "join":
        join(obj, objects[item["target"]])
    elif kind == "split":
        split(obj, item)
    else:
        modifier = obj.modifiers.new(kind, {"subdivision":"SUBSURF"}.get(kind,kind.upper()))
        if kind == "bevel":
            modifier.width = item["width"]
            modifier.segments = item["segments"]
        elif kind == "array":
            modifier.count = item["count"]
            modifier.use_relative_offset = False
            modifier.use_constant_offset = True
            modifier.constant_offset_displace = item["offset"]
        elif kind == "mirror":
            modifier.use_axis = [axis == item["axis"] for axis in "XYZ"]
        elif kind == "boolean":
            modifier.object = objects[item["target"]]
            modifier.operation = item["operation"]
            modifier.solver = "EXACT"
        elif kind == "solidify":
            modifier.thickness = item["thickness"]
            modifier.offset = 0
        elif kind == "subdivision":
            modifier.levels = item["levels"]
        else:
            raise ValueError(f"Unsupported operation: {kind}")
        bpy.context.view_layer.objects.active = obj
        bpy.context.view_layer.update()
        bpy.ops.object.modifier_apply(modifier=modifier.name)
    after = signature(obj)
    changed = before["vertices"] != after["vertices"] or before["faces"] != after["faces"]
    changed |= any(abs(a-b)>1e-7 for a,b in zip(before["extent"],after["extent"]))
    if kind == "boolean":
        epsilon = max(1e-10,before["volume"]*1e-5)
        delta = after["volume"]-before["volume"]
        mode = item["operation"]
        if (mode == "DIFFERENCE" and delta >= -epsilon
                or mode == "UNION" and delta <= epsilon
                or mode == "INTERSECT" and not (epsilon < after["volume"] < before["volume"] - epsilon)):
            raise ValueError(f"{obj.name}: {mode} with {item['target']} did not change solid volume")
    elif not changed and abs(before["area"]-after["area"]) <= max(1e-10,before["area"]*1e-6):
        if kind == "bevel":
            return {"object": obj.name, "operation": kind, "ineffective": True, "before": before, "after": after}
        raise ValueError(f"{obj.name}: {kind} did not change the mesh")
    return {"object":obj.name, "operation":item.get("method",kind), "before":before,"after":after, **evidence,
            **({"booleanMode": item["operation"]} if kind == "boolean" else {}),
            **({"thickness": after["volume"] / before["area"]} if kind == "solidify" and before["area"] else {})}
