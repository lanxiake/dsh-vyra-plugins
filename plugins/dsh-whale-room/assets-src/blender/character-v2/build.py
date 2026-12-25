"""Blender 4.2 后台构建：从 04 原模生成独立、可回读验证的角色工程。"""
import json
import sys
from pathlib import Path

import bmesh
import bpy
import numpy as np
from mathutils.kdtree import KDTree


def vertices(obj):
    """计算当前帧已蒙皮顶点的世界坐标。"""
    evaluated = obj.evaluated_get(bpy.context.evaluated_depsgraph_get())
    coords = np.empty(len(evaluated.data.vertices) * 3, dtype=np.float32)
    evaluated.data.vertices.foreach_get("co", coords)
    transform = np.array(evaluated.matrix_world)
    return coords.reshape(-1, 3) @ transform[:3, :3].T + transform[:3, 3]


def seam_pairs(skirt, belt):
    """记录静止时裙口与腰带距离在原模身高 0.5% 内的对应点。"""
    points = vertices(belt)
    tree = KDTree(len(points))
    for index, co in enumerate(points):
        tree.insert(co, index)
    tree.balance()
    pairs = []
    for index, co in enumerate(vertices(skirt)):
        if co[2] >= .37:
            _, target, distance = tree.find(co)
            if distance < .005:
                pairs.append((index, target))
    if len(pairs) < 10:
        raise ValueError("原模裙腰接触点不足，请检查输入版本和比例")
    return np.array(pairs).T


def measure(rig, pairs):
    """用相同的顶点对采样三个动作，测量接缝分离，不重新搜索最近点。"""
    rig.data.pose_position = "POSE"
    scene = bpy.context.scene
    result = {}
    for name in ("Bow", "walk", "Wave"):
        action = bpy.data.actions[name + "_WhaleRig"]
        rig.animation_data_create().action = action
        distances = []
        for frame in np.linspace(*action.frame_range, 13):
            scene.frame_set(int(frame), subframe=float(frame % 1))
            delta = vertices(scene.objects["skirt"])[pairs[0]] - vertices(scene.objects["belt"])[pairs[1]]
            distances.extend(np.linalg.norm(delta, axis=1))
        result[name] = np.percentile(distances, [95, 100]).tolist()
    rig.animation_data_clear()
    rig.data.pose_position = "REST"
    bpy.context.view_layer.update()
    return result


def attach_skirt(rig, skirt, belt):
    """裙口沿用邻近腰带的脊椎权重，裙摆平滑过渡回原髋骨。"""
    if skirt.vertex_groups or any(m.type == "ARMATURE" for m in skirt.modifiers):
        raise ValueError("skirt 已有顶点组或骨架修改器，拒绝重复绑定")
    if skirt.parent != rig or skirt.parent_type != "BONE" or skirt.parent_bone != "Hip":
        raise ValueError("需要原始 Hip 刚性挂接的裙子")
    spine = belt.vertex_groups["Spine01"].index
    allowed = {spine, belt.vertex_groups["Spine02"].index}
    for v in belt.data.vertices:
        if any(g.group not in allowed and g.weight > 0 for g in v.groups):
            raise ValueError(f"腰带顶点 {v.index} 存在 Spine01/02 之外的权重")
        if not abs(sum(g.weight for g in v.groups) - 1) < 1e-5:
            raise ValueError(f"腰带顶点 {v.index} 权重未归一化")
    locations = vertices(skirt)
    transform = skirt.matrix_world.copy()
    skirt.parent_type = "OBJECT"
    skirt.parent_bone = ""
    skirt.parent = rig
    skirt.matrix_world = transform
    skirt.modifiers.new("Waist follow", "ARMATURE").object = rig
    groups = {name: skirt.vertex_groups.new(name=name) for name in ("Hip", "Spine01", "Spine02")}
    coords = vertices(belt)
    weights = np.array([sum(g.weight for g in v.groups if g.group == spine) for v in belt.data.vertices])
    for i, co in enumerate(locations):
        t = min(1., max(0., (co[2] - .31) / .06))
        blend = t * t * (3 - 2 * t)
        if blend < 1:
            groups["Hip"].add([i], 1 - blend, "REPLACE")
        if blend > 0:
            d2 = np.sum((coords - co) ** 2, axis=1)
            near = np.argpartition(d2, 7)[:8]
            ratio = np.average(weights[near], weights=1 / (d2[near] + 1e-8))
            groups["Spine01"].add([i], blend * ratio, "REPLACE")
            groups["Spine02"].add([i], blend * (1 - ratio), "REPLACE")


def organize(scene):
    """分离材质控制与编辑选区，不切断手腕和双腿的连续拓扑。"""
    roles = {
        "Hair": "hair_main ahoge", "Fins": "ear_L ear_R tail",
        "Skin": "head", "Iris": "eye_L eye_R", "Brows": "brow_L brow_R",
        "Mouth": "mouth", "Bodice": "chest", "Waist": "belt",
        "Dress": "skirt", "SleevesHands": "arm_L arm_R", "Legwear": "legs",
    }
    for role, names in roles.items():
        collection = bpy.data.collections.new("V2 · " + role)
        scene.collection.children.link(collection)
        material = None
        for name in names.split():
            obj = scene.objects[name]
            for old in list(obj.users_collection):
                old.objects.unlink(obj)
            collection.objects.link(obj)
            if material is None:
                material = obj.active_material.copy()
                material.name = "V2_" + role
            obj.active_material = material
            if name not in ("arm_L", "arm_R", "legs"):
                continue
            masks = {}
            for v in obj.data.vertices:
                bone = obj.vertex_groups[max(v.groups, key=lambda g: g.weight).group].name
                if role == "Legwear":
                    label = bone.split("_")[0] + ("_foot" if "Foot" in bone or "Toe" in bone else "_leg")
                else:
                    label = "hand" if "Hand" in bone else "sleeve"
                masks.setdefault(label, []).append(v.index)
            for label, indices in masks.items():
                obj.vertex_groups.new(name="EDIT_" + label).add(indices, 1, "REPLACE")


def seal_openings(scene, targets, fabric, accepts):
    """在临时副本上跨 UV 缝识别简单边环，只将指定开口的三角面写回原网格。"""
    counts = {}
    for name, expected in targets:
        obj = scene.objects[name]
        mesh = obj.data
        if mesh.materials.find(fabric.name) < 0:
            mesh.materials.append(fabric)
        work = bmesh.new()
        work.from_mesh(mesh)
        source = work.verts.layers.int.new("source_index")
        for v in work.verts:
            v[source] = v.index
        bmesh.ops.remove_doubles(work, verts=list(work.verts), dist=1e-6)
        edges = {e for e in work.edges if e.is_boundary}
        patches = []
        while edges:
            ring = [edges.pop()]
            for edge in ring:
                for v in edge.verts:
                    for linked in v.link_edges:
                        if linked in edges:
                            edges.remove(linked)
                            ring.append(linked)
            points = {v for e in ring for v in e.verts}
            if len(points) != len(ring):
                continue
            positions = [obj.matrix_world @ v.co for v in points]
            if not accepts(positions):
                continue
            existing = set(work.faces)
            faces = bmesh.ops.holes_fill(work, edges=ring, sides=0)["faces"]
            bmesh.ops.triangulate(work, faces=faces)
            patch = [tuple(v[source] for v in f.verts) for f in work.faces if f not in existing]
            if len(patch) != len(ring) - 2 or any(e.is_boundary for e in ring):
                raise ValueError(f"{name}: 开口三角化失败 {len(patch)} / {len(ring)}")
            patches.append(patch)
        work.free()
        if len(patches) != expected:
            raise ValueError(f"{name}: 找到 {len(patches)} 个开口，预期 {expected}")
        bm = bmesh.new()
        bm.from_mesh(mesh)
        bm.verts.ensure_lookup_table()
        for patch in patches:
            for tri in patch:
                face = bm.faces.new([bm.verts[i] for i in tri])
                face.material_index = mesh.materials.find(fabric.name)
                face.smooth = True
        bm.to_mesh(mesh)
        bm.free()
        mesh.update()
        counts[name] = sum(map(len, patches))
    return counts


def repair_elbows(scene):
    """仅处理左右肘接触裙身的四个已知开口。"""
    fabric = bpy.data.materials.new("V2_Inner_Navy")
    fabric.diffuse_color = (.042, .055, .164, 1)
    fabric.roughness = .83
    return seal_openings(
        scene, (("skirt", 2), ("arm_L", 1), ("arm_R", 1)), fabric,
        lambda points: len(points) >= 30 and all(
            .098 < abs(p.x) < .17 and .33 < p.z < .38 for p in points
        ),
    )


def build(source, folder):
    """保留动作库和贴图，并在回读工程后检查接缝及原始轮廓。"""
    folder.mkdir(parents=True, exist_ok=True)
    target = folder / "Whale_V2.blend"
    if target.exists():
        raise FileExistsError("请指定一个新版本目录，禁止覆盖已有工程")
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=str(source), merge_vertices=True)
    scene = bpy.context.scene
    rig = scene.objects["WhaleRig"]
    if len(rig.data.bones) != 46 or len(bpy.data.actions) != 108:
        raise ValueError("需要带 46 骨和 108 动作的 04 原模")
    for action in bpy.data.actions:
        action.use_fake_user = True
    rig.animation_data_clear()
    rig.data.pose_position = "REST"
    bpy.context.view_layer.update()
    skirt, belt = scene.objects["skirt"], scene.objects["belt"]
    original = vertices(skirt)
    pairs = seam_pairs(skirt, belt)
    before = measure(rig, pairs)
    attach_skirt(rig, skirt, belt)
    organize(scene)
    repairs = repair_elbows(scene)
    scene.frame_set(0)
    rig.data.pose_position = "POSE"
    for bone in rig.pose.bones:
        bone.matrix_basis.identity()
    bpy.context.view_layer.update()
    scene.frame_start = 0
    for obj in scene.objects:
        obj.select_set(False)
    bpy.context.view_layer.objects.active = skirt
    skirt.select_set(True)
    bpy.ops.file.pack_all()
    bpy.ops.wm.save_as_mainfile(filepath=str(target), compress=True)
    bpy.ops.wm.open_mainfile(filepath=str(target))
    scene = bpy.context.scene
    rig = scene.objects["WhaleRig"]
    drift = float(np.linalg.norm(original - vertices(scene.objects["skirt"]), axis=1).max())
    after = measure(rig, pairs)
    images = [i for i in bpy.data.images if i.packed_file]
    for obj in scene.objects:
        if obj.type != "MESH" or not any(m.type == "ARMATURE" for m in obj.modifiers):
            continue
        deform = {g.index for g in obj.vertex_groups if g.name in rig.data.bones}
        for v in obj.data.vertices:
            total = sum(g.weight for g in v.groups if g.group in deform)
            if not abs(total - 1) < .01:
                raise ValueError(f"{obj.name} 顶点 {v.index} 权重异常")
    report = dict(repairs=repairs, pairs=len(pairs[0]), before=before, after=after, drift=drift,
                  actions=len(bpy.data.actions), images=len(images))
    print("RESULT", report, flush=True)
    (folder / "qa.json").write_text(json.dumps(report, indent=2), encoding="utf8")
    if drift > 1e-5 or len(images) != 3 or len(bpy.data.actions) != 108:
        raise ValueError("回读校验未通过")
    if any(after[k][0] >= before[k][0] for k in before):
        raise ValueError("接缝第 95 百分位距离未改善")


if __name__ == "__main__":
    build(*(Path(p).resolve() for p in sys.argv[sys.argv.index("--") + 1:]))
