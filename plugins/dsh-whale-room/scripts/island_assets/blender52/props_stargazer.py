"""晴海小岛 v0.15 · 沙丘观星木阁（Stargazer Pavilion）Blender 5.2 GLB 资产。

对应 docs/island-redesign/v14-buildings-proposal.md 的 B 案：
  · 架高圆形木平台（16 条木板 + 边梁 + 短台阶），8 根细木柱四面通透；
  · 贝壳状镂空木格穹顶：8 根主肋 + 8 根次肋 + 3 道环形檩条 + 黄铜天窗环（顶部开窗可看星空）；
  · 可转动黄铜望远镜（Star_Telescope，绕 Y 扫掠 / 俯仰）；
  · 星图圆桌（桌面星图画布由 three.js 叠加）+ 罗盘指针（Star_CompassNeedle）；
  · 条纹 / 热带布面圆坐垫、藤编坐墩、毛毯篮、小盆栽、贝壳；
  · 环绕柱顶的暖色灯串、落地灯球、吊挂月牙（Star_Moon）、壳片风铃（Star_Chime0..3）。

用法（仓库根）：
  & "E:\\my-project\\.tools\\blender-5.2.2-windows-x64\\blender.exe" --background --factory-startup ^
      --python-exit-code 1 -P plugins/dsh-whale-room/scripts/island_assets/blender52/build_v10_props.py ^
      -- --only stargazer
"""
import math

from propkit import Builder

TAU = math.tau
PI = math.pi

WOOD_LIGHT = 0xE8CC9E
WOOD_MID = 0xD5B07E
WOOD_DARK = 0xB98D5B
WOOD_DEEP = 0x9D7447
ROPE = 0xD8C19A

DECK_R = 2.5
DECK_T = 0.36
POST_R = 2.25
POST_TOP = 2.64
TEL = (-0.58, DECK_T, -0.62)
TBL = (1.34, DECK_T, 0.26)
TBL_TOP = DECK_T + 0.70


def _potted_plant(b, x, y, z, s, pot_mat, leaf_a, leaf_b, leaves=7):
    b.push((x, y, z))
    b.cyl(0.16 * s, 0.115 * s, 0.25 * s, (0, 0.125 * s, 0), pot_mat, sides=10, bevel=0.02)
    b.torus(0.16 * s, 0.018 * s, (0, 0.245 * s, 0), pot_mat, rot=(PI / 2, 0, 0), major=16, minor=5)
    for i in range(leaves):
        a = (i / leaves) * TAU + 0.35
        r = 0.07 * s if i else 0.0
        b.cone(
            0.055 * s, (0.36 if i % 2 else 0.28) * s,
            (math.cos(a) * r, (0.40 if i % 2 else 0.36) * s, math.sin(a) * r),
            leaf_a if i % 2 else leaf_b,
            rot=(math.sin(a) * 0.58, 0, -math.cos(a) * 0.58),
            sides=4,
        )
    b.pop()


def build_stargazer():
    b = Builder()
    light = b.mat("Stargazer_WoodLight", WOOD_LIGHT, 0.86)
    mid = b.mat("Stargazer_WoodMid", WOOD_MID, 0.88)
    dark = b.mat("Stargazer_WoodDark", WOOD_DARK, 0.90)
    deep = b.mat("Stargazer_WoodDeep", WOOD_DEEP, 0.92)
    rope = b.mat("Stargazer_Rope", ROPE, 0.95)
    brass = b.mat("Stargazer_Brass", 0xE0B86E, 0.30, 0.45)
    brass_dark = b.mat("Stargazer_BrassDark", 0xB88B47, 0.38, 0.38)
    lens = b.mat("Stargazer_Lens", 0x35587A, 0.16, 0.38, emis=0x9ED8FF, emis_strength=0.55)
    bulb = b.mat("Stargazer_Bulb", 0xFFE2A8, 0.38, emis=0xFFD08A, emis_strength=1.22)
    globe = b.mat("Stargazer_GlobeGlow", 0xFFE9BC, 0.32, emis=0xFFD68A, emis_strength=1.12)
    moon_glow = b.mat("Stargazer_MoonGlow", 0xFFE7AE, 0.42, emis=0xFFD58A, emis_strength=1.15)
    cushion_a = b.mat("Stargazer_CushionStripe", 0xF2E3C6, 0.92)
    cushion_b = b.mat("Stargazer_CushionTropical", 0xF4E2CF, 0.92)
    cushion_cream = b.mat("Stargazer_CushionCream", 0xF8F0E0, 0.93)
    wicker = b.mat("Stargazer_Basket", 0xD8B88A, 0.90)
    terracotta = b.mat("Stargazer_Terracotta", 0xD58C6D, 0.85)
    leaf_a = b.mat("Stargazer_LeafA", 0x6F9E62, 0.82)
    leaf_b = b.mat("Stargazer_LeafB", 0x87B674, 0.82)
    parchment = b.mat("Stargazer_Parchment", 0xF1E3C4, 0.88)
    chart_navy = b.mat("Stargazer_ChartNavy", 0x1B3654, 0.72)
    shell_a = b.mat("Stargazer_ShellA", 0xFFF0E0, 0.62)
    shell_b = b.mat("Stargazer_ShellB", 0xF7CDB9, 0.64)
    shell_c = b.mat("Stargazer_ShellC", 0xBFE6DD, 0.64)
    red = b.mat("Stargazer_Red", 0xE36F5C, 0.6)
    cream = b.mat("Stargazer_Cream", 0xF5F0DF, 0.6)

    # ---------- 圆形架高木平台：逐条木板按圆弦裁切 + 边梁 + 底部支脚 ----------
    rows = 15
    step = (2 * DECK_R) / rows
    inset_r = DECK_R - 0.07
    for i in range(rows):
        zc = -DECK_R + (i + 0.5) * step
        half = math.sqrt(max(0.0, inset_r * inset_r - zc * zc))
        if half < 0.22:
            continue
        # 每条木板在中间断开成两段（接缝错位），读作手工拼板
        seam = -0.95 + ((i * 53) % 7) * 0.27
        wood_mat = light if i % 3 else mid
        if seam > -half + 0.35 and seam < half - 0.35:
            left_len = seam + half
            right_len = half - seam
            b.box((left_len - 0.012, 0.10, step - 0.022), (-half + left_len / 2, DECK_T - 0.05, zc), wood_mat, bevel=0.014, seg=1)
            b.box((right_len - 0.012, 0.10, step - 0.022), (seam + right_len / 2, DECK_T - 0.05, zc), mid if i % 3 else light, bevel=0.014, seg=1)
        else:
            b.box((half * 2, 0.10, step - 0.022), (0, DECK_T - 0.05, zc), wood_mat, bevel=0.014, seg=1)
    # 外圈边梁（双层木环）
    b.torus(DECK_R, 0.075, (0, DECK_T - 0.045, 0), dark, rot=(PI / 2, 0, 0), major=48, minor=6)
    b.torus(DECK_R - 0.10, 0.042, (0, DECK_T - 0.13, 0), deep, rot=(PI / 2, 0, 0), major=44, minor=5)
    # 平台下横梁 + 短支脚（架高感，四面看得到镂空）
    for z in (-1.45, 0.0, 1.45):
        b.box((4.2, 0.12, 0.14), (0, 0.22, z), dark, bevel=0.02)
    for x in (-1.35, 1.35):
        b.box((0.14, 0.12, 4.0), (x, 0.19, 0), mid, bevel=0.02)
    for i in range(6):
        a = (i / 6) * TAU + PI / 6
        b.cyl(0.09, 0.115, 0.28, (math.cos(a) * 1.86, 0.14, math.sin(a) * 1.86), mid if i % 2 else dark, sides=10, bevel=0.02)
    b.cyl(0.12, 0.15, 0.28, (0, 0.14, 0), deep, sides=10, bevel=0.02)
    # 正面两级短台阶（宽 1.6m，0.12m 一级；正对镜头，人物可走上来）
    for top, zc in ((0.24, 2.67), (0.12, 3.00)):
        for sx in (-0.41, 0.41):
            b.box((0.79, top, 0.30), (sx, top / 2, zc), light if zc > 2.8 else mid, bevel=0.018, seg=2)
        b.box((1.62, 0.045, 0.035), (0, top - 0.02, zc + 0.155), dark, bevel=0.01, seg=1)
    for sx in (-0.84, 0.84):
        b.between((sx, 0.33, 2.44), (sx, 0.03, 3.14), 0.05, dark, sides=6, bevel=0.01)

    # ---------- 8 根细木柱（正前方留 45° 入口）：石墩 + 柱帽 + 顶部环梁 ----------
    post_angles = [PI / 8 + (i / 8) * TAU for i in range(8)]
    post_h = POST_TOP - DECK_T
    for i, a in enumerate(post_angles):
        px, pz = math.cos(a) * POST_R, math.sin(a) * POST_R
        b.box((0.12, post_h, 0.12), (px, DECK_T + post_h / 2, pz), light if i % 2 else mid, rot=(0, -a, 0), bevel=0.026, seg=2)
        b.box((0.20, 0.11, 0.20), (px, DECK_T + 0.055, pz), dark, rot=(0, -a, 0), bevel=0.022)
        b.box((0.17, 0.09, 0.17), (px, POST_TOP - 0.045, pz), deep, rot=(0, -a, 0), bevel=0.022)
        b.sphere(0.055, (px, POST_TOP + 0.04, pz), brass, u=8, v=6)
        # 柱脚外侧小斜撑（指向圆心）
        b.between((px * 0.88, DECK_T + 0.08, pz * 0.88), (px * 0.97, DECK_T + 0.58, pz * 0.97), 0.038, dark, sides=6, bevel=0.008)
    b.torus(POST_R, 0.058, (0, POST_TOP - 0.12, 0), dark, rot=(PI / 2, 0, 0), major=44, minor=6)
    b.torus(POST_R, 0.034, (0, POST_TOP - 0.36, 0), mid, rot=(PI / 2, 0, 0), major=44, minor=5)

    # ---------- 贝壳状镂空木格穹顶：主肋 / 次肋 / 环形檩条 / 天窗环 ----------
    main_profile = [(2.25, 2.62), (2.19, 3.04), (1.97, 3.38), (1.52, 3.66), (0.62, 3.84)]
    sec_profile = [(2.25, 2.66), (2.10, 3.05), (1.82, 3.38), (1.33, 3.64), (0.62, 3.84)]
    for i, a in enumerate(post_angles):
        ca, sa = math.cos(a), math.sin(a)
        for k in range(len(main_profile) - 1):
            r0, y0 = main_profile[k]
            r1, y1 = main_profile[k + 1]
            b.between(
                (ca * r0, y0, sa * r0), (ca * r1, y1, sa * r1),
                0.052 - k * 0.004, light if i % 2 else mid, r2=0.050 - k * 0.004, sides=8, bevel=0.010,
            )
    for i in range(8):
        a = post_angles[i] + PI / 8
        ca, sa = math.cos(a), math.sin(a)
        for k in range(len(sec_profile) - 1):
            r0, y0 = sec_profile[k]
            r1, y1 = sec_profile[k + 1]
            b.between(
                (ca * r0, y0, sa * r0), (ca * r1, y1, sa * r1),
                0.030, mid if i % 2 else dark, sides=6,
            )
    for R, y, mat, tube in ((2.19, 3.04, dark, 0.034), (1.97, 3.38, light, 0.030), (1.52, 3.66, mid, 0.028)):
        b.torus(R, tube, (0, y, 0), mat, rot=(PI / 2, 0, 0), major=44, minor=5)
    # 斜向编织细木条（中上两圈交错，像贝壳/藤篮的经纬，不遮挡天窗与四面通透）
    for i in range(8):
        a0 = post_angles[i]
        a1 = post_angles[(i + 1) % 8]
        for k in (1, 2):
            r0, y0 = main_profile[k]
            r1, y1 = main_profile[k + 1]
            b.between(
                (math.cos(a0) * r0, y0, math.sin(a0) * r0),
                (math.cos(a1) * r1, y1, math.sin(a1) * r1),
                0.020, light if (i + k) % 2 else dark, sides=6,
            )
    b.torus(0.62, 0.056, (0, 3.84, 0), brass, rot=(PI / 2, 0, 0), major=32, minor=7)
    # 天窗环下挂 4 颗小铜星（不遮挡）
    for i in range(4):
        a = PI / 4 + i * PI / 2
        sx, sz = math.cos(a) * 0.56, math.sin(a) * 0.56
        b.sphere(0.035, (sx, 3.77, sz), brass_dark, u=8, v=6)

    # ---------- 环绕灯串：8 段垂弧麻绳 + 24 颗暖光灯泡 ----------
    swag_y = 2.42
    sag = 0.24
    for i in range(8):
        a0 = post_angles[i]
        a1 = post_angles[(i + 1) % 8]
        p0 = (math.cos(a0) * (POST_R - 0.03), swag_y, math.sin(a0) * (POST_R - 0.03))
        p1 = (math.cos(a1) * (POST_R - 0.03), swag_y, math.sin(a1) * (POST_R - 0.03))
        ctrl = ((p0[0] + p1[0]) / 2, swag_y - sag * 2, (p0[2] + p1[2]) / 2)
        pts = []
        for k in range(7):
            t = k / 6
            u = 1 - t
            pts.append((
                u * u * p0[0] + 2 * u * t * ctrl[0] + t * t * p1[0],
                u * u * p0[1] + 2 * u * t * ctrl[1] + t * t * p1[1],
                u * u * p0[2] + 2 * u * t * ctrl[2] + t * t * p1[2],
            ))
        for k in range(6):
            b.between(pts[k], pts[k + 1], 0.011, rope, sides=5)
        for t in (0.22, 0.5, 0.78):
            u = 1 - t
            bx = u * u * p0[0] + 2 * u * t * ctrl[0] + t * t * p1[0]
            by = u * u * p0[1] + 2 * u * t * ctrl[1] + t * t * p1[1]
            bz = u * u * p0[2] + 2 * u * t * ctrl[2] + t * t * p1[2]
            b.cyl(0.022, 0.026, 0.06, (bx, by - 0.035, bz), brass_dark, sides=6, bevel=0.006)
            b.sphere(0.050, (bx, by - 0.10, bz), bulb, u=10, v=7)

    # ---------- 望远镜三脚架（静态）；镜筒节点单独 finalize ----------
    tx, ty, tz = TEL
    apex = (tx, ty + 1.24, tz)
    for i in range(3):
        a = PI / 2 + (i / 3) * TAU
        foot = (tx + math.cos(a) * 0.40, 0.02, tz + math.sin(a) * 0.40)
        b.between(foot, apex, 0.034, brass_dark if i % 2 else brass, r2=0.026, sides=8, bevel=0.006)
        b.sphere(0.05, (foot[0], 0.035, foot[2]), brass_dark, u=8, v=6)
    b.torus(0.20, 0.018, (tx, ty + 0.40, tz), rope, rot=(PI / 2, 0, 0), major=18, minor=5)
    b.sphere(0.105, apex, brass, u=12, v=8)
    b.cyl(0.045, 0.055, 0.12, (tx, ty + 1.31, tz), brass_dark, sides=10, bevel=0.012)
    # 观测凳（小圆木凳在望远镜旁）
    b.cyl(0.20, 0.18, 0.055, (tx + 0.66, ty + 0.48, tz + 0.22), light, sides=14, bevel=0.02)
    for i in range(3):
        a = PI / 6 + i * TAU / 3
        b.between((tx + 0.66, ty + 0.46, tz + 0.22), (tx + 0.66 + math.cos(a) * 0.16, ty, tz + 0.22 + math.sin(a) * 0.16), 0.028, dark, sides=6)

    # ---------- 星图圆桌（静态桌体）+ 罗盘 ----------
    wx, wy, wz = TBL
    b.cyl(0.38, 0.42, 0.06, (wx, wy + 0.03, wz), dark, sides=20, bevel=0.02)
    b.cyl(0.075, 0.10, 0.60, (wx, wy + 0.35, wz), mid, sides=12, bevel=0.018)
    b.cyl(0.50, 0.50, 0.06, (wx, wy + 0.67, wz), light, sides=28, bevel=0.022, seg=2)
    b.torus(0.50, 0.026, (wx, wy + 0.70, wz), dark, rot=(PI / 2, 0, 0), major=30, minor=6)
    # 桌下藤编小篮（放卷起的星图）
    b.cyl(0.18, 0.15, 0.24, (wx - 0.42, wy + 0.14, wz + 0.18), wicker, sides=12, bevel=0.03)
    b.cyl(0.06, 0.06, 0.36, (wx - 0.42, wy + 0.28, wz + 0.18), parchment, rot=(0, 0.4, PI / 2), sides=10, bevel=0.014)
    # 桌面卷轴 + 摊开的星图纸一角（中央圆盘留给 canvas 星图）
    for sx, sz, rot_y, ln in ((wx + 0.33, wz - 0.16, 0.5, 0.34), (wx + 0.24, wz + 0.27, -0.24, 0.28)):
        b.cyl(0.034, 0.034, ln, (sx, wy + 0.715, sz), parchment, rot=(PI / 2, 0, rot_y), sides=10, bevel=0.01)
        b.torus(0.036, 0.010, (sx, wy + 0.715, sz), red, rot=(PI / 2, 0, rot_y + PI / 2), major=12, minor=5)
    b.cyl(0.30, 0.30, 0.012, (wx, wy + 0.703, wz), chart_navy, sides=36)
    # 小罗盘（在桌面左前侧，指针节点可变）
    cmp_x, cmp_z = wx - 0.36, wz + 0.22
    b.cyl(0.085, 0.09, 0.034, (cmp_x, wy + 0.719, cmp_z), brass, sides=16, bevel=0.01)
    b.cyl(0.070, 0.070, 0.008, (cmp_x, wy + 0.738, cmp_z), cream, sides=16)

    # ---------- 坐垫 / 藤编坐墩 / 毛毯篮 / 落地灯 / 绿植 / 贝壳 ----------
    # 左侧条纹大坐垫 + 热带小靠枕
    cax, caz = -1.36, 0.92
    b.cyl(0.39, 0.46, 0.20, (cax, DECK_T + 0.10, caz), cushion_a, sides=18, bevel=0.055, seg=2)
    b.sphere(0.25, (cax - 0.06, DECK_T + 0.25, caz + 0.04), cushion_b, scale=(1.18, 0.52, 1.0), rot=(0, 0.35, 0.08), u=14, v=8)
    # 右侧奶白坐垫 + 条纹靠枕
    cbx, cbz = 1.42, 1.12
    b.cyl(0.37, 0.44, 0.18, (cbx, DECK_T + 0.09, cbz), cushion_cream, sides=18, bevel=0.05, seg=2)
    b.sphere(0.23, (cbx + 0.05, DECK_T + 0.22, cbz + 0.03), cushion_a, scale=(1.05, 0.52, 0.95), rot=(0, -0.3, -0.06), u=14, v=8)
    # 入口左侧藤编坐墩 + 叠好的薄毯
    px, pz = -0.78, 1.40
    b.cyl(0.27, 0.30, 0.30, (px, DECK_T + 0.15, pz), wicker, sides=16, bevel=0.04, seg=2)
    b.cyl(0.26, 0.26, 0.055, (px, DECK_T + 0.325, pz), cushion_cream, sides=16, bevel=0.022)
    b.box((0.30, 0.045, 0.22), (px + 0.02, DECK_T + 0.375, pz), cushion_b, rot=(0, 0.3, 0), bevel=0.016)
    # 右上藤篮 + 卷毯
    b.cyl(0.21, 0.17, 0.28, (2.00, DECK_T + 0.14, -0.42), wicker, sides=14, bevel=0.035)
    b.cyl(0.085, 0.085, 0.42, (2.00, DECK_T + 0.34, -0.42), cushion_b, rot=(0, 0.35, PI / 2), sides=12, bevel=0.025)
    b.torus(0.088, 0.016, (1.94, DECK_T + 0.34, -0.27), rope, rot=(PI / 2, 0.35, PI / 2 + 0.5), major=14, minor=5)
    # 左后落地灯：细木杆 + 暖光圆球 + 藤编灯罩环
    lx, lz = -1.48, -1.42
    b.cyl(0.19, 0.22, 0.05, (lx, DECK_T + 0.025, lz), dark, sides=14, bevel=0.018)
    b.cyl(0.028, 0.034, 1.18, (lx, DECK_T + 0.64, lz), mid, sides=8, bevel=0.01)
    b.sphere(0.128, (lx, DECK_T + 1.34, lz), globe, u=14, v=10)
    b.torus(0.155, 0.016, (lx, DECK_T + 1.34, lz), brass, rot=(0.35, 0, 0), major=22, minor=5)
    b.torus(0.155, 0.016, (lx, DECK_T + 1.34, lz), brass, rot=(-0.35, PI / 2, 0), major=22, minor=5)
    b.cyl(0.03, 0.055, 0.07, (lx, DECK_T + 1.18, lz), brass_dark, sides=10, bevel=0.01)
    # 平台边缘小盆栽 4 盆
    for x, z, s in ((-1.95, -0.84, 0.95), (1.96, -1.02, 0.92), (-1.98, 0.42, 0.78), (1.95, 0.52, 0.72)):
        _potted_plant(b, x, DECK_T, z, s, terracotta, leaf_a, leaf_b)
    # 平台边缘散落贝壳 + 毛毯一角
    for x, z, yaw, sm in ((1.96, 1.42, 0.4, shell_a), (-1.90, -1.62, 1.8, shell_b), (-0.15, -1.96, 2.7, shell_c)):
        b.sphere(0.11, (x, DECK_T + 0.045, z), sm, scale=(1.25, 0.42, 0.95), rot=(0.25, yaw, 0.1), u=8, v=6)

    # ---------- 壳片风铃挂点：从前右檩条垂下的小钩与主线 ----------
    hk_x, hk_z = 1.54, 1.54
    b.between((hk_x, 3.04, hk_z), (hk_x, 2.62, hk_z), 0.012, rope, sides=5)
    b.torus(0.05, 0.014, (hk_x, 3.03, hk_z), brass_dark, rot=(PI / 2, 0, 0), major=14, minor=5)

    b.finalize("Star_Body")

    # ---------- 镜筒节点：pivot 在云台球心；JS 中 rotation.x 俯仰（负值朝北），rotation.y 扫掠 ----------
    px, py, pz = tx, ty + 1.30, tz
    b.cyl(0.125, 0.092, 1.06, (px, py + 0.57, pz), brass, sides=16, bevel=0.016)
    b.torus(0.098, 0.022, (px, py + 0.09, pz), brass_dark, rot=(PI / 2, 0, 0), major=20, minor=6)
    b.torus(0.122, 0.022, (px, py + 1.05, pz), brass_dark, rot=(PI / 2, 0, 0), major=20, minor=6)
    b.cyl(0.118, 0.118, 0.022, (px, py + 1.115, pz), brass_dark, sides=20, bevel=0.008)
    b.cyl(0.102, 0.102, 0.014, (px, py + 1.132, pz), lens, sides=20, bevel=0.006)
    # 遮光罩上沿一圈细木环
    b.torus(0.108, 0.016, (px, py + 1.10, pz), mid, rot=(PI / 2, 0, 0), major=20, minor=5)
    # 目镜（朝 +z 一侧）+ 调焦旋钮
    b.cyl(0.042, 0.050, 0.18, (px, py + 0.14, pz + 0.16), brass_dark, rot=(PI / 2, 0, 0), sides=10, bevel=0.008)
    b.cyl(0.034, 0.034, 0.085, (px, py + 0.14, pz + 0.285), deep, rot=(PI / 2, 0, 0), sides=10, bevel=0.006)
    b.cyl(0.052, 0.052, 0.02, (px, py + 0.14, pz + 0.335), brass, rot=(PI / 2, 0, 0), sides=12, bevel=0.006)
    b.cyl(0.026, 0.026, 0.08, (px + 0.135, py + 0.10, pz), brass_dark, rot=(0, 0, PI / 2), sides=8, bevel=0.006)
    # 寻星镜（小副镜，平行偏置）
    b.cyl(0.027, 0.027, 0.38, (px + 0.165, py + 0.84, pz), brass_dark, sides=8, bevel=0.006)
    b.sphere(0.033, (px + 0.165, py + 1.045, pz), lens, u=8, v=6)
    for yy in (0.74, 0.94):
        b.box((0.10, 0.022, 0.03), (px + 0.12, py + yy, pz), brass, bevel=0.006, seg=1)
    b.finalize("Star_Telescope", pivot=(px, py, pz))

    # ---------- 月牙吊饰：pivot 在天窗环中心 ----------
    b.cyl(0.012, 0.012, 0.44, (0, 3.62, 0), rope, sides=5)
    b.torus(0.20, 0.048, (0, 3.20, 0), moon_glow, rot=(0, 0, 0.92), arc=4.45, major=24, minor=7)
    b.sphere(0.036, (0.105, 3.24, 0), moon_glow, u=8, v=6)
    b.sphere(0.022, (0.02, 3.06, 0), moon_glow, u=6, v=5)
    b.finalize("Star_Moon", pivot=(0, 3.84, 0))

    # ---------- 罗盘指针：pivot 在表盘中心 ----------
    nx, nz = cmp_x, cmp_z
    b.box((0.016, 0.009, 0.058), (nx, wy + 0.752, nz + 0.03), red, rot=(0.12, 0, 0), bevel=0.003, seg=1)
    b.box((0.016, 0.009, 0.058), (nx, wy + 0.752, nz - 0.03), cream, rot=(-0.12, 0, 0), bevel=0.003, seg=1)
    b.sphere(0.015, (nx, wy + 0.754, nz), brass, u=8, v=6)
    b.finalize("Star_CompassNeedle", pivot=(nx, wy + 0.754, nz))

    # ---------- 壳片风铃 4 串：各自绕挂点轻摆 ----------
    chime_offsets = [(-0.075, -0.045), (0.02, -0.09), (0.095, 0.015), (-0.02, 0.075)]
    for i, (ox, oz) in enumerate(chime_offsets):
        cx, cz = hk_x + ox, hk_z + oz
        top_y = 2.62
        length = 0.24 + (i % 2) * 0.09
        b.cyl(0.006, 0.006, length, (cx, top_y - length / 2, cz), rope, sides=5)
        shell_mat = (shell_a, shell_b, shell_c, brass)[i % 4]
        b.cone(0.052, 0.13, (cx, top_y - length - 0.055, cz), shell_mat, rot=(PI, 0, 0), sides=6, scale=(1, 1, 0.55))
        b.sphere(0.022, (cx, top_y - length - 0.13, cz), brass_dark, u=8, v=6)
        b.finalize(f"Star_Chime{i}", pivot=(cx, top_y, cz))

    return b