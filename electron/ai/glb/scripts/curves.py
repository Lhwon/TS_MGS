"""제어점 경로, 단면과 그리드를 실제 정점과 면으로 변환."""
from functools import lru_cache
from heapq import heappop, heappush
from math import atan2, ceil, cos, pi, sin, tau

from mathutils import Vector


def interpolate(values, time):
    """인접 제어점을 지나면서 접선을 이어 주는 구간 보간."""
    segment = min(int(time), len(values) - 2)
    a, b = values[max(0, segment - 1)], values[segment]
    c, d = values[segment + 1], values[min(len(values) - 1, segment + 2)]
    t = time - segment
    return (2*b + (c-a)*t + (2*a-5*b+4*c-d)*t*t + (3*b-a-3*c+d)*t*t*t) / 2


def arc(points):
    """세 점이 정의하는 원의 중심에서 시작·통과·끝 방향 계산."""
    a, b, c = points
    u, v = b-a, c-a
    normal = u.cross(v)
    if normal.length_squared < 1e-16:
        raise ValueError("Arc points must not be collinear.")
    center = a + (u.length_squared*v.cross(normal) + v.length_squared*normal.cross(u)) / (2*normal.length_squared)
    basis = a-center
    tangent = normal.normalized().cross(basis)
    extent = atan2((c-center).dot(tangent), (c-center).dot(basis)) % tau
    steps = max(4, ceil(extent / (pi/16)))
    return [center + cos(extent*i/steps)*basis + sin(extent*i/steps)*tangent for i in range(steps+1)]


def spline(points, weights):
    """클램프된 3차 B-Spline과 양수 가중치의 NURBS를 de Boor 방식으로 평가."""
    count = len(points)
    knots = [0]*4 + [i/(count-3) for i in range(1, count-3)] + [1]*4
    control = [Vector((*[value*weight for value in point], weight))
               for point, weight in zip(points, weights)]
    steps = min(96, (count-3)*10)
    result = []
    for t in (i/steps for i in range(steps+1)):
        index = next((k for k in range(3, count) if knots[k] <= t < knots[k+1]), count-1)
        state = [point.copy() for point in control[index-3:index+1]]
        for r in range(1, 4):
            for j in range(3, r-1, -1):
                at = index-3+j
                width = knots[at+4-r]-knots[at]
                alpha = (t-knots[at])/width if width else 0
                state[j] = state[j-1].lerp(state[j], alpha)
        result.append(state[3].to_3d() / state[3].w)
    return result


def path_points(path):
    """명세에 지정한 곡선 타입과 회전 방향을 반영한 경로 표본 생성."""
    kind = path["kind"]
    points = [Vector(point) for point in path.get("points", [])]
    if kind == "polyline":
        result = points
    elif kind == "arc":
        result = arc(points)
    elif kind == "bezier":
        result = [points[0]]
        for index in range(0, len(points)-1, 3):
            a, b, c, d = points[index:index+4]
            def sample(t):
                k = 1 - t
                return [k**3*a + 3*k*k*t*b + 3*k*t*t*c + t**3*d]
            length = (a-b).length + (b-c).length + (c-d).length
            parameters = adaptive_parameters((0, .25, .5, .75, 1), sample, max(1e-5, length*.0015), 18)
            result.extend(sample(t)[0] for t in parameters[1:])
    elif kind in {"bspline", "nurbs"}:
        result = spline(points, path.get("weights", [1]*len(points)))
    elif kind == "composite":
        result = []
        for segment in path["segments"]:
            portion = path_points(segment)
            result.extend(portion[1:] if result else portion)
    else:
        raise ValueError("Unsupported curve: " + kind)
    if path.get("closed") and (result[0]-result[-1]).length < 1e-7:
        result.pop()
    if not 2 <= len(result) <= 256:
        raise ValueError("Curve sample budget exceeded.")
    return result


def profile_points(section):
    """원형·타원·사각·다각 단면을 정렬된 단면 점으로 변환."""
    kind = section["kind"]
    if kind == "polygon":
        return section["outline"]
    x, y = (value/2 for value in section["size"])
    if kind == "rectangle":
        return [(-x,-y),(x,-y),(x,y),(-x,y)]
    if kind == "circle":
        y = x
    return [(x*cos(i*tau/20), y*sin(i*tau/20)) for i in range(20)]


def ring_faces(rings, count, closed=False):
    """대응하는 단면 점을 연결하고 열린 경로의 양쪽 단면을 닫음."""
    faces = []
    for ring in range(rings if closed else rings-1):
        a, b = ring*count, ((ring+1) % rings)*count
        for i in range(count):
            j = (i+1) % count
            faces.append((a+i,a+j,b+j,b+i))
    if not closed:
        faces += [tuple(reversed(range(count))), tuple(range((rings-1)*count,rings*count))]
    return faces


def swept(path, section, end_scale=1):
    """최소 회전 프레임을 전달하여 단면이 경로에서 불필요하게 비틀리지 않도록 연결."""
    points = path_points(path)
    closed = path.get("closed", False)
    if closed and len(points) < 3:
        raise ValueError("A closed sweep needs at least three path samples.")
    segments = [(points[(i+1)%len(points)] - points[i]) for i in range(len(points) if closed else len(points)-1)]
    if any(segment.length < 1e-7 for segment in segments):
        raise ValueError("Sweep has repeated or stationary path samples.")
    directions = [segment.normalized() for segment in segments]
    tangents = []
    for i in range(len(points)):
        before, after = directions[(i-1)%len(directions)], directions[i%len(directions)]
        axis = (before+after).normalized() if closed or 0 < i < len(points)-1 else directions[0 if i == 0 else -1]
        if axis.length < 1e-7:
            raise ValueError("Sweep path folds back on itself.")
        tangents.append(axis)
    first = tangents[0]
    normal = Vector((0,0,1) if abs(first.z)<0.90 else (1,0,0))
    normal = (normal-first.dot(normal)*first).normalized()
    normals = [normal]
    for previous, current in zip(tangents,tangents[1:]):
        normals.append(previous.rotation_difference(current) @ normals[-1])
    twist = 0
    if closed:
        last = tangents[-1].rotation_difference(first) @ normals[-1]
        twist = atan2(first.dot(last.cross(normal)), last.dot(normal))
    result = []
    length = sum(segment.length for segment in segments)
    distance = 0
    for index,(point,tangent,normal) in enumerate(zip(points,tangents,normals)):
        binormal=tangent.cross(normal)
        correction=twist*index/len(points)
        u=cos(correction)*normal+sin(correction)*binormal
        v=tangent.cross(u)
        scale = 1 + (end_scale - 1) * distance / length
        result.extend(point + scale * (x*u + y*v) for x,y in section)
        if index < len(segments):
            distance += segments[index].length
    return result, ring_faces(len(points),len(section),closed)


def revolved(profile, degrees):
    """반경과 높이 단면을 Z축으로 회전하고 축 위 정점을 병합할 수 있게 연결."""
    angle = degrees*pi/180
    closed = degrees >= 359.999
    steps = max(8, ceil(angle/(pi/32)))
    points = [(radius*cos(angle*i/steps),radius*sin(angle*i/steps),z)
              for i in range(steps if closed else steps+1) for radius,z in profile]
    return points,ring_faces(len(points)//len(profile),len(profile),closed)


def adaptive_parameters(controls, sample, tolerance, limit):
    """제어점과 특징 좌표 사이의 실제 현 오차에 따라 표본 분할."""
    parameters = sorted({round(max(0, min(1, value)), 7) for value in controls})
    intervals = []

    def queue(left, right):
        start, end = sample(left), sample(right)
        error = 0
        for ratio in (0.25, 0.5, 0.75):
            middle = sample(left + (right - left) * ratio)
            error = max(error, max((m - a.lerp(b, ratio)).length
                                   for a, b, m in zip(start, end, middle)))
        if error > tolerance and right - left > 1e-6:
            heappush(intervals, (-error, left, right))

    for left, right in zip(parameters, parameters[1:]):
        queue(left, right)
    while intervals and len(parameters) < limit:
        _, left, right = heappop(intervals)
        middle = (left + right) / 2
        parameters.append(middle)
        queue(left, middle)
        queue(middle, right)
    return sorted(parameters)


def surfaced(grid, features, relief=None):
    """곡률이 큰 구간과 홈 또는 리브의 주변만 세밀하게 표본화한 곡면 생성."""
    controls = [[Vector(point) for point in row] for row in grid]
    width = len(controls[0]) - 1
    height = len(controls) - 1
    prepared = [(item, [Vector(point) for point in item["line"]]) for item in features]

    @lru_cache(maxsize=8192)
    def position(u, v):
        return interpolate([interpolate(row, u * width) for row in controls], v * height)

    @lru_cache(maxsize=8192)
    def sample(u, v):
        point = position(u, v)
        if not prepared:
            return point, ()
        tx = position(min(1, u + .001), v) - position(max(0, u - .001), v)
        ty = position(u, min(1, v + .001)) - position(u, max(0, v - .001))
        normal = tx.cross(ty).normalized()
        uv = Vector((u, v))
        shifts = []
        for feature, line in prepared:
            distance = min(line_distance(uv, a, b) for a, b in zip(line, line[1:]))
            falloff = max(0, 1 - distance / feature["width"])
            shifts.append(feature["amount"] * falloff ** 2 * (3 - 2 * falloff) if normal.length else 0)
        return point + normal * sum(shifts), shifts

    def seeds(axis, count):
        values = {index / count for index in range(count + 1)}
        # 특징선의 중심과 양쪽 경계를 보존하고 표본 예산 내에서 구간 분산
        for feature, line in prepared:
            coordinates = [point[axis] for point in line]
            middle = (min(coordinates) + max(coordinates)) / 2
            half = feature["width"] / 2
            values.update((middle - half, middle, middle + half))
            values.update((coordinates[0], coordinates[-1]))
        return values

    scale = max((controls[0][0] - point).length for row in controls for point in row)
    tolerance = max(1e-5, scale * 0.001)
    vertical = seeds(1, height)
    horizontal = seeds(0, width)
    u_values = adaptive_parameters(horizontal, lambda u: [sample(u, v)[0] for v in sorted(vertical)], tolerance, 64)
    v_values = adaptive_parameters(vertical, lambda v: [sample(u, v)[0] for u in u_values], tolerance, 64)
    samples = [sample(u, v) for v in v_values for u in u_values]
    if relief is not None and features:
        relief.extend(max(column, key=abs) for column in zip(*(shifts for _, shifts in samples)))
    row = len(u_values)
    faces = [(j * row + i, j * row + i + 1, (j + 1) * row + i + 1, (j + 1) * row + i)
             for j in range(len(v_values) - 1) for i in range(row - 1)]
    return [point for point, _ in samples], faces


def line_distance(point, a, b):
    """진행 방향이 있는 선분과 제어 격자점 사이의 최단 거리 계산."""
    direction=b-a
    scale=max(0,min(1,(point-a).dot(direction)/direction.length_squared)) if direction.length_squared else 0
    return (point-a-direction*scale).length
