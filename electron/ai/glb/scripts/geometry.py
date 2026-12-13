"""파일명: geometry.py
설명: 검증된 모델링 명세에서 Blender 기본 형상과 메시 구성
작성자: hwlee
작성일자: 2026-12-07
"""
from math import atan2, cos, pi, sin

import bpy
import bmesh
from mathutils import Matrix, Vector

from curves import adaptive_parameters, interpolate, profile_points, revolved, ring_faces, surfaced, swept


def mesh_object(name, points, faces, weld=False, smooth=False, recalc=True):
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(points, [], faces)
    mesh.update()
    editable = bmesh.new()
    editable.from_mesh(mesh)
    if weld:
        bmesh.ops.remove_doubles(editable, verts=list(editable.verts), dist=1e-7)
    if smooth:
        for face in editable.faces:
            face.smooth = len(face.verts) == 4
    if recalc:
        bmesh.ops.recalc_face_normals(editable, faces=list(editable.faces))
    editable.to_mesh(mesh)
    editable.free()
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    return obj


def extruded(item):
    profile = item["profile"]
    count = len(profile)
    half = item["dimensions"][2] / 2
    points = [(x, y, z) for z in (-half, half) for x, y in profile]
    faces = [tuple(range(count - 1, -1, -1)), tuple(range(count, 2 * count))]
    for index in range(count):
        following = (index + 1) % count
        faces.append((index, following, following + count, index + count))
    return mesh_object(item["id"], points, faces)


def corresponding_profiles(sections):
    """정점 수가 다른 단면에서 둘레 위치와 모서리를 보존한 대응 표본 생성."""
    rings = [[Vector(point) for point in section["profile"]] for section in sections]
    if len({len(ring) for ring in rings}) == 1:
        return rings
    samples = set()
    bounds = []
    for ring in rings:
        center = sum(ring, Vector((0, 0))) / len(ring)
        start = min(range(len(ring)), key=lambda index: abs(atan2(ring[index].y - center.y, ring[index].x - center.x)))
        points = ring[start:] + ring[:start]
        distances = [0]
        for left, right in zip(points, points[1:] + points[:1]):
            distances.append(distances[-1] + (right - left).length)
        fractions = [distance / distances[-1] for distance in distances]
        bounds.append((points + points[:1], fractions))
        samples.update(min(.9999999, round(value, 7)) for value in fractions[:-1])
    positions = sorted(samples) if len(samples) <= 64 else [index / 64 for index in range(64)]
    result = []
    for points, fractions in bounds:
        profile = []
        for value in positions:
            i = next(index for index in range(len(points) - 1) if value < fractions[index + 1])
            factor = (value - fractions[i]) / (fractions[i + 1] - fractions[i])
            profile.append(points[i].lerp(points[i + 1], factor))
        result.append(profile)
    return result


def lofted(item):
    """깊이 방향의 단면을 연결해 폭과 높이가 달라지는 외피 구성."""
    sections = item["sections"]
    profiles = corresponding_profiles(sections)
    count = len(profiles[0])
    sections_world = []
    for section, profile in zip(sections, profiles):
        turn = section.get("roll", 0)*pi/180
        ox,oz = section.get("offset", (0,0))
        sections_world.append([Vector((ox+x*cos(turn)-z*sin(turn), section["depth"], oz+x*sin(turn)+z*cos(turn)))
                               for x,z in profile])
    smooth = item.get("interpolation") == "smooth"
    rings = [point for point in sections_world]
    if smooth:
        columns = [list(column) for column in zip(*sections_world)]
        intervals = len(sections) - 1

        def sample(parameter):
            position = parameter * intervals
            depth_index = min(int(position), len(sections)-2)
            depth = (sections[depth_index+1]["depth"] - sections[depth_index]["depth"])*(position-depth_index) + sections[depth_index]["depth"]
            ring = [interpolate(column, position) for column in columns]
            for point in ring:
                point.y = depth
            return ring

        scale = max((point - sections_world[0][0]).length for ring in sections_world for point in ring)
        parameters = adaptive_parameters([index / intervals for index in range(intervals + 1)],
                                         sample, max(1e-5, scale * .001), 144)
        rings = [sample(point) for point in parameters]
    return mesh_object(item["id"], [p for ring in rings for p in ring],
                       ring_faces(len(rings),count), smooth=smooth)


def rounded_box(item):
    """바닥 투영 모서리만 둥글게 가공하고 가로 및 깊이와 판재 두께 유지."""
    width, depth, _ = item["dimensions"]
    radius = item["cornerRadius"]
    x, y = width / 2 - radius, depth / 2 - radius
    profile = []
    for corner, (cx, cy) in enumerate(((x, y), (-x, y), (-x, -y), (x, -y))):
        for step in range(7):
            angle = (corner + step / 6) * pi / 2
            profile.append((cx + radius * cos(angle), cy + radius * sin(angle)))
    return extruded({**item, "profile": profile})


def primitive(item):
    constructors = {
        "box": lambda: bpy.ops.mesh.primitive_cube_add(),
        "plane": lambda: bpy.ops.mesh.primitive_cube_add(),
        "cylinder": lambda: bpy.ops.mesh.primitive_cylinder_add(vertices=32),
        "sphere": lambda: bpy.ops.mesh.primitive_uv_sphere_add(segments=24, ring_count=12),
        "cone": lambda: bpy.ops.mesh.primitive_cone_add(vertices=32),
        "torus": lambda: bpy.ops.mesh.primitive_torus_add(major_segments=32, minor_segments=12),
    }
    constructors[item["type"]]()
    obj = bpy.context.object
    sizes = [
        max(v.co[axis] for v in obj.data.vertices) - min(v.co[axis] for v in obj.data.vertices)
        for axis in range(3)
    ]
    obj.data.transform(Matrix.Diagonal((*[length / size for length, size in zip(item["dimensions"], sizes)], 1)))
    obj.data.update()
    for polygon in obj.data.polygons:
        if item["type"] in {"sphere", "torus"}:
            polygon.use_smooth = True
        elif item["type"] in {"cylinder", "cone"}:
            polygon.use_smooth = abs(polygon.normal.z) < 0.999
    return obj


def ensure_texture_coordinates(mesh, longitudinal=False):
    """면 방향으로 UV를 투영하고 목재의 결은 각 면의 긴 방향으로 정렬."""
    if (mesh.uv_layers and not longitudinal) or not mesh.polygons:
        return
    layer = mesh.uv_layers.active or mesh.uv_layers.new()
    minimum = [min(vertex.co[axis] for vertex in mesh.vertices) for axis in range(3)]
    extent = [
        max(max(vertex.co[axis] for vertex in mesh.vertices) - minimum[axis], 0.00001)
        for axis in range(3)
    ]
    for face in mesh.polygons:
        normal_axis = max(range(3), key=lambda axis: abs(face.normal[axis]))
        u, v = (axis for axis in range(3) if axis != normal_axis)
        if longitudinal and extent[v] > extent[u]:
            u, v = v, u
        for loop in face.loop_indices:
            point = mesh.vertices[mesh.loops[loop].vertex_index].co
            layer.data[loop].uv = ((point[u] - minimum[u]) / extent[u], (point[v] - minimum[v]) / extent[v])


def skinned(item):
    """연결된 골격의 분기와 단면 반경을 Blender Skin으로 입체화."""
    mesh = bpy.data.meshes.new(item["id"])
    mesh.from_pydata(item["points"], item["edges"], [])
    mesh.update()
    obj = bpy.data.objects.new(item["id"], mesh)
    bpy.context.collection.objects.link(obj)
    modifier = obj.modifiers.new("skin", "SKIN")
    bpy.context.view_layer.objects.active = obj
    bpy.context.view_layer.update()
    vertices = mesh.skin_vertices[0].data
    for vertex, radius in zip(vertices, item["radii"]):
        vertex.radius = radius
    vertices[0].use_root = True
    bpy.context.view_layer.update()
    bpy.ops.object.modifier_apply(modifier=modifier.name)
    return obj


def create_object(item, measurements=None):
    kind = item["type"]
    if kind == "group":
        obj = bpy.data.objects.new(item["id"], None)
        bpy.context.collection.objects.link(obj)
        return obj
    if kind == "mesh":
        return mesh_object(item["id"], item["vertices"], item["faces"])
    if kind == "loft":
        return lofted(item)
    if kind == "extrude":
        return extruded(item)
    if kind in {"curve", "sweep"}:
        path = item.get("path") or {"kind": "polyline", "points": item["points"]}
        section = item["crossSection"] if kind == "sweep" else {"kind":"circle","size":[2*item["radius"]]*2}
        return mesh_object(item["id"], *swept(path, profile_points(section), item.get("endScale", 1)),
                           smooth=section["kind"] in {"circle","ellipse"})
    if kind == "revolve":
        return mesh_object(item["id"], *revolved(item["profile"],item.get("angle",360)), weld=True, smooth=True)
    if kind == "surface":
        relief = []
        linear = item.get("interpolation") == "linear"
        obj = mesh_object(item["id"], *surfaced(item["grid"], item.get("features", []), relief, linear, measurements),
                          smooth=not linear, recalc=False)
        if relief:
            obj["surface_relief"] = relief
        return obj
    if kind == "skin":
        return skinned(item)
    if kind == "box" and "cornerRadius" in item:
        return rounded_box(item)
    return primitive(item)
