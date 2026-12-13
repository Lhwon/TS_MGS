"""파일명: preview.py
설명: 완성 GLB의 사시도와 정면 및 측면과 상단 이미지 생성
작성자: hwlee
작성일자: 2026-12-07
"""
from pathlib import Path
import sys

import bpy
from mathutils import Vector


def main():
    source, width, depth, height, *flags = sys.argv[sys.argv.index("--") + 1:]
    multiview = "multiview" in flags
    neutral_views = set(flags) - {"multiview"}
    source = Path(source)
    width, depth, height = map(float, (width, depth, height))
    bpy.ops.object.select_all(action="SELECT")
    bpy.ops.object.delete(use_global=False)
    bpy.ops.import_scene.gltf(filepath=str(source))
    scene = bpy.context.scene
    scene.render.engine = "BLENDER_WORKBENCH"
    scene.render.resolution_x = 352
    scene.render.resolution_y = 256
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "PNG"
    textured = False
    for material in bpy.data.materials:
        if not material.use_nodes:
            continue
        shader = next((node for node in material.node_tree.nodes if node.type == "BSDF_PRINCIPLED"), None)
        links = shader.inputs["Base Color"].links if shader else ()
        if links and links[0].from_node.type == "TEX_IMAGE":
            material.node_tree.nodes.active = links[0].from_node
            textured = True
    has_colors = any(obj.type == "MESH" and obj.data.color_attributes for obj in scene.objects)
    scene.display.shading.color_type = "TEXTURE" if textured else "VERTEX" if has_colors else "MATERIAL"
    scene.display.shading.light = "STUDIO"
    scene.display.shading.show_shadows = True
    scene.display.shading.show_cavity = not multiview
    scene.display.shading.background_type = "WORLD"
    scene.world.color = (0.09, 0.11, 0.14)
    scene.render.film_transparent = multiview
    if multiview:
        scene.render.image_settings.color_mode = "RGBA"
    camera_data = bpy.data.cameras.new("Preview")
    camera_data.type = "ORTHO"
    camera = bpy.data.objects.new("Preview", camera_data)
    scene.collection.objects.link(camera)
    scene.camera = camera
    center = Vector((0, 0, height / 2))
    radius = Vector((width, depth, height)).length / 2
    camera_data.ortho_scale = radius * 2.9
    camera_data.clip_start = max(0.0001, radius / 50)
    camera_data.clip_end = radius * 15
    poses = {"iso": (1, -1.4, 0.85), "front": (0, -1, 0), "side": (1, 0, 0), "top": (0, -0.00001, 1)}
    if multiview:
        poses.update({"left": (-1, 0, 0), "rear": (0, 1, 0), "iso": (1, -1.4, 0.45),
                      "frontLeft": (-1, -1.4, 0.45), "rearLeft": (-1, 1.4, 0.45),
                      "rearRight": (1, 1.4, 0.45), "bottom": (0, -0.00001, -1)})
    for label, direction in poses.items():
        camera.location = center + Vector(direction).normalized() * radius * 4
        camera.rotation_euler = (center - camera.location).to_track_quat("-Z", "Y").to_euler()
        scene.render.filepath = str(source.parent / (label + ".png"))
        bpy.ops.render.render(write_still=True)
    if neutral_views:
        scene.display.shading.color_type = "SINGLE"
        scene.display.shading.single_color = (0.6, 0.6, 0.6)
        scene.display.shading.show_cavity = True
        for label in sorted(neutral_views & poses.keys()):
            camera.location = center + Vector(poses[label]).normalized() * radius * 4
            camera.rotation_euler = (center - camera.location).to_track_quat("-Z", "Y").to_euler()
            scene.render.filepath = str(source.parent / ("neutral-" + label + ".png"))
            bpy.ops.render.render(write_still=True)


if __name__ == "__main__":
    main()
