"""파일명: compare_views.py
설명: 시점이 정합된 사진과 렌더링의 외곽, 비율과 내부 경계 비교
작성자: hwlee
작성일자: 2026-12-08
"""
import json
from pathlib import Path
import sys

import bpy
import numpy as np


def read_pixels(path):
    """위쪽부터 읽는 정규화 RGBA 픽셀 읽기."""
    image = bpy.data.images.load(str(path), check_existing=False)
    try:
        width, height = image.size
        if not width or not height or width * height > 4194304:
            raise ValueError("Unsupported reference image size.")
        pixels = np.empty(width * height * 4, dtype=np.float32)
        image.pixels.foreach_get(pixels)
        return pixels.reshape((height, width, 4))[::-1]
    finally:
        bpy.data.images.remove(image)


def cutout(pixels):
    """알파 채널의 전경 범위 추출."""
    rows, columns = np.where(pixels[..., 3] >= 0.5)
    if not len(rows):
        return None
    return pixels[rows.min():rows.max()+1, columns.min():columns.max()+1]


def sample(path):
    """비율을 보존해 전경을 같은 캔버스에 배치하고 내부 경계 산출."""
    image = cutout(read_pixels(path))
    if image is None or min(image.shape[:2]) < 3:
        return None
    h, w = image.shape[:2]
    scale = 144 / max(h, w)
    hh, ww = max(3, round(h * scale)), max(3, round(w * scale))
    values = image[np.ix_(np.rint(np.linspace(0, h-1, hh)).astype(int),
                          np.rint(np.linspace(0, w-1, ww)).astype(int))]
    frame = np.zeros((160, 160, 4), dtype=np.float32)
    y, x = (160-hh)//2, (160-ww)//2
    frame[y:y+hh, x:x+ww] = values
    mask = frame[..., 3] >= 0.5
    dy, dx = np.gradient(np.sqrt(np.clip(np.mean(frame[..., :3], axis=2), 0, 1)))
    interior = mask & np.roll(mask, 1, 0) & np.roll(mask, -1, 0) & np.roll(mask, 1, 1) & np.roll(mask, -1, 1)
    edges = (np.hypot(dx, dy) > 0.09) & interior
    return mask, w/h, edges


def compare(reference, render, view=None, source=None):
    """전경의 교집합과 비율, 내부 경계 분포의 실제 차이 산출."""
    mask, ratio, edges = reference
    other, other_ratio, other_edges = render
    overlap = np.count_nonzero(mask & other) / np.count_nonzero(mask | other)
    ratio_error = 1 - min(ratio, other_ratio) / max(ratio, other_ratio)
    def cells(values):
        return values.reshape(8, 20, 8, 20).mean(axis=(1, 3))

    local_edges = np.abs(cells(edges) - cells(other_edges))
    edge_error = np.mean(local_edges)
    def boundary(values):
        return values & ~(np.roll(values, 1, 0) & np.roll(values, -1, 0) &
                          np.roll(values, 1, 1) & np.roll(values, -1, 1))

    def nearby(values):
        return np.logical_or.reduce([np.roll(np.roll(values, y, 0), x, 1)
                                     for y in range(-2, 3) for x in range(-2, 3)])

    a, b = boundary(mask), boundary(other)
    boundary_match = (np.mean(nearby(b)[a]) + np.mean(nearby(a)[b])) / 2
    missing = cells(mask & ~other)
    excess = cells(other & ~mask)
    attention = missing + excess + local_edges
    regions = []
    for index in np.argsort(-attention, axis=None, kind="stable")[:8]:
        y, x = divmod(int(index), 8)
        if attention[y, x] < .04:
            break
        regions.append({"region": [x / 8, y / 8, (x + 1) / 8, (y + 1) / 8],
                        "missingSilhouette": round(float(missing[y, x]), 4),
                        "excessSilhouette": round(float(excess[y, x]), 4),
                        "localEdgeMismatch": round(float(local_edges[y, x]), 4),
                        "candidate": "missingBulge" if missing[y, x] > excess[y, x] + .10
                        else "missingConcavity" if excess[y, x] > missing[y, x] + .10 else "boundary"})
    symmetry = None
    if view in {"front", "rear"}:
        def asymmetry(values):
            mirrored = values[:, ::-1]
            return np.count_nonzero(values ^ mirrored) / np.count_nonzero(values | mirrored)

        symmetry = round(float(asymmetry(other) - asymmetry(mask)), 4)
    return {"iou": round(float(overlap), 4), "ratioError": round(ratio_error, 4),
            "edgeError": round(float(edge_error), 4),
            "boundaryMatch": round(float(boundary_match), 4),
            "widthHeightDelta": round(other_ratio / ratio - 1, 4),
            "symmetryDelta": symmetry,
            "alignmentConfidence": "moderate" if source == "filename" and overlap >= .60
            and ratio_error <= .25 else "low",
            "regions": regions,
            "shapeScore": round(float(0.45*overlap + 0.20*(1-ratio_error)
                                      + 0.20*boundary_match + 0.15*(1-min(1, edge_error*4))), 4)}


if __name__ == "__main__":
    directory = Path(sys.argv[-1])
    pairs = json.loads((directory / "comparisons.json").read_text(encoding="utf-8"))
    results = []
    for pair in pairs:
        reference = sample(directory.parent / f"mask-{pair['index']}.png")
        render = sample(directory / f"{pair['view']}.png")
        if reference and render:
            results.append({**pair, **compare(reference, render, pair.get("view"), pair.get("viewSource"))})
    (directory / "comparison.json").write_text(json.dumps(results), encoding="utf-8")
