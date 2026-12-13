"""파일명: analyze_geometry.py
설명: 참조 이미지 전경과 투영 단서 추출
작성자: hwlee
작성일자: 2026-12-08
"""
import json
from pathlib import Path
import sys

import bpy
import numpy as np

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))
from compare_views import cutout, read_pixels


def contours(mask):
    """격자 전경 경계의 연결 윤곽과 내부 개구를 투영 좌표로 추출."""
    height, width = mask.shape
    size = min(1, 136 / max(height, width))
    mask = mask[np.ix_(np.linspace(0, height - 1, max(2, round(height * size))).astype(int),
                       np.linspace(0, width - 1, max(2, round(width * size))).astype(int))]
    height, width = mask.shape
    padded = np.pad(mask, 1)
    directed = {}
    for dy, dx, a, b in [(-1, 0, (0, 0), (1, 0)), (0, 1, (1, 0), (1, 1)),
                          (1, 0, (1, 1), (0, 1)), (0, -1, (0, 1), (0, 0))]:
        edge = mask & ~padded[1 + dy:1 + dy + height, 1 + dx:1 + dx + width]
        for y, x in zip(*np.where(edge)):
            start = (int(x) + a[0], int(y) + a[1])
            end = (int(x) + b[0], int(y) + b[1])
            directed.setdefault(start, []).append(end)

    loops = []
    while directed:
        start = next(iter(directed))
        points = [start]
        point = start
        while point in directed:
            outgoing = directed[point]
            following = outgoing.pop()
            if not outgoing:
                del directed[point]
            point = following
            if point == start:
                break
            points.append(point)
        if point != start or len(points) < 8:
            continue
        area = sum(x * v - y * u for (x, y), (u, v) in zip(points, points[1:] + points[:1])) / 2
        if abs(area) < width * height * .003:
            continue
        # 윤곽의 변곡점을 우선 남기고 간격이 긴 구간에 보충 표본 추가
        step = max(2, min(8, round(len(points) / 30)))
        curvature = []
        for index, point in enumerate(points):
            back = points[(index - step) % len(points)]
            ahead = points[(index + step) % len(points)]
            u = (point[0] - back[0], point[1] - back[1])
            v = (ahead[0] - point[0], ahead[1] - point[1])
            curvature.append(abs(u[0]*v[1] - u[1]*v[0]))
        selected = set(range(0, len(points), max(1, len(points) // 12)))
        for index in sorted(range(len(points)), key=lambda i: curvature[i], reverse=True):
            if len(selected) >= 23 or not curvature[index]:
                break
            if all(min(abs(index - i), len(points) - abs(index - i)) >= step for i in selected):
                selected.add(index)
        loops.append((abs(area), {"hole": area < 0, "closed": True,
                                  "points": [[round(points[i][0] / width, 3), round(points[i][1] / height, 3)]
                                             for i in sorted(selected)]}))
    return [item for _, item in sorted(loops, key=lambda entry: entry[0], reverse=True)[:3]]


def spans(mask):
    """세로로 고르게 골라 외곽 경계와 내부 개구부의 점유율 측정."""
    last = max(1, mask.shape[1] - 1)
    samples = []
    for row in mask[np.linspace(0, mask.shape[0] - 1, 7).astype(int)]:
        hits = np.flatnonzero(row)
        samples.append([round(hits[0] / last, 2), round(hits[-1] / last, 2),
                        round(float(np.mean(row)), 2)] if len(hits) else None)
    return samples


def profile_candidate(loops, width, height):
    """외곽 후보의 직선·곡선 구간과 방향이 바뀌는 표본을 추출."""
    outline = next((loop for loop in loops if not loop["hole"]), None)
    if outline is None:
        return None
    points = np.array(outline["points"]) * [width, height]
    incoming = points - np.roll(points, 1, axis=0)
    outgoing = np.roll(points, -1, axis=0) - points
    cross = incoming[:, 0] * outgoing[:, 1] - incoming[:, 1] * outgoing[:, 0]
    turns = np.arctan2(cross, np.sum(incoming * outgoing, axis=1))
    angle = np.abs(turns)
    curved = (angle >= .13) & (angle < 1.10)
    inflections = np.flatnonzero(curved & np.roll(curved, 1) & (turns * np.roll(turns, 1) < 0))
    return {"points": outline["points"],
            "usable": len(loops) == 1 and len(points) <= 24,
            "curveRatio": round(float(np.mean(curved)), 3),
            "straightAt": np.flatnonzero(angle < .13).tolist(),
            "curvedAt": np.flatnonzero(curved).tolist(),
            "corners": np.flatnonzero(angle >= 1.10).tolist(),
            "inflections": inflections.tolist()}


def interior_candidates(mask, edges):
    """반복 경계와 오목하거나 돌출된 구간일 수 있는 내부 경계 후보 추출."""
    height, width = mask.shape
    repeat = []
    for axis, projection in (("u", edges.mean(axis=0)), ("v", edges.mean(axis=1))):
        threshold = max(.08, float(projection.mean() + 1.5 * projection.std()))
        positions = np.flatnonzero((projection >= threshold) &
                                  (projection >= np.roll(projection, 1)) &
                                  (projection > np.roll(projection, -1)))
        selected = []
        for position in sorted(positions, key=lambda index: projection[index], reverse=True):
            if all(abs(position - other) > len(projection) * .06 for other in selected):
                selected.append(position)
        ordered = sorted(selected[:8])
        gaps = np.diff(ordered)
        if len(gaps) >= 2 and gaps.min() / gaps.max() >= .65:
            repeat.append({"axis": axis, "positions": [round(float(p) / len(projection), 3)
                                                       for p in ordered]})
    regions = []
    for v, rows in enumerate(np.array_split(np.arange(height), 6)):
        for u, columns in enumerate(np.array_split(np.arange(width), 6)):
            sector = np.ix_(rows, columns)
            if np.mean(mask[sector]) < .75:
                continue
            density = float(np.mean(edges[sector]))
            if density > .09:
                regions.append((density, {"region": [u / 6, v / 6, (u + 1) / 6, (v + 1) / 6],
                                           "edgeDensity": round(density, 3),
                                           "kind": "internalReliefOrPartBoundary"}))
    return repeat, [entry for _, entry in sorted(regions, key=lambda item: item[0], reverse=True)[:4]]


def matte(path, output):
    """투명 원본 또는 단색 배경 제품 사진에서 외곽 전경 검출."""
    pixels = read_pixels(path)
    if pixels is None:
        return False
    provenance = "alpha"
    if np.min(pixels[..., 3]) >= 0.98:
        provenance = "uniformBackground"
        rgb = pixels[..., :3]
        border = np.concatenate((rgb[:4].reshape(-1, 3), rgb[-4:].reshape(-1, 3),
                                 rgb[:, :4].reshape(-1, 3), rgb[:, -4:].reshape(-1, 3)))
        background = np.median(border, axis=0)
        variation = np.median(np.linalg.norm(border - background, axis=1))
        if variation > 0.18:
            return False
        distance = np.linalg.norm(rgb - background, axis=2)
        # 배경의 색 변동에 따라 저대비 제품 윤곽 보존
        pixels[..., 3] = (distance > np.clip(.13 + 2.2 * variation, .13, .39)).astype(np.float32)
    image = cutout(pixels)
    if image is None or np.mean(pixels[..., 3] >= 0.5) > 0.985:
        return False
    height, width = image.shape[:2]
    scale = min(1, 460 / max(height, width))
    image = image[np.ix_(np.linspace(0, height - 1, round(height * scale)).astype(int),
                        np.linspace(0, width - 1, round(width * scale)).astype(int))]
    if provenance == "uniformBackground":
        foreground = image[..., 3] >= 0.5
        padded = np.pad(foreground.astype(np.uint8), 1)
        height, width = foreground.shape
        neighbors = sum(padded[y:y + height, x:x + width]
                        for y in range(3) for x in range(3) if (y, x) != (1, 1))
        image[..., 3] = (foreground & (neighbors >= 2)) | (neighbors >= 7)
    height, width = image.shape[:2]
    frame = np.zeros((512, 512, 4), dtype=np.float32)
    y, x = (512 - height) // 2, (512 - width) // 2
    frame[y:y + height, x:x + width] = image
    asset = bpy.data.images.new('Geometry cutout', width=512, height=512, alpha=True)
    try:
        asset.pixels.foreach_set(frame[::-1].ravel())
        asset.filepath_raw = str(output)
        asset.file_format = 'PNG'
        asset.save()
    finally:
        bpy.data.images.remove(asset)
    return provenance


def analyze(directory):
    """사진별 외곽 비율과 내부 경계 단서를 계산."""
    references = json.loads((directory / "references.json").read_text(encoding="utf-8"))
    results = []
    for index, source in enumerate(references):
        output = directory / f"mask-{index}.png"
        try:
            provenance = matte(directory / f"reference-{index}.image", output)
            if not provenance:
                continue
            image = cutout(read_pixels(output))
            height, width = image.shape[:2]
            foreground = image[:, :, 3] >= 0.5
            if not foreground.any() or min(height, width) < 12:
                continue
            luminance = np.mean(image[:, :, :3], axis=2)
            dy, dx = np.gradient(luminance)
            interior = foreground & np.roll(foreground, 1, 0) & np.roll(foreground, -1, 0) & (
                np.roll(foreground, 1, 1) & np.roll(foreground, -1, 1))
            edge = (np.hypot(dx, dy) > 0.08) & interior
            loops = contours(foreground)
            repeat, boundaries = interior_candidates(foreground, edge)
            mirrored = foreground[:, ::-1]
            symmetry = np.count_nonzero(foreground ^ mirrored) / np.count_nonzero(foreground | mirrored)
            results.append({"index": index, "name": source["name"],
                            "maskSource": provenance,
                            "widthHeight": round(width / height, 3),
                            "leftRightCoverage": spans(foreground),
                            "topBottomCoverage": spans(foreground.T),
                            "contours": loops,
                            "profile": profile_candidate(loops, width, height),
                            "horizontalSymmetryError": round(float(symmetry), 3),
                            "repeatCandidates": repeat,
                            "boundaryCandidates": boundaries,
                            "edgeDensity": round(float(np.mean(edge[foreground])), 3)})
        except (RuntimeError, ValueError):
            continue
    return results


if __name__ == "__main__":
    job = Path(sys.argv[-1])
    (job / "photo-analysis.json").write_text(json.dumps(analyze(job)), encoding="utf-8")
