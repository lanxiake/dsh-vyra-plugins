"""P1-11 嘴角折面修复（mouth_corner）。

问题：P0-03 的 SoftSmile 在闭嘴时把整条口周带按 v=z-.548 线性压向微笑曲线，
嘴角外侧皮肤（如 392 号顶点）被垂直拉起约 2 cm，与相邻外皮形成剪切折面；
运行时卡通着色下呈现为嘴角下方的三角形脏痕。

做法：在合并 UV 缝后的网格上，找出嘴缘（rim）环并保留原闭唇目标曲线；
只对旧位移下发生翻面/严重压扁的外皮（环距 >= ring_min）做局部 screened-Poisson
平滑（固定 rim 与唇带，远处顶点保持旧位移）。口内 mouth 网格与其它动作、形态键不变。

只读上一阶段工程，输出到新目录，目标目录必须不存在；保存后回读验收。
"""
import json
import sys
from collections import defaultdict, deque
from pathlib import Path

import bpy
import numpy as np
from mathutils import Vector

sys.path.insert(0, str(Path(__file__).resolve().parent))
import preview
from face import face_delta

BETA = .02        # 贴近旧位移的弹簧权重（越小越平滑、越偏离旧位移）
DILATE = 4        # 折面邻域外扩环数
RING_MIN = 3      # 参与修复的最外层唇带环距；rim(0)..ring_min-1 保持旧压缩
FOLD_RATIO = .30  # 旧位移下面面积比低于此值视为折面候选
FOLD_EDGE = .25   # 验收：外皮面积比低于此值或翻面即记折面
TARGET = (.005, -.23, .545)   # 嘴角近景取景中心


def merged_graph(me, basis):
    """按 6 位小数位置焊接 UV 缝，返回合并顶点、映射与邻接表。"""
    keymap, canon = {}, np.arange(len(basis))
    for i, p in enumerate(np.round(basis, 6)):
        t = tuple(p)
        if t in keymap:
            canon[i] = keymap[t]
        else:
            keymap[t] = i
    roots = sorted(set(canon.tolist()))
    index = {r: k for k, r in enumerate(roots)}
    m_canon = np.array([index[c] for c in canon])
    adj = [set() for _ in roots]
    polys, edge_count = [], defaultdict(int)
    for p in me.polygons:
        m = [int(m_canon[i]) for i in p.vertices]
        polys.append((list(p.vertices), m))
        for a, b in zip(m, m[1:] + m[:1]):
            if a != b:
                adj[a].add(b)
                adj[b].add(a)
                edge_count[(min(a, b), max(a, b))] += 1
    return roots, m_canon, adj, polys, [e for e, c in edge_count.items() if c == 1]


def mouth_rims(m_basis, m_adj, bnd):
    """找两个嘴部边界环：head 的口缘（x[-.04,.04], z[.52,.575], 朝前）与 mouth 的外圈。"""
    badj = defaultdict(list)
    for a, b in bnd:
        badj[a].append(b)
        badj[b].append(a)
    seen, loops = set(), []
    for start in list(badj):
        if start in seen:
            continue
        stack, comp = [start], []
        while stack:
            v = stack.pop()
            if v in seen:
                continue
            seen.add(v)
            comp.append(v)
            stack.extend(badj[v])
        c = m_basis[comp]
        if c[:, 0].min() > -.04 and c[:, 0].max() < .04 and c[:, 2].min() > .52 and c[:, 2].max() < .58 and c[:, 1].max() < -.18:
            loops.append(comp)
    if len(loops) != 1:
        raise ValueError(f"嘴缘边界环数量异常: {len(loops)}")
    return np.array(loops[0])


def ring_distance(m_adj, rim):
    ring = {int(v): 0 for v in rim}
    q = deque(int(v) for v in rim)
    while q:
        v = q.popleft()
        for w in m_adj[v]:
            if w not in ring:
                ring[w] = ring[v] + 1
                q.append(w)
    return ring


def fold_metrics(m_basis, delta, polys, ring, rim_set):
    """统计外皮折面（环距>=RING_MIN 的翻面或严重压扁）与唇带塌缩（环距<RING_MIN）。"""
    pos = m_basis + delta
    outer, band = [], 0
    for orig, m in polys:
        n0 = np.cross(m_basis[m[1]] - m_basis[m[0]], m_basis[m[2]] - m_basis[m[0]])
        n1 = np.cross(pos[m[1]] - pos[m[0]], pos[m[2]] - pos[m[0]])
        a0, a1 = np.linalg.norm(n0), np.linalg.norm(n1)
        if a0 < 1e-12:
            continue
        rmin = min(ring.get(v, 99) for v in m)
        flips = np.dot(n0, n1) < 0
        if rmin >= RING_MIN:
            if flips or a1 < a0 * FOLD_EDGE:
                outer.append({"verts": orig, "ratio": round(float(a1 / (a0 + 1e-15)), 4),
                              "center": [round(float(x), 5) for x in pos[m].mean(0)]})
        elif flips or a1 < a0 * FOLD_EDGE:
            band += 1
    return outer, band


def solve(m_basis, m_delta, m_adj, polys, rim, ring, rim_delta):
    """局部 screened-Poisson：min Σ|d_i-d_j|² + βΣ|d_i-d_old|²，rim 固定为目标曲线。"""
    rim_set = set(int(v) for v in rim)
    rim_map = {int(v): rim_delta[k] for k, v in enumerate(rim)}
    pos_old = m_basis + m_delta
    seeds = set()
    for orig, m in polys:
        if any(v in rim_set for v in m) or min(ring.get(v, 99) for v in m) < RING_MIN:
            continue
        n0 = np.cross(m_basis[m[1]] - m_basis[m[0]], m_basis[m[2]] - m_basis[m[0]])
        n1 = np.cross(pos_old[m[1]] - pos_old[m[0]], pos_old[m[2]] - pos_old[m[0]])
        a0, a1 = np.linalg.norm(n0), np.linalg.norm(n1)
        if a0 > 1e-12 and (np.dot(n0, n1) < 0 or a1 < a0 * FOLD_RATIO):
            seeds.update(m)
    region = set(seeds)
    for _ in range(DILATE):
        region |= {w for v in list(region) for w in m_adj[v]}
    region = {v for v in region if ring.get(v, 99) >= RING_MIN
              and m_basis[v][1] < -.16 and .45 < m_basis[v][2] < .66 and abs(m_basis[v][0]) < .12}
    verts = sorted(region)
    idx = {v: i for i, v in enumerate(verts)}
    n = len(verts)
    A = BETA * np.eye(n)
    B = BETA * m_delta[verts].copy()
    for v in verts:
        i = idx[v]
        deg = 0
        for w in m_adj[v]:
            deg += 1
            if w in idx:
                A[i, idx[w]] -= 1.
            elif int(w) in rim_map:
                B[i] += rim_map[int(w)]
            else:
                B[i] += m_delta[w]
        A[i, i] += deg
    sol = np.linalg.solve(A, B)
    out = m_delta.copy()
    for k, v in enumerate(rim):
        out[v] = rim_delta[k]
    for v in verts:
        out[v] = sol[idx[v]]
    return out, len(verts), len(seeds)


def restore_scene(scene, rig, smile):
    rig.animation_data.action = None
    for k in ("Blink", "LookX", "LookY", "BrowLift", "BrowTilt", "LipCurve", "Blush", "HairLag", "HemLag", "AutoBlink", "AutoLook"):
        if k in rig.keys():
            rig[k] = 0.
    rig["SoftSmile"] = float(smile)
    rig.update_tag()
    bpy.context.view_layer.update()


def main():
    args = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    if len(args) != 1:
        raise ValueError("用法: blender -b <源工程.blend> -P mouth_corner.py -- <输出目录>")
    out = Path(args[0]).resolve()
    if out.exists():
        raise FileExistsError(f"输出目录已存在，拒绝覆盖: {out}")
    out.mkdir(parents=True)
    source = Path(bpy.data.filepath).resolve()
    scene = bpy.context.scene
    rig = scene.objects["WhaleRig"]
    head, mouth = scene.objects["head"], scene.objects["mouth"]
    me = head.data
    mw = head.matrix_world
    keys = me.shape_keys.key_blocks
    basis = np.array([tuple(mw @ v.co) for v in keys["Basis"].data])
    old_delta = np.array([tuple(mw @ v.co) for v in keys["SoftSmile"].data]) - basis
    n = len(basis)
    roots, m_canon, m_adj, polys, bnd = merged_graph(me, basis)
    m_basis = basis[roots]
    m_old = old_delta[roots]
    rim = mouth_rims(m_basis, m_adj, bnd)
    ring = ring_distance(m_adj, rim)
    rim_delta = face_delta(m_basis[rim])
    rim_set = set(int(v) for v in rim)
    old_outer, old_band = fold_metrics(m_basis, m_old, polys, ring, rim_set)
    new_m, region_n, seeds_n = solve(m_basis, m_old, m_adj, polys, rim, ring, rim_delta)
    new_outer, new_band = fold_metrics(m_basis, new_m, polys, ring, rim_set)
    new_delta = new_m[m_canon]
    print(f"rim {len(rim)} | region {region_n} seeds {seeds_n} | outer folds {len(old_outer)} -> {len(new_outer)} | band collapses {old_band} -> {new_band}", flush=True)

    inv = np.array(mw.inverted().to_3x3())
    for i in range(n):
        keys["SoftSmile"].data[i].co = Vector((inv @ (basis[i] + new_delta[i])).tolist())
    me.update()

    mouth_key_before = np.array([tuple(mouth.matrix_world @ v.co) for v in mouth.data.shape_keys.key_blocks["SoftSmile"].data])
    actions = sorted(a.name for a in bpy.data.actions)
    packed = sorted(i.name for i in bpy.data.images if i.packed_file)
    bones = len(rig.data.bones)
    bpy.ops.wm.save_as_mainfile(filepath=str(out / "Whale_V2.blend"), compress=True)

    # ---- 回读验收 ----
    bpy.ops.wm.open_mainfile(filepath=str(out / "Whale_V2.blend"))
    scene = bpy.context.scene
    rig = scene.objects["WhaleRig"]
    head, mouth = scene.objects["head"], scene.objects["mouth"]
    hk = head.data.shape_keys.key_blocks
    hb = np.array([tuple(head.matrix_world @ v.co) for v in hk["Basis"].data])
    hs = np.array([tuple(head.matrix_world @ v.co) for v in hk["SoftSmile"].data])
    new_d = hs - hb
    roots2, m_canon2, m_adj2, polys2, bnd2 = merged_graph(head.data, hb)
    rim2 = mouth_rims(hb[roots2], m_adj2, bnd2)
    ring2 = ring_distance(m_adj2, rim2)
    outer_after, band_after = fold_metrics(hb[roots2], new_d[roots2], polys2, ring2, set(int(v) for v in rim2))
    rim_after = (hb + new_d)[np.array(roots2)[rim2]]
    rim_before = (basis + old_delta)[np.array(roots)[rim]]
    # rim 顺序可能不同：按最近点匹配比较
    dmat = np.linalg.norm(rim_after[:, None, :] - rim_before[None, :, :], axis=2)
    rim_dev = float(dmat.min(0).max())
    # 0/0.5/1 回读对比：形态键为线性插值，直接核对三档嘴部包围盒与目标函数
    mk = mouth.data.shape_keys.key_blocks
    mouth_smile = np.array([tuple(mouth.matrix_world @ v.co) for v in mk["SoftSmile"].data])
    smile_err = float(np.abs(mouth_smile - mouth_key_before).max())
    heights = {}
    for s in (0., .5, 1.):
        restore_scene(scene, rig, s)
        deps = bpy.context.evaluated_depsgraph_get()
        ev = mouth.evaluated_get(deps)
        mm = ev.to_mesh()
        zz = np.array([(ev.matrix_world @ v.co)[2] for v in mm.vertices])
        heights[("0", "half", "1")[(0, .5, 1.).index(s)]] = round(float(zz.max() - zz.min()), 5)
        ev.to_mesh_clear()
    qa = {
        "source": str(source.parent.name), "params": {"beta": BETA, "dilate": DILATE, "ring_min": RING_MIN},
        "rim_vertices": int(len(rim)), "region_vertices": region_n, "seed_vertices": seeds_n,
        "outer_skin_folds_before": len(old_outer), "outer_skin_folds_after": len(outer_after),
        "outer_skin_fold_faces_after": outer_after[:8],
        "lip_band_collapses_before": int(old_band), "lip_band_collapses_after": int(band_after),
        "rim_target_max_deviation": rim_dev,
        "mouth_key_max_change": smile_err,
        "mouth_height_0_half_1": heights,
        "shoulder_max_change": float(np.abs(new_delta - old_delta).max()),
        "bones": len(rig.data.bones), "bones_same": len(rig.data.bones) == bones,
        "actions": len(bpy.data.actions), "actions_same": sorted(a.name for a in bpy.data.actions) == actions,
        "packed_images": len([i for i in bpy.data.images if i.packed_file]),
        "packed_same": sorted(i.name for i in bpy.data.images if i.packed_file) == packed,
    }
    passed = (len(outer_after) <= 2 and rim_dev < 1e-5 and smile_err < 1e-5
              and heights["0"] > heights["half"] > heights["1"]
              and qa["bones_same"] and qa["actions_same"] and qa["packed_same"])
    qa["passed"] = bool(passed)
    (out / "qa.json").write_text(json.dumps(qa, ensure_ascii=False, indent=2), encoding="utf-8")
    print("QA", json.dumps(qa, ensure_ascii=False), flush=True)
    if not passed:
        raise SystemExit("回读验收未通过")

    # ---- 渲染对照 ----
    preview.scene, preview.folder = scene, out
    preview.studio()
    restore_scene(scene, rig, 1.)
    preview.shot("mouth_after", TARGET, (0, -3, 0), .11)
    preview.shot("mouth_after_angle", TARGET, (.7, -2.9, .1), .12)
    preview.shot("mouth_after_left", TARGET, (-.7, -2.9, .1), .12)
    restore_scene(scene, rig, .5)
    preview.shot("mouth_half", TARGET, (0, -3, 0), .11)
    restore_scene(scene, rig, 1.)
    preview.shot("face_after", (0, -.15, .60), (0, -3, 0), .42)
    print("MOUTH PASS", out, flush=True)


main()



