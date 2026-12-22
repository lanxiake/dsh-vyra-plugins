"""晴海小岛 v0.10 · 工位区 GLB 资产（Blender 5.2 bpy）。

对应 prototype/src/prefabs/island/workstation.js、desk.js、furniture.js、island.js
里的程序化版本：坐标、比例、朝向保持一致，造型改由 Blender 倒角 + 加权法线 + Principled 材质完成。
动态部分（藤蔓实例、灯串、笔记本电脑屏幕、全息屏 canvas、风车/风速杯/风向标/风铃动画、鱼群、气泡）
留在 three.js 里做叠加层，本文件只产出静态主体与需要单独转动的子节点。
"""
import math

from propkit import Builder

TAU = math.tau

WOOD_LIGHT = 0xE8CC9E
WOOD_MID = 0xD5B07E
WOOD_DARK = 0xB98D5B
WOOD_DEEP = 0x9D7447
LEAF_A = 0x6F9E62
LEAF_B = 0x87B674
ROPE = 0xD8C19A


def _potted_plant(b, x, y, z, s, mat_pot, mat_leaf_a, mat_leaf_b, leaves=6, pot=(0.16, 0.12, 0.28), leaf=(0.07, 0.36, 4), leaf_y=0.4, spread=0.09, tilt=0.4):
    """平台/长凳上的小盆栽（对应 JS 里 p.scale.setScalar(s) 的组）。"""
    b.push((x, y, z))
    b.cyl(pot[0] * s, pot[1] * s, pot[2] * s, (0, pot[2] * s / 2, 0), mat_pot, sides=10)
    for i in range(leaves):
        a = (i / leaves) * TAU + 0.4
        if leaves == 5:
            a = (i / 5) * TAU
        b.cone(leaf[0] * s, leaf[1] * s, (math.cos(a) * spread * s, leaf_y * s, math.sin(a) * spread * s), mat_leaf_a if i % 2 else mat_leaf_b,
               rot=(math.sin(a) * tilt, 0, -math.cos(a) * tilt), sides=leaf[2])
    b.pop()


# ============================================================ 花架工位（静态主体）
def build_pergola():
    b = Builder()
    light = b.mat("Pergola_WoodLight", WOOD_LIGHT, 0.86)
    mid = b.mat("Pergola_WoodMid", WOOD_MID, 0.88)
    dark = b.mat("Pergola_WoodDark", WOOD_DARK, 0.9)
    deep = b.mat("Pergola_WoodDeep", WOOD_DEEP, 0.92)
    white = b.mat("Pergola_White", 0xF8F3E8, 0.78)
    metal = b.mat("Pergola_Metal", 0xB8C2CB, 0.4, 0.55)
    stone = b.mat("Pergola_Stone", 0xCFC5B2, 0.95)
    terracotta = b.mat("Pergola_Terracotta", 0xD58C6D, 0.85)
    leaf_a = b.mat("Pergola_LeafA", LEAF_A, 0.82)
    leaf_b = b.mat("Pergola_LeafB", LEAF_B, 0.82)
    laptop_a = b.mat("Pergola_LaptopShell", 0xD9DEE4, 0.45, 0.3)
    laptop_b = laptop_a
    cup_mat = b.mat("Pergola_Cup", 0xE7A35C, 0.7)
    clock_blue = b.mat("Pergola_ClockBlue", 0x4A90C2, 0.5)
    clock_face = b.mat("Pergola_ClockFace", 0xFDFBF5, 0.6)
    ink = b.mat("Pergola_Ink", 0x2B3A4A, 0.6)
    cream = b.mat("Pergola_Cream", 0xF5EFE4, 0.75)
    cushion = b.mat("Pergola_Cushion", 0xF7E0B7, 0.9)
    book_a = b.mat("Pergola_BookGreen", 0x7FAE86, 0.85)
    book_b = b.mat("Pergola_BookYellow", 0xF0C777, 0.85)
    pen_mats = [b.mat("Pergola_PenBlue", 0x5AA6D8, 0.6), b.mat("Pergola_PenRed", 0xE36B5B, 0.6), b.mat("Pergola_PenGreen", 0x7FC28A, 0.6)]

    deckW, deckD, deckTop = 5.5, 3.8, 0.14

    # ---------- 平台木板 + 边梁 + 台阶
    planks = 13
    pw = deckW / planks - 0.025
    for i in range(planks):
        x = -deckW / 2 + (i + 0.5) * (deckW / planks)
        b.box((pw, 0.12, deckD), (x, deckTop - 0.06, 0), mid if i % 3 == 0 else light, rot=(0, 0, ((i * 37) % 7 - 3) * 0.001), bevel=0.018, seg=1)
    b.box((deckW + 0.1, 0.16, 0.16), (0, 0.06, deckD / 2), dark, bevel=0.02)
    b.box((deckW + 0.1, 0.16, 0.16), (0, 0.06, -deckD / 2), dark, bevel=0.02)
    b.box((0.16, 0.16, deckD), (deckW / 2, 0.06, 0), dark, bevel=0.02)
    b.box((0.16, 0.16, deckD), (-deckW / 2, 0.06, 0), dark, bevel=0.02)
    b.box((1.9, 0.08, 0.52), (0.5, 0.05, deckD / 2 + 0.33), light, bevel=0.02)
    b.box((1.9, 0.06, 0.32), (0.5, 0.015, deckD / 2 + 0.72), mid, bevel=0.016)

    # ---------- 四面镂空花架：立柱 + 石墩 + 柱帽 + 斜撑 + 顶梁 + 格栅
    postX, postZ, postH = 2.39, 1.455, 3.02
    postBase = deckTop
    for x in (-postX, postX):
        for z in (-postZ, postZ):
            b.box((0.28, postH, 0.28), (x, postBase + postH / 2, z), light, bevel=0.03, seg=2)
            b.box((0.38, 0.12, 0.38), (x, postBase + 0.06, z), stone, bevel=0.03)
            b.box((0.44, 0.16, 0.44), (x, postBase + postH - 0.06, z), mid, bevel=0.03, seg=2)
            sx = -1 if x > 0 else 1
            sz = -1 if z > 0 else 1
            b.box((0.13, 1.0, 0.13), (x + sx * 0.36, postBase + postH - 0.42, z), mid, rot=(0, 0, sx * 0.78), bevel=0.022)
            b.box((0.13, 1.0, 0.13), (x, postBase + postH - 0.42, z + sz * 0.36), mid, rot=(-sz * 0.78, 0, 0), bevel=0.022)
    beamY = postBase + postH + 0.02
    for z in (-postZ, postZ):
        b.box((postX * 2 + 0.6, 0.24, 0.24), (0, beamY, z), light, bevel=0.03, seg=2)
    for x in (-postX, postX):
        b.box((0.24, 0.2, postZ * 2 + 0.3), (x, beamY - 0.02, 0), mid, bevel=0.03, seg=2)
    for i in range(9):
        x = -2.2 + (i / 8) * 4.4
        b.box((0.13, 0.12, postZ * 2 + 0.5), (x, beamY + 0.17, 0), light if i % 2 else mid, bevel=0.02)
    for z in (-0.7, 0.7):
        b.box((postX * 2, 0.09, 0.1), (0, beamY + 0.06, z), mid, bevel=0.015)

    # ---------- 工作台 + 靠背椅（桌面小件）
    b.push((-0.9, deckTop, 0.74))
    deskW, deskD, deskH = 2.05, 0.7, 0.86
    b.box((deskW, 0.1, deskD), (0, deskH, 0), white, bevel=0.025, seg=2)
    b.box((deskW + 0.04, 0.05, deskD + 0.04), (0, deskH - 0.08, 0), mid, bevel=0.015)
    for x in (-deskW / 2 + 0.12, deskW / 2 - 0.12):
        for z in (-deskD / 2 + 0.12, deskD / 2 - 0.12):
            b.box((0.12, deskH - 0.06, 0.12), (x, (deskH - 0.06) / 2, z), light, bevel=0.02)
    b.box((0.58, deskH - 0.12, deskD - 0.12), (deskW / 2 - 0.36, (deskH - 0.12) / 2, 0), light, bevel=0.02, seg=2)
    for i in range(2):
        b.box((0.46, 0.22, 0.03), (deskW / 2 - 0.36, 0.3 + i * 0.3, deskD / 2 - 0.05), white, bevel=0.012)
        b.box((0.16, 0.035, 0.05), (deskW / 2 - 0.36, 0.3 + i * 0.3, deskD / 2 - 0.02), metal, bevel=0.01, seg=1, name="Pergola_DrawerHandle")
    # 笔记本电脑（底座 + 翻盖；发光屏幕由 three.js 叠加）
    lap = (-0.38, deskH + 0.06, -0.05)
    b.box((0.62, 0.035, 0.42), (lap[0], lap[1] + 0.018, lap[2]), laptop_a, bevel=0.014)
    lid_pitch = -0.24
    lid_center = (lap[0], lap[1] + 0.035 + 0.2 * math.cos(lid_pitch), lap[2] - 0.2 + 0.2 * math.sin(lid_pitch))
    b.box((0.62, 0.4, 0.028), lid_center, laptop_b, rot=(lid_pitch, 0, 0), bevel=0.014)
    # 笔筒 + 三支笔
    b.cyl(0.075, 0.065, 0.17, (0.02, deskH + 0.14, -0.2), cup_mat, sides=10)
    for i in range(3):
        b.cyl(0.012, 0.012, 0.24, (0.02 + (i - 1) * 0.03, deskH + 0.28, -0.2 + (i % 2) * 0.02), pen_mats[i], rot=((i - 1) * 0.16, 0, (i - 1) * 0.14), sides=6, bevel=0.004)
    # 小圆钟
    b.push((0.42, deskH + 0.05, -0.22), (0, -0.2, 0))
    b.cyl(0.09, 0.09, 0.05, (0, 0.12, 0), clock_blue, rot=(math.pi / 2, 0, 0), sides=18, bevel=0.015)
    b.cyl(0.075, 0.075, 0.052, (0, 0.12, 0.002), clock_face, rot=(math.pi / 2, 0, 0), sides=18, bevel=0.01)
    b.box((0.008, 0.06, 0.006), (0, 0.145, 0.03), ink, bevel=0.003, seg=1)
    b.box((0.045, 0.008, 0.006), (0.02, 0.12, 0.03), ink, bevel=0.003, seg=1)
    b.box((0.07, 0.03, 0.06), (0, 0.015, 0), clock_blue, bevel=0.01, seg=1)
    b.pop()
    # 马克杯
    b.cyl(0.06, 0.055, 0.12, (0.62, deskH + 0.11, -0.05), cream, sides=12)
    b.torus(0.045, 0.013, (0.68, deskH + 0.13, -0.05), cream, rot=(0, 0, -math.pi / 2), arc=math.pi, major=10, minor=6)
    # 两本书
    b.box((0.26, 0.06, 0.2), (-0.62, deskH + 0.085, -0.24), book_a, rot=(0, -0.12, 0), bevel=0.014)
    b.box((0.24, 0.05, 0.18), (-0.62, deskH + 0.14, -0.24), book_b, rot=(0, 0.08, 0), bevel=0.014)
    # 台面右端小盆栽
    _potted_plant(b, 0.85, deskH + 0.05, -0.2, 1.0, terracotta, leaf_a, leaf_b, leaves=5, pot=(0.1, 0.075, 0.16), leaf=(0.055, 0.19, 5), leaf_y=0.23, spread=0.06, tilt=0.55)
    b.pop()

    # 靠背椅（书桌右端前方，略转向笔记本）
    b.push((-0.38, deckTop, 1.58), (0, 0.6, 0))
    seatY = 0.56
    b.box((0.54, 0.08, 0.5), (0, seatY, 0), light, bevel=0.025, seg=2)
    b.box((0.48, 0.04, 0.44), (0, seatY + 0.06, 0), cushion, bevel=0.02, seg=2)
    for x in (-0.21, 0.21):
        for z in (-0.19, 0.19):
            b.box((0.07, seatY, 0.07), (x, seatY / 2, z), mid, bevel=0.018)
        b.box((0.07, 0.78, 0.07), (x, seatY + 0.39, 0.23), mid, rot=(-0.08, 0, 0), bevel=0.018)
    for i in range(3):
        b.box((0.46, 0.12, 0.05), (0, seatY + 0.4 + i * 0.17, 0.26 + i * 0.015), light, rot=(-0.08, 0, 0), bevel=0.02)
    b.pop()

    # 后左角小木箱
    b.push((-2.05, deckTop, -1.35))
    b.box((0.62, 0.42, 0.46), (0, 0.21, 0), mid, bevel=0.02)
    b.box((0.66, 0.06, 0.5), (0, 0.44, 0), dark, bevel=0.016)
    b.box((0.66, 0.06, 0.5), (0, 0.03, 0), dark, bevel=0.016)
    for sx in (-0.26, 0.26):
        b.box((0.05, 0.42, 0.5), (sx, 0.22, 0), deep, bevel=0.014)
    b.pop()

    # 平台边缘 4 盆绿植
    for px, py, pz, s in ((2.25, deckTop, 1.75, 0.9), (2.62, deckTop, 1.2, 0.8), (-2.2, deckTop, 1.75, 0.85), (-2.25, deckTop, -1.75, 0.8)):
        _potted_plant(b, px, py, pz, s, terracotta, leaf_a, leaf_b)

    # 平台左侧沙地小矮凳 + 两盆绿植
    b.push((-3.3, 0, 0.5))
    b.box((1.2, 0.07, 0.42), (0, 0.4, 0), mid, bevel=0.02, seg=2)
    for x in (-0.48, 0.48):
        for z in (-0.14, 0.14):
            b.box((0.07, 0.38, 0.07), (x, 0.19, z), light, bevel=0.016)
    _potted_plant(b, -0.3, 0.435, 0, 0.9, terracotta, leaf_a, leaf_b, pot=(0.15, 0.11, 0.26), leaf_y=0.39)
    _potted_plant(b, 0.32, 0.435, 0, 0.75, terracotta, leaf_a, leaf_b, pot=(0.15, 0.11, 0.26), leaf_y=0.39)
    b.pop()

    b.finalize("Pergola_Body")
    return b


# ============================================================ 台灯
def build_lamp():
    b = Builder()
    brass = b.mat("Lamp_Brass", 0xC9933F, 0.36, 0.72)
    shade = b.mat("Lamp_Shade", 0xF2B441, 0.55)
    shade_in = b.mat("Lamp_ShadeInner", 0xFFF0C8, 0.6)
    bulb = b.mat("Lamp_Bulb", 0xFFE2A8, 0.4, emis=0xFFD28A, emis_strength=1.6)
    b.cyl(0.17, 0.19, 0.06, (0, 0.03, 0), brass, sides=16, bevel=0.016)
    b.cyl(0.035, 0.04, 0.56, (0.06, 0.33, 0), brass, rot=(0, 0, -0.22), sides=10, bevel=0.008)
    b.cyl(0.05, 0.05, 0.1, (0.12, 0.6, 0), brass, rot=(0, 0, math.pi / 2), sides=10, bevel=0.01)
    b.cyl(0.15, 0.3, 0.28, (0.2, 0.6, 0), shade, sides=14, bevel=0.02)
    b.cyl(0.12, 0.26, 0.04, (0.2, 0.455, 0), shade_in, sides=14, bevel=0.012)
    b.sphere(0.09, (0.2, 0.5, 0), bulb, u=12, v=8)
    b.finalize("Lamp_Body", pivot=(0.2, 0.5, 0))
    return b


# ============================================================ 漂流瓶
def build_bottle():
    b = Builder()
    glass = b.mat("Bottle_Glass", 0xA8E0D4, 0.14, 0.06, alpha=0.55)
    cork = b.mat("Bottle_Cork", 0xC99162, 0.85)
    paper = b.mat("Bottle_Paper", 0xFFF6E0, 0.88)
    label = b.mat("Bottle_Label", 0xFFF1D8, 0.85)
    ribbon = b.mat("Bottle_Ribbon", 0xD97A5A, 0.7)
    b.cyl(0.09, 0.1, 0.26, (0, 0.14, 0), glass, sides=14, bevel=0.02)
    b.sphere(0.09, (0, 0.27, 0), glass, scale=(1, 0.55, 1), u=14, v=8)
    b.cyl(0.035, 0.045, 0.11, (0, 0.37, 0), glass, sides=12, bevel=0.012)
    b.cyl(0.036, 0.04, 0.055, (0, 0.445, 0), cork, sides=10, bevel=0.01)
    b.cyl(0.032, 0.032, 0.22, (0.02, 0.15, 0.01), paper, rot=(0.2, 0, 0.25), sides=8, bevel=0.008)
    b.box((0.1, 0.08, 0.012), (0, 0.15, 0.1), label, bevel=0.004, seg=1)
    b.box((0.105, 0.02, 0.014), (0, 0.15, 0.102), ribbon, bevel=0.004, seg=1)
    b.finalize("Bottle_Body")
    return b


# ============================================================ 便签本（底衬；进行中便签由 three.js 按任务数叠加）
def build_memo_pad():
    b = Builder()
    cork = b.mat("Memo_Board", 0xE7A35C, 0.85)
    paper = b.mat("Memo_Paper", 0xFFF2CF, 0.88)
    ring = b.mat("Memo_Ring", 0x8F9BA5, 0.45, 0.5)
    pencil = b.mat("Memo_Pencil", 0xF2B441, 0.6)
    notes = [b.mat("Memo_NoteCream", 0xF3E6C4, 0.88), b.mat("Memo_NotePink", 0xF0DFE1, 0.88), b.mat("Memo_NoteGreen", 0xE1ECDF, 0.88)]
    b.box((0.36, 0.014, 0.27), (0, 0.007, 0), cork, bevel=0.005, seg=1)
    b.box((0.34, 0.03, 0.25), (0, 0.028, 0), paper, bevel=0.008, seg=1)
    for i in range(6):
        b.torus(0.014, 0.004, (-0.125 + i * 0.05, 0.045, -0.125), ring, rot=(0, math.pi / 2, 0), major=8, minor=5)
    b.cyl(0.009, 0.009, 0.2, (0.21, 0.012, 0.02), pencil, rot=(math.pi / 2, 0, 0.5), sides=6, bevel=0.003, seg=1)
    for (x, z, c, r), m in zip(((-0.09, 0.04, 0, 0.08), (0.03, 0.05, 0, -0.06), (0.1, -0.04, 0, 0.1)), notes):
        b.box((0.085, 0.006, 0.085), (x, 0.046, z), m, rot=(0, r, 0), bevel=0.002, seg=1)
    b.finalize("MemoPad_Body")
    return b


# ============================================================ 潮池鱼缸（玻璃缸 / 鱼 / 气泡由 three.js 叠加）
def build_fish_tank():
    b = Builder()
    wood = b.mat("FishTank_Wood", 0xE6CDA6, 0.86)
    wood_light = b.mat("FishTank_WoodLight", 0xF0DCB8, 0.86)
    wood_dark = b.mat("FishTank_WoodDark", 0xC4A87E, 0.88)
    basket = b.mat("FishTank_Basket", 0xD9B98C, 0.95)
    basket_lid = b.mat("FishTank_BasketLid", 0xC9A877, 0.95)
    glow = b.mat("FishTank_BackLight", 0xB9EBF5, 0.5, emis=0xB9EBF5, emis_strength=1.0)
    strip = b.mat("FishTank_LightStrip", 0xFFFFFF, 0.4, emis=0xFFFFFF, emis_strength=1.6)
    glass = b.mat("FishTank_Glass", 0xD9F2F8, 0.12, 0.05, alpha=0.28)
    water = b.mat("FishTank_Water", 0x8EDCF0, 0.15, alpha=0.42)
    plant = b.mat("FishTank_Plant", 0x5FAE7A, 0.8)
    pebble_mats = [b.mat("FishTank_PebbleA", 0xE8B04A, 0.8), b.mat("FishTank_PebbleB", 0xD97A5A, 0.8), b.mat("FishTank_PebbleC", 0x8FAE7E, 0.8), b.mat("FishTank_PebbleD", 0x9EC5E8, 0.8)]
    W, D, H = 1.16, 0.6, 0.74
    b.box((W, 0.05, D), (0, 0.025, 0), wood, bevel=0.015)
    b.box((W + 0.04, 0.06, D + 0.04), (0, H - 0.03, 0), wood_light, bevel=0.02)
    for x in (-W / 2 + 0.03, 0, W / 2 - 0.03):
        b.box((0.06, H - 0.1, D), (x, H / 2, 0), wood, bevel=0.015)
    b.box((W, H - 0.1, 0.04), (0, H / 2, -D / 2 + 0.02), wood_dark, bevel=0.012)
    for x in (-0.29, 0.29):
        b.box((0.44, 0.34, 0.42), (x, 0.23, 0.03), basket, bevel=0.025, seg=2)
        b.box((0.46, 0.05, 0.44), (x, 0.41, 0.03), basket_lid, bevel=0.016)
        # 藤编纹理：正面三条细横筋
        for k in range(3):
            b.box((0.4, 0.02, 0.014), (x, 0.13 + k * 0.09, 0.243), basket_lid, bevel=0.005, seg=1)
    # 缸内背光板 + 玻璃缸 + 水体
    b.box((0.94, 0.46, 0.03), (0, H + 0.27, -0.2), glow, bevel=0.01, seg=1)
    b.box((0.98, 0.5, 0.46), (0, H + 0.27, 0), glass, bevel=0.025, seg=2)
    b.box((0.94, 0.4, 0.42), (0, H + 0.23, 0), water, bevel=0.02, seg=1)
    b.box((0.86, 0.025, 0.06), (0, H + 0.5, 0.12), strip, bevel=0.008, seg=1)
    for x, m in zip((-0.3, -0.12, 0.1, 0.3), pebble_mats):
        b.sphere(0.05, (x, H + 0.07, 0.06), m, scale=(1.15, 0.8, 0.95), u=8, v=6)
    for x, h in ((-0.36, 0.24), (-0.28, 0.18), (0.34, 0.22)):
        b.cone(0.035, h, (x, H + 0.04 + h / 2, -0.1), plant, sides=5)
    b.finalize("FishTank_Body")
    return b


# ============================================================ 工具箱
def build_toolbox():
    b = Builder()
    red = b.mat("Toolbox_Red", 0xD9483B, 0.42, 0.28)
    red_dark = b.mat("Toolbox_RedDark", 0xB93A30, 0.48, 0.28)
    dark = b.mat("Toolbox_Dark", 0x3A3F47, 0.6, 0.3)
    metal = b.mat("Toolbox_Metal", 0xC9D1D9, 0.32, 0.7)
    b.box((0.66, 0.24, 0.32), (0, 0.12, 0), red, bevel=0.022, seg=2)
    b.box((0.68, 0.1, 0.34), (0, 0.29, 0), red_dark, bevel=0.022, seg=2)
    b.box((0.3, 0.035, 0.05), (0, 0.4, 0), dark, bevel=0.012)
    for x in (-0.13, 0.13):
        b.box((0.035, 0.07, 0.05), (x, 0.365, 0), dark, bevel=0.01, seg=1)
    for x in (-0.2, 0.2):
        b.box((0.07, 0.1, 0.02), (x, 0.235, 0.172), metal, bevel=0.008, seg=1)
    b.finalize("Toolbox_Body")
    return b


BUILDERS = {
    "pergola": build_pergola,
    "lamp": build_lamp,
    "bottle": build_bottle,
    "memo-pad": build_memo_pad,
    "fish-tank": build_fish_tank,
    "toolbox": build_toolbox,
}