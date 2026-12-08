"""참조 이미지 전경과 투영 단서 추출."""
import json
from pathlib import Path
import sys

import bpy
import numpy as np

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))
from compare_views import cutout, read_pixels


def spans(mask):
    """세로로 고르게 골라 외곽 경계와 내부 개구부의 점유율 측정."""
    last = max(1, mask.shape[1] - 1)
    samples = []
    for row in mask[np.linspace(0, mask.shape[0] - 1, 7).astype(int)]:
        hits = np.flatnonzero(row)
        samples.append([round(hits[0] / last, 2), round(hits[-1] / last, 2),
                        round(float(np.mean(row)), 2)] if len(hits) else None)
    return samples


def matte(path, output):
    """투명 원본 또는 단색 배경 제품 사진에서 외곽 전경 검출."""
    pixels = read_pixels(path)
    if pixels is None:
        return False
    if np.min(pixels[..., 3]) >= 0.98:
        rgb = pixels[..., :3]
        border = np.concatenate((rgb[:4].reshape(-1, 3), rgb[-4:].reshape(-1, 3),
                                 rgb[:, :4].reshape(-1, 3), rgb[:, -4:].reshape(-1, 3)))
        background = np.median(border, axis=0)
        if np.median(np.linalg.norm(border - background, axis=1)) > 0.18:
            return False
        distance = np.linalg.norm(rgb - background, axis=2)
        # 제품 사진 배경과 연한 바닥 그림자 제거
        pixels[..., 3] = (distance > 0.39).astype(np.float32)
    image = cutout(pixels)
    if image is None or np.mean(pixels[..., 3] >= 0.5) > 0.985:
        return False
    height, width = image.shape[:2]
    scale = min(1, 460 / max(height, width))
    image = image[np.ix_(np.linspace(0, height - 1, round(height * scale)).astype(int),
                        np.linspace(0, width - 1, round(width * scale)).astype(int))]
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
    return True


def analyze(directory):
    """사진별 외곽 비율과 내부 경계 단서를 계산."""
    references = json.loads((directory / "references.json").read_text(encoding="utf-8"))
    results = []
    for index, source in enumerate(references):
        output = directory / f"mask-{index}.png"
        try:
            if not matte(directory / f"reference-{index}.image", output):
                continue
            image = cutout(read_pixels(output))
            height, width = image.shape[:2]
            foreground = image[:, :, 3] >= 0.5
            if not foreground.any() or min(height, width) < 12:
                continue
            luminance = np.mean(image[:, :, :3], axis=2)
            dy, dx = np.gradient(luminance)
            edge = (np.hypot(dx, dy) > 0.08) & foreground
            results.append({"index": index, "name": source["name"],
                            "widthHeight": round(width / height, 3),
                            "leftRightCoverage": spans(foreground),
                            "topBottomCoverage": spans(foreground.T),
                            "edgeDensity": round(float(np.mean(edge[foreground])), 3)})
        except (RuntimeError, ValueError):
            continue
    return results


if __name__ == "__main__":
    job = Path(sys.argv[-1])
    (job / "photo-analysis.json").write_text(json.dumps(analyze(job)), encoding="utf-8")
