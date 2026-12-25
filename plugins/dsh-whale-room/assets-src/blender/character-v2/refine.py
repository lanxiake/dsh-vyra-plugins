"""在原有 P0-01 工程上定位局部开口、调整手脚轮廓，输出独立 P0-02。"""
import json
import sys
from pathlib import Path

import bmesh
import bpy
import numpy as np
from mathutils import Vector

sys.path.insert(0, str(Path(__file__).resolve().parent))
from build import measure, seal_openings, seam_pairs, vertices


def rear_contact(points):
    """只选取裙背和发束原本相接的五组开口，避开脸和耳朵。"""
    return all(.08 < p.y < .11 and .22 < p.z < .26 for p in points)


def trim_material(name, color):
    """给没有原图 UV 的内侧面指定线性空间底色。"""
    mat = bpy.data.materials.new(name)
    mat.diffuse_color = (*color, 1)
    mat.roughness = .76
    return mat


def ease(t):
    """在选区边缘平滑衰减，避免形成台阶。"""
    t = np.clip(t, 0, 1)
    return t * t * (3 - 2 * t)


def polish(obj):
    """用位置共享的虚拟邻接平滑局部起伏，不焊接 UV 或更改蒙皮索引。"""
    mesh = obj.data
    coords = vertices(obj)
    _, first, group = np.unique(np.round(coords, 6), axis=0, return_index=True, return_inverse=True)
    base = coords[first]
    x, _, z = base.T
    edges = np.empty(len(mesh.edges) * 2, dtype=np.int32)
    mesh.edges.foreach_get("vertices", edges)
    pair = np.unique(np.sort(group[edges.reshape(-1, 2)], axis=1), axis=0)
    src, dst = np.vstack((pair, pair[:, ::-1])).T
    degree = np.bincount(src, minlength=len(base))
    if obj.name == "legs":
        strength = ease((.092 - z) / .022) * ease((z - .003) / .009)
    else:
        strength = ease((abs(x) - .14) / .045) * ease((.43 - z) / .04)
    pos = base.copy()
    for factor in (.48, -.32, .45, -.27):
        avg = np.zeros_like(pos)
        np.add.at(avg, src, pos[dst])
        avg /= np.maximum(degree[:, None], 1)
        pos += (avg - pos) * (factor * strength * (degree >= 3))[:, None]
    if obj.name != "legs":
        # 手腕固定，逐渐收回原先水平伸直的指尖。
        tip = ease((abs(x) - .207) / .07)
        pos[:, 2] -= .012 * tip
        pos[:, 1] += .004 * tip
    delta = pos - base
    if obj.name == "legs":
        delta *= np.minimum(1., .0018 / np.maximum(np.linalg.norm(delta, axis=1), 1e-8))[:, None]
    local = delta[group] @ np.array(obj.matrix_world.inverted().to_3x3()).T
    for vertex, offset in zip(mesh.vertices, local):
        vertex.co = np.array(vertex.co) + offset
    mesh.update()
    return float(np.linalg.norm(delta, axis=1).max())


def shade(obj, region):
    """单独压低袖口、鞋袜的法线噪声，并柔化局部贴图中的细碎色差。"""
    mat = obj.active_material
    if any(part.active_material != mat for part in region):
        raise ValueError("同一区域的材质不一致")
    tree = mat.node_tree
    normal = next(n for n in tree.nodes if n.type == "NORMAL_MAP")
    normal.inputs["Strength"].default_value *= .42
    bsdf = next(n for n in tree.nodes if n.type == "BSDF_PRINCIPLED")
    base = bsdf.inputs["Base Color"]
    if not base.is_linked or base.links[0].from_node.type != "TEX_IMAGE":
        raise ValueError(f"{mat.name}: 需要未经混合的原始基础色贴图")
    image = base.links[0].from_node
    image.interpolation = "Cubic"
    mix = tree.nodes.new("ShaderNodeMixRGB")
    mix.name = "V2 Soft textile"
    mix.inputs[2].default_value = (.72, .75, .86, 1)
    mask = tree.nodes.new("ShaderNodeAttribute")
    mask.attribute_name = "V2_white_trim"
    tree.links.new(image.outputs["Color"], mix.inputs[1])
    tree.links.new(mix.outputs[0], base)
    for part in region:
        x, _, z = vertices(part).T
        if part.name == "legs":
            factor = ease((z - .097) / .01) * ease((.153 - z) / .012)
        else:
            factor = ease((abs(x) - .171) / .02) * ease((.221 - abs(x)) / .018)
        # 仅对白色区域取色；不把裸露的手、金边或深蓝袖子刷白。
        attr = part.data.attributes.new("V2_white_trim", "FLOAT", "POINT")
        attr.data.foreach_set("value", np.asarray(factor * .26, dtype=np.float32))
    rgb = tree.nodes.new("ShaderNodeRGBToBW")
    gate = tree.nodes.new("ShaderNodeMapRange")
    gate.inputs["From Min"].default_value = .26
    gate.inputs["From Max"].default_value = .62
    strength = tree.nodes.new("ShaderNodeMath")
    strength.operation = "MULTIPLY"
    tree.links.new(image.outputs["Color"], rgb.inputs[0])
    tree.links.new(rgb.outputs[0], gate.inputs[0])
    tree.links.new(gate.outputs[0], strength.inputs[0])
    tree.links.new(mask.outputs["Fac"], strength.inputs[1])
    tree.links.new(strength.outputs[0], mix.inputs[0])
    for node, offset in ((mask, (-730, -910)), (rgb, (-960, -620)),
                         (gate, (-730, -620)), (strength, (-480, -620)),
                         (mix, (-240, 80))):
        node.location = bsdf.location + Vector(offset)


def check_repairs(scene, repairs):
    """按坐标合并检测副本上的 UV 缝，检查新增面是否退化、反向或仍有开边。"""
    for name, count in repairs.items():
        mesh = scene.objects[name].data
        bm = bmesh.new()
        try:
            bm.from_mesh(mesh)
            layer = bm.faces.layers.int.new("new_face")
            for f in bm.faces:
                f[layer] = int(f.index >= len(mesh.polygons) - count)
            bmesh.ops.remove_doubles(bm, verts=list(bm.verts), dist=1e-6)
            added = [f for f in bm.faces if f[layer]]
            bad = {e for f in added for e in f.edges if not e.is_contiguous}
            if len(added) != count or bad or any(f.calc_area() == 0 for f in added):
                raise ValueError(f"{name} 新增面 {len(added)}/{count}，异常边 {len(bad)}")
        finally:
            bm.free()


def refine(folder):
    """生成后重开工程，复测裙腰、动作库、贴图和骨骼组。"""
    folder.mkdir(parents=True, exist_ok=False)
    target = folder / "Whale_V2.blend"
    scene = bpy.context.scene
    objs = scene.objects
    rig = objs["WhaleRig"]
    if rig.animation_data and rig.animation_data.action:
        raise ValueError("需要未经摆姿的 P0-01 工程")
    if objs["arm_L"].active_material == objs["legs"].active_material:
        raise ValueError("袖口和鞋袜应为独立材质")
    pairs = seam_pairs(objs["skirt"], objs["belt"])
    before = measure(rig, pairs)
    rig.data.pose_position = "POSE"
    for bone in rig.pose.bones:
        bone.matrix_basis.identity()
    scene.frame_set(0)
    legs = vertices(objs["legs"])
    fixed = (legs[:, 2] >= .093) | (legs[:, 2] <= .0029)
    repairs = seal_openings(scene, [("hair_main", 5)],
                            trim_material("V2_Inner_Hair", (.049, .154, .465)), rear_contact)
    repairs.update(seal_openings(scene, [("skirt", 5)], bpy.data.materials["V2_Inner_Navy"], rear_contact))
    # 十组边界中四组有分叉，避免强制跨接不同袜褶。
    repairs.update(seal_openings(scene, [("legs", 6)],
                                 trim_material("V2_Inner_Sock", (.62, .64, .78)),
                                 lambda points: all(.098 < p.z < .11 for p in points)))
    bpy.context.view_layer.update()
    shifts = {name: polish(objs[name]) for name in ("legs", "arm_L", "arm_R")}
    bpy.context.view_layer.update()
    shade(objs["arm_L"], [objs["arm_L"], objs["arm_R"]])
    shade(objs["legs"], [objs["legs"]])
    bpy.ops.wm.save_as_mainfile(filepath=str(target), compress=True)
    bpy.ops.wm.open_mainfile(filepath=str(target))
    scene = bpy.context.scene
    rig = scene.objects["WhaleRig"]
    check_repairs(scene, repairs)
    drift = float(np.linalg.norm(vertices(scene.objects["legs"])[fixed] - legs[fixed], axis=1).max())
    if drift > 1e-6:
        raise ValueError("袜口或鞋底顶点发生偏移")
    after = measure(rig, pairs)
    if not all(np.allclose(before[k], after[k], atol=1e-6) for k in before):
        raise ValueError("裙腰位移发生回归")
    for name in (*repairs, "arm_L", "arm_R"):
        obj = scene.objects[name]
        deform = {g.index for g in obj.vertex_groups if g.name in rig.data.bones}
        for v in obj.data.vertices:
            if not abs(sum(g.weight for g in v.groups if g.group in deform) - 1) < .01:
                raise ValueError(f"{name} 顶点 {v.index} 权重异常")
    if len(bpy.data.actions) != 108 or sum(bool(i.packed_file) for i in bpy.data.images) != 3:
        raise ValueError("动作或贴图丢失")
    result = dict(new_triangles=repairs, max_displacement=shifts, fixed_drift=drift, waist=after)
    (folder / "qa.json").write_text(json.dumps(result, indent=2), encoding="utf8")
    print("RESULT", result)


if __name__ == "__main__":
    refine(Path(sys.argv[sys.argv.index("--") + 1]).resolve())
