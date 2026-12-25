"""P0-03：基于 P0-02 原始网格的可逆表情和局部材质。"""
import json
import sys
from pathlib import Path

import bpy
import numpy as np
from mathutils import Vector

sys.path.insert(0, str(Path(__file__).resolve().parent))
import preview
from build import vertices


def ramp(x):
    """在面部影响范围边缘作一阶连续过渡。"""
    t = np.clip(x, 0., 1.)
    return t * t * (3 - 2 * t)


def face_delta(points):
    """在相同世界坐标下收拢唇缘、抬起嘴角并微提面颊。"""
    x, y, z = points.T
    u, v = x - .0017, z - .548
    front = ramp((-y - .207) / .017)
    width = ramp((.054 - abs(u)) / .026)
    vertical = ramp((z - .521) / .011) * ramp((.574 - z) / .009)
    influence = front * width * vertical
    smile = .0068 * np.minimum((u / .027) ** 2, 1.15)
    dz = (-.935 * v + smile - .001) * influence
    cheek = np.exp(-((abs(x) - .074) / .029) ** 2 - ((z - .563) / .019) ** 2) * front
    dx = -.115 * u * influence
    # 由 04 原模鼻下、唇缘和颏部截面拟合，避免沿单一直线压扁下巴。
    h = z + dz - .55
    surface = -.240 - .425 * h + 7 * h ** 2 + 1.65 * (u + dx) ** 2
    contour = ramp((.073 - abs(u)) / .036) * ramp((z - .518) / .012) * ramp((.575 - z) / .009)
    dy = (surface - y) * front * contour - .0012 * cheek
    return np.column_stack((dx, dy, dz + .0013 * cheek))


def expression(obj, rig):
    """在保留 Basis 的前提下将世界位移转到对象空间，两块网格由同一个属性驱动。"""
    if obj.data.shape_keys:
        raise ValueError(f"{obj.name} 已含形态键，需要干净 P0-02 工程")
    positions = vertices(obj)
    delta = face_delta(positions) @ np.array(obj.matrix_world.inverted().to_3x3()).T
    obj.shape_key_add(name="Basis", from_mix=False)
    key = obj.shape_key_add(name="SoftSmile", from_mix=False)
    for point, shift in zip(key.data, delta):
        point.co += Vector(shift)
    link_smile(key, "value", rig)


def link_smile(target, prop, rig):
    """统一驱动唇色和形态键，不使用需要开启自动执行的表达式。"""
    driver = target.driver_add(prop).driver
    driver.type = "AVERAGE"
    var = driver.variables.new()
    var.type = "SINGLE_PROP"
    var.targets[0].id = rig
    var.targets[0].data_path = '["SoftSmile"]'


def shader(obj):
    """取得基础色贴图和主着色器，避免依赖 Blender 界面语言。"""
    tree = obj.active_material.node_tree
    bsdf = next(n for n in tree.nodes if n.type == "BSDF_PRINCIPLED")
    return tree, bsdf, bsdf.inputs["Base Color"].links[0].from_socket


def tint(objects, name, masks, color, mode):
    """按顶点渐变调色，复用原始 UV 贴图，不添加额外覆盖网格。"""
    tree, bsdf, texture = shader(objects[0])
    for obj, values in zip(objects, masks):
        attr = obj.data.attributes.new(name, "FLOAT", "POINT")
        attr.data.foreach_set("value", np.asarray(values, dtype=np.float32))
    weight = tree.nodes.new("ShaderNodeAttribute")
    weight.attribute_name = name
    weight.location = bsdf.location + Vector((-550, 320))
    blend = tree.nodes.new("ShaderNodeMixRGB")
    blend.blend_type = mode
    blend.inputs[2].default_value = (*color, 1.)
    blend.location = bsdf.location + Vector((-260, 250))
    tree.links.new(weight.outputs["Fac"], blend.inputs[0])
    tree.links.new(texture, blend.inputs[1])
    tree.links.new(blend.outputs[0], bsdf.inputs["Base Color"])


def materials(scene):
    """柔化肤色过渡，区分眼部反射、发束深浅和原始发饰。"""
    objs = scene.objects
    for a, b in (("eye_L", "eye_R"), ("hair_main", "ahoge")):
        if objs[a].active_material != objs[b].active_material:
            raise ValueError(f"{a} 与 {b} 必须共享原模材质")
    head = objs["head"]
    x, y, z = vertices(head).T
    cheeks = np.exp(-((abs(x) - .081) / .033) ** 2 - ((z - .565) / .016) ** 2)
    tint([head], "CheekWarmth", [.28 * cheeks * ramp((-y - .12) / .063)],
         (1., .27, .25), "MIX")
    tree, skin, base = shader(head)
    # 原始法线贴图烘入了张嘴凹槽，收口时不能继续以全强度使用。
    normal = next(n for n in tree.nodes if n.type == "NORMAL_MAP")
    normal.inputs["Strength"].default_value *= .16
    for poly in head.data.polygons:
        poly.use_smooth = True
    tree.links.new(base, skin.inputs["Emission Color"])
    skin.inputs["Emission Strength"].default_value = .085
    tree, lips, color = shader(objs["mouth"])
    blend = tree.nodes.new("ShaderNodeMixRGB")
    blend.location = lips.location + Vector((-240, 200))
    blend.inputs[2].default_value = (.24, .052, .055, 1)
    tree.links.new(color, blend.inputs[1])
    tree.links.new(blend.outputs[0], lips.inputs["Base Color"])
    link_smile(blend.inputs[0], "default_value", objs["WhaleRig"])
    tree, eye, iris = shader(objs["eye_L"])
    tree.links.new(iris, eye.inputs["Emission Color"])
    eye.inputs["Emission Strength"].default_value = .14
    eye.inputs["Coat Weight"].default_value = .25
    eye.inputs["Coat Roughness"].default_value = .19
    hair = [objs["hair_main"], objs["ahoge"]]
    masks = []
    for obj in hair:
        x, y, z = vertices(obj).T
        depth = ramp((y + .27) / .38)
        masks.append((.16 + .58 * depth) * ramp((.91 - z) / .12))
    tint(hair, "HairDepth", masks, (.38, .53, .86), "MULTIPLY")
    _, strands, _ = shader(hair[0])
    strands.inputs["Coat Weight"].default_value = .14
    strands.inputs["Coat Roughness"].default_value = .36


def set_smile(rig, value):
    """触发依赖图更新，保证读回的是驱动后的当前姿态。"""
    rig["SoftSmile"] = float(value)
    rig.update_tag()
    bpy.context.view_layer.update()


def create(folder):
    """保存新工程，回读验证形变端点、过渡和原有动作资源。"""
    folder.mkdir(parents=True, exist_ok=False)
    target = folder / "Whale_V2.blend"
    scene = bpy.context.scene
    rig = scene.objects["WhaleRig"]
    if rig.animation_data and rig.animation_data.action:
        raise ValueError("请使用静止的 P0-02 工程")
    scene.frame_set(0)
    rig["SoftSmile"] = 0.
    rig.id_properties_ui("SoftSmile").update(min=0., max=1., description="0 原始张嘴，1 微笑")
    originals = {name: vertices(scene.objects[name]) for name in ("head", "mouth")}
    for name in originals:
        expression(scene.objects[name], rig)
    materials(scene)
    set_smile(rig, 1)
    bpy.ops.wm.save_as_mainfile(filepath=str(target), compress=True)
    bpy.ops.wm.open_mainfile(filepath=str(target))
    scene = bpy.context.scene
    rig = scene.objects["WhaleRig"]
    samples = {}
    for value in (0., .5, 1.):
        set_smile(rig, value)
        errors = {}
        for name, orig in originals.items():
            actual = vertices(scene.objects[name])
            errors[name] = float(np.linalg.norm(actual - orig - value * face_delta(orig), axis=1).max())
            if not errors[name] < 1e-5:
                raise ValueError(f"{name} 形变与预期不符 {errors}")
        mouth = vertices(scene.objects["mouth"])
        samples[value] = dict(errors=errors, height=float(np.ptp(mouth[:, 2])))
    if not samples[0.]["height"] > samples[.5]["height"] > samples[1.]["height"]:
        raise ValueError("嘴部未逐步收拢")
    if len(bpy.data.actions) != 108 or sum(bool(i.packed_file) for i in bpy.data.images) != 3:
        raise ValueError("原始动作或贴图缺失")
    (folder / "qa.json").write_text(json.dumps(samples, indent=2), encoding="utf8")
    print("RESULT", samples, flush=True)
    preview.scene, preview.folder = scene, folder
    preview.studio()
    for name, offset in (("front", (0, -3, 0)), ("angle", (2, -2, 0)), ("left", (-2, -2, 0))):
        preview.shot(name, (0, -.19, .63), offset, .46)
    preview.shot("body", (0, -.1, .5), (1, -3, 0), 1.09)
    set_smile(rig, .5)
    preview.shot("half", (0, -.19, .63), (0, -3, 0), .46)


if __name__ == "__main__":
    create(Path(sys.argv[sys.argv.index("--") + 1]).resolve())
