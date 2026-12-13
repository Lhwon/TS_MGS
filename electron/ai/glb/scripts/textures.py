"""파일명: textures.py
설명: 로컬 표면 프리셋을 GLB에 내장할 RGB 텍스처로 생성
작성자: hwlee
작성일자: 2026-12-07
"""
from functools import lru_cache
from math import sin, sqrt, tau
from random import Random
from struct import pack
from zlib import compress, crc32

import bpy

SIZE = 128
WOOD_SIZE = 256

# 색상 변화와 거칠기 변화 및 미세 높이 강도
STRENGTHS = {
    "brushed_metal": (0.028, 0.10, 0.085),
    "plastic": (0.016, 0.055, 0.06),
    "wood": (0.14, 0.08, 0.055),
    "rubber": (0.075, 0.12, 0.25),
    "fabric": (0.15, 0.18, 0.30),
}


def wood_pattern(rng, size):
    """판재 길이 방향으로 이어지는 가는 목리와 낮은 명암 변화 생성."""
    samples = [0.0] * (size * size)
    for columns, rows, weight in ((2, 10, 0.28), (3, 46, 0.47), (8, 94, 0.22)):
        noise = [rng.uniform(-1, 1) for _ in range(columns * rows)]
        for y in range(size):
            v = y * rows / size
            row = int(v)
            t = v - row
            fy = t * t * (3 - 2 * t)
            for x in range(size):
                u = x * columns / size
                column = int(u)
                t = u - column
                fx = t * t * (3 - 2 * t)
                left = row * columns + column
                right = row * columns + (column + 1) % columns
                offset = ((row + 1) % rows - row) * columns
                low = noise[left] * (1 - fx) + noise[right] * fx
                high = noise[left + offset] * (1 - fx) + noise[right + offset] * fx
                samples[y * size + x] += weight * (low * (1 - fy) + high * fy)
    return [sample + rng.uniform(-0.03, 0.03) for sample in samples]


@lru_cache(maxsize=len(STRENGTHS))
def surface_pattern(finish):
    """표면 재질에 맞는 반복 무늬와 결정적 미세 요철 생성."""
    rng = Random(127)
    if finish == "wood":
        return wood_pattern(rng, WOOD_SIZE)
    stripes = [rng.uniform(-1, 1) for _ in range(SIZE)]
    samples = []
    for y in range(SIZE):
        for x in range(SIZE):
            noise = rng.uniform(-1, 1)
            u, v = x / SIZE, y / SIZE
            if finish == "brushed_metal":
                noise = stripes[x] * 0.75 + noise * 0.25
            elif finish == "fabric":
                noise = sin(tau * u * 16) * sin(tau * v * 16) * 0.82 + noise * 0.18
            samples.append(noise)
    return samples


def png_chunk(kind, contents):
    """표준 PNG 청크의 데이터와 검사값 구성."""
    payload = kind + contents
    return pack(">I", len(contents)) + payload + pack(">I", crc32(payload))


def packed_image(directory, name, pixels, size, data_texture=False):
    """RGB 바이트를 작업 디렉터리에 기록하고 Blender 이미지에 내장."""
    row_size = size * 3
    rows = b"".join(b"\x00" + pixels[start:start + row_size] for start in range(0, len(pixels), row_size))
    header = pack(">IIBBBBB", size, size, 8, 2, 0, 0, 0)
    png = b"\x89PNG\r\n\x1a\n" + png_chunk(b"IHDR", header)
    png += png_chunk(b"IDAT", compress(rows, 6)) + png_chunk(b"IEND", b"")
    file = directory / (name + ".png")
    file.write_bytes(png)
    image = bpy.data.images.load(str(file))
    if data_texture:
        image.colorspace_settings.name = "Non-Color"
    image.pack()
    return image


def byte_value(value):
    """정규화된 채널을 유효한 8비트 값으로 변환."""
    return min(255, max(0, round(value * 255)))


def material_maps(item, finish, directory, normals):
    """색상과 금속·거칠기 및 탄젠트 노멀 맵 구성."""
    pattern = surface_pattern(finish)
    size = WOOD_SIZE if finish == "wood" else SIZE
    tint, roughness, height = STRENGTHS[finish]
    rgb = tuple(int(item["color"][offset:offset + 2], 16) / 255 for offset in (1, 3, 5))
    colors = bytearray()
    metal_rough = bytearray()
    metalness = byte_value(item["metalness"])
    for sample in pattern:
        colors.extend(byte_value(channel * (1 + tint * sample)) for channel in rgb)
        metal_rough.extend((255, byte_value(item["roughness"] + roughness * sample), metalness))

    if finish not in normals:
        pixels = bytearray()
        for y in range(size):
            for x in range(size):
                dx = (pattern[y * size + (x + 1) % size] - pattern[y * size + (x - 1) % size]) * height
                dy = (pattern[((y + 1) % size) * size + x] - pattern[((y - 1) % size) * size + x]) * height
                length = sqrt(dx * dx + dy * dy + 1)
                pixels.extend(byte_value(axis / length * 0.5 + 0.5) for axis in (-dx, dy, 1))
        normals[finish] = packed_image(directory, "normal_" + finish, pixels, size, data_texture=True)

    return (
        packed_image(directory, "color_" + item["id"], colors, size),
        packed_image(directory, "surface_" + item["id"], metal_rough, size, data_texture=True),
        normals[finish],
    )
