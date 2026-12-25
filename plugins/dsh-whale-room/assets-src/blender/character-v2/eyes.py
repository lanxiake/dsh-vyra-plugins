"""P0-04：在 P0-03 同一拓扑上制作联动眼睑、眉毛和视线。"""
import json
import sys
from pathlib import Path

import bpy
import numpy as np
from mathutils import Vector

sys.path.insert(0, str(Path(__file__).resolve().parent))
import preview
from build import vertices
from face import ramp, set_smile


def eyelids(points):
    """仅抬平凹陷的眼窝，禁止压缩虹膜或拉开刘海边界。"""
    x, y, z = points.T
    u = abs(x + .002) - .073
    mask = ramp((.055 - abs(u)) / .017) * ramp((-y - .174) / .025)
    mask *= ramp((z - .569) / .013) * ramp((.679 - z) / .024)
    mask *= ramp((.111 - abs(x)) / .015)
    mask *= 1 - ramp((abs(x) - .066) / .021) * ramp((z - .634) / .015)
    surface = -.246 + 1.48 * x ** 2 - .225 * (z - .59)
    return np.column_stack((x * 0, (surface - y) * mask, z * 0))


def gaze(points, vertical):
    """在虹膜和相邻眼白上共享局部位移，眼角与鼻梁保持固定。"""
    x, y, z = points.T
    u = abs(x + .002) - .073
    weight = ramp((.051 - abs(u)) / .025) * ramp((-y - .185) / .025)
    weight *= ramp((z - .577) / .015) * ramp((.649 - z) / .015)
    dx = np.zeros_like(x) if vertical else .008 * weight
    dz = .004 * weight if vertical else np.zeros_like(x)
    return np.column_stack((dx, 3 * x * dx - .1 * dz, dz))


def brow(points, blink):
    """眉毛随眨眼稍微下沉，同时保留手动挑眉控制。"""
    x, y, z = points.T
    dz = (-.004 if blink else .009) * (1 - .45 * ramp((abs(x) - .04) / .08))
    dz *= ramp((z - .651) / .021) * ramp((.74 - z) / .031)
    dz *= ramp((-y - .19) / .037) * ramp((.157 - abs(x)) / .031)
    return np.column_stack((np.zeros_like(x), -.10 * dz, dz))


def key(obj, rig, name, delta, formula):
    """将世界位移转为局部形态键，使用 Blender 安全的简单数值表达式。"""
    if obj.data.shape_keys is None:
        obj.shape_key_add(name="Basis", from_mix=False)
    shape = obj.shape_key_add(name=name, from_mix=False)
    shape.slider_min = -1 if name != "Blink" else 0
    offsets = delta @ np.array(obj.matrix_world.inverted().to_3x3()).T
    for point, shift in zip(shape.data, offsets, strict=True):
        point.co += Vector(shift)
    driver = shape.driver_add("value").driver
    driver.type = "SCRIPTED"
    for prop in ("Blink", "LookX", "LookY", "BrowLift", "BrowTilt", "LipCurve"):
        if prop not in formula:
            continue
        var = driver.variables.new()
        var.name = prop
        var.type = "SINGLE_PROP"
        var.targets[0].id = rig
        var.targets[0].data_path = f'["{prop}"]'
    driver.expression = formula


def pose(rig, blink=0., horizontal=0., vertical=0., lift=0.):
    """设置测试姿势并刷新驱动。"""
    for name, value in zip(("Blink", "LookX", "LookY", "BrowLift"), (blink, horizontal, vertical, lift)):
        rig[name] = float(value)
    rig.update_tag()
    bpy.context.view_layer.update()


def lid_fields(obj, points):
    """在原表面记录眼裂弧线和覆盖范围，跨虹膜、眼白保持一致。"""
    x, y, z = points.T
    u = (abs(x + .002) - .073) / .052
    line = .591 + .011 * (1 - u * u)
    top = .654 - .024 * u * u
    bottom = .574 + .009 * u * u
    region = ramp((1.29 - abs(u)) / .24) * ramp((-y - .158) / .036)
    region *= ramp((z - .562) / .015) * ramp((.679 - z) / .016)
    for name, data in {"LidZ": z - line, "LidTop": top - line, "LidBottom": line - bottom,
                       "LidMask": region, "Lash": .0038 * ramp((.95 - abs(u)) / .38)}.items():
        attr = obj.data.attributes.new(name, "FLOAT", "POINT")
        attr.data.foreach_set("value", np.asarray(data, dtype=np.float32))


def lid_shader(mat, rig):
    """按原网格坐标移动上下睑边界；同一着色器内混合，不引入透明层或新几何。"""
    tree = mat.node_tree
    output = next(n for n in tree.nodes if n.type == "OUTPUT_MATERIAL")
    original = output.inputs["Surface"].links[0].from_socket
    frame = tree.nodes.new("NodeFrame")
    frame.label = "P0-04 · Eyelid"
    frame.location = (-1000, -1300)
    slots = {}

    def node(kind, col):
        """按信号流放置节点。"""
        n = tree.nodes.new("ShaderNode" + kind)
        n.parent = frame
        n.location = (col * 205, -slots.get(col, 0) * 280)
        slots[col] = slots.get(col, 0) + 1
        return n

    def math_node(op, a, b, col, clamp=False):
        """连接数值或插槽。"""
        n = node("Math", col)
        n.operation, n.use_clamp = op, clamp
        for i, arg in enumerate((a, b)):
            if isinstance(arg, (int, float)):
                n.inputs[i].default_value = arg
            else:
                tree.links.new(arg, n.inputs[i])
        return n.outputs[0]

    def attribute(name):
        """读取眼睑参考场。"""
        n = node("Attribute", 0)
        n.attribute_name = name
        return n.outputs["Fac"]

    amount = node("Value", 0).outputs[0]
    driver = amount.driver_add("default_value").driver
    driver.type = "AVERAGE"
    var = driver.variables.new()
    var.targets[0].id = rig
    var.targets[0].data_path = '["Blink"]'
    z = attribute("LidZ")
    remaining = math_node("SUBTRACT", 1, amount, 1)
    upper = math_node("MULTIPLY", attribute("LidTop"), remaining, 2)
    lower = math_node("MULTIPLY", attribute("LidBottom"), remaining, 2)
    distance = math_node("SUBTRACT", z, upper, 3)
    below = math_node("SUBTRACT", math_node("MULTIPLY", z, -1, 1), lower, 3)
    cover = math_node("MAXIMUM", distance, below, 4)
    edge = math_node("ADD", math_node("MULTIPLY", cover, 750, 5), 1, 6, True)
    weight = math_node("MULTIPLY", attribute("LidMask"), math_node("MULTIPLY", amount, 10, 1, True), 2)
    factor = math_node("MULTIPLY", edge, weight, 7)
    thickness = attribute("Lash")
    lash = math_node("SUBTRACT", thickness, math_node("ABSOLUTE", distance, 0, 4), 5)
    ink = math_node("MULTIPLY", math_node("ADD", lash, .0003, 6), 850, 6, True)
    color = node("MixRGB", 7)
    color.inputs[1].default_value = (.72, .486, .46, 1)
    color.inputs[2].default_value = (.048, .018, .028, 1)
    tree.links.new(ink, color.inputs[0])
    skin = node("BsdfPrincipled", 8)
    tree.links.new(color.outputs[0], skin.inputs["Base Color"])
    tree.links.new(color.outputs[0], skin.inputs["Emission Color"])
    skin.inputs["Emission Strength"].default_value = .49
    skin.inputs["Roughness"].default_value = .75
    mix = node("MixShader", 9)
    for i, socket in enumerate((factor, original, skin.outputs[0])):
        tree.links.new(socket, mix.inputs[i])
    tree.links.new(mix.outputs[0], output.inputs["Surface"])


def setup(scene):
    """从原始 Basis 建立共享形变，避免把微笑重复加到眼部。"""
    rig = scene.objects["WhaleRig"]
    for name, description in (("Blink", "闭眼"), ("LookX", "水平方向"), ("LookY", "垂直方向"), ("BrowLift", "眉毛升降")):
        if name in rig:
            raise ValueError("需要未添加眼部控制的 P0-03")
        rig[name] = 0.
        rig.id_properties_ui(name).update(min=0. if name == "Blink" else -1., max=1., description=description)
    set_smile(rig, 0)
    if scene.objects["eye_L"].active_material != scene.objects["eye_R"].active_material:
        raise ValueError("P0-03 的双眼必须共享材质")
    for name in ("head", "eye_L", "eye_R", "brow_L", "brow_R", "hair_main"):
        obj = scene.objects[name]
        if any(m.type != "ARMATURE" for m in obj.modifiers):
            raise ValueError(f"{name} 有额外修改器，不能保证顶点对应")
        points = vertices(obj)
        if not name.startswith("eye_"):
            key(obj, rig, "BrowLift", brow(points, False), "BrowLift")
        delta = brow(points, True)
        if name == "head" or name.startswith("eye_"):
            lid_fields(obj, points)
            delta += eyelids(points)
            for control in ("LookX", "LookY"):
                key(obj, rig, control, gaze(points, control == "LookY"), f"{control}*(1-Blink)")
        key(obj, rig, "Blink", delta, "Blink")
    for name in ("head", "eye_L"):
        lid_shader(scene.objects[name].active_material, rig)
    set_smile(rig, 1)


def inspect(scene, folder):
    """回读保存的工程并渲染同机位样片，输出真实网格高度。"""
    rig = scene.objects["WhaleRig"]
    if len(bpy.data.actions) != 108 or sum(bool(i.packed_file) for i in bpy.data.images) != 3:
        raise ValueError("动作或贴图丢失")
    preview.scene, preview.folder = scene, folder
    preview.studio()
    report = {}
    for name, controls in (("closed", (1,)), ("half", (.5,)), ("early", (.18,)), ("late", (.83,)), ("open", (0,)),
                           ("look", (0, 1, .5, .7)), ("other", (0, -1, -.5, -.4))):
        pose(rig, *controls)
        report[name] = {}
        for part in ("head", "eye_L", "eye_R", "brow_L", "brow_R", "hair_main"):
            keys = scene.objects[part].data.shape_keys.key_blocks
            if abs(keys["Blink"].value - controls[0]) > 1e-5:
                raise ValueError(f"{part} 闭眼驱动未更新")
        for side in ("L", "R"):
            p = vertices(scene.objects["eye_" + side])
            report[name][side] = [float(np.ptp(p[:, 2])), float(p[:, 0].mean())]
        preview.shot(name, (0, -.19, .63), (0, -3, 0), .46)
        if name == "closed":
            preview.shot("angle", (0, -.19, .63), (2, -2, 0), .46)
            preview.shot("left", (0, -.19, .63), (-2, -2, 0), .46)
    (folder / "qa.json").write_text(json.dumps(report, indent=2), encoding="utf8")
    for side in ("L", "R"):
        if abs(report["open"][side][0] - report["closed"][side][0]) > .0001:
            raise ValueError("虹膜被压缩")
        if not report["look"][side][1] > report["open"][side][1] > report["other"][side][1]:
            raise ValueError("视线方向异常")
    pose(rig, 1, 1, -1, .3)
    for part in ("head", "eye_L", "eye_R"):
        keys = scene.objects[part].data.shape_keys.key_blocks
        if any(abs(keys[k].value) > 1e-5 for k in ("LookX", "LookY")):
            raise ValueError("闭眼时残留视线偏移")
    set_smile(rig, 0)
    preview.shot("combined", (0, -.19, .63), (0, -3, 0), .46)


def build(folder):
    """只写入独立目录，不修改输入文件。"""
    folder.mkdir(parents=True, exist_ok=False)
    target = folder / "Whale_V2.blend"
    setup(bpy.context.scene)
    bpy.ops.wm.save_as_mainfile(filepath=str(target), compress=True)
    bpy.ops.wm.open_mainfile(filepath=str(target))
    inspect(bpy.context.scene, folder)


if __name__ == "__main__":
    build(Path(sys.argv[sys.argv.index("--") + 1]).resolve())
