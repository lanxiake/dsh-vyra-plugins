# 文件管理封面（闲鱼黄 · 营销感）v2：修正布局冲突与底部空白
from PIL import Image, ImageDraw, ImageFont
import os

W = H = 1440
OUT = r"C:\myself\projects\my\open-source\dsh-vyra-plugins\.tmp-pkg\fm\product\00-封面.png"
FB = r"C:\Windows\Fonts\msyhbd.ttc"
FR = r"C:\Windows\Fonts\msyh.ttc"

YEL = (255, 219, 77)
YEL_D = (247, 190, 20)
ORANGE = (255, 94, 24)
RED = (232, 51, 35)
INK = (33, 33, 33)
GREY = (120, 120, 120)
WHITE = (255, 255, 255)


def f(p, s):
    return ImageFont.truetype(p, s)


img = Image.new("RGB", (W, H), WHITE)
d = ImageDraw.Draw(img)

# 顶部黄色区域（整体铺到 y=470，不留突变的斜线压字）
d.rectangle([0, 0, W, 470], fill=YEL)
d.rectangle([0, 0, W, 210], fill=YEL_D)

d.rounded_rectangle([72, 44, 380, 100], radius=28, fill=INK)
d.text((100, 55), "自研 DSH 插件", font=f(FB, 30), fill=YEL)

d.text((72, 122), "文件管理", font=f(FB, 136), fill=INK)
d.text((76, 300), "工作区文件，右侧栏一眼看全", font=f(FB, 48), fill=(70, 52, 0))



def dark_bar(y, h):
    d.rounded_rectangle([72, y, W - 72, y + h], radius=22, fill=INK)


dark_bar(508, 118)
d.text((112, 528), "限时 ¥1.99", font=f(FB, 58), fill=YEL)
d.text((452, 545), "原价 ¥9.90 · 一次买断 · 终身可用", font=f(FR, 32), fill=(205, 205, 205))

# 三个卖点（等宽三列，不与任何元素重叠）
cards = [
    ("分类筛选", ["图片/视频/文档/代码", "8 类自动分组"]),
    ("缩略图预览", ["看图就是看内容", "不用一个个点开"]),
    ("就地文件操作", ["改名/复制/移动/删除", "不用开关联软件"]),
]
cy = 664
col_w, gap = 400, 36
for i, (title, lines) in enumerate(cards):
    x0 = 72 + i * (col_w + gap)
    d.rounded_rectangle([x0, cy, x0 + col_w, cy + 212], radius=20,
                        fill=(255, 251, 235), outline=YEL_D, width=3)
    d.text((x0 + 24, cy + 24), title, font=f(FB, 38), fill=INK)
    for j, line in enumerate(lines):
        d.text((x0 + 24, cy + 90 + j * 42), line, font=f(FR, 26), fill=GREY)

# 两枚强调徽章
by = 918
half = (W - 144 - 24) // 2
d.rounded_rectangle([72, by, 72 + half, by + 96], radius=18, fill=ORANGE)
d.text((104, by + 24), "自研插件 · 支持定制开发", font=f(FB, 33), fill=WHITE)

x2 = 72 + half + 24
d.rounded_rectangle([x2, by, W - 72, by + 96], radius=18, fill=RED)
d.text((x2 + 32, by + 24), "库存 1000 件 · 拍下秒发", font=f(FB, 33), fill=WHITE)

# 底部一条说明（贴底，消灭空白）
d.rectangle([0, 1078, W, H], fill=(250, 247, 238))
d.text((72, 1128), "安装 + 使用教程全部在网盘里，跟着做即可上手", font=f(FB, 32), fill=(90, 78, 40))
d.text((72, 1186), "支持最新 DSH 客户端 · 没有 DSH 客户端无法使用", font=f(FR, 27), fill=(150, 140, 110))
d.text((72, 1244), "虚拟商品，发出后不退不换 · 拍前请确认环境", font=f(FR, 27), fill=(150, 140, 110))

img.save(OUT, quality=95)
print("OK", os.path.getsize(OUT))
