# 业务架构图：分层展示整个系统由什么组成、怎么协作
from PIL import Image, ImageDraw, ImageFont
import math
import os

W, H = 1760, 1220
OUT = r"C:\myself\projects\my\open-source\dsh-vyra-plugins\.tmp-pkg\wecom\product\01-业务架构.png"
FB = r"C:\Windows\Fonts\msyhbd.ttc"
FR = r"C:\Windows\Fonts\msyh.ttc"

# 分层配色
C_INPUT = ((232, 241, 255), (37, 99, 235))     # 输入层 蓝
C_CORE = ((255, 249, 222), (247, 190, 20))     # 引擎层 黄
C_AUTO = ((236, 253, 245), (15, 157, 110))     # 自动化层 绿
C_OUT = ((255, 242, 236), (255, 94, 24))       # 输出层 橙
C_DOC = ((245, 245, 248), (120, 120, 130))     # 数据层 灰

INK = (28, 28, 28)
GREY = (105, 105, 105)
WHITE = (255, 255, 255)


def f(p, s):
    return ImageFont.truetype(p, s)


img = Image.new("RGB", (W, H), WHITE)
d = ImageDraw.Draw(img)


def ctext(cx, y, t, font, fill=INK):
    w = d.textlength(t, font=font)
    d.text((cx - w / 2, y), t, font=font, fill=fill)


def node(x, y, w, h, title, sub="", fill=WHITE, outline=(200, 200, 200), tf=24, sf=16):
    d.rounded_rectangle([x, y, x + w, y + h], radius=12, fill=fill, outline=outline, width=3)
    if sub:
        ctext(x + w / 2, y + h / 2 - 22, title, f(FB, tf))
        ctext(x + w / 2, y + h / 2 + 8, sub, f(FR, sf), GREY)
    else:
        ctext(x + w / 2, y + h / 2 - 14, title, f(FB, tf))


def arrow(x1, y1, x2, y2, color=(160, 160, 160), width=3, head=10):
    d.line([x1, y1, x2, y2], fill=color, width=width)
    ang = math.atan2(y2 - y1, x2 - x1)
    for s in (-0.45, 0.45):
        d.line([x2, y2, x2 - head * math.cos(ang - s), y2 - head * math.sin(ang - s)],
               fill=color, width=width)


def band(y, h, label, colors, desc=""):
    fill, edge = colors
    d.rounded_rectangle([40, y, W - 40, y + h], radius=16, fill=fill, outline=edge, width=2)
    # 左侧竖标签
    d.rounded_rectangle([40, y, 152, y + h], radius=16, fill=edge)
    d.rectangle([120, y, 152, y + h], fill=edge)
    lines = label.split("\n")
    for i, ln in enumerate(lines):
        ctext(96, y + h / 2 - 14 - (len(lines) - 1) * 13 + i * 26, ln, f(FB, 22), WHITE)
    if desc:
        d.text((176, y + 12), desc, font=f(FR, 17), fill=(90, 90, 90))


# ============ 标题 ============
ctext(W / 2, 24, "业务架构 · 企微工作流闭环", f(FB, 40))
ctext(W / 2, 78, "四层结构：任务从哪来 → 用什么引擎处理 → 谁自动盯着 → 产出到哪去", f(FR, 20), GREY)

# ============ 第一层：任务来源 ============
Y1, H1 = 128, 150
band(Y1, H1, "任务\n来源", C_INPUT, "所有工作都从表格里的一条记录开始，不靠口头派活")
sources = [
    ("缺陷", "报错 / 异常"),
    ("需求", "新功能 / 改进"),
    ("优化", "性能 / 体验"),
    ("日常", "运维 / 杂项"),
]
sw = 300
sx = 180
for i, (t, s) in enumerate(sources):
    node(sx + i * (sw + 22), Y1 + 44, sw, 84, t, s, WHITE, C_INPUT[1])

# 状态源横条（不需要，任务类型已代表来源）

# ============ 第二层：执行引擎 ============
Y2, H2 = 306, 420
band(Y2, H2, "执行\n引擎", C_CORE, "六阶段状态机 —— 每阶段有硬判据，判据不过不进下一步")

# 六个阶段
stages = [
    ("0", "环境自检", "装 + 授权"),
    ("1", "拉取任务", "读表格锁定"),
    ("2", "项目适配", "验收/交付方式"),
    ("3", "执行", "按规范实施"),
    ("4", "验证", "行为级证据"),
    ("5", "交付", "显式触发"),
]
BW, BH, GAP = 236, 92, 18
total = len(stages) * BW + (len(stages) - 1) * GAP
sx0 = 180 + (W - 152 - 40 - 180 - total) / 2 + 20
for i, (n, name, sub) in enumerate(stages):
    x = sx0 + i * (BW + GAP)
    y = Y2 + 52
    node(x, y, BW, BH, f"{n} {name}", sub, WHITE, C_CORE[1], tf=22, sf=15)
    if i < len(stages) - 1:
        arrow(x + BW + 2, y + BH / 2, x + BW + GAP - 3, y + BH / 2, C_CORE[1])

# 回填（第六阶段）单独突出，带环回
x_last = sx0 + (len(stages) - 1) * (BW + GAP)
node(x_last, Y2 + 188, BW, BH, "6 回填", "只写白名单", (255, 235, 225), C_OUT[1], tf=22, sf=15)
# 5 -> 6
arrow(x_last + BW / 2, Y2 + 52 + BH + 2, x_last + BW / 2, Y2 + 188 - 3, C_OUT[1])

# 判据说明条
d.rounded_rectangle([180, Y2 + 300, W - 60, Y2 + 348], radius=10, fill=(255, 255, 255), outline=C_CORE[1], width=2)
ctext((180 + W - 60) / 2, Y2 + 308, "三条铁律：① 没有独立证据不算完成　② 回填永远在验证之后　③ 只动要动的字段",
      f(FB, 21), (120, 90, 0))

# 状态机说明已并入铁律条

# ============ 第三层：自动化 ============
Y3, H3 = 746, 180
band(Y3, H3, "自动化", C_AUTO, "不用人催 —— 三个定时任务自己盯着")

autos = [
    ("09:00 巡检", "待处理 / 超期 / 无人认领", "patrol.py"),
    ("17:30 日报", "今日完成 + 今日新增", "report.py"),
    ("周五 17:30 周报", "本周成果 + 按人统计", "report.py"),
]
aw = 440
ax0 = 180 + (W - 40 - 180 - (len(autos) * aw + 2 * 30)) / 2
for i, (t, s, script) in enumerate(autos):
    x = ax0 + i * (aw + 30)
    node(x, Y3 + 46, aw, 108, t, s, WHITE, C_AUTO[1], tf=25, sf=17)
    d.text((x + aw / 2 - d.textlength(script, font=f(FR, 14)) / 2, Y3 + 118), script,
           font=f(FR, 14), fill=(150, 150, 150))

# ============ 第四层：产出 ============
Y4, H4 = 946, 130
band(Y4, H4, "产出", C_OUT, "给人看的结论，不是给机器看的日志")

outs = ["巡检报告", "日报 Markdown", "周报 Markdown", "状态回填"]
ow = 330
ox0 = 180 + (W - 40 - 180 - (len(outs) * ow + 3 * 26)) / 2
for i, t in enumerate(outs):
    node(ox0 + i * (ow + 26), Y4 + 44, ow, 74, t, "", WHITE, C_OUT[1], tf=24)

# ============ 主流程箭头 ============
# 任务来源 -> 执行引擎
arrow(W / 2 - 300, Y1 + H1 + 2, W / 2 - 300, Y2 - 3, (120, 120, 120))
d.rounded_rectangle([W / 2 - 372, Y1 + H1 + 4, W / 2 - 232, Y2 - 6], radius=8, fill=WHITE)
ctext(W / 2 - 302, Y1 + H1 + 8, "拉取", f(FR, 16), GREY)

# 执行引擎 -> 回填到状态源（右侧回路）
rx = W - 78
d.line([x_last + BW / 2, Y2 + 188 + BH + 2, x_last + BW / 2, Y2 + 286], fill=C_OUT[1], width=3)
d.line([x_last + BW / 2, Y2 + 286, rx, Y2 + 286], fill=C_OUT[1], width=3)
d.line([rx, Y2 + 286, rx, Y1 + H1 / 2], fill=C_OUT[1], width=3)
arrow(rx, Y1 + H1 / 2, W - 360, Y1 + H1 / 2, C_OUT[1])
d.rounded_rectangle([rx - 112, Y2 - 40, rx - 6, Y2 - 8],
                    radius=8, fill=WHITE, outline=C_OUT[1], width=2)
ctext(rx - 59, Y2 - 34, "回填 + 读回", f(FR, 14), C_OUT[1])

# 引擎 -> 自动化（只读），走右侧避开标题
arrow(W - 300, Y2 + H2 + 2, W - 300, Y3 - 3, C_AUTO[1])
d.rounded_rectangle([W - 440, Y2 + H2 + 14, W - 160, Y2 + H2 + 42], radius=8, fill=WHITE)
ctext(W - 300, Y2 + H2 + 18, "只读扫描（不改数据）", f(FR, 15), C_AUTO[1])

# 自动化 -> 产出
arrow(W / 2, Y3 + H3 + 2, W / 2, Y4 - 3, C_OUT[1])

# ============ 图例 ============
LG = 1104
d.text((60, LG), "图例：", font=f(FB, 17), fill=INK)
legend = [
    (C_INPUT, "任务来源"),
    (C_CORE, "执行引擎"),
    (C_AUTO, "自动化"),
    (C_OUT, "产出"),
]
lx = 130
for (fill, edge), label in legend:
    d.rounded_rectangle([lx, LG + 1, lx + 30, LG + 25], radius=6, fill=fill, outline=edge, width=2)
    d.text((lx + 38, LG + 4), label, font=f(FR, 16), fill=GREY)
    lx += 168

d.text((60, LG + 44), "关键约束：巡检与报告只读不写；回填必须人工确认；所有写操作后强制独立读回。",
       font=f(FR, 17), fill=(170, 80, 30))

img.save(OUT, quality=95)
print("OK", os.path.getsize(OUT))
