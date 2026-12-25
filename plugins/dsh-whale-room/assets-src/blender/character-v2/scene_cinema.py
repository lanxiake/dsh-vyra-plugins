"""S1-01：基于 P1-08 角色工程搭建电影级晴海小岛场景、三点布光与双机位。"""
import json
import math
import sys
from pathlib import Path

import bpy
import numpy as np
from mathutils import Euler, Vector

sys.path.insert(0, str(Path(__file__).resolve().parent))
from build import vertices


def ensure_collection(scene, name):
    """创建或获取独立场景集合，与角色 V2 集合隔离。"""
    col = bpy.data.collections.get(name)
    if col is None:
        col = bpy.data.collections.new(name)
        scene.collection.children.link(col)
    return col


def link_only(obj, col):
    """将新建场景物件仅归入指定集合，保持大纲整洁。"""
    for c in list(obj.users_collection):
        c.objects.unlink(obj)
    col.objects.link(obj)


def make_sand_material():
    """米白暖沙材质，保留晴海沙滩的明暗层次与细微颗粒。"""
    mat = bpy.data.materials.new("S1_Sand")
    mat.use_nodes = True
    nt = mat.node_tree
    bsdf = next(n for n in nt.nodes if n.type == "BSDF_PRINCIPLED")
    bsdf.inputs["Base Color"].default_value = (0.78, 0.67, 0.50, 1.0)
    bsdf.inputs["Roughness"].default_value = 0.90
    if "Specular IOR Level" in bsdf.inputs:
        bsdf.inputs["Specular IOR Level"].default_value = 0.16

    tex_coord = nt.nodes.new("ShaderNodeTexCoord")
    noise = nt.nodes.new("ShaderNodeTexNoise")
    noise.inputs["Scale"].default_value = 95.0
    noise.inputs["Detail"].default_value = 6.0
    bump = nt.nodes.new("ShaderNodeBump")
    bump.inputs["Strength"].default_value = 0.06
    bump.inputs["Distance"].default_value = 0.008

    nt.links.new(tex_coord.outputs["Object"], noise.inputs["Vector"])
    nt.links.new(noise.outputs["Fac"], bump.inputs["Height"])
    nt.links.new(bump.outputs["Normal"], bsdf.inputs["Normal"])
    return mat


def make_ocean_material():
    """薄荷青到天青的玻璃海材质，带柔和波纹与天空反射。"""
    mat = bpy.data.materials.new("S1_Ocean")
    mat.use_nodes = True
    nt = mat.node_tree
    bsdf = next(n for n in nt.nodes if n.type == "BSDF_PRINCIPLED")
    bsdf.inputs["Base Color"].default_value = (0.04, 0.42, 0.56, 1.0)
    bsdf.inputs["Roughness"].default_value = 0.14
    bsdf.inputs["IOR"].default_value = 1.333
    if "Coat Weight" in bsdf.inputs:
        bsdf.inputs["Coat Weight"].default_value = 0.25

    tex_coord = nt.nodes.new("ShaderNodeTexCoord")
    noise = nt.nodes.new("ShaderNodeTexNoise")
    noise.inputs["Scale"].default_value = 28.0
    noise.inputs["Detail"].default_value = 4.0
    noise.inputs["Roughness"].default_value = 0.45
    bump = nt.nodes.new("ShaderNodeBump")
    bump.inputs["Strength"].default_value = 0.08
    bump.inputs["Distance"].default_value = 0.02

    nt.links.new(tex_coord.outputs["Object"], noise.inputs["Vector"])
    nt.links.new(noise.outputs["Fac"], bump.inputs["Height"])
    nt.links.new(bump.outputs["Normal"], bsdf.inputs["Normal"])
    return mat


def make_simple_material(name, color, roughness=0.6):
    """创建简洁的漫反射/浅木/布料材质。"""
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    bsdf = next(n for n in mat.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
    bsdf.inputs["Base Color"].default_value = (*color, 1.0)
    bsdf.inputs["Roughness"].default_value = roughness
    return mat


def build_environment(scene, col):
    """搭建沙滩接触地面、薄荷青玻璃海与浅木海边露台层次。"""
    # 1. 沙滩主地面（角色脚下保持 z=0 平整接触）
    bpy.ops.mesh.primitive_cylinder_add(vertices=64, radius=7.5, depth=0.30, location=(0.0, 0.5, -0.15))
    beach = bpy.context.active_object
    beach.name = "S1_Beach"
    beach.data.materials.append(make_sand_material())
    link_only(beach, col)

    # 2. 玻璃浅海与远海海面
    bpy.ops.mesh.primitive_plane_add(size=180.0, location=(0.0, 35.0, -0.12))
    ocean = bpy.context.active_object
    ocean.name = "S1_Ocean"
    ocean.data.materials.append(make_ocean_material())
    link_only(ocean, col)

    # 3. 浅木海边露台（位于角色左后方，形成中景层次而不遮挡角色）
    wood_mat = make_simple_material("S1_LightWood", (0.76, 0.62, 0.45), roughness=0.62)
    bpy.ops.mesh.primitive_cube_add(size=1.0, location=(-1.45, 1.85, 0.03))
    deck = bpy.context.active_object
    deck.name = "S1_WoodDeck"
    deck.scale = (1.6, 1.2, 0.06)
    deck.rotation_euler = (0.0, 0.0, math.radians(14))
    deck.data.materials.append(wood_mat)
    link_only(deck, col)

    # 4. 奶油色带珊瑚橙点缀的遮阳伞（中景视觉锚点）
    umbrella_mat = make_simple_material("S1_CreamFabric", (0.96, 0.93, 0.86), roughness=0.75)
    coral_mat = make_simple_material("S1_CoralAccent", (0.94, 0.45, 0.34), roughness=0.55)
    bpy.ops.mesh.primitive_cylinder_add(vertices=16, radius=0.025, depth=1.65, location=(-1.65, 2.05, 0.85))
    pole = bpy.context.active_object
    pole.name = "S1_UmbrellaPole"
    pole.rotation_euler = (math.radians(-6), math.radians(5), 0.0)
    pole.data.materials.append(wood_mat)
    link_only(pole, col)

    bpy.ops.mesh.primitive_cone_add(vertices=16, radius1=0.92, radius2=0.05, depth=0.34, location=(-1.60, 2.10, 1.62))
    canopy = bpy.context.active_object
    canopy.name = "S1_UmbrellaCanopy"
    canopy.rotation_euler = (math.radians(-6), math.radians(5), 0.0)
    canopy.data.materials.append(umbrella_mat)
    link_only(canopy, col)

    bpy.ops.mesh.primitive_torus_add(major_radius=0.90, minor_radius=0.022, location=(-1.58, 2.12, 1.46))
    rim = bpy.context.active_object
    rim.name = "S1_UmbrellaTrim"
    rim.rotation_euler = (math.radians(-6), math.radians(5), 0.0)
    rim.data.materials.append(coral_mat)
    link_only(rim, col)

    # 5. 前景礁石与海星点缀（右前方低矮层次）
    rock_mat = make_simple_material("S1_ShoreRock", (0.68, 0.65, 0.60), roughness=0.85)
    for idx, (loc, sc) in enumerate([
        ((1.35, 1.25, 0.05), (0.38, 0.28, 0.16)),
        ((1.72, 1.05, 0.02), (0.24, 0.20, 0.11)),
        ((-1.95, 0.85, 0.03), (0.30, 0.22, 0.12)),
    ]):
        bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=2, radius=1.0, location=loc)
        rock = bpy.context.active_object
        rock.name = f"S1_Rock_{idx + 1}"
        rock.scale = sc
        rock.data.materials.append(rock_mat)
        link_only(rock, col)


def setup_lighting_and_world(scene, col):
    """配置上午 10 点晴海天空与电影级三点布光（AgX）。"""
    scene.render.engine = "CYCLES"
    scene.cycles.samples = 24
    scene.cycles.use_denoising = True
    scene.cycles.max_bounces = 4
    scene.view_settings.view_transform = "AgX"
    scene.view_settings.exposure = -0.35

    world = bpy.data.worlds.new("S1_SunnySeaWorld")
    world.use_nodes = True
    nt = world.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputWorld")
    bg = nt.nodes.new("ShaderNodeBackground")
    bg.inputs["Strength"].default_value = 1.05
    tex_coord = nt.nodes.new("ShaderNodeTexCoord")
    sep = nt.nodes.new("ShaderNodeSeparateXYZ")
    ramp = nt.nodes.new("ShaderNodeValToRGB")
    ramp.color_ramp.elements[0].position = 0.0
    ramp.color_ramp.elements[0].color = (0.76, 0.89, 0.96, 1.0)
    mid = ramp.color_ramp.elements.new(0.18)
    mid.color = (0.38, 0.71, 0.94, 1.0)
    ramp.color_ramp.elements[-1].position = 0.55
    ramp.color_ramp.elements[-1].color = (0.14, 0.44, 0.82, 1.0)
    nt.links.new(tex_coord.outputs["Generated"], sep.inputs["Vector"])
    nt.links.new(sep.outputs["Z"], ramp.inputs["Fac"])
    nt.links.new(ramp.outputs["Color"], bg.inputs["Color"])
    nt.links.new(bg.outputs["Background"], out.inputs["Surface"])
    scene.world = world

    # 主光：暖阳斜前 45°，带柔和接触影
    bpy.ops.object.light_add(type="SUN", location=(2.0, -2.5, 4.0))
    sun = bpy.context.active_object
    sun.name = "S1_KeySun"
    sun.data.energy = 2.6
    sun.data.color = (1.0, 0.95, 0.86)
    sun.data.angle = math.radians(3.0)
    sun.rotation_euler = Euler((math.radians(50), math.radians(8), math.radians(-38)), "XYZ")
    link_only(sun, col)

    # 补光：冷青海面反射柔光
    bpy.ops.object.light_add(type="AREA", location=(-1.6, -1.8, 1.3))
    fill = bpy.context.active_object
    fill.name = "S1_SeaFill"
    fill.data.energy = 28.0
    fill.data.color = (0.78, 0.92, 1.0)
    fill.data.size = 2.2
    fill.rotation_euler = (Vector((0.0, 0.0, 0.55)) - fill.location).to_track_quat("-Z", "Y").to_euler()
    link_only(fill, col)

    # 轮廓光：背侧暖白光，勾勒蓝发、鲸尾与花边
    bpy.ops.object.light_add(type="AREA", location=(1.1, 1.9, 1.65))
    rim = bpy.context.active_object
    rim.name = "S1_RimLight"
    rim.data.energy = 45.0
    rim.data.color = (1.0, 0.97, 0.92)
    rim.data.size = 1.1
    rim.rotation_euler = (Vector((0.0, 0.0, 0.62)) - rim.location).to_track_quat("-Z", "Y").to_euler()
    link_only(rim, col)


def add_camera(scene, col, name, location, target, lens, fstop=2.8):
    """创建带浅景深的电影机位并精确对准目标点。"""
    bpy.ops.object.camera_add(location=location)
    cam = bpy.context.active_object
    cam.name = name
    cam.data.lens = lens
    cam.data.sensor_width = 36.0
    direction = Vector(target) - Vector(location)
    cam.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()
    cam.data.dof.use_dof = True
    cam.data.dof.focus_distance = direction.length
    cam.data.dof.aperture_fstop = fstop
    link_only(cam, col)
    return cam


def build_scene(folder):
    """基于 P1-08 工程构建 S1-01 电影场景，保存回读并渲染双机位成片。"""
    folder.mkdir(parents=True, exist_ok=False)
    scene = bpy.context.scene
    rig = scene.objects["WhaleRig"]

    if len(rig.data.bones) != 56 or len(bpy.data.actions) != 116:
        raise ValueError("需要 P1-08 验收通过的角色工程")

    col = ensure_collection(scene, "S1_Cinematic_Island")
    build_environment(scene, col)
    setup_lighting_and_world(scene, col)

    cam_hero = add_camera(scene, col, "Cam_Hero", (0.58, -2.45, 0.80), (0.0, -0.08, 0.59), lens=62.0, fstop=2.8)
    cam_wide = add_camera(scene, col, "Cam_Wide", (1.65, -3.65, 1.28), (-0.15, 0.35, 0.52), lens=38.0, fstop=5.6)
    scene.camera = cam_hero

    rig.animation_data.action = bpy.data.actions["V2_Observe"]
    scene.frame_start, scene.frame_end = 0, 191
    scene.frame_set(48)

    target_blend = str(folder / "Whale_V2_Scene.blend")
    bpy.ops.wm.save_as_mainfile(filepath=target_blend, compress=True)
    bpy.ops.wm.open_mainfile(filepath=target_blend)

    scene = bpy.context.scene
    rig = scene.objects["WhaleRig"]
    legs_z = float(vertices(scene.objects["legs"])[:, 2].min())
    report = {
        "bones": len(rig.data.bones),
        "actions": len(bpy.data.actions),
        "packed_images": sum(bool(i.packed_file) for i in bpy.data.images),
        "floor_contact_min_z": legs_z,
        "cameras": ["Cam_Hero", "Cam_Wide"],
    }
    if abs(legs_z) > 0.002:
        raise ValueError(f"角色脚底接触异常: {legs_z}")

    (folder / "qa.json").write_text(json.dumps(report, indent=2, ensure_ascii=False), encoding="utf8")
    print("RESULT", json.dumps(report), flush=True)

    # 渲染 3 张电影感验收图（16:9 宽银幕构图）
    scene.render.resolution_x = 960
    scene.render.resolution_y = 540
    scene.render.resolution_percentage = 100

    scene.camera = scene.objects["Cam_Hero"]
    rig.animation_data.action = bpy.data.actions["V2_Observe"]
    scene.frame_set(48)
    scene.render.filepath = str(folder / "hero_observe.png")
    bpy.ops.render.render(write_still=True)

    rig.animation_data.action = bpy.data.actions["V2_Greet"]
    scene.frame_set(45)
    scene.render.filepath = str(folder / "hero_greet.png")
    bpy.ops.render.render(write_still=True)

    scene.camera = scene.objects["Cam_Wide"]
    rig.animation_data.action = bpy.data.actions["V2_Observe"]
    scene.frame_set(48)
    scene.render.filepath = str(folder / "wide_island.png")
    bpy.ops.render.render(write_still=True)


if __name__ == "__main__":
    build_scene(Path(sys.argv[sys.argv.index("--") + 1]).resolve())
