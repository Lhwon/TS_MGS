"""검증된 명세의 Blender 실행 및 내장 바이너리 GLB 추출."""
import json
from math import isfinite, radians
from pathlib import Path
import sys

import bpy
from mathutils import Matrix, Vector

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))
from geometry import create_object, ensure_texture_coordinates
from operations import align_objects, apply, mesh_evidence, signature
from appearance import add_edge_detail, create_material


def bounds_and_budget(objects, measure_shapes=False):
    minimum = Vector((float("inf"),) * 3)
    maximum = -minimum
    vertices, polygons, meshes = 0, 0, 0
    parts = []
    graph = bpy.context.evaluated_depsgraph_get()
    for obj in objects:
        if obj.type != "MESH":
            continue
        evaluated = obj.evaluated_get(graph)
        mesh = evaluated.to_mesh()
        try:
            if not mesh.polygons:
                continue
            mesh.calc_loop_triangles()
            vertices += len(mesh.vertices)
            polygons += len(mesh.loop_triangles)
            meshes += 1
            if vertices > 250000 or polygons > 450000:
                raise ValueError("메시의 정점 또는 삼각형 한도를 초과했습니다.")
            if any(triangle.area <= 1e-16 or not all(isfinite(value) for value in triangle.normal)
                   for triangle in mesh.loop_triangles):
                raise ValueError(f"{obj.name}: 퇴화한 삼각형 또는 유효하지 않은 노멀")
            lo = Vector((float("inf"),) * 3)
            hi = -lo
            for vertex in mesh.vertices:
                coord = evaluated.matrix_world @ vertex.co
                if not all(isfinite(value) for value in coord):
                    raise ValueError("유한하지 않은 정점이 있습니다.")
                for axis, value in enumerate(coord):
                    lo[axis] = min(lo[axis], value)
                    hi[axis] = max(hi[axis], value)
            for axis in range(3):
                minimum[axis] = min(minimum[axis], lo[axis])
                maximum[axis] = max(maximum[axis], hi[axis])
            parts.append({"id": obj.name, "lower": [round(x, 5) for x in lo],
                          "upper": [round(x, 5) for x in hi],
                          **(mesh_evidence(mesh) if measure_shapes else {})})
        finally:
            evaluated.to_mesh_clear()
    size = maximum - minimum
    if not all(isfinite(value) and 0.00001 < value <= 100 for value in size):
        raise ValueError("모델 외곽 치수가 허용 범위를 벗어났습니다.")
    return minimum, maximum, size, vertices, polygons, meshes, parts


def main():
    input_path, output_path, *flags = sys.argv[sys.argv.index('--') + 1:]
    source, target = Path(input_path), Path(output_path)
    spec = json.loads(source.read_text(encoding="utf-8"))
    bpy.ops.object.select_all(action="SELECT")
    bpy.ops.object.delete(use_global=False)
    scene = bpy.context.scene
    scene.unit_settings.system = "METRIC"
    scene.unit_settings.scale_length = 1
    normals = {}
    materials = {
        item["id"]: create_material(item, target.parent, normals) for item in spec["materials"]
    }
    wood = {item["id"] for item in spec["materials"] if item.get("finish") == "wood"}
    neutral = None
    boolean_targets = {
        modifier["target"] for item in spec["objects"]
        for modifier in item.get("modifiers", []) if modifier["type"] == "boolean"
    }
    objects = {}
    visible = []
    trace = []
    for item in spec["objects"]:
        try:
            obj = create_object(item)
        except (RuntimeError, ValueError) as error:
            raise ValueError(f"{item['id']}/{item['type']}: {error}") from error
        obj.name = item["id"]
        if "parentId" in item:
            obj.parent = objects[item["parentId"]]
        obj.location = item.get("position", (0, 0, 0))
        obj.rotation_euler = [radians(value) for value in item.get("rotation", (0, 0, 0))]
        obj.scale = item.get("scale", (1, 1, 1))
        if obj.type == "MESH":
            material_id = item.get("materialId")
            if material_id:
                obj.data.materials.append(materials[material_id])
            elif not item.get("helper"):
                if neutral is None:
                    neutral = create_material({
                        "id": "_neutral", "color": "#AEB2B5", "metalness": 0.1,
                        "roughness": 0.55, "opacity": 1,
                    }, target.parent, normals)
                obj.data.materials.append(neutral)
            if obj.data.materials:
                ensure_texture_coordinates(
                    obj.data,
                    longitudinal=material_id in wood and item["type"] in {"box", "plane", "extrude"},
                )

        if item["type"] in {"curve", "sweep", "loft", "extrude", "revolve", "surface", "skin"}:
            trace.append({"object":obj.name,"operation":item["type"],"after":signature(obj),
                          **({"relief": list(obj.get("surface_relief", []))} if item["type"] == "surface" else {})})
        for modifier in item.get("modifiers", []):
            try:
                trace.append(apply(obj, modifier, objects))
            except (RuntimeError, ValueError) as error:
                raise ValueError(f"{obj.name}/{modifier.get('method', modifier['type'])}: {error}") from error
        add_edge_detail(obj, item, boolean_targets)
        objects[item["id"]] = obj
        if not item.get("helper"):
            visible.append(obj)
    bpy.context.view_layer.update()
    trace.extend(align_objects(spec.get("alignments", []), objects))
    lower, upper, size, vertices, polygons, meshes, parts = bounds_and_budget(visible)
    pivot = Vector(((lower.x + upper.x) / 2, (lower.y + upper.y) / 2, lower.z))
    proportional = next((flag.removeprefix("proportional-") for flag in flags
                         if flag.startswith("proportional-")), None)
    if ("exact" in flags or proportional) and spec["expectedDimensions"]:
        expected = spec["expectedDimensions"]
        ratios = {axis: expected[axis] / length for axis, length in zip(("width", "depth", "height"), size)
                  if axis in expected}
        if proportional:
            factors = (ratios[proportional],) * 3
        else:
            factors = tuple(ratios.get(axis, 1) for axis in ("width", "depth", "height"))
        if not all(0.2 <= value <= 5 for value in factors):
            measured = dict(zip(("width", "depth", "height"), (round(value, 4) for value in size)))
            raise ValueError(f"정형 설계의 비율이 요청 치수와 너무 다릅니다. 실측(m)={measured}, 요청(m)={expected}")
        correction = Matrix.Diagonal((*factors, 1)) @ Matrix.Translation(-pivot)
        for obj in objects.values():
            if obj.parent is None:
                obj.matrix_world = correction @ obj.matrix_world
        bpy.context.view_layer.update()
    else:
        for obj in objects.values():
            if obj.parent is None:
                obj.location -= pivot
        bpy.context.view_layer.update()
    _, _, size, vertices, polygons, meshes, parts = bounds_and_budget(visible, measure_shapes=True)
    planned = {item["id"]: item["planId"] for item in spec["objects"] if "planId" in item}
    for part in parts:
        part["meshId"] = objects[part["id"]].data.name
        if part["id"] in planned:
            part["planId"] = planned[part["id"]]
    for index, operation in enumerate(trace, start=1):
        operation["id"] = f"operation_{index}"
        plan_id = planned.get(operation.get("object"))
        if plan_id:
            operation["planId"] = plan_id
    bpy.ops.object.select_all(action="DESELECT")
    for obj in visible:
        obj.select_set(True)
    print("TS_MGS_GLB exporting", flush=True)
    bpy.ops.export_scene.gltf(filepath=str(target), export_format="GLB", export_yup=True,
                             use_selection=True, export_apply=True, export_animations=False, export_skins=False,
                             export_cameras=False, export_lights=False, export_morph=False)
    target.with_suffix(".json").write_text(json.dumps({
        "dimensions": dict(zip(("width", "depth", "height"), size)),
        "vertices": vertices, "polygons": polygons, "objects": len(visible),
        "meshes": meshes, "materials": len(materials), "pivot": "BOTTOM_CENTER",
        "operations": trace,
        "parts": parts,
        "unit": "meter", "coordinateSystem": "Y_UP"
    }, allow_nan=False), encoding="utf-8")


if __name__ == "__main__":
    main()
