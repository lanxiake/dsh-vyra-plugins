# 按 dsh-plugin-to-xianyu 技能生成「闲鱼猎手」商品文案与打包素材
from PIL import Image, ImageDraw, ImageFont
import os

OUTDIR = r"C:\myself\projects\my\open-source\dsh-vyra-plugins\.tmp-pkg\猎手"
os.makedirs(OUTDIR, exist_ok=True)

W = H = 1440
FONT_B = r"C:\Windows\Fonts\msyhbd.ttc"
FONT_R = r"C:\Windows\Fonts\msyh.ttc"
GREEN = (15, 157, 110)
GREEN_D = (10, 120, 84)
ORANGE = (255, 80, 0)
WHITE = (255, 255, 255)
INK = (26, 29, 33)
GREY = (110, 118, 128)
BLUE = (37, 99, 235)


def f(p, s):
    return ImageFont.truetype(p, s)


img = Image.new("RGB", (W, H), WHITE)
d = ImageDraw.Draw(img)

for y in range(H):
    t = y / H
    d.line([(0, y), (W, y)], fill=(int(255 - t * 10), int(255 - t * 14), int(252 - t * 6)))

# 顶部蓝色斜带（猎手用蓝色系，和客服的绿色区分开）
d.polygon([(0, 0), (W, 0), (W, 200), (0, 288)], fill=BLUE)
d.text((72, 58), "DeepSeek Harness 插件", font=f(FONT_B, 34), fill=(225, 238, 255))

d.text((72, 352), "闲鱼猎手", font=f(FONT_B, 126), fill=INK)
d.text((72, 512), "AI 帮你选品，不再瞎猜", font=f(FONT_B, 58), fill=BLUE)

points = [
    ("AI 拆词", "一个需求拆成多个搜索词"),
    ("AI 判相关性", "剔掉微博会员、快递券这类噪音"),
    ("机会洞察", "供给多少、定多少钱，直接给结论"),
    ("仿写上架", "照着真实高想要商品写标题"),
]
py = 656
for i, (title, sub) in enumerate(points):
    y = py + i * 112
    cx, cy = 88, y + 30
    d.ellipse([cx - 17, cy - 17, cx + 17, cy + 17], fill=BLUE)
    d.line([(cx - 7, cy), (cx - 2, cy + 6)], fill=WHITE, width=4)
    d.line([(cx - 2, cy + 6), (cx + 8, cy - 7)], fill=WHITE, width=4)
    d.text((128, y), title, font=f(FONT_B, 46), fill=INK)
    d.text((404, y + 10), sub, font=f(FONT_R, 31), fill=GREY)

by = 1120
BH = 226
d.rounded_rectangle([72, by, W - 72, by + BH], radius=28, fill=BLUE)
d.text((116, by + 34), "只做研究，自动不发布", font=f(FONT_B, 50), fill=WHITE)
d.text((116, by + 108), "自备 DeepSeek Harness 客户端", font=f(FONT_R, 30), fill=(220, 235, 255))
d.text((116, by + 152), "需要 goofish-cli 登录态才能采集", font=f(FONT_R, 28), fill=(255, 214, 199))

bw, bh = 236, 104
bx, byy = W - 76 - bw, by - 46
d.rounded_rectangle([bx, byy, bx + bw, byy + bh], radius=20, fill=ORANGE)
d.text((bx + 34, byy + 20), "¥1.99", font=f(FONT_B, 56), fill=WHITE)

path = os.path.join(OUTDIR, "00-封面.png")
img.save(path, quality=95)
print("OK", path, os.path.getsize(path))
