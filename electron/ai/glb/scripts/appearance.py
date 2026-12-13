"""파일명: appearance.py
설명: PBR 표면과 허용된 Blender 메시 수정자 구성
작성자: hwlee
작성일자: 2026-12-07
"""
import bpy
from textures import material_maps


def linear_color(value):
    channel = value / 255
    return channel / 12.92 if channel <= 0.04045 else ((channel + 0.055) / 1.055) ** 2.4


def create_material(item, directory, normals):
    """재질 프리셋을 사용한 내장 PBR 표면 생성."""
    material = bpy.data.materials.new(item["id"])
    material.use_nodes = True
    rgb = tuple(linear_color(int(item["color"][offset:offset + 2], 16)) for offset in (1, 3, 5))
    color = (*rgb, item["opacity"])
    shader = material.node_tree.nodes.get("Principled BSDF")
    shader.inputs["Base Color"].default_value = color
    shader.inputs["Metallic"].default_value = item["metalness"]
    shader.inputs["Roughness"].default_value = item["roughness"]
    shader.inputs["Alpha"].default_value = item["opacity"]
    material.diffuse_color = color
    finish = item.get("finish", "smooth")
    if finish in {"smooth", "painted_metal"} or item["opacity"] < 1:
        return material

    nodes, links = material.node_tree.nodes, material.node_tree.links
    base_image, packed_image, normal_image = material_maps(item, finish, directory, normals)
    base_color = nodes.new("ShaderNodeTexImage")
    base_color.image = base_image
    links.new(base_color.outputs["Color"], shader.inputs["Base Color"])
    nodes.active = base_color

    packed_texture = nodes.new("ShaderNodeTexImage")
    packed_texture.image = packed_image
    channels = nodes.new("ShaderNodeSeparateColor")
    links.new(packed_texture.outputs["Color"], channels.inputs["Color"])
    links.new(channels.outputs["Green"], shader.inputs["Roughness"])
    links.new(channels.outputs["Blue"], shader.inputs["Metallic"])

    normal_texture = nodes.new("ShaderNodeTexImage")
    normal_texture.image = normal_image
    normal = nodes.new("ShaderNodeNormalMap")
    links.new(normal_texture.outputs["Color"], normal.inputs["Color"])
    links.new(normal.outputs["Normal"], shader.inputs["Normal"])
    return material


def add_edge_detail(obj, item, boolean_targets):
    """외곽 치수를 보존할 수 있는 직육면체에 미세 모서리 가공 적용."""
    if (item["type"] != "box" or item.get("helper")
            or any(modifier["type"] != "edgeBevel" for modifier in item.get("modifiers", []))
            or item.get("parentId") or any(item.get("rotation", ()))
            or item["id"] in boolean_targets):
        return
    modifier = obj.modifiers.new("Edge detail", "BEVEL")
    modifier.width = min(0.006, min(item["dimensions"]) * 0.025)
    modifier.segments = 2
