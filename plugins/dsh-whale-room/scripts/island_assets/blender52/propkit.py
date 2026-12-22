"""晴海小岛 v0.10 Blender 5.2 资产构建工具（headless bpy）。

约定：所有入参使用 three.js 坐标（X 右 / Y 上 / Z 朝向镜头外）与 three.js 欧拉角（'XYZ'）。
写入 Blender 时统一换算：B(x, y, z) = (x, -z, y)（即绕 X 轴 +90°），
旋转用四元数共轭 q_b = Rx90 · q_js · Rx90⁻¹，导出 glTF（+Y up）后回到 three.js 坐标一致。

流程对齐 blender-skills：
  blender-core（run_in_blender.py → env_report）
  blender-scene-setup / hardsurface-modeling（倒角 + 加权法线 midpoly 栈）
  blender-pbr-materials（Principled BSDF：base color / roughness / metallic / alpha / emission）
  blender-game-optimization（mesh_stats 三角面预算）
  blender-export-pipelines（export_asset 同款 GLB 参数 + check_export 回读校验）
  blender-asset-qa（qa_check + review_shots 多角度接触表）
"""
import math
from pathlib import Path

import bmesh
import bpy
from mathutils import Matrix, Quaternion, Vector

RX90 = Matrix.Rotation(math.radians(90), 4, "X")
RX90_Q = Quaternion((1.0, 0.0, 0.0), math.radians(90))
RX90_Q_INV = RX90_Q.inverted()


def lin_rgb(hex_color):
    """#RRGGBB（sRGB）→ 场景线性 RGB。"""
    v = hex_color.lstrip("#")
    out = []
    for i in (0, 2, 4):
        c = int(v[i:i + 2], 16) / 255.0
        out.append(c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4)
    return tuple(out)


def hex_rgb(value):
    """支持 0xRRGGBB 整数或 '#RRGGBB' 字符串。"""
    if isinstance(value, str):
        return lin_rgb(value)
    return lin_rgb(f"#{value:06x}")


def js_quat(rot):
    """three.js Euler('XYZ') 四元数：q = qx · qy · qz（与 three.js makeRotationFromEuler 一致）。"""
    rx, ry, rz = rot
    return Quaternion((1, 0, 0), rx) @ Quaternion((0, 1, 0), ry) @ Quaternion((0, 0, 1), rz)


def b_point(p):
    """three.js 位置 → Blender 位置。"""
    return Vector((p[0], -p[2], p[1]))


def reset_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scn = bpy.context.scene
    scn.unit_settings.system = "METRIC"
    scn.unit_settings.scale_length = 1.0


class Builder:
    def __init__(self):
        self.mats = {}
        self.pending = []
        self.nodes = {}
        self._stack = [Matrix.Identity(4)]  # three.js 空间矩阵栈
        self._counter = 0

    # ------------------------------------------------------------ 材质
    def mat(self, name, color, rough=0.86, metal=0.0, alpha=1.0, emis=None, emis_strength=1.0, double_sided=False):
        if name in self.mats:
            return self.mats[name]
        m = bpy.data.materials.new(name)
        m.use_nodes = True
        bsdf = next(n for n in m.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
        bsdf.inputs["Base Color"].default_value = (*hex_rgb(color), 1.0)
        bsdf.inputs["Roughness"].default_value = rough
        bsdf.inputs["Metallic"].default_value = metal
        if alpha < 1.0:
            bsdf.inputs["Alpha"].default_value = alpha
            try:
                m.surface_render_method = "BLENDED"
            except Exception:
                pass
            try:
                m.blend_method = "BLEND"
            except Exception:
                pass
        if emis is not None:
            bsdf.inputs["Emission Color"].default_value = (*hex_rgb(emis), 1.0)
            bsdf.inputs["Emission Strength"].default_value = emis_strength
        m.use_backface_culling = not double_sided
        # Workbench / review_shots --mode material 读取的视口属性
        m.diffuse_color = (*hex_rgb(color), alpha)
        m.roughness = rough
        m.metallic = metal
        self.mats[name] = m
        return m

    # ------------------------------------------------------------ 变换栈
    def push(self, pos=(0, 0, 0), rot=(0, 0, 0)):
        local = Matrix.Translation(Vector(pos)) @ js_quat(rot).to_matrix().to_4x4()
        self._stack.append(self._stack[-1] @ local)

    def pop(self):
        self._stack.pop()

    # ------------------------------------------------------------ 内部：提交几何
    def _next_name(self, prefix):
        self._counter += 1
        return f"{prefix}_{self._counter:03d}"

    def _emit(self, bm, mat, prefix="p", bevel=0.0, seg=2, bevel_angle=30.0, smooth=True, name=None, bevel_origin=None):
        # 局部（three.js 坐标）→ 栈空间 → Blender 空间：world_b = RX90 · (stack_js · p_js)
        m = RX90 @ self._stack[-1]
        bmesh.ops.transform(bm, matrix=m, verts=bm.verts)
        # v0.11：按世界坐标做盒投影 UV（1 UV 单位 = 1 米），供 three.js 按材质名挂细节/花色贴图
        bm.normal_update()
        uv_layer = bm.loops.layers.uv.get("UVMap") or bm.loops.layers.uv.new("UVMap")
        for f in bm.faces:
            nx, ny, nz = abs(f.normal.x), abs(f.normal.y), abs(f.normal.z)
            for loop in f.loops:
                co = loop.vert.co
                if nz >= nx and nz >= ny:
                    u, v = co.x, co.y
                elif ny >= nx:
                    u, v = co.x, co.z
                else:
                    u, v = co.y, co.z
                loop[uv_layer].uv = (u, v)
        if bevel_origin is not None:
            # 以真实世界坐标的原始尺寸估算倒角宽度（栈里带缩放时用）
            pass
        me = bpy.data.meshes.new(name or self._next_name(prefix))
        bm.to_mesh(me)
        bm.free()
        ob = bpy.data.objects.new(me.name, me)
        bpy.context.collection.objects.link(ob)
        me.materials.append(mat)
        for poly in me.polygons:
            poly.use_smooth = smooth
        if bevel and bevel > 0:
            bev = ob.modifiers.new("V10Bevel", "BEVEL")
            bev.width = bevel
            bev.segments = seg
            bev.limit_method = "ANGLE"
            bev.angle_limit = math.radians(bevel_angle)
            bev.use_clamp_overlap = True
            bev.miter_outer = "MITER_ARC"
            bev.harden_normals = True
            wn = ob.modifiers.new("V10WeightedNormal", "WEIGHTED_NORMAL")
            wn.mode = "FACE_AREA"
            wn.weight = 50
            wn.keep_sharp = True
            with bpy.context.temp_override(object=ob, active_object=ob, selected_objects=[ob],
                                           selected_editable_objects=[ob]):
                r1 = bpy.ops.object.modifier_apply(modifier="V10Bevel")
                r2 = bpy.ops.object.modifier_apply(modifier="V10WeightedNormal")
            if r1 != {"FINISHED"} or r2 != {"FINISHED"}:
                raise RuntimeError(f"modifier apply failed on {ob.name}: {r1} {r2}")
        self.pending.append(ob)
        return ob

    # ------------------------------------------------------------ 基础几何
    def box(self, size, pos, mat, rot=(0, 0, 0), bevel=None, seg=None, smooth=True, name=None):
        """BoxGeometry(sx, sy, sz) 居中于 pos。"""
        sx, sy, sz = size
        bm = bmesh.new()
        bmesh.ops.create_cube(bm, size=1.0)
        bmesh.ops.scale(bm, vec=(sx, sy, sz), verts=bm.verts)
        if bevel is None:
            bevel = min(0.035, max(0.010, min(sx, sy, sz) * 0.16))
        if seg is None:
            seg = 2 if min(sx, sy, sz) >= 0.4 else 1
        local = Matrix.Translation(Vector(pos)) @ js_quat(rot).to_matrix().to_4x4()
        self._stack.append(self._stack[-1] @ local)
        try:
            return self._emit(bm, mat, prefix="box", bevel=bevel, seg=seg, smooth=smooth, name=name)
        finally:
            self._stack.pop()

    def boxb(self, x0, x1, y0, y1, z0, z1, mat, **kw):
        return self.box((x1 - x0, y1 - y0, z1 - z0), ((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2), mat, **kw)

    def cyl(self, r_top, r_bot, h, pos, mat, rot=(0, 0, 0), sides=12, bevel=None, seg=None, smooth=True, name=None, scale=(1, 1, 1)):
        """CylinderGeometry(r_top, r_bot, h, sides)：沿 +Y，顶半径 r_top 在 +Y。"""
        bm = bmesh.new()
        bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=False, segments=sides, radius1=r_bot, radius2=r_top, depth=h)
        # create_cone 沿 Z：底 -Z=r_bot，顶 +Z=r_top；绕 X 转 -90° 把 +Z 对到 +Y
        bmesh.ops.transform(bm, matrix=Matrix.Rotation(math.radians(-90), 4, "X"), verts=bm.verts)
        if scale != (1, 1, 1):
            bmesh.ops.scale(bm, vec=scale, verts=bm.verts)
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        rmax = max(r_top, r_bot)
        if bevel is None:
            bevel = 0.0 if rmax < 1e-6 else min(0.03, max(0.008, min(h, rmax * 2) * 0.14))
        if seg is None:
            seg = 1
        local = Matrix.Translation(Vector(pos)) @ js_quat(rot).to_matrix().to_4x4()
        self._stack.append(self._stack[-1] @ local)
        try:
            return self._emit(bm, mat, prefix="cyl", bevel=bevel, seg=seg, bevel_angle=46.0, smooth=smooth, name=name)
        finally:
            self._stack.pop()

    def cone(self, r, h, pos, mat, rot=(0, 0, 0), sides=6, bevel=0.0, seg=1, smooth=True, name=None, scale=(1, 1, 1)):
        """ConeGeometry(r, h, sides)：顶点在 +Y，底面半径 r 在 -Y。"""
        bm = bmesh.new()
        bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=True, segments=sides, radius1=r, radius2=0.0, depth=h)
        bmesh.ops.transform(bm, matrix=Matrix.Rotation(math.radians(-90), 4, "X"), verts=bm.verts)
        if scale != (1, 1, 1):
            bmesh.ops.scale(bm, vec=scale, verts=bm.verts)
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        local = Matrix.Translation(Vector(pos)) @ js_quat(rot).to_matrix().to_4x4()
        self._stack.append(self._stack[-1] @ local)
        try:
            return self._emit(bm, mat, prefix="cone", bevel=bevel, seg=seg, smooth=smooth, name=name)
        finally:
            self._stack.pop()

    def sphere(self, r, pos, mat, scale=(1, 1, 1), rot=(0, 0, 0), u=10, v=7, smooth=True, name=None):
        bm = bmesh.new()
        bmesh.ops.create_uvsphere(bm, u_segments=u, v_segments=v, radius=r)
        bmesh.ops.scale(bm, vec=scale, verts=bm.verts)
        local = Matrix.Translation(Vector(pos)) @ js_quat(rot).to_matrix().to_4x4()
        self._stack.append(self._stack[-1] @ local)
        try:
            return self._emit(bm, mat, prefix="sph", bevel=0.0, smooth=smooth, name=name)
        finally:
            self._stack.pop()

    def ico(self, r, pos, mat, scale=(1, 1, 1), rot=(0, 0, 0), subdiv=1, smooth=True, name=None):
        bm = bmesh.new()
        bmesh.ops.create_icosphere(bm, subdivisions=subdiv, radius=r)
        bmesh.ops.scale(bm, vec=scale, verts=bm.verts)
        local = Matrix.Translation(Vector(pos)) @ js_quat(rot).to_matrix().to_4x4()
        self._stack.append(self._stack[-1] @ local)
        try:
            return self._emit(bm, mat, prefix="ico", bevel=0.0, smooth=smooth, name=name)
        finally:
            self._stack.pop()

    def hemi(self, r, pos, mat, scale=(1, 1, 1), rot=(0, 0, 0), u=10, v=6, smooth=True, name=None):
        """上半球壳（SphereGeometry(r, u, v, 0, 2π, 0, π/2)）：圆顶朝 +Y、开口朝 -Y。"""
        bm = bmesh.new()
        bmesh.ops.create_uvsphere(bm, u_segments=u, v_segments=v, radius=r)
        # create_uvsphere 极点沿 Z：删掉 z<0 的下半球，留上半球壳（极点 +Z）
        dead = [vv for vv in bm.verts if vv.co.z < -1e-5]
        bmesh.ops.delete(bm, geom=dead, context="VERTS")
        # 极点 +Z → +Y
        bmesh.ops.transform(bm, matrix=Matrix.Rotation(math.radians(-90), 4, "X"), verts=bm.verts)
        bmesh.ops.scale(bm, vec=scale, verts=bm.verts)
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        local = Matrix.Translation(Vector(pos)) @ js_quat(rot).to_matrix().to_4x4()
        self._stack.append(self._stack[-1] @ local)
        try:
            return self._emit(bm, mat, prefix="hemi", bevel=0.0, smooth=smooth, name=name)
        finally:
            self._stack.pop()

    def torus(self, R, r, pos, mat, rot=(0, 0, 0), arc=math.tau, major=16, minor=6, smooth=True, name=None):
        """TorusGeometry(R, r, minor, major, arc)：位于 XY 平面、绕 Z 轴。"""
        bm = bmesh.new()
        closed = abs(arc - math.tau) < 1e-6
        n_major = major if closed else max(3, major)
        rings = n_major + (0 if closed else 1)
        vgrid = []
        for i in range(rings):
            a = (i / n_major) * arc
            ca, sa = math.cos(a), math.sin(a)
            ring = []
            for j in range(minor):
                b = (j / minor) * math.tau
                cb, sb = math.cos(b), math.sin(b)
                ring.append(bm.verts.new(((R + r * cb) * ca, (R + r * cb) * sa, r * sb)))
            vgrid.append(ring)
        seg_count = n_major if closed else n_major
        for i in range(seg_count):
            a_ring = vgrid[i]
            b_ring = vgrid[(i + 1) % rings] if closed else vgrid[i + 1]
            for j in range(minor):
                j2 = (j + 1) % minor
                bm.faces.new((a_ring[j], a_ring[j2], b_ring[j2], b_ring[j]))
        if not closed:
            # 弧段两端封口
            bm.faces.new(list(reversed(vgrid[0])))
            bm.faces.new(vgrid[-1])
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        local = Matrix.Translation(Vector(pos)) @ js_quat(rot).to_matrix().to_4x4()
        self._stack.append(self._stack[-1] @ local)
        try:
            return self._emit(bm, mat, prefix="tor", bevel=0.0, smooth=smooth, name=name)
        finally:
            self._stack.pop()

    def between(self, a, b, r, mat, r2=None, sides=6, bevel=0.0, name=None):
        """两点之间的圆柱（leisure.js cylinderBetween）。"""
        va, vb = Vector(a), Vector(b)
        d = vb - va
        length = d.length
        if length < 1e-6:
            return None
        r_top = r if r2 is None else r2
        bm = bmesh.new()
        bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=False, segments=sides, radius1=r, radius2=r_top, depth=length)
        bmesh.ops.transform(bm, matrix=Matrix.Rotation(math.radians(-90), 4, "X"), verts=bm.verts)
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        q = Vector((0, 1, 0)).rotation_difference(d.normalized())
        mid = (va + vb) * 0.5
        bmesh.ops.transform(bm, matrix=Matrix.Translation(mid) @ q.to_matrix().to_4x4(), verts=bm.verts)
        return self._emit(bm, mat, prefix="rod", bevel=bevel, seg=1, smooth=True, name=name)

    def poly(self, corners_js, faces, mat, smooth=True, name=None):
        """自定义多边形网格（three.js 局部坐标）。"""
        bm = bmesh.new()
        verts = [bm.verts.new(tuple(c)) for c in corners_js]
        for f in faces:
            bm.faces.new([verts[i] for i in f])
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        return self._emit(bm, mat, prefix="poly", bevel=0.0, smooth=smooth, name=name)

    # ------------------------------------------------------------ 合并 / 命名 / 层级
    def finalize(self, name, pivot=(0, 0, 0), parent=None):
        """把自上次 finalize 以来的零件合并成一个网格对象，并把原点挪到 pivot（three.js 坐标）。"""
        parts = self.pending
        if not parts:
            raise RuntimeError(f"{name}: no parts to finalize")
        self.pending = []
        bpy.context.view_layer.update()
        if len(parts) > 1:
            with bpy.context.temp_override(object=parts[0], active_object=parts[0],
                                           selected_objects=parts, selected_editable_objects=parts):
                res = bpy.ops.object.join()
            if res != {"FINISHED"}:
                raise RuntimeError(f"join failed for {name}: {res}")
        ob = parts[0]
        ob.name = name
        ob.data.name = name
        # 原点移到 pivot：先把顶点平移到 -pivot，再把对象放到 pivot
        bp = b_point(pivot)
        if bp.length > 1e-9:
            ob.data.transform(Matrix.Translation(-bp))
            ob.location = bp
        else:
            ob.location = (0, 0, 0)
        ob.rotation_mode = "QUATERNION"
        ob.rotation_quaternion = (1, 0, 0, 0)
        if parent is not None:
            bpy.context.view_layer.update()
            pm = parent.matrix_world.copy()
            bpy.context.view_layer.update()
            world = ob.matrix_world.copy()
            ob.parent = parent
            ob.matrix_parent_inverse = pm.inverted()
            ob.matrix_world = world
        bpy.context.view_layer.update()
        self.nodes[name] = ob
        return ob

    def empty(self, name, pos=(0, 0, 0), rot=(0, 0, 0), parent=None):
        ob = bpy.data.objects.new(name, None)
        ob.empty_display_size = 0.2
        bpy.context.collection.objects.link(ob)
        ob.rotation_mode = "QUATERNION"
        ob.rotation_quaternion = RX90_Q @ js_quat(rot) @ RX90_Q_INV
        ob.location = b_point(pos)
        if parent is not None:
            bpy.context.view_layer.update()
            pm = parent.matrix_world.copy()
            world = ob.matrix_world.copy()
            ob.parent = parent
            ob.matrix_parent_inverse = pm.inverted()
            ob.matrix_world = world
        bpy.context.view_layer.update()
        self.nodes[name] = ob
        return ob

    def attach(self, child, parent, pos=(0, 0, 0), rot=(0, 0, 0)):
        """把已 finalize 的节点挂到父节点下：pos/rot 是相对父节点的 three.js 局部变换。

        glTF 导出后子节点 local = T(pos)·R(q_js)，three.js 里可直接改 child.rotation.* 做动画。
        """
        child.parent = parent
        child.matrix_parent_inverse = Matrix.Identity(4)
        child.location = b_point(pos)
        child.rotation_mode = "QUATERNION"
        child.rotation_quaternion = RX90_Q @ js_quat(rot) @ RX90_Q_INV
        bpy.context.view_layer.update()
        return child
    def export_glb(self, path):
        path = Path(path)
        path.parent.mkdir(parents=True, exist_ok=True)
        bpy.ops.object.select_all(action="DESELECT")
        all_objs = [o for o in bpy.context.scene.objects if o.type in {"MESH", "EMPTY"}]
        for o in all_objs:
            o.select_set(True)
        bpy.context.view_layer.objects.active = all_objs[0]
        bpy.ops.export_scene.gltf(
            filepath=str(path),
            use_selection=True,
            export_format="GLB",
            export_yup=True,
            export_apply=True,
            export_texcoords=True,
            export_normals=True,
            export_tangents=False,
            export_materials="EXPORT",
            export_image_format="AUTO",
            export_animations=False,
            export_extras=False,
            export_cameras=False,
            export_lights=False,
        )
        return path

    def save_blend(self, path):
        path = Path(path)
        path.parent.mkdir(parents=True, exist_ok=True)
        bpy.ops.wm.save_as_mainfile(filepath=str(path), copy=True)
        return path