# 闲鱼猎手封面 v3：闲鱼黄 + 强营销
from PIL import Image, ImageDraw, ImageFont
import os

W = H = 1440
OUT = r"C:\myself\projects\my\open-source\dsh-vyra-plugins\.tmp-pkg\猎手\产品图\00-封面.png"
FB = r"C:\Windows\Fonts\msyhbd.ttc"
FR = r"C:\Windows\Fonts\msyh.ttc"

YEL = (255, 219, 77)
YEL_D = (247, 190, 20)
ORANGE = (255, 94, 24)
RED = (230, 40, 40)
INK = (30, 30, 30)
GREY = (110, 110, 110)
WHITE = (255, 255, 255)


def f(p, s):
    return ImageFont.truetype(p, s)


img = Image.new("RGB", (W, H), WHITE)
d = ImageDraw.Draw(img)


def ctext(cx, y, t, font, fill=INK):
    w = d.textlength(t, font=font)
    d.text((cx - w / 2, y), t, font=font, fill=fill)


# ============ 顶部黄区（大半屏） ============
d.rectangle([0, 0, W, 720], fill=YEL)
d.rectangle([0, 0, W, 210], fill=YEL_D)

# 顶部角标
d.rounded_rectangle([64, 46, 300, 100], radius=27, fill=RED)
d.text((92, 57), "闲鱼卖家必备", font=f(FB, 30), fill=WHITE)
d.rounded_rectangle([318, 46, 556, 100], radius=27, fill=INK)
d.text((344, 57), "自研 · 支持定制", font=f(FB, 28), fill=YEL)

# 主标题
d.text((64, 122), "闲鱼猎手", font=f(FB, 148), fill=INK)

# 核心卖点（大号强调）
d.text((64, 302), "选品不再瞎猜", font=f(FB, 78), fill=INK)
d.text((64, 392), "AI 替你判断这个品能不能做", font=f(FB, 46), fill=(90, 66, 0))

# 三个大勾
feats = ["AI 拆搜索词", "AI 判竞品", "给出上架方案"]
fx = 64
for t in feats:
    tw = d.textlength(t, font=f(FB, 30))
    d.rounded_rectangle([fx, 486, fx + tw + 80, 556], radius=35, fill=WHITE)
    d.ellipse([fx + 16, 502, fx + 54, 540], fill=ORANGE)
    # 用圆点占位（✓ 在微软雅黑里可能缺字形）
    d.ellipse([fx + 29, 515, fx + 41, 527], fill=WHITE)
    d.text((fx + 64, 504), t, font=f(FB, 30), fill=INK)
    fx += tw + 96

# 数据条
d.rounded_rectangle([64, 590, W - 64, 690], radius=16, fill=INK)
stats = [("5", "个搜索词"), ("38", "条直接竞品"), ("100", "项机会分拆解"), ("3", "套上架方案")]
sw = (W - 128) / 4
for i, (num, label) in enumerate(stats):
    cx = 64 + sw * (i + 0.5)
    ctext(cx, 604, num, f(FB, 44), YEL)
    ctext(cx, 656, label, f(FR, 21), (200, 200, 200))

# ============ 中部：三步 ============
sy = 762
d.text((64, sy), "装上一句话需求，剩下的交给它", font=f(FB, 38), fill=INK)

steps = [
    ("1", "拆词", "一句话需求 → 5 个搜索词\n先验货再建对象"),
    ("2", "判断", "AI 分三类竞品\n每条给判定理由"),
    ("3", "出方案", "机会分拆 5 个维度\n三套方案照着发"),
]
bw, gap = 428, 30
sx = (W - (3 * bw + 2 * gap)) // 2
for i, (num, title, body) in enumerate(steps):
    x = sx + i * (bw + gap)
    y = sy + 62
    d.rounded_rectangle([x, y, x + bw, y + 210], radius=18, fill=(255, 250, 228), outline=YEL_D, width=3)
    d.ellipse([x + 22, y + 20, x + 66, y + 64], fill=ORANGE)
    ctext(x + 44, y + 27, num, f(FB, 22), WHITE)
    d.text((x + 80, y + 22), title, font=f(FB, 36), fill=INK)
    for j, line in enumerate(body.split("\n")):
        d.text((x + 24, y + 92 + j * 42), line, font=f(FR, 24), fill=GREY)

# ============ 底部：价格 + 承诺 ============
d.rectangle([0, 1080, W, H], fill=INK)
ctext(W / 2, 1104, "¥1.99 交个朋友", f(FB, 68), YEL)
ctext(W / 2, 1186, "插件本身不值钱，这是我们第一次联系", f(FR, 28), (200, 200, 200))

promises = "自研 · 库存充足 · 拍下秒发 · 有求必应"
ctext(W / 2, 1240, promises, f(FB, 26), WHITE)

ctext(W / 2, 1294, "需要 DeepSeek Harness 客户端 · 采集需自己登录闲鱼一次", f(FR, 21), (150, 150, 150))
ctext(W / 2, 1332, "只做研究，不会自动发布", f(FR, 21), (150, 150, 150))
ctext(W / 2, 1370, "拍下自动发网盘：安装教程 + 使用教程", f(FR, 21), (255, 200, 80))

img.save(OUT, quality=95)
print("OK", os.path.getsize(OUT))
