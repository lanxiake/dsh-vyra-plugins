# 工作原理图：一天的闭环 —— 任务流转 + 定时巡检 + 日报周报
from PIL import Image, ImageDraw, ImageFont
import math
import os

W, H = 1760, 1440
OUT = r"C:\myself\projects\my\open-source\dsh-vyra-plugins\.tmp-pkg\wecom\product\01-工作原理.png"
FB = r"C:\Windows\Fonts\msyhbd.ttc"
FR = r"C:\Windows\Fonts\msyh.ttc"

YEL = (255, 219, 77)
YEL_L = (255, 250, 226)
ORANGE = (255, 94, 24)
GREEN = (15, 157, 110)
GREEN_L = (236, 253, 245)
BLUE = (37, 99, 235)
BLUE_L = (232, 241, 255)
INK = (28, 28, 28)
GREY = (105, 105, 105)
WHITE = (255, 255, 255)
GREY_L = (245, 245, 248)


def f(p, s):
    return ImageFont.truetype(p, s)


img = Image.new("RGB", (W, H), WHITE)
d = ImageDraw.Draw(img)


def ctext(cx, y, t, font, fill=INK):
    w = d.textlength(t, font=font)
    d.text((cx - w / 2, y), t, font=font, fill=fill)


def ltext(cx, y, lines, font, fill=GREY, lh=20):
    for i, line in enumerate(lines):
        ctext(cx, y + i * lh, line, font, fill)


def node(x, y, w, h, title, sub="", fill=WHITE, outline=(200, 200, 200), tf=22, sf=15, radius=12):
    d.rounded_rectangle([x, y, x + w, y + h], radius=radius, fill=fill, outline=outline, width=3)
    if sub:
        ctext(x + w / 2, y + h / 2 - 20, title, f(FB, tf))
        for i, line in enumerate(sub.split("\n")):
            ctext(x + w / 2, y + h / 2 + 8 + i * 19, line, f(FR, sf), GREY)
    else:
        ctext(x + w / 2, y + h / 2 - 13, title, f(FB, tf))


def arrow(x1, y1, x2, y2, color=(165, 165, 165), width=3, head=10):
    d.line([x1, y1, x2, y2], fill=color, width=width)
    ang = math.atan2(y2 - y1, x2 - x1)
    for s in (-0.45, 0.45):
        d.line([x2, y2, x2 - head * math.cos(ang - s), y2 - head * math.sin(ang - s)],
               fill=color, width=width)


def dashed_h(x1, x2, y, color, dash=10, gap=8, width=2):
    x = x1
    while x < x2:
        d.line([x, y, min(x + dash, x2), y], fill=color, width=width)
        x += dash + gap


# ============ 标题 ============
ctext(W / 2, 22, "工作原理 · 一天的闭环", f(FB, 42))
ctext(W / 2, 78, "任务怎么流、谁在盯、什么时候出日报周报 —— 一条时间轴看全", f(FR, 20), GREY)

# ============ 时间轴（左侧竖线） ============
TL_X = 118
TL_TOP, TL_BOT = 132, 1300
d.line([TL_X, TL_TOP, TL_X, TL_BOT], fill=(220, 220, 220), width=4)

# 时间节点
marks = [
    (168, "09:00", "开工", BLUE),
    (340, "白天", "干活", YEL),
    (700, "继续", "干活", YEL),
    (900, "17:30", "日报", GREEN),
    (1090, "周五", "周报", ORANGE),
]
for y, t, lbl, col in marks:
    d.ellipse([TL_X - 13, y - 13, TL_X + 13, y + 13], fill=col, outline=WHITE, width=3)
    ctext(TL_X, y + 20, t, f(FB, 18), col)
    ctext(TL_X, y + 42, lbl, f(FR, 15), GREY)

CONTENT_X = 190
CONTENT_W = W - CONTENT_X - 50

# ============ ① 09:00 巡检 ============
Y = 132
d.rounded_rectangle([CONTENT_X, Y, CONTENT_X + CONTENT_W, Y + 158], radius=14,
                    fill=GREEN_L, outline=GREEN, width=3)
d.text((CONTENT_X + 20, Y + 12), "① 09:00 开工巡检（自动，只读）", font=f(FB, 24), fill=GREEN)

items = [
    ("扫全表", "records list\n→ 本地分类"),
    ("待处理", "状态为空\n（键缺失也算）"),
    ("超期", "≥7 天\n未完成"),
    ("无人认领", "有状态\n无处理人"),
]
iw, igap = 352, 26
ix0 = CONTENT_X + 20
for i, (t, s) in enumerate(items):
    node(ix0 + i * (iw + igap), Y + 50, iw, 92, t, s, WHITE, GREEN, tf=21, sf=14)

d.text((CONTENT_X + 20, Y + 158 + 8), "产出：巡检报告 Markdown → 有人看的清单，不是日志",
       font=f(FR, 16), fill=(90, 120, 100))

# ============ ② 白天：任务闭环六阶段 ============
Y2 = 340
d.rounded_rectangle([CONTENT_X, Y2, CONTENT_X + CONTENT_W, Y2 + 400], radius=14,
                    fill=YEL_L, outline=(247, 190, 20), width=3)
d.text((CONTENT_X + 20, Y2 + 12), "② 白天：每条任务走六阶段（人来确认关键节点）",
       font=f(FB, 24), fill=(150, 110, 0))

stages = [
    ("0 自检", "装 + 授权"),
    ("1 拉取", "锁定 record"),
    ("2 适配", "验收标准"),
    ("3 执行", "grep 同族"),
    ("4 验证", "行为级证据"),
    ("5 交付", "显式触发"),
]
BW, BH, GAP = 236, 96, 16
total = len(stages) * BW + (len(stages) - 1) * GAP
sx0 = CONTENT_X + (CONTENT_W - total) / 2
for i, (t, s) in enumerate(stages):
    x = sx0 + i * (BW + GAP)
    node(x, Y2 + 56, BW, BH, t, s, WHITE, (247, 190, 20), tf=21, sf=14)
    if i < len(stages) - 1:
        arrow(x + BW + 2, Y2 + 56 + BH / 2, x + BW + GAP - 3, Y2 + 56 + BH / 2, (247, 190, 20))

# 第六阶段：回填（独立、强调）
x6 = sx0 + 2 * (BW + GAP)
node(x6, Y2 + 190, BW, BH, "6 回填", "只写白名单\n+ 独立读回", (255, 238, 228), ORANGE, tf=21, sf=14)
# 5 -> 6 用折线避免穿框
x5 = sx0 + 5 * (BW + GAP)
d.line([x5 + BW / 2, Y2 + 56 + BH + 2, x5 + BW / 2, Y2 + 170], fill=ORANGE, width=3)
d.line([x5 + BW / 2, Y2 + 170, x6 + BW / 2, Y2 + 170], fill=ORANGE, width=3)
arrow(x6 + BW / 2, Y2 + 170, x6 + BW / 2, Y2 + 187, ORANGE)
d.rounded_rectangle([x6 + BW + 10, Y2 + 200, x6 + BW + 190, Y2 + 276], radius=10,
                    fill=WHITE, outline=ORANGE, width=2)
ltext(x6 + BW + 100, Y2 + 212, ["写 ≠ 成功", "响应只是回显", "必须另起 list 读回"], f(FR, 14), (170, 80, 40), 21)

# 铁律
d.rounded_rectangle([CONTENT_X + 20, Y2 + 320, CONTENT_X + CONTENT_W - 20, Y2 + 372], radius=10,
                    fill=WHITE, outline=(247, 190, 20), width=2)
ctext(CONTENT_X + CONTENT_W / 2, Y2 + 330,
      "三条铁律：① 没有独立证据不算完成　② 回填永远在验证之后　③ 只动要动的字段",
      f(FB, 20), (130, 95, 0))

# ============ ③ 17:30 日报 ============
Y3 = 830
d.rounded_rectangle([CONTENT_X, Y3, CONTENT_X + CONTENT_W, Y3 + 150], radius=14,
                    fill=GREEN_L, outline=GREEN, width=3)
d.text((CONTENT_X + 20, Y3 + 12), "③ 17:30 自动日报（只读统计）", font=f(FB, 24), fill=GREEN)

d_items = [
    ("今日完成", "状态=完成类\n且 update_time 在今天"),
    ("今日新增", "create_time\n落在今天"),
    ("当前在办", "在办 N 项\n待认领 M 项"),
    ("明日计划", "骨架留空\nAI 补全"),
]
dw = 352
dx0 = CONTENT_X + 20
for i, (t, s) in enumerate(d_items):
    node(dx0 + i * (dw + 26), Y3 + 48, dw, 88, t, s, WHITE, GREEN, tf=21, sf=14)

# ============ ④ 周五 17:30 周报 ============
Y4 = 1030
d.rounded_rectangle([CONTENT_X, Y4, CONTENT_X + CONTENT_W, Y4 + 150], radius=14,
                    fill=(255, 242, 236), outline=ORANGE, width=3)
d.text((CONTENT_X + 20, Y4 + 12), "④ 周五 17:30 自动周报（只读统计）", font=f(FB, 24), fill=(200, 70, 20))

w_items = [
    ("本周成果", "完成 N 项\n新增 M 项"),
    ("按人统计", "谁做了多少\n自动汇总"),
    ("按类型统计", "缺陷/需求/优化\n各自占比"),
    ("每日节奏", "每天完成与新增\n谁在哪天掉队"),
]
wx0 = CONTENT_X + 20
for i, (t, s) in enumerate(w_items):
    node(wx0 + i * (dw + 26), Y4 + 48, dw, 88, t, s, WHITE, ORANGE, tf=21, sf=14)

# 周报只周五跑 —— 用虚线标注
dashed_h(CONTENT_X + 6, CONTENT_X + CONTENT_W - 6, Y4 - 12, ORANGE)
ctext(CONTENT_X + CONTENT_W / 2, Y4 - 34, "只在周五触发（其余日期跳过）", f(FR, 15), ORANGE)

# ============ 右侧回流箭头：产出 → 次日 ============
rx = W - 44
d.line([CONTENT_X + CONTENT_W - 4, Y4 + 75, rx, Y4 + 75], fill=ORANGE, width=3)
d.line([rx, Y4 + 75, rx, 168], fill=ORANGE, width=3)
arrow(rx, 168, CONTENT_X + CONTENT_W - 4, 168, ORANGE)
d.rounded_rectangle([rx - 128, (Y4 + 168) / 2 - 18, rx - 8, (Y4 + 168) / 2 + 18], radius=8,
                    fill=WHITE, outline=ORANGE, width=2)
ctext(rx - 68, (Y4 + 168) / 2 - 12, "次日再巡检", f(FR, 14), ORANGE)

# ============ 底部：闭环说明 ============
BY = 1310
d.rounded_rectangle([60, BY, W - 60, BY + 92], radius=12, fill=INK)
ctext(W / 2, BY + 14, "整体闭环：巡检发现问题 → 白天闭环处理 → 傍晚自动总结 → 次日再巡检",
      f(FB, 26), YEL)
ctext(W / 2, BY + 52, "问题不会掉地上，进度不用人问，日报周报不用手写",
      f(FR, 19), (190, 190, 190))

img.save(OUT, quality=95)
print("OK", os.path.getsize(OUT))
