"""파일명: curves.py
설명: 제어점 경로, 단면과 그리드를 실제 정점과 면으로 변환
작성자: hwlee
작성일자: 2026-12-08
"""
from functools import lru_cache
from bisect import bisect_right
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


class Relief:
    """정규화 경로를 길이 좌표에서 평가하는 국소 표면 변위."""

    def __init__(self, feature, spans):
        self.feature = feature
        if feature.get("interpolation") == "bezier":
            self.line = [point.to_2d() for point in path_points({
                "kind": "bezier", "points": [(*point, 0) for point in feature["line"]],
            })]
        else:
            self.line = [Vector(point) for point in feature["line"]]
        self.metric = Vector(spans if "widthMeters" in feature else (1, 1))
        self.half_width = feature["widthMeters"] / 2 if "widthMeters" in feature else feature["width"]
        points = [self.metric_point(point) for point in self.line]
        self.bounds = [(min(p[i] for p in points)-self.half_width,
                        max(p[i] for p in points)+self.half_width) for i in range(2)]
        self.segments = [(a, b-a, (b-a).length_squared)
                         for a, b in zip(points, points[1:]) if (b-a).length_squared > 1e-14]
        if not self.segments:
            raise ValueError("Surface feature has an empty path.")

    def metric_point(self, uv):
        """경로점의 길이 좌표 반환."""
        return Vector((uv[0] * self.metric.x, uv[1] * self.metric.y))

    def direction(self, normal):
        """표면 노멀 또는 명시한 객체 로컬 축으로 변위 방향 설정."""
        direction = self.feature.get("displacement", "normal")
        if direction == "normal":
            return normal
        axis = "XYZ".index(direction[-1])
        return Vector(tuple((1 if direction.startswith("positive") else -1) if k == axis else 0
                            for k in range(3)))

    def shift(self, uv):
        """경로에 수직인 단면과 영향 범위에 따른 물리 변위 계산."""
        point = self.metric_point(uv)
        if any(value < lower or value > upper for value, (lower, upper) in zip(point, self.bounds)):
            return 0
        distance = min((point - start - delta * max(0, min(1, (point-start).dot(delta)/square))).length
                       for start, delta, square in self.segments)
        t = max(0, 1 - distance / self.half_width)
        if self.feature.get("profile") == "flat":
            t = min(1, t*2)
        if self.feature.get("profile") != "v" and self.feature.get("boundary") != "sharp":
            t = t*t*(3-2*t)
        if "region" in self.feature:
            lo_u, lo_v, hi_u, hi_v = self.feature["region"]
            boundary = min((uv[0]-lo_u)*self.metric.x, (hi_u-uv[0])*self.metric.x,
                           (uv[1]-lo_v)*self.metric.y, (hi_v-uv[1])*self.metric.y)
            fade = max(0, min(1, boundary / self.half_width))
            t *= fade*fade*(3-2*fade)
        return self.feature["amount"] * t


def measured_width(feature, u_values, v_values, values):
    """실제 표본 변위의 반높이 교차점을 통해 투영 가공 폭 측정."""
    if "widthMeters" not in feature.feature:
        return None
    rows = len(u_values)

    def height(point):
        u, v = point.x / feature.metric.x, point.y / feature.metric.y
        if not (0 <= u <= 1 and 0 <= v <= 1):
            return 0
        i = min(rows-2, bisect_right(u_values, u)-1)
        j = min(len(v_values)-2, bisect_right(v_values, v)-1)
        x = (u-u_values[i])/(u_values[i+1]-u_values[i])
        y = (v-v_values[j])/(v_values[j+1]-v_values[j])
        a = values[j*rows+i]*(1-x) + values[j*rows+i+1]*x
        b = values[(j+1)*rows+i]*(1-x) + values[(j+1)*rows+i+1]*x
        return abs(a*(1-y) + b*y)

    peak = abs(feature.feature["amount"])
    widths = []
    last = len(feature.segments)-1
    for index in sorted({last//4, last//2, last*3//4}):
        start, direction, _ = feature.segments[index]
        center = start + .5*direction
        perpendicular = Vector((-direction.y, direction.x)).normalized()
        if height(center) < peak*.65:
            continue
        extents = []
        for sign in (-1, 1):
            low, high = 0, feature.half_width*1.5
            for _ in range(15):
                mid = (high+low)/2
                if height(center + sign*mid*perpendicular) >= peak*.5:
                    low = mid
                else:
                    high = mid
            extents.append((low+high)/2)
        widths.append(sum(extents) / (.75 if feature.feature.get("profile") == "flat" else .5))
    return sorted(widths)[len(widths)//2] if widths else None


def surfaced(grid, features, relief=None, linear=False, measurements=None):
    """곡률이 큰 구간과 홈 또는 리브의 주변만 세밀하게 표본화한 곡면 생성."""
    controls = [[Vector(point) for point in row] for row in grid]
    width = len(controls[0]) - 1
    height = len(controls) - 1
    spans = (max((row[-1]-row[0]).length for row in controls),
             max((b-a).length for a, b in zip(controls[0], controls[-1])))
    prepared = [Relief(item, spans) for item in features]

    def blend(values, time):
        if not linear:
            return interpolate(values, time)
        segment = min(int(time), len(values) - 2)
        return values[segment].lerp(values[segment + 1], time - segment)

    @lru_cache(maxsize=8192)
    def position(u, v):
        return blend([blend(row, u * width) for row in controls], v * height)

    @lru_cache(maxsize=8192)
    def sample(u, v):
        point = position(u, v)
        if not prepared:
            return point, ()
        tx = position(min(1, u + .001), v) - position(max(0, u - .001), v)
        ty = position(u, min(1, v + .001)) - position(u, max(0, v - .001))
        normal = tx.cross(ty).normalized()
        shifts = []
        for feature in prepared:
            amount = feature.shift((u, v)) if normal.length else 0
            point = point + feature.direction(normal) * amount
            shifts.append(amount)
        return point, shifts

    def seeds(axis, count):
        values = {index / count for index in range(count + 1)}
        # 특징선의 중심과 양쪽 경계를 보존하고 표본 예산 내에서 구간 분산
        for feature in prepared:
            coordinates = [point[axis] for point in feature.line]
            half = feature.half_width / feature.metric[axis]
            if "widthMeters" in feature.feature:
                step = max(1, len(coordinates)//6)
                values.update(value + offset for value in coordinates[::step] for offset in (-half, 0, half))
            middle = (min(coordinates) + max(coordinates)) / 2
            values.update((middle - half, middle, middle + half))
            values.update((coordinates[0], coordinates[-1]))
        return values

    scale = max((controls[0][0] - point).length for row in controls for point in row)
    tolerance = max(1e-5, scale * 0.001)
    vertical = seeds(1, height)
    horizontal = seeds(0, width)
    u_values = adaptive_parameters(horizontal, lambda u: [sample(u, v)[0] for v in sorted(vertical)], tolerance, 96)
    v_values = adaptive_parameters(vertical, lambda v: [sample(u, v)[0] for u in u_values], tolerance, 96)
    samples = [sample(u, v) for v in v_values for u in u_values]
    if relief is not None and features:
        relief.extend(max(column, key=abs) for column in zip(*(shifts for _, shifts in samples)))
    if measurements is not None:
        for item_index in range(len(features)):
            amounts = [shifts[item_index] for _, shifts in samples]
            measurements.append({"affectedVertices": sum(abs(a) > 1e-8 for a in amounts),
                                 "measuredProjectedWidth": measured_width(prepared[item_index], u_values, v_values, amounts),
                                 "boundaryDisplacement": max(
                                     abs(amounts[j * len(u_values) + i])
                                     for j in range(len(v_values)) for i in range(len(u_values))
                                     if i in (0, len(u_values)-1) or j in (0, len(v_values)-1))})
    row = len(u_values)
    faces = [(j * row + i, j * row + i + 1, (j + 1) * row + i + 1, (j + 1) * row + i)
             for j in range(len(v_values) - 1) for i in range(row - 1)]
    return [point for point, _ in samples], faces


def line_distance(point, a, b):
    """진행 방향이 있는 선분과 제어 격자점 사이의 최단 거리 계산."""
    direction=b-a
    scale=max(0,min(1,(point-a).dot(direction)/direction.length_squared)) if direction.length_squared else 0
    return (point-a-direction*scale).length
