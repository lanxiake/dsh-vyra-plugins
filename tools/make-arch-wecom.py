# wecom-bugfix-loop 工作原理架构图 v2（1600x1120）
# 排布：状态源(顶) → 4个阶段(上排) → 3个阶段(下排) → 三条铁律(底)
# 连线一律走「槽位」，不穿越任何文字
from PIL import Image, ImageDraw, ImageFont
import math
import os

W, H = 1600, 1120
OUT = r"C:\myself\projects\my\open-source\dsh-vyra-plugins\.tmp-pkg\wecom\product\01-架构图.png"
FB = r"C:\Windows\Fonts\msyhbd.ttc"
FR = r"C:\Windows\Fonts\msyh.ttc"

YEL = (255, 219, 77)
YEL_L = (255, 249, 222)
ORANGE = (255, 94, 24)
INK = (30, 30, 30)
GREY = (108, 108, 108)
WHITE = (255, 255, 255)
GREEN = (15, 157, 110)
RED = (214, 48, 48)
LINE = (140, 140, 140)


def f(p, s):
    return ImageFont.truetype(p, s)


img = Image.new("RGB", (W, H), WHITE)
d = ImageDraw.Draw(img)


def ctext(cx, y, t, font, fill=INK):
    w = d.textlength(t, font=font)
    d.text((cx - w / 2, y), t, font=font, fill=fill)


def ltext(cx, y, lines, font, fill=GREY, lh=19):
    for i, line in enumerate(lines):
        ctext(cx, y + i * lh, line, font, fill)


def arrow(x1, y1, x2, y2, color=LINE, width=3, head=11):
    d.line([x1, y1, x2, y2], fill=color, width=width)
    ang = math.atan2(y2 - y1, x2 - x1)
    for s in (-0.44, 0.44):
        d.line([x2, y2, x2 - head * math.cos(ang - s), y2 - head * math.sin(ang - s)],
               fill=color, width=width)


# ---------- 标题 ----------
ctext(W / 2, 26, "工作原理：状态驱动的 Agent 闭环", f(FB, 42))
ctext(W / 2, 84, "六个阶段 · 每步有硬判据 · 判据不过，状态机拒绝进入下一步", f(FR, 21), GREY)

# ---------- 状态源 ----------
SY, SH = 126, 74
d.rounded_rectangle([80, SY, W - 80, SY + SH], radius=16, fill=YEL_L, outline=YEL, width=3)
ctext(W / 2, SY + 10, "状态源  Source of Truth", f(FB, 23))
ctext(W / 2, SY + 42, "企微智能表格 · 飞书多维表格 · Jira · GitHub Issues · 本地文件", f(FR, 18), GREY)

# ---------- 阶段 ----------
BW, BH, GAP = 212, 88, 24
ROW1_Y, ROW2_Y = 246, 452
LEFT, RIGHT = 92, W - 92          # 流程图可用横向范围

stages = {
    "0": ("环境自检", "装 + 授权", ["auth show", "= authorized"]),
    "1": ("拉取记录", "读表格",   ["record_id", "+ 选项 id"]),
    "2": ("项目适配", "侦查工程", ["测试 / 部署 /", "走查明确"]),
    "3": ("修复",     "按规范改", ["grep 同族", "本地构建过"]),
    "4": ("验证",     "行为级",   ["行为断言 +", "阴性对照"]),
    "5": ("部署",     "显式触发", ["部署记录", "证明生效"]),
    "6": ("回填",     "只写白名单", ["独立读回", "值已变"]),
}

row1 = ["0", "1", "2", "3"]
row2 = ["4", "5", "6"]

total1 = len(row1) * BW + (len(row1) - 1) * GAP
x1 = LEFT + (RIGHT - LEFT - total1) / 2
pos = {}
for i, n in enumerate(row1):
    x = x1 + i * (BW + GAP)
    pos[n] = (x, ROW1_Y)

total2 = len(row2) * BW + (len(row2) - 1) * GAP
x2 = LEFT + (RIGHT - LEFT - total2) / 2
for i, n in enumerate(row2):
    x = x2 + i * (BW + GAP)
    pos[n] = (x, ROW2_Y)

for n, (name, act, gate) in stages.items():
    x, y = pos[n]
    outline = YEL if n in row1 else ORANGE
    d.rounded_rectangle([x, y, x + BW, y + BH], radius=14, fill=WHITE, outline=outline, width=3)
    ctext(x + BW / 2, y + 14, f"{n}  {name}", f(FB, 24))
    ctext(x + BW / 2, y + 50, act, f(FR, 17), GREY)
    ltext(x + BW / 2, y + BH + 8, gate, f(FR, 15), GREY, 18)

# 上排横向箭头（在框中线）
for a, b in zip(row1, row1[1:]):
    xa, ya = pos[a]
    xb, yb = pos[b]
    arrow(xa + BW + 3, ya + BH / 2, xb - 4, yb + BH / 2)

# 下排横向箭头
for a, b in zip(row2, row2[1:]):
    xa, ya = pos[a]
    xb, yb = pos[b]
    arrow(xa + BW + 3, ya + BH / 2, xb - 4, yb + BH / 2)

# 3 → 4：走「左侧走廊」，全程不穿文字
x3, y3 = pos["3"]
x4, y4 = pos["4"]
corridor_x = LEFT - 34
y_turn = y3 + BH + 44          # 判据文字下方
d.line([x3 + BW / 2, y3 + BH + 2, x3 + BW / 2, y_turn], fill=LINE, width=3)
d.line([x3 + BW / 2, y_turn, corridor_x, y_turn], fill=LINE, width=3)
d.line([corridor_x, y_turn, corridor_x, y4 + BH / 2], fill=LINE, width=3)
arrow(corridor_x, y4 + BH / 2, x4 - 4, y4 + BH / 2)

# ---------- 回填 → 状态源（右侧走廊，避开中间所有框） ----------
x6, y6 = pos["6"]
rb_x = RIGHT + 34
d.line([x6 + BW + 2, y6 + BH / 2, rb_x, y6 + BH / 2], fill=GREEN, width=3)
d.line([rb_x, y6 + BH / 2, rb_x, SY + SH + 26], fill=GREEN, width=3)
d.line([rb_x, SY + SH + 26, x6 + BW / 2, SY + SH + 26], fill=GREEN, width=3)
arrow(x6 + BW / 2, SY + SH + 26, x6 + BW / 2, SY + SH + 4, GREEN)

d.rounded_rectangle([rb_x - 62, (y6 + SY) / 2 - 16, rb_x + 62, (y6 + SY) / 2 + 16],
                    radius=8, fill=WHITE, outline=GREEN, width=2)
ctext(rb_x, (y6 + SY) / 2 - 11, "读回验证", f(FR, 15), GREEN)

# ---------- 状态机说明（右下角空白处） ----------
SMX, SMY, SMW, SMH = RIGHT - 296, ROW2_Y - 8, 296, 126
d.rounded_rectangle([SMX, SMY, SMX + SMW, SMY + SMH], radius=14, fill=(255, 246, 246), outline=RED, width=3)
ctext(SMX + SMW / 2, SMY + 14, "verify.py 状态机", f(FB, 21), RED)
ltext(SMX + SMW / 2, SMY + 48, [
    "阶段 0 未过 → 阶段 1 直接拒绝",
    "阶段 3 未过 → 阶段 4 直接拒绝",
    "跳步 = 退出码 2，不是警告",
], f(FR, 16), (120, 60, 60), 24)

# ---------- 三条铁律 ----------
LY = 700
d.rounded_rectangle([80, LY, W - 80, LY + 58], radius=12, fill=INK)
ctext(W / 2, LY + 13, "三条铁律 —— 违反任一条，闭环不成立", f(FB, 24), YEL)

laws = [
    ("01", "没有独立证据不算完成", [
        "写接口返回 errcode:0 只是回显",
        "必须另起一次 records list 读回",
        "认 update_time 刷新 + 值真的变了",
    ]),
    ("02", "回填永远在验证之后", [
        "不是「修好就改状态」",
        "修复 → 本地验证 → 部署",
        "→ 部署后验证 → 才轮到回填",
    ]),
    ("03", "只动要动的字段", [
        "整行回写会覆盖他人并发修改",
        "backfill.py 不传 --allow 直接拒绝",
        "白名单只列本次真要改的 1-2 个",
    ]),
]
CW = (W - 160 - 2 * 26) / 3
for i, (num, title, items) in enumerate(laws):
    x = 80 + i * (CW + 26)
    y = LY + 78
    d.rounded_rectangle([x, y, x + CW, y + 182], radius=14, fill=YEL_L, outline=YEL, width=3)
    d.ellipse([x + 20, y + 18, x + 62, y + 60], fill=ORANGE)
    ctext(x + 41, y + 26, num, f(FB, 19), WHITE)
    d.text((x + 74, y + 24), title, font=f(FB, 23), fill=INK)
    for j, it in enumerate(items):
        d.text((x + 20, y + 82 + j * 30), "· " + it, font=f(FR, 16), fill=GREY)

# ---------- 图例 ----------
LG = LY + 282
d.text((80, LG), "图例：", font=f(FB, 17), fill=INK)
d.rounded_rectangle([138, LG + 2, 172, LG + 26], radius=6, fill=WHITE, outline=YEL, width=3)
d.text((180, LG + 3), "阶段 0-3", font=f(FR, 16), fill=GREY)
d.rounded_rectangle([266, LG + 2, 300, LG + 26], radius=6, fill=WHITE, outline=ORANGE, width=3)
d.text((308, LG + 3), "阶段 4-6", font=f(FR, 16), fill=GREY)
d.line([400, LG + 14, 436, LG + 14], fill=LINE, width=3)
d.text((444, LG + 3), "顺序流转", font=f(FR, 16), fill=GREY)
d.line([550, LG + 14, 586, LG + 14], fill=GREEN, width=3)
d.text((594, LG + 3), "回填并读回状态源", font=f(FR, 16), fill=GREY)
d.line([740, LG + 14, 776, LG + 14], fill=RED, width=3)
d.text((784, LG + 3), "状态机硬拒绝", font=f(FR, 16), fill=GREY)

img.save(OUT, quality=95)
print("OK", os.path.getsize(OUT))
