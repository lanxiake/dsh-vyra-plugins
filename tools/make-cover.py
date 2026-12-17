# 生成闲鱼客服插件封面图（1:1，1440x1440）
# v2：对勾改用线条绘制（字体里没有 ✓），底部横幅加高避免文字压边。
from PIL import Image, ImageDraw, ImageFont
import os

W = H = 1440
OUT = r"C:\Users\75791\Pictures\闲鱼客服\00-封面.png"

FONT_B = r"C:\Windows\Fonts\msyhbd.ttc"
FONT_R = r"C:\Windows\Fonts\msyh.ttc"

GREEN = (15, 157, 110)
GREEN_D = (10, 120, 84)
ORANGE = (255, 80, 0)
WHITE = (255, 255, 255)
INK = (26, 29, 33)
GREY = (110, 118, 128)


def f(path, size):
    return ImageFont.truetype(path, size)


img = Image.new("RGB", (W, H), WHITE)
d = ImageDraw.Draw(img)

# 背景渐变
for y in range(H):
    t = y / H
    d.line([(0, y), (W, y)], fill=(int(255 - t * 12), int(255 - t * 8), int(252 - t * 20)))

# 顶部绿色斜带
d.polygon([(0, 0), (W, 0), (W, 200), (0, 288)], fill=GREEN)
d.text((72, 58), "DeepSeek Harness 插件", font=f(FONT_B, 34), fill=(230, 255, 245))

# 主标题
d.text((72, 352), "闲鱼自动客服", font=f(FONT_B, 118), fill=INK)
d.text((72, 500), "AI 帮你 24 小时接待", font=f(FONT_B, 60), fill=GREEN_D)

# 卖点（对勾用线段画，不依赖字体）
points = [
    ("自动回复", "买家发消息秒回"),
    ("自动发货", "拍下自动发网盘链接"),
    ("多账号", "多个闲鱼号集中管"),
    ("人工兜底", "拿不准的转给你"),
]
py = 650
for i, (title, sub) in enumerate(points):
    y = py + i * 112
    cx, cy = 88, y + 30
    d.ellipse([cx - 17, cy - 17, cx + 17, cy + 17], fill=GREEN)
    # 画勾：两段线
    d.line([(cx - 7, cy), (cx - 2, cy + 6)], fill=WHITE, width=4)
    d.line([(cx - 2, cy + 6), (cx + 8, cy - 7)], fill=WHITE, width=4)
    d.text((128, y), title, font=f(FONT_B, 46), fill=INK)
    d.text((350, y + 10), sub, font=f(FONT_R, 32), fill=GREY)

# 底部横幅（加高，文字留足内边距）
by = 1120
BH = 226
d.rounded_rectangle([72, by, W - 72, by + BH], radius=28, fill=GREEN)
d.text((116, by + 34), "拍下当天发网盘链接", font=f(FONT_B, 50), fill=WHITE)
d.text((116, by + 108), "自备 DeepSeek Harness 客户端", font=f(FONT_R, 30), fill=(215, 245, 232))
d.text((116, by + 152), "没有 DSH 的话用不了，别拍", font=f(FONT_R, 30), fill=(255, 214, 199))

# 价格角标
bw, bh = 236, 104
bx, byy = W - 76 - bw, by - 46
d.rounded_rectangle([bx, byy, bx + bw, byy + bh], radius=20, fill=ORANGE)
d.text((bx + 34, byy + 20), "¥1.99", font=f(FONT_B, 56), fill=WHITE)

img.save(OUT, quality=95)
print("OK", os.path.getsize(OUT))
