# 文件管理插件封面（1440x1440），沿用已验证版式
from PIL import Image, ImageDraw, ImageFont
import os

W = H = 1440
OUT = r"C:\myself\projects\my\open-source\dsh-vyra-plugins\.tmp-pkg\fm\product\00-封面.png"
FONT_B = r"C:\Windows\Fonts\msyhbd.ttc"
FONT_R = r"C:\Windows\Fonts\msyh.ttc"

GREEN = (15, 157, 110)
GREEN_D = (10, 120, 84)
ORANGE = (255, 80, 0)
WHITE = (255, 255, 255)
INK = (26, 29, 33)
GREY = (110, 118, 128)


def f(p, s):
    return ImageFont.truetype(p, s)


img = Image.new("RGB", (W, H), WHITE)
d = ImageDraw.Draw(img)

for y in range(H):
    t = y / H
    d.line([(0, y), (W, y)], fill=(int(255 - t * 12), int(255 - t * 8), int(252 - t * 20)))

# 顶部绿色斜带
d.polygon([(0, 0), (W, 0), (W, 200), (0, 288)], fill=GREEN)
d.text((72, 58), "DeepSeek Harness 插件", font=f(FONT_B, 34), fill=(230, 255, 245))

# 主标题
d.text((72, 352), "文件管理", font=f(FONT_B, 126), fill=INK)
d.text((72, 512), "工作区文件，右边栏随手看", font=f(FONT_B, 56), fill=GREEN_D)

# 四个卖点
points = [
    ("分类筛选", "图片/视频/文档/代码，一点就分组"),
    ("缩略图预览", "看图标就是看内容，不用一个个开"),
    ("就地操作", "改名、复制、移动、删除，不用开关联"),
    ("引用到对话", "文件直接甩给 AI，不用再粘路径"),
]
py = 656
for i, (title, sub) in enumerate(points):
    y = py + i * 112
    cx, cy = 88, y + 30
    d.ellipse([cx - 17, cy - 17, cx + 17, cy + 17], fill=GREEN)
    d.line([(cx - 7, cy), (cx - 2, cy + 6)], fill=WHITE, width=4)
    d.line([(cx - 2, cy + 6), (cx + 8, cy - 7)], fill=WHITE, width=4)
    d.text((128, y), title, font=f(FONT_B, 46), fill=INK)
    d.text((400, y + 10), sub, font=f(FONT_R, 31), fill=GREY)

# 底部横幅
by = 1120
BH = 226
d.rounded_rectangle([72, by, W - 72, by + BH], radius=28, fill=GREEN)
d.text((116, by + 34), "插件市场一键安装", font=f(FONT_B, 50), fill=WHITE)
d.text((116, by + 108), "自备 DeepSeek Harness 客户端", font=f(FONT_R, 30), fill=(215, 245, 232))
d.text((116, by + 152), "没有 DSH 的话用不了，别拍", font=f(FONT_R, 30), fill=(255, 214, 199))

# 价格角标
bw, bh = 236, 104
bx, byy = W - 76 - bw, by - 46
d.rounded_rectangle([bx, byy, bx + bw, byy + bh], radius=20, fill=ORANGE)
d.text((bx + 34, byy + 20), "¥1.99", font=f(FONT_B, 56), fill=WHITE)

img.save(OUT, quality=95)
print("OK", os.path.getsize(OUT))
