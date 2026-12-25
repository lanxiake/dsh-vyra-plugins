# 闲鱼猎手封面 v2：蓝色系 + 核心功能 + 交个朋友
from PIL import Image, ImageDraw, ImageFont
import os

W = H = 1440
OUT = r"C:\myself\projects\my\open-source\dsh-vyra-plugins\.tmp-pkg\猎手\产品图\00-封面.png"
FB = r"C:\Windows\Fonts\msyhbd.ttc"
FR = r"C:\Windows\Fonts\msyh.ttc"

BLUE = (37, 99, 235)
BLUE_D = (29, 78, 216)
ORANGE = (255, 94, 24)
INK = (30, 30, 30)
GREY = (110, 110, 110)
WHITE = (255, 255, 255)


def f(p, s):
    return ImageFont.truetype(p, s)


img = Image.new("RGB", (W, H), WHITE)
d = ImageDraw.Draw(img)

# 顶部蓝区
d.rectangle([0, 0, W, 470], fill=BLUE)
d.rectangle([0, 0, W, 190], fill=BLUE_D)

d.rounded_rectangle([72, 42, 430, 98], radius=28, fill=WHITE)
d.text((100, 53), "自研 DSH 插件", font=f(FB, 30), fill=BLUE)

d.text((72, 112), "闲鱼猎手", font=f(FB, 130), fill=WHITE)
d.text((76, 274), "选品不再瞎猜，数据替你说话", font=f(FB, 42), fill=(205, 224, 255))

pills = ["AI 拆词", "相关性筛选", "机会洞察"]
px = 76
for t in pills:
    w = d.textlength(t, font=f(FB, 28)) + 42
    # 先用纯色底再画描边，避免半透明 alpha 在小图上渲染成实心白块
    d.rounded_rectangle([px, 362, px + w, 422], radius=30, fill=(46, 108, 240))
    d.rounded_rectangle([px, 362, px + w, 422], radius=30, outline=WHITE, width=2)
    d.text((px + 21, 373), t, font=f(FB, 28), fill=WHITE)
    px += w + 16

# 三块核心能力（图示）
py = 520
d.text((72, py), "三步告诉你「这个品值不值得做」", font=f(FB, 34), fill=INK)

cols = [
    ("① 拆词", "一句话需求\n拆成多个搜索词\n先验货再建对象"),
    ("② 过滤", "AI 逐条判断\n是不是同类商品\n剔除的能看理由"),
    ("③ 出方案", "供给/价格/需求\n机会分拆解\n标题正文照抄"),
]
cw, gap = 408, 32
sx = (W - (len(cols) * cw + (len(cols) - 1) * gap)) // 2
for i, (title, body) in enumerate(cols):
    x = sx + i * (cw + gap)
    y = py + 58
    d.rounded_rectangle([x, y, x + cw, y + 268], radius=20, fill=(240, 246, 255), outline=BLUE, width=3)
    d.text((x + 26, y + 22), title, font=f(FB, 38), fill=BLUE)
    for j, line in enumerate(body.split("\n")):
        d.text((x + 26, y + 84 + j * 46), line, font=f(FR, 25), fill=GREY)

# 数据条
sy = 900
d.rounded_rectangle([72, sy, W - 72, sy + 96], radius=18, fill=INK)
d.text((104, sy + 14), "实测数据", font=f(FB, 30), fill=(150, 180, 255))
d.text((280, sy + 16), "三个关键词横向对比 · 30 条真实样本", font=f(FR, 26), fill=(200, 200, 200))
d.text((104, sy + 56), "供给 / 价格中位 / 想要密度 / 机会分，一屏看完", font=f(FR, 22), fill=(150, 150, 150))

# 底部
d.rectangle([0, 1032, W, H], fill=(245, 248, 255))
d.text((72, 1062), "¥1.99 交个朋友", font=f(FB, 52), fill=BLUE)
d.text((72, 1128), "插件本身不值钱，这是我们第一次联系", font=f(FR, 27), fill=(90, 110, 150))

d.text((72, 1188), "只做研究，不会自动发布 · 上架还是你自己决定", font=f(FR, 24), fill=(120, 130, 150))
d.text((72, 1232), "需要 DeepSeek Harness + goofish-cli 登录态才能采集", font=f(FR, 24), fill=(150, 140, 120))
d.text((72, 1276), "拍下自动发网盘：安装教程 + 全部使用说明", font=f(FR, 24), fill=(150, 140, 120))

img.save(OUT, quality=95)
print("OK", os.path.getsize(OUT))
