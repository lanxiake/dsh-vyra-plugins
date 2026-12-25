# 卡券管理封面：闲鱼黄 + 核心能力
from PIL import Image, ImageDraw, ImageFont
import os

W = H = 1440
OUT = r"C:\myself\projects\my\open-source\dsh-vyra-plugins\.tmp-pkg\cardvoucher\产品图\00-封面.png"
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


def ctext(d, cx, y, t, font, fill=INK):
    w = d.textlength(t, font=font)
    d.text((cx - w / 2, y), t, font=font, fill=fill)


os.makedirs(os.path.dirname(OUT), exist_ok=True)
img = Image.new("RGB", (W, H), WHITE)
d = ImageDraw.Draw(img)

# 顶部黄区
d.rectangle([0, 0, W, 700], fill=YEL)
d.rectangle([0, 0, W, 200], fill=YEL_D)

d.rounded_rectangle([64, 44, 300, 98], radius=27, fill=RED)
d.text((92, 55), "闲鱼卖家必备", font=f(FB, 30), fill=WHITE)
d.rounded_rectangle([316, 44, 552, 98], radius=27, fill=INK)
d.text((342, 55), "自研 · 支持定制", font=f(FB, 28), fill=YEL)

d.text((64, 118), "卡券管理", font=f(FB, 140), fill=INK)
d.text((64, 288), "选品到发货，一条链路自动跑", font=f(FB, 44), fill=(90, 66, 0))

# 三个卖点
feats = ["3900+ 商品源", "自动发卡密", "改价不掉坑"]
fx = 64
for t in feats:
    tw = d.textlength(t, font=f(FB, 28))
    d.rounded_rectangle([fx, 372, fx + tw + 76, 436], radius=32, fill=WHITE)
    d.ellipse([fx + 16, 388, fx + 52, 424], fill=ORANGE)
    d.ellipse([fx + 29, 401, fx + 39, 411], fill=WHITE)
    d.text((fx + 62, 390), t, font=f(FB, 28), fill=INK)
    fx += tw + 92

# 数据条
d.rounded_rectangle([64, 478, W - 64, 586], radius=16, fill=INK)
stats = [("3922", "商品"), ("657", "调价流水"), ("6", "功能页"), ("24h", "自动发货")]
sw = (W - 128) / 4
for i, (num, label) in enumerate(stats):
    cx = 64 + sw * (i + 0.5)
    ctext(d, cx, 496, num, f(FB, 42), YEL)
    ctext(d, cx, 550, label, f(FR, 20), (200, 200, 200))

# ============ 中部：四步流程 ============
sy = 740
d.text((64, sy), "从选品到发货，四步跑完", font=f(FB, 38), fill=INK)

steps = [
    ("1", "选品", "3922 个商品\n按利润/销量筛"),
    ("2", "上架", "一键建草稿\n合规自动校验"),
    ("3", "发货", "买家下单\n自动发卡密"),
    ("4", "守价", "上游调价\n自动跟价"),
]
bw, gap = 316, 24
sx = (W - (4 * bw + 3 * gap)) // 2
for i, (num, title, body) in enumerate(steps):
    x = sx + i * (bw + gap)
    y = sy + 60
    d.rounded_rectangle([x, y, x + bw, y + 226], radius=18, fill=(255, 250, 228), outline=YEL_D, width=3)
    d.ellipse([x + 20, y + 18, x + 60, y + 58], fill=ORANGE)
    ctext(d, x + 40, y + 25, num, f(FB, 21), WHITE)
    d.text((x + 72, y + 20), title, font=f(FB, 34), fill=INK)
    for j, line in enumerate(body.split("\n")):
        d.text((x + 20, y + 92 + j * 40), line, font=f(FR, 23), fill=GREY)

# ============ 底部：价格 ============
d.rectangle([0, 1080, W, H], fill=INK)
ctext(d, W / 2, 1104, "¥1.99 交个朋友", f(FB, 62), YEL)
ctext(d, W / 2, 1182, "插件本身不值钱，这是我们第一次联系", f(FR, 26), (200, 200, 200))
ctext(d, W / 2, 1232, "自研 · 库存充足 · 拍下秒发 · 有求必应", f(FB, 25), WHITE)
ctext(d, W / 2, 1286, "需要 DeepSeek Harness 客户端 · 卡易信账号", f(FR, 21), (150, 150, 150))
ctext(d, W / 2, 1322, "卡密由卡易信供，闲鱼端自动发货", f(FR, 21), (150, 150, 150))
ctext(d, W / 2, 1364, "拍下自动发网盘：安装教程 + 使用教程", f(FR, 21), (255, 200, 80))

img.save(OUT, quality=95)
print("OK", os.path.getsize(OUT))
