"""파일명: surface_edit.py
설명: 기존 메시의 표면 변위와 국소 모서리 가공
작성자: 이희원
작성일자: 2026-12-08
"""

from math import ceil, tan

import bmesh
from mathutils import Vector

from curves import Relief, surfaced


def relief_amount(edit):
    """홈과 돌출의 물리 변위 부호 결정."""
    return edit["amount"] * (-1 if edit["kind"] in {"groove", "recess", "indentation", "crease"} else 1)


def form_grid_surface(obj, edit, grid, features, linear):
    """제어 격자가 보존된 메시를 같은 부품에서 재표본화하고 판두께 처리 전에 가공."""
    origin = Vector(grid[0][0])
    normal = (Vector(grid[0][-1])-origin).cross(Vector(grid[-1][0])-origin).normalized()
    axis = "XYZ".index(edit["face"][-1])
    face = normal[axis] * (1 if edit["face"].startswith("positive") else -1)
    if abs(face) < .42:
        raise ValueError("The requested side is not on the control surface.")
    strength = relief_amount(edit)
    direction = -1 if face < 0 and edit.get("displacement", "normal") == "normal" else 1
    feature = {**edit, "amount": strength * direction}
    entries = list(features)
    index = next((i for i, entry in enumerate(entries) if entry.get("id") == edit["id"]), len(entries))
    entries[index:index+1] = [feature]
    peaks = []
    metrics = []
    points, faces = surfaced(grid, entries, peaks, linear, metrics)
    actual = peaks[index] * direction
    if abs(actual) < abs(strength)*.82:
        raise ValueError("Surface samples cannot realize the requested relief.")
    data = obj.data
    data.clear_geometry()
    data.from_pydata(points, [], faces)
    data.polygons.foreach_set("use_smooth", [not linear] * len(faces))
    data.update()
    return entries, {"featureId": edit["id"], "kind": edit["kind"], "face": edit["face"],
                     "requestedWidth": edit["widthMeters"], "requestedAmount": strength,
                     "measuredAmount": actual, **metrics[index]}


def bevel_edges(obj, edit):
    """로컬 경계 및 방향에 일치하는 모서리만 물리 반경으로 가공."""
    mesh = bmesh.new()
    try:
        mesh.from_mesh(obj.data)
        mesh.normal_update()
        axis = None if edit["axis"] == "any" else "XYZ".index(edit["axis"])
        across = [index for index in range(3) if index != axis]
        lower = [min(v.co[i] for v in mesh.verts) for i in range(3)]
        upper = [max(v.co[i] for v in mesh.verts) for i in range(3)]
        tolerance = max(max(hi-lo for lo, hi in zip(lower, upper))*1e-5, 1e-7)
        sides = [(index, lower[index] if side == "min" else upper[index])
                 for index, side in zip(across, edit.get("sides", [])) if side != "any"]

        def inside(edge):
            if "bounds" not in edit:
                return True
            middle = (edge.verts[0].co + edge.verts[1].co)/2
            region = edit["bounds"]
            return all(lo + region[i]*(hi-lo)-tolerance <= middle[i]
                       <= lo + region[i+3]*(hi-lo)+tolerance
                       for i,(lo,hi) in enumerate(zip(lower, upper)))

        def aligned(edge):
            if axis is None:
                return True
            delta = edge.verts[1].co - edge.verts[0].co
            return abs(delta[axis]) > tolerance and all(abs(delta[i]) <= tolerance for i in across)

        selected = [edge for edge in mesh.edges if edge.is_manifold
                    and inside(edge) and aligned(edge)
                    and all(abs(v.co[i]-target) <= tolerance for i, target in sides for v in edge.verts)
                    and 0.15 < edge.calc_face_angle() < 2.96]
        if not selected:
            raise ValueError("No manifold edges match the requested local sides and axis.")
        angle = selected[0].calc_face_angle()
        if any(abs(edge.calc_face_angle()-angle) > .01 for edge in selected):
            raise ValueError("The selected edge angles require separate radius operations.")
        width = edit["radius"] * (tan(angle/2) if edit["style"] == "fillet" else 1)
        selected_set = set(selected)
        adjacent = [(vert.co.copy(), (other.other_vert(vert).co - vert.co).normalized())
                    for edge in selected for vert in edge.verts for other in vert.link_edges
                    if other not in selected_set]
        if any(width >= other.calc_length()/2 for edge in selected for vert in edge.verts
               for other in vert.link_edges if other not in selected_set):
            raise ValueError("The requested radius exceeds the adjacent edge clearance.")
        result = bmesh.ops.bevel(mesh, geom=selected, offset=width, offset_type="OFFSET",
                                 segments=edit["segments"], profile=0.5, affect="EDGES",
                                 clamp_overlap=False, loop_slide=False)
        if not result["faces"]:
            raise ValueError("The selected edges were not machined.")
        new_verts = result["verts"]
        measured = []
        for origin, direction in adjacent:
            projections = [((vertex.co-origin).dot(direction), (vertex.co-origin).cross(direction).length)
                           for vertex in new_verts]
            on_edge = [distance for distance, cross in projections if cross < tolerance
                       and width * .5 < distance < width * 1.5]
            if on_edge:
                measured.append(min(on_edge))
        if not measured or any(abs(value-width) > max(tolerance, width*.025) for value in measured):
            raise ValueError("Measured edge cut does not match the requested radius.")
        mesh.normal_update()
        mesh.to_mesh(obj.data)
        obj.data.update()
        return {"featureId": edit["id"], "edges": len(selected), "requestedRadius": edit["radius"],
                "measuredRadius": sum(measured)/len(measured) * edit["radius"]/width}
    finally:
        mesh.free()


def form_surface(obj, edit):
    """선택된 기존 면을 분할하고 경로 주변 정점을 국소 변형."""
    mesh = bmesh.new()
    try:
        mesh.from_mesh(obj.data)
        face_layer = mesh.faces.layers.int.new("surface_edit_selection")
        mesh.normal_update()
        axis = "XYZ".index(edit["face"][-1])
        sign = 1 if edit["face"].startswith("positive") else -1
        uv_axes = [i for i in range(3) if i != axis]
        minimum = [min(v.co[i] for v in mesh.verts) for i in uv_axes]
        span = [max(v.co[i] for v in mesh.verts)-lo for i, lo in zip(uv_axes, minimum)]
        if min(span) <= 1e-6:
            raise ValueError("The selected surface has no usable projected area.")
        amount = relief_amount(edit)
        relief = Relief({**edit, "amount": amount}, span)

        def uv(vertex):
            return tuple((vertex.co[i]-lo)/length for i, lo, length in zip(uv_axes, minimum, span))

        facing = [face for face in mesh.faces if face.normal[axis]*sign >= .42]
        rim = (max if sign > 0 else min)(v.co[axis] for v in mesh.verts)
        if not facing:
            raise ValueError("No existing faces match the selected side.")
        outer = min(abs(face.calc_center_median()[axis]-rim) for face in facing)
        candidates = [face for face in facing if
                      abs(face.calc_center_median()[axis]-rim) <= outer + max(span)*.35]
        # 제한된 경로 경계와 겹치는 면만 세분화하여 반대쪽 판재와 가장자리 보존
        padding = [relief.half_width/length for length in span]
        ranges = [(min(p[i] for p in relief.line)-padding[i], max(p[i] for p in relief.line)+padding[i])
                  for i in range(2)]
        selected = [face for face in candidates if all(
            max(uv(v)[i] for v in face.verts) >= lo and min(uv(v)[i] for v in face.verts) <= hi
            for i, (lo, hi) in enumerate(ranges))]
        if not selected:
            raise ValueError("The relief path does not intersect the selected surface.")
        for face in selected:
            face[face_layer] = 1
        edges = {edge for face in selected for edge in face.edges}
        # 기존 촘촘한 메시에서는 정점 예산을 넘지 않는 범위의 표본 밀도 사용
        longest = max((relief.metric_point(uv(edge.verts[1])) -
                       relief.metric_point(uv(edge.verts[0]))).length for edge in edges)
        cuts = min(72, ceil(longest/(relief.half_width*.28))-1)
        if cuts > 0:
            if len(mesh.verts) + len(selected)*(cuts+2)**2 > 75000:
                raise ValueError("Local surface subdivision exceeds the vertex budget.")
            bmesh.ops.subdivide_edges(mesh, edges=list(edges), cuts=cuts, use_grid_fill=True)
        mesh.normal_update()
        active_faces = {face for face in mesh.faces if face[face_layer]}
        active = {v for face in active_faces for v in face.verts}
        shifts = {}
        for vertex in active:
            # 열린 면의 둘레와 인접한 미선택 면을 이어 주는 경계 고정
            if any(face not in active_faces for face in vertex.link_faces) or vertex.is_boundary:
                continue
            strength = relief.shift(uv(vertex))
            if strength:
                normal = sum((face.normal for face in vertex.link_faces), Vector()).normalized()
                shifts[vertex] = relief.direction(normal) * strength
        magnitude = max((value.length for value in shifts.values()), default=0)
        if magnitude < abs(amount)*.82:
            raise ValueError("Selected mesh resolution or boundary cannot realize the requested relief.")
        for vertex, displacement in shifts.items():
            vertex.co += displacement
        mesh.faces.layers.int.remove(face_layer)
        mesh.normal_update()
        mesh.to_mesh(obj.data)
        obj.data.update()
        return {"featureId": edit["id"], "kind": edit["kind"], "face": edit["face"],
                "requestedWidth": edit["widthMeters"], "requestedAmount": amount,
                "measuredAmount": magnitude if amount > 0 else -magnitude,
                "affectedVertices": len(shifts)}
    finally:
        mesh.free()
