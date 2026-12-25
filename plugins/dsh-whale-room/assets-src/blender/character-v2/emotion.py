"""P0-05：在已保存的 P0-04 工程上建立情绪控制与局部柔光法线。"""
import json
import sys
from pathlib import Path

import bpy
import numpy as np
from mathutils import Matrix, Vector

sys.path.insert(0, str(Path(__file__).resolve().parent))
import preview
from build import vertices
from eyes import key
from face import ramp
from moods import CONTROLS, PRESETS, apply_mood


def lip_delta(points):
    """沿脸部曲面抬起嘴角，负值时中部相对抬高，形成委屈口形。"""
    x, y, z = points.T
    u = abs(x - .0017)
    mask = ramp((-y - .205) / .019) * ramp((.052 - u) / .027)
    mask *= ramp((z - .519) / .013) * ramp((.574 - z) / .009)
    dz = (.0125 * np.minimum((u / .026) ** 1.8, 1.) - .008) * mask
    return np.column_stack((0 * x, -.43 * dz, dz))


def brow_delta(points):
    """眉头与眉尾反向移动，额头和发际线沿用同一衰减范围。"""
    x, y, z = points.T
    mask = ramp((z - .652) / .024) * ramp((.748 - z) / .035)
    mask *= ramp((-y - .19) / .036) * ramp((.151 - abs(x)) / .03)
    dz = .012 * (1 - 2 * ramp((abs(x) - .045) / .069)) * mask
    return np.column_stack((0 * x, -.1 * dz, dz))


def anchor(scene, rig):
    """让参考球心随 Head 移动，但保持世界轴向，使柔光法线随转头更新。"""
    center = bpy.data.objects.new("FaceCenter", None)
    origin = bpy.data.objects.new("FaceNormalSpace", None)
    for obj in (center, origin):
        scene.collection.objects.link(obj)
        obj.empty_display_size = .008
        obj.hide_select = True
    center.parent = rig
    center.parent_type = "BONE"
    center.parent_bone = "Head"
    bpy.context.view_layer.update()
    center.matrix_world = Matrix.Translation((-.002, -.008, .637))
    origin.constraints.new("COPY_LOCATION").target = center
    return origin


def soften(obj, origin):
    """只平滑眼皮和唇周的明暗过渡，保留虹膜和睫线材质。"""
    tree = obj.active_material.node_tree
    output = next(n for n in tree.nodes if n.type == "OUTPUT_MATERIAL" and n.is_active_output)
    mix = output.inputs["Surface"].links[0].from_node
    if mix.type != "MIX_SHADER" or not all(s.is_linked for s in mix.inputs):
        raise ValueError(f"{obj.name} 缺少 P0-04 的眼睑混合节点")
    lid = mix.inputs[2].links[0].from_node
    if lid.type != "BSDF_PRINCIPLED" or not lid.inputs["Base Color"].is_linked:
        raise ValueError(f"{obj.name} 眼睑材质不符合预期")
    # 降低原始凸起的睫毛投影对闭眼皮肤的影响，保留睫线色值。
    palette = lid.inputs["Base Color"].links[0].from_node
    palette.inputs[1].default_value = (.49, .335, .318, 1)
    palette.inputs[2].default_value = (.031, .012, .02, 1)
    lid.inputs["Emission Strength"].default_value = .93
    coords = tree.nodes.new("ShaderNodeTexCoord")
    coords.object = origin
    coords.location = (-900, 960)
    normal = tree.nodes.new("ShaderNodeVectorMath")
    normal.operation = "NORMALIZE"
    normal.location = (-640, 960)
    tree.links.new(coords.outputs["Object"], normal.inputs[0])
    tree.links.new(normal.outputs[0], lid.inputs["Normal"])
    if obj.name != "head":
        return
    skin = mix.inputs[1].links[0].from_node
    x, y, z = vertices(obj).T
    lid_mask = obj.data.attributes["LidMask"]
    coverage = np.empty(len(z), dtype=np.float32)
    lid_mask.data.foreach_get("value", coverage)
    coverage *= ramp((z - .563) / .017)
    lid_mask.data.foreach_set("value", coverage)
    weight = ramp((-y - .19) / .03) * ramp((.071 - abs(x)) / .029)
    weight *= ramp((z - .518) / .012) * ramp((.577 - z) / .013)
    attr = obj.data.attributes.new("LipSoftness", "FLOAT", "POINT")
    attr.data.foreach_set("value", np.asarray(weight * .94, dtype=np.float32))
    field = tree.nodes.new("ShaderNodeAttribute")
    field.attribute_name = attr.name
    field.location = (-900, 670)
    blend = tree.nodes.new("ShaderNodeMixRGB")
    blend.location = (-400, 690)
    tree.links.new(field.outputs["Fac"], blend.inputs[0])
    tree.links.new(skin.inputs["Normal"].links[0].from_socket, blend.inputs[1])
    tree.links.new(normal.outputs[0], blend.inputs[2])
    tree.links.new(blend.outputs[0], skin.inputs["Normal"])
    return skin


def blush(head, skin, rig):
    """扩展 P0-03 的腮红区域，由独立控制器调节强度。"""
    tree = head.active_material.node_tree
    tint = skin.inputs["Base Color"].links[0].from_node
    factor = tree.nodes.new("ShaderNodeMath")
    factor.operation = "MULTIPLY"
    factor.use_clamp = True
    factor.location = tint.location + Vector((-210, 290))
    tree.links.new(tint.inputs[0].links[0].from_socket, factor.inputs[0])
    driver = factor.inputs[1].driver_add("default_value").driver
    var = driver.variables.new()
    var.name = "warmth"
    var.targets[0].id = rig
    var.targets[0].data_path = '["Blush"]'
    driver.expression = "1+2.35*warmth"
    tree.links.new(factor.outputs[0], tint.inputs[0])


def setup(scene):
    """检查输入处于静姿，在同一拓扑上增加两个表情通道。"""
    rig = scene.objects["WhaleRig"]
    if "Blink" not in rig or "BrowTilt" in rig or (rig.animation_data and rig.animation_data.action):
        raise ValueError("请使用未摆姿的 P0-04 工程")
    if scene.objects["eye_L"].active_material != scene.objects["eye_R"].active_material:
        raise ValueError("P0-04 双眼必须共用虹膜材质")
    for name, label in CONTROLS[5:]:
        rig[name] = 0.
        rig.id_properties_ui(name).update(min=0. if name == "Blush" else -1., max=1., description=label)
    apply_mood(rig, "neutral")
    rig["SoftSmile"] = 0.
    rig.update_tag()
    bpy.context.view_layer.update()
    for name in ("head", "mouth", "brow_L", "brow_R", "hair_main"):
        obj = scene.objects[name]
        p = vertices(obj)
        if name in ("head", "mouth"):
            key(obj, rig, "LipCurve", lip_delta(p), "LipCurve")
        if name != "mouth":
            key(obj, rig, "BrowTilt", brow_delta(p), "BrowTilt")
    origin = anchor(scene, rig)
    head = scene.objects["head"]
    skin = soften(head, origin)
    soften(scene.objects["eye_L"], origin)
    blush(head, skin, rig)
    apply_mood(rig, "neutral")
    bpy.context.view_layer.update()


def verify(scene, folder, assets):
    """回读检查预设是否真的驱动嘴和眉毛，渲染统一机位样片。"""
    rig = scene.objects["WhaleRig"]
    preview.scene, preview.folder = scene, folder
    preview.studio()
    samples = {}
    for name in PRESETS:
        apply_mood(rig, name)
        bpy.context.view_layer.update()
        if any(abs(rig[k] - v) > 1e-5 for (k, _), v in zip(CONTROLS, PRESETS[name][1], strict=True)):
            raise ValueError(f"{name} 未完整切换")
        samples[name] = {}
        for part, prop in (("mouth", "LipCurve"), ("brow_L", "BrowTilt"), ("brow_R", "BrowTilt")):
            obj = scene.objects[part]
            value = obj.data.shape_keys.key_blocks[prop].value
            if abs(value - rig[prop]) > 1e-5 or not np.isfinite(vertices(obj)).all():
                raise ValueError(f"{name}: {part} 驱动异常")
            samples[name][part] = value
        preview.shot(name, (0, -.19, .63), (0, -3, 0), .46)
        if name in ("happy", "sad"):
            preview.shot(name + "_side", (0, -.19, .63), (2, -2, 0), .46)
    if resources() != assets:
        raise ValueError("原始动作或贴图丢失")
    (folder / "qa.json").write_text(json.dumps(samples, indent=2), encoding="utf8")


def resources():
    """记录原工程的动作名和嵌入图像尺寸，用于回读比对。"""
    return (set(bpy.data.actions.keys()), {i.name: tuple(i.size) for i in bpy.data.images if i.packed_file})


def build(folder):
    """保存独立工程；测试与打光只在回读后的内存副本执行。"""
    folder.mkdir(parents=True, exist_ok=False)
    assets = resources()
    target = folder / "Whale_V2.blend"
    setup(bpy.context.scene)
    bpy.ops.wm.save_as_mainfile(filepath=str(target), compress=True)
    bpy.ops.wm.open_mainfile(filepath=str(target))
    verify(bpy.context.scene, folder, assets)


if __name__ == "__main__":
    build(Path(sys.argv[sys.argv.index("--") + 1]).resolve())
