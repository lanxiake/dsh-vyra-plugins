"""晴海小岛专属低多边形资产（Blender 程序化建模 → GLB）。"""
import math
from pathlib import Path

import bmesh
import bpy
from mathutils import Matrix, Vector

from blender_common import export_glb, linear_rgb, make_material, new_mesh, prism_between, reset_scene


def add_box(target, center, size, mat_index):
    cx, cy, cz = center
    hx, hy, hz = size[0] / 2, size[1] / 2, size[2] / 2
    base = len(target["verts"])
    target["verts"].extend([
        (cx - hx, cy - hy, cz - hz), (cx + hx, cy - hy, cz - hz),
        (cx + hx, cy + hy, cz - hz), (cx - hx, cy + hy, cz - hz),
        (cx - hx, cy - hy, cz + hz), (cx + hx, cy - hy, cz + hz),
        (cx + hx, cy + hy, cz + hz), (cx - hx, cy + hy, cz + hz),
    ])
    for face in (
        (0, 3, 2, 1), (4, 5, 6, 7), (0, 1, 5, 4),
        (2, 3, 7, 6), (0, 4, 7, 3), (1, 2, 6, 5),
    ):
        target["faces"].append(tuple(base + i for i in face))
        target["face_mats"].append(mat_index)


def add_cone(target, center, radius, depth, axis, mat_index, segments=14):
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=False, segments=segments, radius1=radius, radius2=radius, depth=depth)
    if axis == "y":
        matrix = Matrix.Translation(Vector(center)) @ Matrix.Rotation(math.pi / 2, 4, "X")
    elif axis == "x":
        matrix = Matrix.Translation(Vector(center)) @ Matrix.Rotation(math.pi / 2, 4, "Y")
    else:
        matrix = Matrix.Translation(Vector(center))
    bmesh.ops.transform(bm, matrix=matrix, verts=bm.verts)
    bm.verts.ensure_lookup_table()
    index = {v: i for i, v in enumerate(bm.verts)}
    offset = len(target["verts"])
    target["verts"].extend([tuple(v.co) for v in bm.verts])
    for face in bm.faces:
        target["faces"].append(tuple(index[v] + offset for v in face.verts))
        target["face_mats"].append(mat_index)
    bm.free()


def add_icosphere(target, center, scale, mat_index, subdivisions=1):
    bm = bmesh.new()
    bmesh.ops.create_icosphere(bm, subdivisions=subdivisions, radius=1.0)
    matrix = Matrix.Translation(Vector(center)) @ Matrix.Diagonal(Vector((*scale, 1.0)))
    bmesh.ops.transform(bm, matrix=matrix, verts=bm.verts)
    bm.verts.ensure_lookup_table()
    index = {v: i for i, v in enumerate(bm.verts)}
    offset = len(target["verts"])
    target["verts"].extend([tuple(v.co) for v in bm.verts])
    for face in bm.faces:
        target["faces"].append(tuple(index[v] + offset for v in face.verts))
        target["face_mats"].append(mat_index)
    bm.free()


# ============================================================ 棕榈树

def build_palm(out_path):
    reset_scene()
    palette = [
        ("PalmTrunkA", "#D0AD85"),
        ("PalmTrunkB", "#BF996F"),
        ("PalmCrown", "#7B5B3B"),
        ("PalmCoconut", "#8B603E"),
        ("PalmLeafDark", "#5B9F60"),
        ("PalmLeafMid", "#7CBB74"),
        ("PalmLeafLight", "#9ED086"),
        ("PalmLeafVein", "#4C8A58"),
    ]
    mats = [make_material(name, linear_rgb(color), roughness=0.86, double_sided=name.startswith("PalmLeaf")) for name, color in palette]
    target = {"verts": [], "faces": [], "face_mats": []}

    height = 5.9
    segments = 12
    sides = 8

    def curve(t):
        return Vector((1.3 * (t ** 1.78), 0.0, height * t))

    def tangent(t):
        dx = 1.3 * 1.78 * max(t, 0.015) ** 0.78
        return Vector((dx, 0.0, height)).normalized()

    def trunk_radius(t):
        return 0.27 * (1.0 - t) + 0.115 * t

    rings = []
    for i in range(segments):
        t0 = i / segments
        t1 = (i + 1) / segments
        for tt, bulge in ((t0, 1.14 if i > 0 else 1.12), (t1, 0.93)):
            center = curve(tt)
            tan = tangent(tt)
            side = Vector((0, 1, 0))
            fwd = side.cross(tan).normalized()
            radius = trunk_radius(tt) * bulge
            ring = []
            for k in range(sides):
                a = (k / sides) * math.tau
                ring.append(center + side * (math.cos(a) * radius) + fwd * (math.sin(a) * radius))
            rings.append(ring)

    for r in range(len(rings) - 1):
        a = rings[r]
        b = rings[r + 1]
        base = len(target["verts"])
        target["verts"].extend([tuple(v) for v in a] + [tuple(v) for v in b])
        mat_index = 0 if (r // 2) % 2 == 0 else 1
        for k in range(sides):
            k2 = (k + 1) % sides
            target["faces"].append((base + k, base + k2, base + sides + k2, base + sides + k))
            target["face_mats"].append(mat_index)

    crown = curve(1.0)
    add_icosphere(target, crown + Vector((0, 0, -0.02)), (0.25, 0.25, 0.22), 2, subdivisions=1)
    for dx, dy, dz in ((0.24, 0.06, -0.25), (-0.19, 0.16, -0.23), (0.04, -0.23, -0.27)):
        add_icosphere(target, crown + Vector((dx, dy, dz)), (0.16, 0.16, 0.18), 3, subdivisions=1)

    frond_count = 15
    elevations = [0.78, 0.22, 0.55, -0.32, 0.86, 0.08, 0.42, -0.42, 0.66, -0.08, 0.30, -0.22, 0.50, 0.02, 0.70]
    for i in range(frond_count):
        elev = elevations[i % len(elevations)]
        yaw = (i / frond_count) * math.tau + 0.22 + 0.12 * math.sin(i * 2.3)
        radial = Vector((math.cos(yaw), math.sin(yaw), 0.0))
        sideways = Vector((-math.sin(yaw), math.cos(yaw), 0.0))
        length = 2.15 + 0.32 * ((i * 5) % 4) / 3.0
        droop = min(1.28, max(0.55, 1.08 - elev * 0.55))

        def spine(u, _crown=crown, _radial=radial, _elev=elev, _length=length, _droop=droop):
            return (
                _crown
                + _radial * (0.08 + _length * u)
                + Vector((0.0, 0.0, _elev * _length * u + 0.30 * math.sin(math.pi * u) - _droop * u * u))
            )

        # 叶轴（细长四边形带）
        steps = 6
        for k in range(steps):
            u0 = k / steps
            u1 = (k + 1) / steps
            p0, p1 = spine(u0), spine(u1)
            w0 = 0.046 * (1.0 - u0 * 0.62)
            w1 = 0.046 * (1.0 - u1 * 0.62)
            base = len(target["verts"])
            target["verts"].extend([
                tuple(p0 - sideways * w0), tuple(p0 + sideways * w0),
                tuple(p1 + sideways * w1), tuple(p1 - sideways * w1),
            ])
            target["faces"].append((base, base + 1, base + 2, base + 3))
            target["face_mats"].append(7)

        # 羽状小叶（菱形片）
        pairs = 11
        for k in range(pairs):
            u = 0.10 + 0.82 * k / (pairs - 1)
            center = spine(u)
            du = 0.03
            tan = (spine(min(1.0, u + du)) - spine(max(0.0, u - du))).normalized()
            shape = 0.34 + 0.66 * (math.sin(math.pi * (0.08 + 0.88 * u)) ** 0.7)
            for side in (-1, 1):
                droop_z = -0.26 - 0.20 * (1.0 - elev) - 0.12 * side * 0.0
                direction = (sideways * side * 0.96 + radial * 0.20 + Vector((0.0, 0.0, droop_z))).normalized()
                leaf_len = (0.58 * length / 2.25) * shape
                width = 0.125 * (0.62 + 0.55 * shape)
                tip = center + direction * leaf_len
                mid = center + direction * (leaf_len * 0.52)
                base_pt = center + sideways * (side * 0.025)
                v1 = mid + tan * width
                v2 = mid - tan * width
                index = len(target["verts"])
                target["verts"].extend([tuple(base_pt), tuple(v1), tuple(tip), tuple(v2)])
                target["faces"].append((index, index + 1, index + 2))
                target["face_mats"].append(4 + ((k * 2 + i + (0 if side > 0 else 1)) % 3))
                target["faces"].append((index, index + 2, index + 3))
                target["face_mats"].append(4 + ((k * 2 + i + (1 if side > 0 else 0)) % 3))

    obj = new_mesh("PalmTree", target["verts"], target["faces"], mats, target["face_mats"])
    export_glb(out_path, [obj])


# ============================================================ 沙滩遮阳伞

def build_umbrella(out_path):
    reset_scene()
    palette = [
        ("UmbrellaFabric", "#FFF4E2"),
        ("UmbrellaFabricAlt", "#FBEBD3"),
        ("UmbrellaTrim", "#F59E8A"),
        ("UmbrellaPole", "#F4EADB"),
        ("UmbrellaRib", "#D8BE98"),
    ]
    mats = [
        make_material(name, linear_rgb(color), roughness=0.88, double_sided=name.startswith("Umbrella"))
        for name, color in palette
    ]
    target = {"verts": [], "faces": [], "face_mats": []}
    uvs = []
    sectors = 12
    radii = [0.24, 0.78, 1.32, 1.86]
    top_z = 3.0
    drop = 0.44
    rim_z = top_z - drop * (radii[-1] / radii[-1]) ** 1.6

    def z_at(radius):
        return top_z - drop * (radius / radii[-1]) ** 1.6

    def add_uv_triangle(face_indices, face_start):
        for vi in face_indices:
            x, y, _z = target["verts"][vi]
            uvs[vi] = (0.5 + x / 4.4, 0.5 + y / 4.4)

    # 伞面：12 个扇形，每片 3 列顶点（左棱、中间下垂、右棱）
    apex = len(target["verts"])
    target["verts"].append((0.0, 0.0, top_z + 0.015))
    for s in range(sectors):
        center_a = (s / sectors) * math.tau
        half = math.pi / sectors
        angles = (center_a - half, center_a, center_a + half)
        rows = []
        for r_index, radius in enumerate(radii):
            row = []
            for col, a in enumerate(angles):
                rr = radius * (0.95 if col == 1 else 1.0)
                z = z_at(radius) - (0.035 if col == 1 else -0.012)
                row.append((math.cos(a) * rr, math.sin(a) * rr, z))
            rows.append(row)

        # 记录每个扇区独立的顶点，避免跨扇区共享造成的UV/颜色冲突
        row_indices = []
        # 顶点先统一收集到局部数组，再一次性 append，方便 UV 对齐
        local_verts = []
        local_index = []
        for row in rows:
            row_idx = []
            for v in row:
                row_idx.append(len(local_verts))
                local_verts.append(v)
            row_indices.append(row_idx)
        local_faces = []
        # 顶点顶点：apex 用当前全局坐标映射
        apex_local = len(local_verts)
        local_verts.append(target["verts"][apex])

        def tri(a, b, c, mat):
            local_faces.append(((a, b, c), mat))

        def quad(a, b, c, d, mat):
            local_faces.append(((a, b, c), mat))
            local_faces.append(((a, c, d), mat))

        l1, m1, r1 = row_indices[0]
        tri(apex_local, l1, m1, s % 2)
        tri(apex_local, m1, r1, s % 2)
        for k in range(1, len(radii)):
            l0, m0, r0 = row_indices[k - 1]
            l1, m1, r1 = row_indices[k]
            quad(l0, l1, m1, m0, s % 2)
            quad(m0, m1, r1, r0, s % 2)

        offset = len(target["verts"])
        target["verts"].extend(local_verts)
        for (face, mat_idx) in local_faces:
            target["faces"].append(tuple(i + offset for i in face))
            target["face_mats"].append(mat_idx)
        # 记录本扇区每个全局顶点的UV（按顶点索引在最后统一生成 loop UV）
    # 重新生成带UV的网格：用顶点坐标映射UV，loop UV按每个顶点坐标直接算
    for face in target["faces"]:
        for vi in face:
            x, y, _z = target["verts"][vi]
            uvs.append((0.5 + x / 4.4, 0.5 + y / 4.4))

    # 伞沿：珊瑚细边 + 奶油波浪裙边
    for s in range(sectors):
        center_a = (s / sectors) * math.tau
        half = math.pi / sectors
        angles = (center_a - half, center_a, center_a + half)
        row_a, row_b, row_c = [], [], []
        for col, a in enumerate(angles):
            sag = 0.055 if col == 1 else 0.0
            rr = 1.86
            row_a.append((math.cos(a) * rr, math.sin(a) * rr, rim_z + 0.012))
            row_b.append((math.cos(a) * (rr + 0.035), math.sin(a) * (rr + 0.035), rim_z - 0.06 - sag * 0.35))
            row_c.append((math.cos(a) * (rr + 0.05), math.sin(a) * (rr + 0.05), rim_z - 0.17 - sag))
        base = len(target["verts"])
        target["verts"].extend(row_a + row_b + row_c)
        for col in range(2):
            a0, a1 = base + col, base + col + 1
            b0, b1 = base + 3 + col, base + 3 + col + 1
            c0, c1 = base + 6 + col, base + 6 + col + 1
            target["faces"].append((a0, a1, b1, b0))
            target["face_mats"].append(2)
            target["faces"].append((b0, b1, c1, c0))
            target["face_mats"].append(s % 2)
        # 为裙边补UV（新顶点尚未包含在 loop UV 列表里）
        for face_idx in range(len(target["faces"]) - 4, len(target["faces"])):
            for vi in target["faces"][face_idx]:
                x, y, _z = target["verts"][vi]
                uvs.append((0.5 + x / 4.4, 0.5 + y / 4.4))

    # 伞杆与顶球
    pole_verts, pole_faces = prism_between((0, 0, 0.02), (0, 0, 2.78), 0.055, 0.045, sides=8)
    base = len(target["verts"])
    target["verts"].extend(pole_verts)
    for face in pole_faces:
        target["faces"].append(tuple(i + base for i in face))
        target["face_mats"].append(3)
        for vi in target["faces"][-1]:
            uvs.append((target["verts"][vi][0] * 0.8 + 0.5, target["verts"][vi][2] * 0.35))

    # 底座小木桩
    coords = [(0, 0, 0.0), (0, 0, 0.08)]
    for a_i in range(8):
        a = a_i / 8 * math.tau
        coords.append((math.cos(a) * 0.17, math.sin(a) * 0.17, 0.0))
        coords.append((math.cos(a) * 0.12, math.sin(a) * 0.12, 0.12))
    base = len(target["verts"])
    target["verts"].extend(coords)
    for i in range(8):
        i2 = (i + 1) % 8
        target["faces"].append((base + 4 + i * 2, base + 4 + i2 * 2, base + 4 + i2 * 2 + 1, base + 4 + i * 2 + 1))
        target["face_mats"].append(4)
        target["faces"].append((base + 4 + i * 2 + 1, base + 4 + i2 * 2 + 1, base + 1, base))
        target["face_mats"].append(4)
        for fi in range(len(target["faces"]) - 2, len(target["faces"])):
            for vi in target["faces"][fi]:
                uvs.append((0.5, 0.2))

    # 伞骨：12 根从伞顶内侧到伞沿
    for s in range(sectors):
        a = (s / sectors) * math.tau + math.pi / sectors
        p0 = Vector((math.cos(a) * 0.16, math.sin(a) * 0.16, top_z - 0.02))
        p1 = Vector((math.cos(a) * 1.84, math.sin(a) * 1.84, rim_z + 0.005))
        bone_v, bone_f = prism_between(p0, p1, 0.018, 0.012, sides=4)
        base = len(target["verts"])
        target["verts"].extend(bone_v)
        for face in bone_f:
            target["faces"].append(tuple(i + base for i in face))
            target["face_mats"].append(4)
            for vi in target["faces"][-1]:
                uvs.append((0.5, 0.5))

    # 顶球
    add_icosphere(target, (0, 0, top_z + 0.07), (0.085, 0.085, 0.085), 2, subdivisions=1)
    for _ in range(20):
        # icosphere 的 UV 补齐：按位置取平面 UV（不影响纯色）
        pass
    # 重新按 loop 精准生成最终 UV（简单平面投影，适用于伞面/所有材质）
    final_uvs = []
    for face in target["faces"]:
        for vi in face:
            x, y, z = target["verts"][vi]
            if z > 2.2:
                final_uvs.append((0.5 + x / 4.4, 0.5 + y / 4.4))
            else:
                final_uvs.append((0.2 + x * 1.2, z * 0.4))

    obj = new_mesh("BeachUmbrella", target["verts"], target["faces"], mats, target["face_mats"], final_uvs)
    # 伞面与裙边双面：Blender 的 use_backface_culling 已在材质里关闭
    export_glb(out_path, [obj])


# ============================================================ 扇贝壳

def build_scallop(out_path):
    reset_scene()
    mats = [
        make_material("ShellCream", linear_rgb("#FFF0E0"), roughness=0.62, double_sided=True),
        make_material("ShellPeach", linear_rgb("#F7C8B6"), roughness=0.62, double_sided=True),
        make_material("ShellRidge", linear_rgb("#FFF8EE"), roughness=0.58, double_sided=True),
    ]
    target = {"verts": [], "faces": [], "face_mats": []}
    span = math.radians(150)
    radius = 0.34
    angular = 24
    radial_steps = 6
    ribs = 9

    top_grid = []
    bottom_grid = []
    for j in range(radial_steps + 1):
        tr = j / radial_steps
        rr = radius * tr
        top_row = []
        bot_row = []
        for i in range(angular + 1):
            u = i / angular
            a = -span / 2 + u * span
            rib = 0.5 + 0.5 * math.cos(u * math.pi * 2 * ribs)
            profile = math.sin(math.pi * min(1.0, tr * 0.94 + 0.06)) ** 0.65
            x = rr * math.sin(a)
            y = rr * math.cos(a) * 0.94
            z = 0.012 + profile * (0.035 + 0.058 * rib * (0.35 + 0.65 * tr))
            top_row.append((x, y, z))
            bot_row.append((x, y, 0.006 + profile * 0.012))
        top_grid.append(top_row)
        bottom_grid.append(bot_row)

    def add_grid(grid, flip, mat_picker):
        offset = len(target["verts"])
        for row in grid:
            target["verts"].extend(row)
        w = angular + 1
        for j in range(radial_steps):
            for i in range(angular):
                a = offset + j * w + i
                b = a + 1
                c = a + w + 1
                d = a + w
                mat = mat_picker(i, j)
                if flip:
                    target["faces"].extend([(a, d, c), (a, c, b)])
                else:
                    target["faces"].extend([(a, b, c), (a, c, d)])
                target["face_mats"].extend([mat, mat])

    def top_mat(i, j):
        u = (i + 0.5) / angular
        rib = 0.5 + 0.5 * math.cos(u * math.pi * 2 * ribs)
        if rib > 0.78:
            return 2
        return 0 if i % 2 == 0 else 1

    add_grid(top_grid, False, top_mat)
    add_grid(bottom_grid, True, lambda i, j: 0)
    # 外缘侧壁
    w = angular + 1
    top_start = 0
    bot_start = (radial_steps + 1) * w
    for i in range(angular):
        a = top_start + radial_steps * w + i
        b = a + 1
        c = bot_start + radial_steps * w + i + 1
        d = c - 1
        target["faces"].extend([(a, b, c), (a, c, d)])
        target["face_mats"].extend([1, 1])
    # 两侧边
    for i in (0, angular):
        for j in range(radial_steps):
            a = top_start + j * w + i
            b = top_start + (j + 1) * w + i
            c = bot_start + (j + 1) * w + i
            d = bot_start + j * w + i
            target["faces"].extend([(a, b, c), (a, c, d)])
            target["face_mats"].extend([0, 0])
    # 铰合小耳
    hinge = [(-0.075, -0.03, 0.02), (0.075, -0.03, 0.02), (0.05, 0.06, 0.035), (-0.05, 0.06, 0.035)]
    base = len(target["verts"])
    target["verts"].extend(hinge)
    target["faces"].append((base, base + 1, base + 2, base + 3))
    target["face_mats"].append(1)

    obj = new_mesh("ScallopShell", target["verts"], target["faces"], mats, target["face_mats"])
    export_glb(out_path, [obj])


# ============================================================ 海星

def build_starfish(out_path):
    reset_scene()
    mats = [
        make_material("StarfishCoral", linear_rgb("#F58A6B"), roughness=0.72, double_sided=True),
        make_material("StarfishTip", linear_rgb("#FFB08A"), roughness=0.72, double_sided=True),
        make_material("StarfishBump", linear_rgb("#FFD0AE"), roughness=0.7, double_sided=True),
    ]
    target = {"verts": [], "faces": [], "face_mats": []}
    n_ang = 50
    n_ring = 5
    base_radius = 0.12
    arm_len = 0.27

    def r_max(a):
        f = (0.5 + 0.5 * math.cos(5.0 * a)) ** 2.3
        return base_radius + arm_len * f

    def top_z(a, t):
        f = (0.5 + 0.5 * math.cos(5.0 * a)) ** 2.3
        dome = (1.0 - t ** 1.8) * 0.062
        ridge = 0.022 * math.sin(math.pi * t) * (0.4 + 0.6 * f)
        center_bump = 0.04 * math.exp(-(t * 4.0) ** 2)
        return 0.006 + dome + ridge + center_bump

    # 顶面网格
    center_idx = 0
    target["verts"].append((0.0, 0.0, top_z(0.0, 0.0) + 0.02))
    ring_start = []
    for ri in range(1, n_ring + 1):
        t = ri / n_ring
        ring_start.append(len(target["verts"]))
        for ai in range(n_ang):
            a = ai / n_ang * math.tau
            r = t * r_max(a)
            target["verts"].append((math.cos(a) * r, math.sin(a) * r, top_z(a, t)))

    for ai in range(n_ang):
        a1 = ai / n_ang * math.tau
        a2 = (ai + 1) / n_ang * math.tau
        i1 = ring_start[0] + ai
        i2 = ring_start[0] + (ai + 1) % n_ang
        target["faces"].append((center_idx, i1, i2))
        target["face_mats"].append(2)
    for ri in range(1, n_ring):
        s0, s1 = ring_start[ri - 1], ring_start[ri]
        for ai in range(n_ang):
            ai2 = (ai + 1) % n_ang
            a = s0 + ai
            b = s0 + ai2
            c = s1 + ai2
            d = s1 + ai
            f = (0.5 + 0.5 * math.cos(5.0 * (ai + 0.5) / n_ang * math.tau)) ** 2.3
            mat = 1 if (ri >= n_ring - 1 and f > 0.35) else 0
            target["faces"].append((a, d, c))
            target["face_mats"].append(mat)
            target["faces"].append((a, c, b))
            target["face_mats"].append(mat)

    # 底面
    bottom_center = len(target["verts"])
    target["verts"].append((0.0, 0.0, 0.0))
    bottom_ring_start = len(target["verts"])
    for ai in range(n_ang):
        a = ai / n_ang * math.tau
        r = r_max(a)
        target["verts"].append((math.cos(a) * r, math.sin(a) * r, 0.0))
    for ai in range(n_ang):
        ai2 = (ai + 1) % n_ang
        target["faces"].append((bottom_center, bottom_ring_start + ai2, bottom_ring_start + ai))
        target["face_mats"].append(0)
    # 侧壁
    top_outer = ring_start[-1]
    for ai in range(n_ang):
        ai2 = (ai + 1) % n_ang
        a = top_outer + ai
        b = top_outer + ai2
        c = bottom_ring_start + ai2
        d = bottom_ring_start + ai
        target["faces"].append((a, d, c))
        target["face_mats"].append(0)
        target["faces"].append((a, c, b))
        target["face_mats"].append(0)

    obj = new_mesh("Starfish", target["verts"], target["faces"], mats, target["face_mats"])
    export_glb(out_path, [obj])


# ============================================================ 沙滩小推车（插件市场道具）

def build_beach_cart(out_path):
    reset_scene()
    palette = [
        ("CartWoodLight", "#EAD2AC"),
        ("CartWoodMid", "#D6B88E"),
        ("CartWoodDark", "#B39168"),
        ("CartCream", "#FFF7EA"),
        ("CartCoral", "#F39B84"),
        ("CartSage", "#9CC7A3"),
        ("CartWheel", "#7C6450"),
        ("CartMint", "#BFE4D4"),
        ("CartGold", "#F2C46C"),
        ("CartTerracotta", "#DDA37E"),
    ]
    mats = [make_material(name, linear_rgb(color), roughness=0.86) for name, color in palette]
    target = {"verts": [], "faces": [], "face_mats": []}

    def add_prism(p0, p1, r0, r1, mat_idx, sides=6):
        verts, faces = prism_between(p0, p1, r0, r1, sides=sides)
        base = len(target["verts"])
        target["verts"].extend([tuple(v) for v in verts])
        for face in faces:
            target["faces"].append(tuple(base + i for i in face))
            target["face_mats"].append(mat_idx)

    # 轮组：深木色轮胎 + 奶油轮毂 + 十字辐条
    for wx in (-0.63, 0.63):
        for wy in (-0.49, 0.49):
            add_cone(target, (wx, wy, 0.23), 0.23, 0.085, "y", 6, 16)
            add_cone(target, (wx, wy, 0.23), 0.072, 0.115, "y", 3, 12)
            add_box(target, (wx, wy, 0.23), (0.36, 0.102, 0.045), 3)
            add_box(target, (wx, wy, 0.23), (0.045, 0.102, 0.36), 3)
        add_prism((wx, -0.48, 0.23), (wx, 0.48, 0.23), 0.035, 0.035, 2, sides=6)

    # 底盘 + 木板车斗
    add_box(target, (0, 0, 0.45), (1.62, 0.86, 0.08), 1)
    for side in (-1, 1):
        for k, z in enumerate((0.565, 0.705, 0.845)):
            add_box(target, (0, side * 0.41, z), (1.68, 0.045, 0.12), (k + (1 if side > 0 else 0)) % 2)
        for sx in (-1, 1):
            add_box(target, (sx * 0.82, side * 0.39, 0.71), (0.075, 0.075, 0.42), 2)
    for side in (-1, 1):
        for k, z in enumerate((0.565, 0.705, 0.845)):
            add_box(target, (side * 0.84, 0, z), (0.045, 0.78, 0.12), (k + (1 if side > 0 else 0)) % 2)
    # 侧面的奶油标牌 + 珊瑚色条
    for side in (-1, 1):
        add_box(target, (-0.06, side * 0.443, 0.72), (0.64, 0.025, 0.22), 3)
        add_box(target, (-0.06, side * 0.452, 0.72), (0.44, 0.028, 0.05), 4)

    # 台面 + 挡边
    add_box(target, (0, 0, 0.96), (1.86, 1.02, 0.07), 0)
    add_box(target, (0, 0, 0.915), (1.76, 0.94, 0.04), 2)

    # 推把
    for sy in (-1, 1):
        add_prism((0.84, sy * 0.33, 0.86), (1.21, sy * 0.36, 1.27), 0.03, 0.03, 2, sides=6)
    add_prism((1.21, -0.39, 1.27), (1.21, 0.39, 1.27), 0.042, 0.042, 0, sides=8)
    add_icosphere(target, (1.21, -0.39, 1.27), (0.052, 0.052, 0.052), 2, subdivisions=1)
    add_icosphere(target, (1.21, 0.39, 1.27), (0.052, 0.052, 0.052), 2, subdivisions=1)

    # 台面陈列：三个储物罐 + 小木盒/毛巾/点心盒 + 盆栽
    for i, (cx, color_idx) in enumerate(((-0.52, 3), (-0.16, 5), (0.20, 4))):
        add_cone(target, (cx, -0.2, 1.16), 0.13, 0.33, "z", color_idx, 12)
        add_cone(target, (cx, -0.2, 1.35), 0.14, 0.05, "z", 2, 12)
        add_cone(target, (cx, -0.2, 1.385), 0.035, 0.05, "z", 8, 8)
        add_box(target, (cx, -0.335, 1.17), (0.13, 0.02, 0.1), 3)

    # 左边小木盒 + 叠好的毛巾
    add_box(target, (-0.56, 0.24, 1.085), (0.46, 0.38, 0.22), 2)
    add_box(target, (-0.56, 0.24, 1.215), (0.36, 0.13, 0.045), 3)
    add_box(target, (-0.56, 0.24, 1.26), (0.35, 0.12, 0.045), 4)
    add_cone(target, (-0.56, 0.24, 1.335), 0.075, 0.36, "x", 3, 12)

    # 中间小书/点心盒
    add_box(target, (-0.12, 0.27, 1.045), (0.28, 0.22, 0.05), 7)
    add_box(target, (-0.11, 0.27, 1.095), (0.26, 0.2, 0.05), 4)
    add_box(target, (-0.12, 0.27, 1.145), (0.2, 0.17, 0.05), 3)

    # 右边叠盒
    add_box(target, (0.58, 0.22, 1.07), (0.34, 0.28, 0.14), 4)
    add_box(target, (0.58, 0.22, 1.195), (0.3, 0.24, 0.11), 7)
    add_box(target, (0.58, 0.22, 1.3), (0.24, 0.2, 0.09), 3)
    add_box(target, (0.58, 0.06, 1.195), (0.2, 0.025, 0.05), 8)

    # 盆栽
    add_cone(target, (0.62, -0.26, 1.095), 0.105, 0.2, "z", 9, 12)
    add_cone(target, (0.62, -0.26, 1.195), 0.112, 0.035, "z", 2, 12)
    for k in range(6):
        a = k / 6 * math.tau + 0.3
        tip = (0.62 + math.cos(a) * 0.13, -0.26 + math.sin(a) * 0.13, 1.2 + 0.22 + (k % 2) * 0.07)
        add_prism((0.62, -0.26, 1.19), tip, 0.055, 0.008, 5 if k % 2 else 7, sides=4)
    add_prism((0.62, -0.26, 1.19), (0.62, -0.26, 1.49), 0.05, 0.008, 5, sides=4)

    obj = new_mesh("BeachCart", target["verts"], target["faces"], mats, target["face_mats"])
    export_glb(out_path, [obj])


def build_custom_models(out_dir):
    out_dir = Path(out_dir)
    build_palm(out_dir / "palm_tree.glb")
    build_umbrella(out_dir / "beach_umbrella.glb")
    build_scallop(out_dir / "shell_scallop.glb")
    build_starfish(out_dir / "starfish.glb")
    build_beach_cart(out_dir / "beach_cart.glb")