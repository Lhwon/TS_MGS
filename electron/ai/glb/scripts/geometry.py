"""검증된 모델링 명세에서 Blender 기본 형상과 메시 구성."""
from math import cos, pi, sin

import bpy
import bmesh
from mathutils import Matrix


def mesh_object(name, points, faces):
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(points, [], faces)
    mesh.update()
    editable = bmesh.new()
    editable.from_mesh(mesh)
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


def tube(item):
    curve = bpy.data.curves.new(item["id"], "CURVE")
    curve.dimensions = "3D"
    curve.bevel_depth = item["radius"]
    curve.bevel_resolution = 1
    curve.use_fill_caps = True
    spline = curve.splines.new("POLY")
    spline.points.add(len(item["points"]) - 1)
    for point, position in zip(spline.points, item["points"]):
        point.co = (*position, 1)
    obj = bpy.data.objects.new(item["id"], curve)
    bpy.context.collection.objects.link(obj)
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.ops.object.convert(target="MESH")
    return bpy.context.object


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


def create_object(item):
    kind = item["type"]
    if kind == "group":
        obj = bpy.data.objects.new(item["id"], None)
        bpy.context.collection.objects.link(obj)
        return obj
    if kind == "mesh":
        return mesh_object(item["id"], item["vertices"], item["faces"])
    if kind == "extrude":
        return extruded(item)
    if kind == "curve":
        return tube(item)
    if kind == "box" and "cornerRadius" in item:
        return rounded_box(item)
    return primitive(item)
