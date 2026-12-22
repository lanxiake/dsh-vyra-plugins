"""晴海小岛 v0.10 · 工位区 3 件 + 生活区 7 件 GLB 资产（Blender 5.2 bpy）。

对应 prototype/src/prefabs/island/workstation.js（hologram / tideStation）、
leisure.js（beachKitchen / fishingPier / loungeSet / campfire）、island.js（hammock）。
静态主体与可单独转动的子节点进 GLB；粒子/画布/灯光/实例化藤蔓留在 three.js 叠加。
"""
import math

from propkit import Builder

TAU = math.tau
PI = math.pi

WOOD_LIGHT = 0xE8CC9E
WOOD_MID = 0xD5B07E
WOOD_DARK = 0xB98D5B
WOOD_DEEP = 0x9D7447
LEAF_A = 0x6F9E62
LEAF_B = 0x87B674
ROPE = 0xD8C19A


# ============================================================ 全息投影屏底座
def build_hologram():
    b = Builder()
    white = b.mat("Holo_White", 0xEEF2F5, 0.4, 0.15)
    slate = b.mat("Holo_Slate", 0x45525F, 0.5, 0.35)
    emitter = b.mat("Holo_Emitter", 0x8FEAFF, 0.3, 0.0, emis=0x8FEAFF, emis_strength=1.6)
    cyan = b.mat("Holo_Cyan", 0x5FD0EE, 0.4, 0.0, emis=0x5FD0EE, emis_strength=1.2)
    b.box((0.88, 0.14, 0.62), (0, 0.07, 0), white, bevel=0.03, seg=2)
    b.box((0.76, 0.06, 0.52), (0, 0.16, 0), slate, bevel=0.018, seg=2)
    b.cyl(0.17, 0.21, 0.05, (0, 0.22, 0), emitter, sides=20, bevel=0.012)
    b.torus(0.24, 0.025, (0, 0.2, 0), emitter, rot=(PI / 2, 0, 0), major=28, minor=8)
    # 前脸细饰条 + 三颗状态灯
    b.box((0.5, 0.022, 0.02), (0, 0.085, 0.305), slate, bevel=0.006, seg=1)
    for i in range(3):
        b.sphere(0.014, (-0.2 + i * 0.04, 0.115, 0.308), cyan, u=8, v=6)
    # 侧边进气格栅条
    for sx in (-0.443, 0.443):
        for k in range(3):
            b.box((0.016, 0.07, 0.34), (sx, 0.07, -0.14 + k * 0.14), slate, bevel=0.004, seg=1)
    b.finalize("Hologram_Base")
    return b


# ============================================================ 潮汐风车信息塔（多节点）
def build_tide_station():
    b = Builder()
    light = b.mat("Tide_WoodLight", WOOD_LIGHT, 0.86)
    mid = b.mat("Tide_WoodMid", WOOD_MID, 0.88)
    dark = b.mat("Tide_WoodDark", WOOD_DARK, 0.9)
    brass = b.mat("Tide_Brass", 0xC9A35B, 0.42, 0.5)
    brass_dark = b.mat("Tide_BrassDark", 0x9E7A3F, 0.48, 0.45)
    rope = b.mat("Tide_Rope", ROPE, 0.95)
    enamel = b.mat("Tide_Enamel", 0x2F8997, 0.38, 0.18)
    tick = b.mat("Tide_Tick", 0xF3F0DC, 0.6)
    red = b.mat("Tide_Red", 0xE36F5C, 0.6)
    cream = b.mat("Tide_Cream", 0xF5F0DF, 0.6)
    shell_a = b.mat("Tide_ShellA", 0xFFF0E0, 0.65)
    shell_b = b.mat("Tide_ShellB", 0xF7CDB9, 0.65)
    shell_c = b.mat("Tide_ShellC", 0xBFE6DD, 0.65)
    pot_mat = b.mat("Tide_Pot", 0xE6D2B0, 0.9)
    board_back = b.mat("Tide_BoardBack", 0x123A4E, 0.6)
    glass = b.mat("Tide_Glass", 0xD9F2EE, 0.12, 0.05, alpha=0.45)
    core = b.mat("Tide_BuoyCore", 0xFFDD9A, 0.4, 0.0, emis=0xFFDD9A, emis_strength=1.4)

    H = 2.75
    armY = 1.72
    leg_angle = lambda i: (i / 3) * TAU + PI / 6

    # ---------- 三脚镂空塔架
    for i in range(3):
        a = leg_angle(i)
        base = (math.cos(a) * 0.66, 0, math.sin(a) * 0.66)
        top = (math.cos(a) * 0.22, H, math.sin(a) * 0.22)
        b.between(base, top, 0.075, light if i % 2 else mid, r2=0.055, sides=8, bevel=0.01, name="Tide_Leg")
    for i in range(3):
        a = leg_angle(i)
        nxt = leg_angle((i + 1) % 3)
        ang = (a + nxt) / 2 + PI / 6
        b.box((1.04, 0.055, 0.065), (math.cos(ang) * 0.38, 0.2, math.sin(ang) * 0.38), dark, rot=(0, -(a + nxt) / 2, 0.22), bevel=0.014)
    for y, R in ((2.55, 0.2), (2.45, 0.32), (2.2, 0.32)):
        b.torus(R, 0.032, (0, y, 0), rope, rot=(PI / 2, 0, 0), major=18, minor=8)

    # ---------- 横杆 + 斜撑
    b.box((1.62, 0.08, 0.08), (0, armY, 0), mid, bevel=0.02, seg=2)
    b.box((0.62, 0.045, 0.05), (0.36, armY - 0.24, 0), dark, rot=(0, 0, 0.75), bevel=0.012)
    b.box((0.62, 0.045, 0.05), (-0.36, armY - 0.24, 0), dark, rot=(0, 0, -0.75), bevel=0.012)

    # ---------- 罗盘表盘（静态部分） + 吊绳
    b.push((-0.66, armY - 0.38, 0.03))
    b.cyl(0.24, 0.24, 0.07, (0, 0, 0), enamel, rot=(PI / 2, 0, 0), sides=20, bevel=0.014)
    b.torus(0.245, 0.03, (0, 0, 0.03), brass, major=28, minor=8)
    for i in range(8):
        a = (i / 8) * TAU
        b.box((0.024, 0.06, 0.02), (math.cos(a) * 0.17, math.sin(a) * 0.17, 0.055), tick, rot=(0, 0, a + PI / 2), bevel=0.004, seg=1)
    b.sphere(0.035, (0, 0, 0.085), brass, u=8, v=6)
    b.pop()
    b.cyl(0.018, 0.018, 0.22, (-0.66, armY - 0.13, 0.02), rope, sides=6)
    b.cyl(0.016, 0.016, 0.3, (0.56, armY - 0.15, 0.02), rope, sides=6)

    # ---------- 风速杯立轴（静态）
    b.cyl(0.02, 0.02, 0.3, (-0.08, armY - 0.16, 0.02), brass_dark, sides=6)

    # ---------- 玻璃浮球灯
    b.push((0.56, armY - 0.42, 0.02))
    b.sphere(0.18, (0, 0, 0), glass, u=14, v=10)
    b.sphere(0.075, (0, 0, 0), core, u=10, v=7)
    for i in range(3):
        b.torus(0.19, 0.012, (0, 0, 0), brass, rot=(0, (i / 3) * PI, 0), major=20, minor=6)
    b.cyl(0.04, 0.05, 0.06, (0, 0.2, 0), brass_dark, sides=8, bevel=0.008)
    b.pop()

    # ---------- 中段信息牌木框（背板 + 4 条框条；画布在 three.js）
    boardW, boardH = 0.74, 0.56
    b.push((0, 1.08, 0.15), (-0.08, 0, 0))
    for s in (-1, 1):
        b.box((0.05, boardH + 0.1, 0.055), (s * (boardW / 2 + 0.018), 0, 0), mid, bevel=0.012)
        b.box((boardW + 0.1, 0.05, 0.055), (0, s * (boardH / 2 + 0.018), 0), dark, bevel=0.012)
    b.box((boardW, boardH, 0.035), (0, 0, -0.02), board_back, bevel=0.01)
    b.pop()
    b.cyl(0.013, 0.013, 0.46, (-0.23, 1.5, 0.12), rope, rot=(0, 0, -0.32), sides=5)
    b.cyl(0.013, 0.013, 0.46, (0.23, 1.5, 0.12), rope, rot=(0, 0, 0.32), sides=5)

    # ---------- 底部小盆栽 + 贝壳（镂空不封闭）
    for x, z, s in ((0.75, 0.5, 0.95), (-0.72, 0.48, 0.8)):
        b.push((x, 0.02, z))
        b.cyl(0.15 * s, 0.11 * s, 0.24 * s, (0, 0.12 * s, 0), pot_mat, sides=8)
        for i in range(5):
            a = (i / 5) * TAU
            b.cone(0.06 * s, 0.24 * s, (math.cos(a) * 0.08 * s, 0.31 * s, math.sin(a) * 0.08 * s), leaf_mat(b), rot=(math.sin(a) * 0.55, 0, -math.cos(a) * 0.55), sides=4)
        b.pop()
    shell_mat = b.mat("Tide_ShellPink", 0xFFE4D6, 0.7)
    for x, z, yaw in ((0.3, 0.68, 0.4), (-0.25, 0.72, 2.1), (0.55, 0.62, 4.0)):
        b.sphere(0.1, (x, 0.06, z), shell_mat, scale=(1.2, 0.5, 0.9), rot=(0.3, yaw, 0), u=8, v=6)

    b.finalize("Tide_Body")

    # ---------- 罗盘指针（可旋转节点，绕自身 z 摆动）
    b.push((-0.66, armY - 0.38, 0.105))
    b.cone(0.035, 0.15, (0, 0.06, 0), red, sides=4, scale=(1, 1, 0.3))
    b.cone(0.035, 0.15, (0, -0.06, 0), cream, rot=(0, 0, PI), sides=4, scale=(1, 1, 0.3))
    b.pop()
    b.finalize("Tide_Needle", pivot=(-0.66, armY - 0.38, 0.105))

    # ---------- 风速杯（CupHead 自转）
    cupY = armY - 0.16 - 0.15
    cx, cz = -0.08, 0.02
    for i in range(3):
        a = (i / 3) * TAU
        b.box((0.22, 0.018, 0.018), (cx + math.cos(a) * 0.11, cupY, cz + math.sin(a) * 0.11), brass_dark, rot=(0, -a, 0), bevel=0.006, seg=1)
        b.hemi(0.06, (cx + math.cos(a) * 0.22, cupY, cz + math.sin(a) * 0.22), brass, rot=(PI, a, 0), u=10, v=5)
    b.finalize("Tide_CupHead", pivot=(cx, cupY, cz))

    # ---------- 风车：WheelMount(空节点, y 0.32) → Wheel(绕自身 z 自转)
    mount = b.empty("Tide_WheelMount", (0, H + 0.18, 0), (0, 0.32, 0))
    b.cyl(0.09, 0.09, 0.2, (0, 0, 0), brass, rot=(0, 0, PI / 2), sides=10, bevel=0.012)
    for i in range(6):
        a = (i / 6) * TAU
        b.push(rot=(0, 0, a))
        b.box((0.74, 0.12, 0.035), (0.43, 0, 0), light if i % 2 else mid, bevel=0.012)
        b.box((0.62, 0.032, 0.05), (0.4, 0.052, 0), dark, bevel=0.008, seg=1)
        b.box((0.62, 0.032, 0.05), (0.4, -0.052, 0), dark, bevel=0.008, seg=1)
        b.box((0.24, 0.08, 0.05), (0.74, 0, 0), dark, bevel=0.01)
        b.box((0.05, 0.14, 0.04), (0.12, 0, 0), dark, bevel=0.008, seg=1)
        b.pop()
    wheel = b.finalize("Tide_Wheel", pivot=(0, 0, 0))
    b.attach(wheel, mount, (0, 0, 0), (0, 0, 0))

    # ---------- 小鱼风向标：Vane(绕自身 y 转) → Fish(绕自身 y 摆尾)
    vaneY = H + 0.72
    b.cyl(0.025, 0.025, 0.75, (0, vaneY + 0.2, 0), brass_dark, sides=6)
    b.torus(0.06, 0.018, (0, vaneY + 0.5, 0), brass_dark, rot=(0, PI / 2, 0), major=14, minor=6)
    vane = b.finalize("Tide_Vane", pivot=(0, vaneY, 0))
    fish_pos = (0.12, vaneY + 0.48, 0)
    b.push(fish_pos)
    b.sphere(0.13, (0, 0, 0), brass, scale=(1.55, 0.72, 0.55), u=14, v=8)
    b.cone(0.11, 0.21, (-0.23, 0, 0), brass, rot=(0, 0, PI / 2), sides=4, scale=(1, 1, 0.45))
    b.cone(0.05, 0.12, (0, 0.11, 0), brass, sides=4, scale=(0.6, 1, 0.4))
    b.pop()
    fish = b.finalize("Tide_Fish", pivot=fish_pos)
    b.attach(fish, vane, (0.12, 0.48, 0), (0, 0, 0))

    # ---------- 贝壳风铃：4 串（Chime0..3 各自摆动）
    for i in range(4):
        x = -0.16 + i * 0.11
        length = 0.25 + (i % 2) * 0.08
        wx, wy, wz = 0.16 + x, armY - length, 0.01
        b.cyl(0.006, 0.006, length, (0.16 + x, armY - length / 2, 0.01), rope, sides=5)
        b.push((wx, wy, wz))
        b.cone(0.055, 0.15, (0, -0.06, 0), (shell_a, shell_b, shell_c)[i % 3], rot=(PI, 0, 0), sides=5, scale=(1, 1, 0.5))
        b.pop()
        b.finalize(f"Tide_Chime{i}", pivot=(wx, wy, wz))

    return b


def leaf_mat(b):
    """潮汐站盆栽用的叶片材质（第一次调用时创建）。"""
    return b.mats.get("Tide_Leaf") or b.mat("Tide_Leaf", LEAF_A, 0.82)


# ============================================================ 海边小厨房
def build_beach_kitchen():
    b = Builder()
    light = b.mat("Kitchen_WoodLight", WOOD_LIGHT, 0.86)
    mid = b.mat("Kitchen_WoodMid", WOOD_MID, 0.88)
    dark = b.mat("Kitchen_WoodDark", WOOD_DARK, 0.9)
    deep = b.mat("Kitchen_WoodDeep", WOOD_DEEP, 0.92)
    white = b.mat("Kitchen_White", 0xFBF8F1, 0.7)
    stone = b.mat("Kitchen_Stone", 0xF7F5EF, 0.42)
    metal = b.mat("Kitchen_Metal", 0xA9B4BD, 0.4, 0.45)
    dark_metal = b.mat("Kitchen_DarkMetal", 0x565D66, 0.5, 0.35)
    oven_shell = b.mat("Kitchen_OvenShell", 0x6F6A67, 0.62, 0.12, double_sided=True)
    oven_trim = b.mat("Kitchen_OvenTrim", 0x8F8883, 0.5, 0.2)
    lining = b.mat("Kitchen_Lining", 0xE7D2AD, 0.95)
    handle_mat = b.mat("Kitchen_Knob", 0xD6A86A, 0.5)
    clear_glass = b.mat("Kitchen_Glass", 0xEEF7F2, 0.15, 0.0, alpha=0.72)
    lemonade = b.mat("Kitchen_Lemonade", 0xF6D76E, 0.2, 0.0, alpha=0.8)
    mint = b.mat("Kitchen_Mint", 0x6FAE6A, 0.7)
    wood_board = b.mat("Kitchen_Board", 0xD7B280, 0.85)
    tray = b.mat("Kitchen_Tray", 0xD9B98C, 0.9)
    bread_mats = [b.mat("Kitchen_BreadA", 0xF5DEB0, 0.85), b.mat("Kitchen_BreadB", 0xF8E7C2, 0.85), b.mat("Kitchen_BreadC", 0xF2D69E, 0.85)]
    bread_crust = b.mat("Kitchen_BreadCrust", 0xC98E56, 0.8)
    jar_mats = [b.mat("Kitchen_JarRed", 0xD9785F, 0.45), b.mat("Kitchen_JarAmber", 0xE9A25C, 0.45), b.mat("Kitchen_JarCream", 0xF2E6CF, 0.45)]
    jar_cap = b.mat("Kitchen_JarCap", 0x8D5A36, 0.6)
    bottle_cap = b.mat("Kitchen_BottleCap", 0x9FC7B8, 0.3)
    straw = b.mat("Kitchen_Straw", 0xE36B5A, 0.6)
    sauce = b.mat("Kitchen_Sauce", 0xD9503F, 0.5)
    bowl_white = b.mat("Kitchen_BowlWhite", 0xFBF6EC, 0.5)
    bowl_rim = b.mat("Kitchen_BowlRim", 0xF0E6D2, 0.5)
    teal_pot = b.mat("Kitchen_TealPot", 0x9BD4C0, 0.3)
    blue_pot = b.mat("Kitchen_BluePot", 0x6E9FB8, 0.5)
    orange_pot = b.mat("Kitchen_OrangePot", 0xD9785F, 0.6)
    bowl_cream = b.mat("Kitchen_BowlCream", 0xF2E6CF, 0.6)
    bowl_amber = b.mat("Kitchen_BowlAmber", 0xE9A25C, 0.6)
    bowl_green = b.mat("Kitchen_BowlGreen", 0x8FB98A, 0.6)
    pizza_base = b.mat("Kitchen_PizzaCrust", 0xF2C271, 0.8)
    pizza_cheese = b.mat("Kitchen_PizzaCheese", 0xFFB347, 0.7)
    fruit_mats = [
        b.mat("Kitchen_FruitOrange", 0xFF9F3F, 0.55), b.mat("Kitchen_FruitLemon", 0xF5D04C, 0.55), b.mat("Kitchen_FruitApple", 0xE9654F, 0.55),
        b.mat("Kitchen_FruitGreen", 0x8FBF62, 0.55), b.mat("Kitchen_FruitPeach", 0xFFBE5C, 0.55), b.mat("Kitchen_FruitPearl", 0xF2E2C0, 0.55),
    ]
    terracotta = b.mat("Kitchen_Terracotta", 0xD58C6D, 0.85)
    leaf_a = b.mat("Kitchen_LeafA", LEAF_A, 0.82)
    leaf_b = b.mat("Kitchen_LeafB", LEAF_B, 0.82)
    lamp_core = b.mat("Kitchen_LampCore", 0xFFD69A, 0.4, 0.0, emis=0xFFD69A, emis_strength=1.4)

    W, D, H = 2.52, 0.8, 0.88
    topY = H + 0.1

    # ---------- 柜体 + 台面 + 踢脚
    b.box((W, H, D), (-0.06, H / 2 + 0.03, 0), light, bevel=0.025, seg=2)
    b.box((W + 0.1, 0.1, D + 0.1), (-0.06, H + 0.05, 0), stone, bevel=0.02, seg=2)
    b.box((W + 0.02, 0.07, D + 0.02), (-0.06, 0.035, 0), mid, bevel=0.015)

    # ---------- 左段开放格
    b.box((0.72, 0.56, 0.03), (-0.9, 0.42, D / 2 + 0.002), lining, bevel=0.008, seg=1)
    for s in (0, 1):
        b.box((0.76, 0.045, 0.1), (-0.9, 0.2 + s * 0.42, D / 2 + 0.04), white, bevel=0.01, seg=1)
    b.box((0.3, 0.2, 0.024), (-0.98, 0.3, D / 2 + 0.03), tray, bevel=0.008, seg=1)
    b.box((0.3, 0.034, 0.03), (-0.98, 0.4, D / 2 + 0.035), handle_mat, bevel=0.008, seg=1)
    b.cyl(0.1, 0.12, 0.26, (-0.76, 0.66, D / 2 - 0.02), b.mat("Kitchen_Crock", 0xD8CDB8, 0.8), sides=10, bevel=0.014)
    b.cyl(0.105, 0.105, 0.035, (-0.76, 0.8, D / 2 - 0.02), dark, sides=10, bevel=0.01)

    # ---------- 中段开放格
    b.box((0.86, 0.56, 0.03), (-0.1, 0.42, D / 2 + 0.002), lining, bevel=0.008, seg=1)
    b.box((0.9, 0.045, 0.1), (-0.1, 0.42, D / 2 + 0.04), white, bevel=0.01, seg=1)
    b.cyl(0.13, 0.11, 0.2, (-0.38, 0.3, D / 2 - 0.03), orange_pot, sides=10, bevel=0.014)
    b.cyl(0.12, 0.12, 0.03, (-0.38, 0.41, D / 2 - 0.03), dark, sides=10, bevel=0.008)
    b.cyl(0.11, 0.09, 0.2, (-0.08, 0.3, D / 2 - 0.04), blue_pot, sides=10, bevel=0.014)
    for i, bm in enumerate((bowl_cream, bowl_amber, bowl_green)):
        b.cyl(0.075, 0.075, 0.035, (0.16, 0.23 + i * 0.06, D / 2 - 0.02), bm, sides=10, bevel=0.008)
    b.box((0.16, 0.2, 0.14), (0.32, 0.3, D / 2 - 0.04), orange_pot, bevel=0.016)
    b.cyl(0.08, 0.09, 0.22, (-0.06, 0.62, D / 2 + 0.02), teal_pot, sides=10, bevel=0.014)
    b.cyl(0.085, 0.085, 0.035, (-0.06, 0.74, D / 2 + 0.02), dark, sides=10, bevel=0.008)

    # ---------- 右段白色抽屉柜
    b.box((0.62, H - 0.1, 0.05), (0.7, H / 2 + 0.04, D / 2 + 0.01), white, bevel=0.012)
    for i in range(2):
        b.box((0.54, 0.32, 0.035), (0.7, 0.26 + i * 0.38, D / 2 + 0.045), white, bevel=0.014)
        b.box((0.54, 0.012, 0.04), (0.7, 0.42 + i * 0.38, D / 2 + 0.05), b.mat("Kitchen_DrawerLine", 0xDED7C8, 0.7), bevel=0.003, seg=1)
        b.sphere(0.035, (0.7, 0.26 + i * 0.38, D / 2 + 0.075), handle_mat, u=10, v=6)
    b.box((0.03, 0.16, 0.24), (1.27, 0.6, 0.1), mid, bevel=0.008)

    # ---------- 圆顶披萨烤炉（台面左端，朝右前方）
    b.push((-0.92, topY, -0.06), (0, 0.62, 0))
    b.box((0.74, 0.05, 0.66), (0, 0.025, 0), dark_metal, bevel=0.014)
    b.box((0.62, 0.04, 0.54), (0, 0.06, 0), b.mat("Kitchen_OvenFloor", 0x3C3F45, 0.7), bevel=0.012)
    b.box((0.56, 0.2, 0.5), (0, 0.16, 0.02), oven_shell, bevel=0.02)
    # 半圆柱拱顶：轴向沿 z（炉口朝 +z），底在 y=0.26，顶点 ≈0.596
    _vault(b, oven_shell, 0.0, 0.26, 0.02, 0.25, 0.3, 0.336, seg=16)
    b.cyl(0.07, 0.08, 0.07, (0, 0.59, -0.02), oven_trim, sides=10, bevel=0.012)
    b.sphere(0.045, (0, 0.64, -0.02), oven_trim, u=10, v=6)
    # 炉口
    b.box((0.46, 0.24, 0.05), (0, 0.2, 0.285), oven_trim, bevel=0.014, seg=2)
    b.box((0.28, 0.27, 0.014), (0, 0.21, 0.306), dark_metal, bevel=0.006, seg=1)
    b.box((0.23, 0.12, 0.012), (0, 0.14, 0.312), dark_metal, bevel=0.006, seg=1)
    # 炉里的披萨
    b.cyl(0.075, 0.075, 0.012, (0, 0.13, 0.325), pizza_base, rot=(PI / 2, 0, 0), sides=14, bevel=0.005, seg=1)
    b.cyl(0.06, 0.06, 0.014, (0, 0.13, 0.328), pizza_cheese, rot=(PI / 2, 0, 0), sides=14, bevel=0.005, seg=1)
    # 提手
    for s in (-1, 1):
        b.torus(0.045, 0.014, (s * 0.32, 0.31, 0), metal, rot=(0, 0, -s * PI / 2), arc=PI, major=12, minor=6)
    b.pop()

    # ---------- 汤锅
    pot_x = -0.32
    b.push((pot_x, topY, -0.12))
    b.cyl(0.19, 0.19, 0.24, (0, 0.12, 0), dark_metal, sides=18, bevel=0.02)
    b.torus(0.195, 0.018, (0, 0.24, 0), metal, rot=(PI / 2, 0, 0), major=22, minor=6)
    b.cyl(0.175, 0.175, 0.028, (0, 0.262, 0), metal, sides=18, bevel=0.01)
    b.sphere(0.05, (0, 0.295, 0), dark_metal, u=10, v=6)
    for s in (-1, 1):
        b.box((0.16, 0.035, 0.06), (s * 0.26, 0.2, 0), dark_metal, rot=(0, 0, s * 0.12), bevel=0.012)
    b.pop()

    # ---------- 木托盘 + 三只调料罐
    b.box((0.44, 0.035, 0.2), (0.02, topY + 0.02, -0.3), tray, rot=(0, 0.06, 0), bevel=0.012)
    for dx, jm, h in ((-0.13, jar_mats[0], 0.15), (0.0, jar_mats[1], 0.17), (0.13, jar_mats[2], 0.13)):
        b.cyl(0.042, 0.045, h, (0.02 + dx, topY + 0.04 + h / 2, -0.3), jm, sides=10, bevel=0.01)
        b.cyl(0.03, 0.03, 0.03, (0.02 + dx, topY + 0.06 + h, -0.3), jar_cap, sides=8, bevel=0.006)

    # ---------- 高瓶 + 柠檬水杯
    b.cyl(0.04, 0.05, 0.3, (0.34, topY + 0.15, -0.24), clear_glass, sides=12, bevel=0.014)
    b.cyl(0.025, 0.04, 0.08, (0.34, topY + 0.34, -0.24), bottle_cap, sides=8, bevel=0.01)
    b.cyl(0.06, 0.05, 0.14, (0.56, topY + 0.07, -0.22), lemonade, sides=12, bevel=0.012)
    b.cyl(0.011, 0.011, 0.2, (0.59, topY + 0.17, -0.22), straw, rot=(0.15, 0, -0.3), sides=6, bevel=0.003, seg=1)
    b.sphere(0.05, (0.56, topY + 0.15, -0.22), mint, scale=(1.1, 0.5, 1.1), u=10, v=6)

    # ---------- 切菜板 + 面包片 + 刀
    b.box((0.54, 0.04, 0.36), (0.2, topY + 0.025, 0.16), wood_board, rot=(0, 0.06, 0), bevel=0.014, seg=2)
    for (dx, dz, bm) in ((-0.12, 0.02, bread_mats[0]), (0.02, 0.04, bread_mats[1]), (0.13, 0.0, bread_mats[2])):
        b.box((0.18, 0.035, 0.11), (0.24 + dx, topY + 0.065, 0.16 + dz), bm, rot=(0, 0.3 + dz * 2, 0), bevel=0.016, seg=2)
        b.box((0.185, 0.02, 0.115), (0.24 + dx, topY + 0.047, 0.16 + dz), bread_crust, rot=(0, 0.3 + dz * 2, 0), bevel=0.008, seg=1)
    b.box((0.22, 0.02, 0.06), (0.12, topY + 0.09, 0.2), metal, rot=(0, 0.5, 0), bevel=0.006, seg=1)
    b.box((0.1, 0.035, 0.045), (0.0, topY + 0.095, 0.215), deep, rot=(0, 0.5, 0), bevel=0.01)

    # ---------- 小浅碗（红色蘸酱）
    b.cyl(0.11, 0.085, 0.07, (0.56, topY + 0.05, 0.2), white, sides=14, bevel=0.012)
    b.cyl(0.085, 0.085, 0.02, (0.56, topY + 0.075, 0.2), sauce, sides=14, bevel=0.004, seg=1)

    # ---------- 大水果碗
    b.push((0.84, topY, 0.02))
    b.cyl(0.25, 0.15, 0.15, (0, 0.075, 0), bowl_white, sides=18, bevel=0.02)
    b.cyl(0.26, 0.26, 0.02, (0, 0.15, 0), bowl_rim, sides=18, bevel=0.008)
    fruits = [(0, 0.21, 0, 0.1, 0), (-0.13, 0.19, 0.05, 0.085, 1), (0.12, 0.19, 0.04, 0.088, 2),
              (0.02, 0.18, -0.11, 0.08, 3), (-0.08, 0.18, -0.08, 0.075, 4), (0.14, 0.2, -0.07, 0.07, 5)]
    for k, (x, y, z, r, mi) in enumerate(fruits):
        b.sphere(r, (x, y, z), fruit_mats[mi], rot=(k * 0.7, k * 1.1, k * 0.5), u=12, v=8)
    b.sphere(0.07, (0.02, 0.26, -0.02), mint, scale=(1.2, 0.5, 0.9), rot=(0, 0.3, 0.4), u=8, v=6)
    b.pop()

    # ---------- 台面左后角香草盆栽
    b.push((-1.18, topY, -0.28))
    b.cyl(0.075, 0.06, 0.14, (0, 0.07, 0), terracotta, sides=10, bevel=0.012)
    for i in range(5):
        a = (i / 5) * TAU
        b.cone(0.045, 0.2, (math.cos(a) * 0.045, 0.22, math.sin(a) * 0.045), leaf_a if i % 2 else leaf_b, rot=(math.sin(a) * 0.4, 0, -math.cos(a) * 0.4), sides=4)
    b.pop()

    # ---------- 台面角落小暖灯
    b.cyl(0.04, 0.05, 0.1, (1.08, topY + 0.05, 0.28), dark, sides=10, bevel=0.01)
    b.sphere(0.075, (1.08, topY + 0.15, 0.28), lamp_core, u=12, v=8)

    b.finalize("Kitchen_Body")
    return b


def _vault(b, mat, cx, cy, cz, half_len, rx, ry, seg=16):
    """半椭圆拱顶：轴沿 z，底平面在 y=cy，顶点 y=cy+ry。侧壳平滑 + 两端平面半圆盖。"""
    n = seg + 1
    verts = []
    for zz in (cz - half_len, cz + half_len):
        for j in range(seg + 1):
            th = PI * j / seg
            verts.append((cx + rx * math.cos(th), cy + ry * math.sin(th), zz))
    faces = [(j, j + 1, n + j + 1, n + j) for j in range(seg)]
    b.poly(verts, faces, mat, smooth=True, name="Kitchen_OvenArchShell")
    for k in (0, 1):
        ring = verts[k * n:(k + 1) * n]
        cap = list(ring) if k == 0 else list(reversed(ring))
        b.poly(cap, [tuple(range(len(cap)))], mat, smooth=False, name="Kitchen_OvenArchCap")


# ============================================================ 钓鱼码头
def build_fishing_pier():
    b = Builder()
    light = b.mat("Pier_WoodLight", WOOD_LIGHT, 0.86)
    mid = b.mat("Pier_WoodMid", WOOD_MID, 0.88)
    dark = b.mat("Pier_WoodDark", WOOD_DARK, 0.9)
    deep = b.mat("Pier_WoodDeep", WOOD_DEEP, 0.92)
    rope = b.mat("Pier_Rope", ROPE, 0.95)
    metal = b.mat("Pier_Metal", 0x8D99A4, 0.45, 0.4)
    buoy_white = b.mat("Pier_BuoyWhite", 0xF8F3E8, 0.75)
    buoy_red = b.mat("Pier_BuoyRed", 0xE56B58, 0.7)
    rod_mat = b.mat("Pier_Rod", 0x6B4F35, 0.55)
    reel_grip = b.mat("Pier_ReelGrip", 0xD8B06B, 0.5)
    line_mat = b.mat("Pier_Line", 0xE9EEF2, 0.5)
    fish_blue = b.mat("Pier_FishBlue", 0x7DC8DC, 0.6)
    stool_pad = b.mat("Pier_StoolPad", 0xF2E3C2, 0.85)
    lantern_glass = b.mat("Pier_LanternGlass", 0xFFE7B8, 0.2, 0.0, alpha=0.55)
    lantern_core = b.mat("Pier_LanternCore", 0xFFD18A, 0.4, 0.0, emis=0xFFD18A, emis_strength=1.5)

    deckY = 0.42
    deckW = 1.34
    length = 5.1
    plank_count = 17

    # ---------- 桥面木板（确定性小抖动，避免机械对齐）
    for i in range(plank_count):
        z = 0.15 + (i / (plank_count - 1)) * length
        w = deckW + (((i * 7) % 5) - 2) * 0.011
        jx = (((i * 3) % 5) - 2) * 0.006
        b.box((w, 0.075, 0.27), (jx, deckY, z), mid if i % 4 == 0 else light, rot=(0, (((i * 5) % 4) - 1.5) * 0.008, (((i * 11) % 4) - 1.5) * 0.004), bevel=0.018, seg=1)
    # 纵向承重梁
    for x in (-0.5, 0.5):
        b.box((0.11, 0.13, length + 0.5), (x, deckY - 0.09, 0.15 + length / 2), dark, bevel=0.016)
    # 入口两级台阶
    b.box((1.25, 0.07, 0.34), (0, 0.27, -0.12), mid, bevel=0.018)
    b.box((1.25, 0.07, 0.34), (0, 0.13, -0.42), light, bevel=0.018)

    # ---------- 桥桩
    for z in (0.22, 1.65, 3.1, 4.7):
        for x in (-0.64, 0.64):
            b.cyl(0.085, 0.1, 1.75, (x, -0.05, z), dark, sides=10, bevel=0.012)
            b.cyl(0.1, 0.1, 0.07, (x, 0.72, z), deep, sides=10, bevel=0.012)
    # 栏杆立柱
    for x in (-0.64, 0.64):
        for z in (0.22, 1.65, 3.1):
            b.cyl(0.045, 0.055, 0.85, (x, deckY + 0.44, z), mid, sides=8, bevel=0.008)
        b.between((x, deckY + 0.84, 0.22), (x, deckY + 0.82, 1.65), 0.035, rope, sides=6)
        b.between((x, deckY + 0.82, 1.65), (x, deckY + 0.8, 3.1), 0.035, rope, sides=6)
        b.between((x, deckY + 0.45, 0.22), (x, deckY + 0.45, 1.65), 0.022, rope, sides=6)
        b.between((x, deckY + 0.45, 1.65), (x, deckY + 0.45, 3.1), 0.022, rope, sides=6)
    # 入口两侧立柱
    b.cyl(0.07, 0.08, 1.0, (-0.64, deckY + 0.42, 0.22), mid, sides=8, bevel=0.01)
    b.cyl(0.07, 0.08, 1.0, (0.64, deckY + 0.42, 0.22), mid, sides=8, bevel=0.01)

    # ---------- 救生圈（左侧栏杆）
    b.push((-0.71, deckY + 0.5, 1.9), (0, PI / 2, 0))
    b.torus(0.2, 0.065, (0, 0, 0), buoy_white, major=24, minor=10)
    for i in range(4):
        b.torus(0.2, 0.068, (0, 0, 0), buoy_red, rot=(0, 0, i * (PI / 2) + 0.15), arc=0.45, major=6, minor=8)
    b.pop()

    # ---------- 鱼线（静态，从竿尖到浮漂）
    b.between((-0.3, deckY + 2.35, 6.5), (0.24, 0.09, 6.67), 0.008, line_mat, sides=5)

    # ---------- 木桶 + 鱼
    b.push((-0.28, deckY + 0.04, 3.95))
    b.cyl(0.2, 0.17, 0.34, (0, 0.17, 0), mid, sides=14, bevel=0.015, seg=2)
    b.cyl(0.205, 0.205, 0.035, (0, 0.28, 0), dark, sides=14, bevel=0.008)
    b.cyl(0.175, 0.175, 0.035, (0, 0.06, 0), dark, sides=14, bevel=0.008)
    b.torus(0.18, 0.02, (0, 0.34, 0), metal, arc=PI, major=16, minor=6)
    b.sphere(0.07, (0.06, 0.32, 0), fish_blue, scale=(1.6, 0.65, 0.7), rot=(0.3, 0, 0.4), u=10, v=6)
    b.cone(0.06, 0.12, (-0.08, 0.33, 0), fish_blue, rot=(0, 0, PI / 2), scale=(1, 1, 0.4), sides=4)
    b.pop()

    # ---------- 折叠小凳
    b.push((0.12, deckY + 0.04, 3.7))
    b.box((0.42, 0.045, 0.32), (0, 0.38, 0), light, bevel=0.014, seg=2)
    for x in (-0.16, 0.16):
        b.between((x, 0.36, -0.12), (x, 0, 0.14), 0.025, metal, sides=6)
        b.between((x, 0.36, 0.12), (x, 0, -0.14), 0.025, metal, sides=6)
    b.box((0.3, 0.03, 0.2), (0, 0.42, 0), stool_pad, bevel=0.012)
    b.pop()

    b.finalize("Pier_Body")

    # ---------- 鱼竿（绕自身原点轻摆）
    rod_pos = (0.34, deckY + 0.08, 4.5)
    b.push(rod_pos)
    # 竿身：沿 +Y 长 2.8，先平移 +1.4 再按 (0.86, 0, -0.12) 倾斜
    b.push((0, 0, 0), (0.86, 0, -0.12))
    b.cyl(0.014, 0.035, 2.8, (0, 1.4, 0), rod_mat, sides=8, bevel=0.006)
    b.pop()
    b.cyl(0.05, 0.05, 0.09, (0, 0.18, 0.14), metal, rot=(0.86, 0, -0.12), sides=10, bevel=0.01)
    b.cyl(0.025, 0.025, 0.14, (0.02, 0.15, 0.06), reel_grip, rot=(0.86, 0, -0.12), sides=8, bevel=0.006)
    b.pop()
    b.finalize("Pier_Rod", pivot=rod_pos)

    # ---------- 入口灯笼（绕挂点摆）
    lantern_pos = (0.64, deckY + 0.92, 0.22)
    b.push(lantern_pos, (0, 0, -0.2))
    b.cyl(0.025, 0.025, 0.35, (0, 0.26, 0), dark, rot=(0, 0, 0.4), sides=6, bevel=0.006)
    b.cyl(0.1, 0.1, 0.045, (0.14, 0.46, 0), dark, sides=10, bevel=0.01)
    b.cyl(0.085, 0.075, 0.18, (0, 0.37, 0), lantern_glass, sides=10, bevel=0.008)
    b.sphere(0.055, (0, 0.37, 0), lantern_core, u=10, v=6)
    b.cyl(0.075, 0.085, 0.04, (0, 0.27, 0), dark, sides=10, bevel=0.01)
    b.pop()
    b.finalize("Pier_Lantern", pivot=lantern_pos)

    return b


# ============================================================ 棕榈树下休闲角
def build_lounge_set():
    b = Builder()
    light = b.mat("Lounge_WoodLight", WOOD_LIGHT, 0.86)
    mid = b.mat("Lounge_WoodMid", WOOD_MID, 0.88)
    dark = b.mat("Lounge_WoodDark", WOOD_DARK, 0.9)
    cream = b.mat("Lounge_Cream", 0xF7EFE0, 0.93)
    cream_dark = b.mat("Lounge_CreamDark", 0xE9DCC4, 0.93)
    cream_line = b.mat("Lounge_CreamLine", 0xEEE2CB, 0.93)
    towel = b.mat("Lounge_Towel", 0x9FD0C4, 0.9)
    gwood = b.mat("Lounge_GuitarWood", 0xD99A5D, 0.62)
    gdark = b.mat("Lounge_GuitarDark", 0x8D5A36, 0.66)
    gstring = b.mat("Lounge_GuitarString", 0xF0EADC, 0.5)
    cream_mat = b.mat("Lounge_Peg", 0xF2EAD9, 0.6)
    basket = b.mat("Lounge_Basket", 0xD7B280, 0.92)
    basket_mid = b.mat("Lounge_BasketMid", 0xC49A67, 0.9)
    basket_dark = b.mat("Lounge_BasketDark", 0xB98C5A, 0.9)
    baguette = b.mat("Lounge_Baguette", 0xE6B877, 0.85)
    fruit_org = b.mat("Lounge_FruitOrange", 0xFFA73F, 0.6)
    fruit_red = b.mat("Lounge_FruitRed", 0xE9654F, 0.6)
    fruit_yel = b.mat("Lounge_FruitYellow", 0xF5D04C, 0.6)
    lemon_glass = b.mat("Lounge_Glass", 0xE9F7F2, 0.12, 0.0, alpha=0.62)
    lemonade = b.mat("Lounge_Lemonade", 0xF6D36B, 0.2, 0.0, alpha=0.78)
    straw = b.mat("Lounge_Straw", 0xE36B5A, 0.6)
    lemon = b.mat("Lounge_Lemon", 0xF4D54D, 0.5)
    terracotta = b.mat("Lounge_Terracotta", 0xD58C6D, 0.85)
    leaf_a = b.mat("Lounge_LeafA", LEAF_A, 0.82)
    leaf_b = b.mat("Lounge_LeafB", LEAF_B, 0.82)
    night_core = b.mat("Lounge_LampCore", 0xFFD28A, 0.4, 0.0, emis=0xFFD28A, emis_strength=1.3)

    # ---------- 躺椅（朝 +z，靠背后仰）
    back_tilt = 0.71
    seat_y = 0.40
    b.box((0.64, 0.11, 0.8), (0, seat_y + 0.07, 0.3), cream, rot=(-0.06, 0, 0), bevel=0.03, seg=2)
    b.box((0.68, 0.05, 0.82), (0, seat_y - 0.008, 0.3), mid, rot=(-0.06, 0, 0), bevel=0.016, seg=2)
    for i in range(4):
        b.box((0.06, 0.115, 0.8), (-0.21 + i * 0.14, seat_y + 0.07, 0.3), cream_line, rot=(-0.06, 0, 0), bevel=0.02, seg=1)
    back_len = 0.84
    back_mid = back_len / 2
    b.push((0, seat_y + 0.03, -0.08), (-(PI / 2 - back_tilt), 0, 0))
    b.box((0.64, back_len, 0.1), (0, back_mid, 0.045), cream, bevel=0.03, seg=2)
    b.box((0.68, back_len + 0.02, 0.045), (0, back_mid, -0.03), mid, bevel=0.016, seg=2)
    for i in range(4):
        b.box((0.06, back_len, 0.105), (-0.21 + i * 0.14, back_mid, 0.045), cream_line, bevel=0.02, seg=1)
    for i in range(4):
        b.box((0.06, back_len + 0.06, 0.035), (-0.27 + i * 0.18, back_mid, -0.07), light, bevel=0.012)
    b.box((0.4, 0.26, 0.1), (0.02, back_mid + 0.2, 0.13), cream_dark, rot=(0.12, 0, 0.04), bevel=0.035, seg=2)
    b.pop()
    for s in (-1, 1):
        x = s * 0.35
        b.box((0.06, 0.08, 0.86), (x, seat_y, 0.3), mid, rot=(-0.06, 0, 0), bevel=0.016)
        b.box((0.06, 0.08, back_len + 0.04), (x, seat_y + 0.03 + math.sin(back_tilt) * back_mid, -0.08 - math.cos(back_tilt) * back_mid), mid, rot=(back_tilt, 0, 0), bevel=0.016)
        b.box((0.065, 0.32, 0.065), (x, 0.16, 0.63), dark, bevel=0.014)
        b.box((0.065, 0.3, 0.065), (x, 0.15, -0.02), dark, bevel=0.014)
        b.box((0.07, 0.05, 0.66), (x + s * 0.02, 0.56, 0.2), light, rot=(0.12, 0, 0), bevel=0.016)
        b.box((0.055, 0.2, 0.055), (x + s * 0.02, 0.48, 0.5), dark, bevel=0.012)
    b.box((0.62, 0.04, 0.24), (0, 0.6, 0.52), towel, rot=(0.12, 0, 0), bevel=0.014, seg=2)
    b.box((0.3, 0.22, 0.035), (0.2, 0.48, 0.635), towel, rot=(0.12, 0, 0), bevel=0.012)

    # ---------- 小圆几 + 饮料 + 小盆栽
    b.push((-0.49, 0, 0.76))
    b.cyl(0.33, 0.33, 0.055, (0, 0.55, 0), light, sides=20, bevel=0.02, seg=2)
    b.cyl(0.045, 0.06, 0.52, (0, 0.28, 0), mid, sides=8, bevel=0.01)
    b.cyl(0.22, 0.24, 0.045, (0, 0.025, 0), dark, sides=14, bevel=0.012)
    b.cyl(0.07, 0.055, 0.2, (0.1, 0.68, 0.04), lemon_glass, sides=14, bevel=0.012)
    b.cyl(0.062, 0.05, 0.13, (0.1, 0.65, 0.04), lemonade, sides=14, bevel=0.01)
    b.cyl(0.01, 0.01, 0.22, (0.13, 0.79, 0.04), straw, rot=(0, 0, -0.25), sides=6, bevel=0.003, seg=1)
    b.sphere(0.04, (0.1, 0.78, 0.04), lemon, scale=(1.3, 0.4, 1.3), u=10, v=6)
    b.cyl(0.07, 0.06, 0.12, (-0.13, 0.64, -0.06), terracotta, sides=10, bevel=0.012)
    for i in range(4):
        a = (i / 4) * TAU
        b.cone(0.045, 0.16, (-0.13 + math.cos(a) * 0.045, 0.77, -0.06 + math.sin(a) * 0.045), leaf_a if i % 2 else leaf_b, rot=(math.sin(a) * 0.5, 0, -math.cos(a) * 0.5), sides=4)
    b.pop()

    # ---------- 两只木桩
    for sx, sz, sr, sh in ((0.9, 0.06, 0.19, 0.42), (1.3, 0.42, 0.17, 0.34)):
        b.cyl(sr, sr * 1.1, sh, (sx, sh / 2, sz), mid, sides=12, bevel=0.014)
        b.cyl(sr * 1.02, sr * 1.02, 0.045, (sx, sh + 0.02, sz), light, sides=12, bevel=0.01)
        b.cyl(sr * 0.7, sr * 0.7, 0.012, (sx, sh + 0.046, sz), cream_dark, sides=12, bevel=0.004, seg=1)

    # ---------- 木吉他（斜靠）
    b.push((0.84, 0, 0.5), (0.08, 0.22, -0.3))
    b.sphere(0.25, (0, 0.27, 0), gwood, scale=(1, 1.08, 0.34), u=16, v=10)
    b.sphere(0.2, (0, 0.59, 0), gwood, scale=(1, 0.95, 0.32), u=16, v=10)
    b.cyl(0.055, 0.055, 0.03, (0, 0.34, 0.088), gdark, rot=(PI / 2, 0, 0), sides=14, bevel=0.006)
    b.box((0.2, 0.03, 0.04), (0, 0.42, 0.086), gdark, rot=(0, 0, 0), bevel=0.008)
    b.cyl(0.045, 0.055, 0.66, (0, 1.0, -0.02), gdark, sides=8, bevel=0.01)
    b.box((0.14, 0.2, 0.04), (0, 1.36, -0.04), gdark, bevel=0.014)
    for i in range(3):
        b.cyl(0.014, 0.014, 0.065, (-0.045 + i * 0.045, 1.38, 0.02), cream_mat, rot=(PI / 2, 0, 0), sides=6, bevel=0.004, seg=1)
    for i in range(3):
        b.between((-0.022 + i * 0.022, 0.36, 0.078), (-0.018 + i * 0.018, 1.36, 0.01), 0.004, gstring, sides=4)
    b.pop()

    # ---------- 野餐篮 + 水果 + 法棍
    b.push((1.7, 0, 0.3))
    b.cyl(0.25, 0.21, 0.27, (0, 0.135, 0), basket, sides=14, bevel=0.02, seg=2)
    b.torus(0.23, 0.03, (0, 0.29, 0), basket_mid, arc=PI, major=18, minor=8)
    b.torus(0.19, 0.022, (0, 0.39, 0), basket_dark, arc=PI, major=16, minor=6)
    for x, z, fm in ((-0.08, 0.03, fruit_org), (0.08, 0.02, fruit_red), (0, -0.06, fruit_yel)):
        b.sphere(0.085, (x, 0.3, z), fm, u=10, v=7)
    b.cyl(0.045, 0.04, 0.4, (0.16, 0.38, -0.1), baguette, rot=(0.3, 0, -0.5), sides=8, bevel=0.008)
    b.pop()

    # ---------- 桌边小暖灯
    b.cyl(0.03, 0.045, 0.11, (-0.68, 0.62, 0.86), dark, sides=8, bevel=0.008)
    b.sphere(0.065, (-0.68, 0.74, 0.86), night_core, u=12, v=8)

    b.finalize("Lounge_Body")
    return b


# ============================================================ 篝火角
def build_campfire():
    b = Builder()
    stone = b.mat("Camp_Stone", 0x9DA1A0, 0.96)
    stone_dark = b.mat("Camp_StoneDark", 0x7C8182, 0.96)
    log_mat = b.mat("Camp_Log", 0x8A623F, 0.9)
    log_light = b.mat("Camp_LogLight", 0xB18458, 0.85)
    cut_mat = b.mat("Camp_LogCut", 0xDBB98C, 0.85)
    char_mat = b.mat("Camp_Char", 0x3B2A20, 0.9)

    for i in range(11):
        a = (i / 11) * TAU
        r = 0.62 + (i % 2) * 0.05
        s = 0.15 + (i % 3) * 0.035
        b.ico(s, (math.cos(a) * r, 0.1, math.sin(a) * r), stone if i % 2 else stone_dark,
              scale=(1.15, 0.82, 1.0), rot=(0.35 + i * 0.61, 0.5 + i * 1.27, 0.2 + i * 0.43), subdiv=1, smooth=False, name="Camp_Stone")
    # 火床中心焦炭圆盘（火光面由 three.js 叠加）
    b.cyl(0.13, 0.13, 0.014, (0, 0.06, 0), char_mat, sides=14, bevel=0.004, seg=1)
    # 柴堆：5 根斜放
    for i in range(5):
        a = (i / 5) * TAU + 0.3
        b.cyl(0.07, 0.085, 0.72, (math.cos(a) * 0.18, 0.28, math.sin(a) * 0.18), log_mat if i % 2 else log_light,
              rot=(-math.sin(a) * 0.55, 0, math.cos(a) * 0.55), sides=8, bevel=0.014)

    # 原木坐凳：平切端面
    def log_seat(length, r, mat, x, z, rot_y):
        b.push((x, 0, z), (0, rot_y, 0))
        b.cyl(r, r * 1.04, length, (0, r, 0), mat, rot=(0, 0, PI / 2), sides=14, bevel=0.02, seg=2)
        for sx in (-1, 1):
            b.cyl(r * 0.86, r * 0.86, 0.022, (sx * (length / 2 + 0.004), r, 0), cut_mat, rot=(0, 0, PI / 2), sides=14, bevel=0.006, seg=1)
        b.pop()

    log_seat(1.45, 0.168, log_mat, -0.25, -1.28, 0.1)
    log_seat(1.35, 0.162, log_light, -1.13, 0.05, -0.45)
    log_seat(1.78, 0.175, log_light, 0.3, 1.05, 0.45)

    b.finalize("Campfire_Body")
    return b


# ============================================================ 吊床（布面为独立可摆动节点）
def build_hammock():
    b = Builder()
    wood = b.mat("Hammock_Wood", 0xE4C99E, 0.86)
    wood_dark = b.mat("Hammock_WoodDark", 0xC49C68, 0.88)
    rope = b.mat("Hammock_Rope", 0xD9C39C, 0.95)
    cloth_mat = b.mat("Hammock_Cloth", 0xF7EFDF, 0.94, double_sided=True)
    pillow_mat = b.mat("Hammock_Pillow", 0xFFFFFF, 0.9)
    cushion_mat = b.mat("Hammock_Cushion", 0xFFE08A, 0.9)

    # ---------- 立柱（静态）
    b.cyl(0.115, 0.16, 1.84, (-1.35, 0.92, 0), wood, sides=10, bevel=0.02, seg=2)
    b.sphere(0.16, (-1.35, 1.89, 0), wood_dark, u=12, v=8)
    b.cyl(0.175, 0.175, 0.055, (-1.35, 1.62, 0), wood_dark, sides=10, bevel=0.01)
    b.cyl(0.17, 0.17, 0.045, (-1.35, 0.22, 0), wood_dark, sides=10, bevel=0.01)
    # 横销（斜插在左柱上：JS 里 rotation.z = π/2-0.18 后 rotation.y = -0.3）
    b.cyl(0.035, 0.035, 0.6, (-1.2, 1.66, 0.02), wood_dark, rot=(0, -0.3, PI / 2 - 0.18), sides=8, bevel=0.01)
    b.cyl(0.085, 0.11, 1.72, (1.35, 0.86, 0), wood, sides=10, bevel=0.02, seg=2)
    b.cyl(0.105, 0.105, 0.05, (1.35, 1.62, 0), wood_dark, sides=10, bevel=0.01)
    b.finalize("Hammock_Body")

    # ---------- 吊床布面 + 撑杆 + 吊绳 + 枕头靠垫（整体节点，绕原点轻摆）
    HALF, CLOTH_W, END_Y, SAG = 1.3, 0.74, 1.5, 0.86

    def sag_y(x):
        return END_Y - SAG * (1 - (x / HALF) ** 2)

    nx, nz = 24, 6
    verts = []
    for i in range(nx + 1):
        x = -HALF + 2 * HALF * i / nx
        for j in range(nz + 1):
            z = -CLOTH_W / 2 + CLOTH_W * j / nz
            edge = (abs(z) / (CLOTH_W / 2)) ** 1.7 * 0.11
            verts.append((x, sag_y(x) + edge, z))
    faces = []
    for i in range(nx):
        for j in range(nz):
            a = i * (nz + 1) + j
            c = (i + 1) * (nz + 1) + j
            faces.append((a, a + 1, c + 1, c))
    b.poly(verts, faces, cloth_mat, smooth=True, name="Hammock_ClothSurface")
    for x in (-HALF, HALF):
        b.cyl(0.036, 0.036, CLOTH_W + 0.14, (x, END_Y, 0), wood_dark, rot=(PI / 2, 0, 0), sides=8, bevel=0.008)
    for px, s in ((-1.35, -1), (1.35, 1)):
        a = (px, 1.68, 0.02)
        for z in (-0.3, 0.3):
            b.between(a, (s * HALF, END_Y + 0.02, z), 0.02, rope, sides=5)
    b.sphere(0.21, (-0.22, sag_y(-0.22) + 0.11, 0.04), pillow_mat, scale=(1.1, 0.5, 1.35), rot=(0, 0.1, 0.42), u=14, v=8)
    b.sphere(0.21, (0.72, sag_y(0.72) + 0.13, -0.02), cushion_mat, scale=(1.25, 0.45, 1.25), rot=(0, -0.15, -0.3), u=14, v=8)
    b.finalize("Hammock_Cloth", pivot=(0, 0, 0))
    return b


BUILDERS = {
    "hologram": build_hologram,
    "tide-station": build_tide_station,
    "beach-kitchen": build_beach_kitchen,
    "fishing-pier": build_fishing_pier,
    "lounge-set": build_lounge_set,
    "campfire": build_campfire,
    "hammock": build_hammock,
}