# 文件管理封面 v3：核心功能为主 + 营销氛围（闲鱼黄）
from PIL import Image, ImageDraw, ImageFont
import os

W = H = 1440
OUT = r"C:\myself\projects\my\open-source\dsh-vyra-plugins\.tmp-pkg\fm\product\00-封面.png"
FB = r"C:\Windows\Fonts\msyhbd.ttc"
FR = r"C:\Windows\Fonts\msyh.ttc"

YEL = (255, 219, 77)
YEL_D = (247, 190, 20)
ORANGE = (255, 94, 24)
INK = (30, 30, 30)
GREY = (110, 110, 110)
WHITE = (255, 255, 255)


def f(p, s):
    return ImageFont.truetype(p, s)


img = Image.new("RGB", (W, H), WHITE)
d = ImageDraw.Draw(img)

# 顶部黄色区
d.rectangle([0, 0, W, 500], fill=YEL)
d.rectangle([0, 0, W, 196], fill=YEL_D)

d.rounded_rectangle([72, 42, 396, 98], radius=28, fill=INK)
d.text((100, 53), "自研 DSH 插件", font=f(FB, 30), fill=YEL)

d.text((72, 118), "文件管理", font=f(FB, 132), fill=INK)
d.text((76, 292), "右边栏看全工作区，找文件不用翻目录", font=f(FB, 40), fill=(70, 52, 0))

# 功能小标签（3 个 pill）
pills = ["8 类自动分组", "缩略图预览", "一键引用给 AI"]
px = 76
for t in pills:
    w = d.textlength(t, font=f(FB, 30)) + 44
    d.rounded_rectangle([px, 380, px + w, 442], radius=31, fill=INK)
    d.text((px + 22, 392), t, font=f(FB, 30), fill=YEL)
    px += w + 16

# 核心功能四宫格
py = 540
cw, ch = 640, 236
cells = [
    ("分类筛选", ["图片 / 视频 / 音频 / 文档", "压缩包 / HTML / 代码 / 其他"], "8 类"),
    ("缩略图预览", ["看图就是看内容", "PDF / HTML 也能预览"], "秒看"),
    ("三种视图", ["网格 / 列表 / 文件树", "时间线按轮次排"], "随手切"),
    ("文件操作", ["改名 / 复制 / 移动 / 删除", "引用到对话，直接喂 AI"], "就地"),
]
positions = [(72, py), (72 + cw + 32, py), (72, py + ch + 24), (72 + cw + 32, py + ch + 24)]
for (x, y), (title, lines, badge) in zip(positions, cells):
    d.rounded_rectangle([x, y, x + cw, y + ch], radius=22, fill=(255, 251, 235), outline=YEL_D, width=3)
    d.text((x + 28, y + 26), title, font=f(FB, 40), fill=INK)
    for j, line in enumerate(lines):
        d.text((x + 28, y + 88 + j * 40), line, font=f(FR, 26), fill=GREY)
    # 右上角小徽章
    bw = d.textlength(badge, font=f(FB, 24)) + 30
    d.rounded_rectangle([x + cw - bw - 22, y + 22, x + cw - 22, y + 66], radius=22, fill=YEL)
    d.text((x + cw - bw - 8, y + 31), badge, font=f(FB, 24), fill=INK)

# 底部营销条
by = 1122
d.rounded_rectangle([72, by, W - 72, by + 116], radius=20, fill=ORANGE)
d.text((108, by + 20), "自研插件 · 支持定制开发", font=f(FB, 38), fill=WHITE)
d.text((108, by + 70), "教程在网盘里 · 拍下自动发 · 库存充足", font=f(FR, 26), fill=(255, 228, 214))

d.text((76, 1258), "¥1.99 交个朋友", font=f(FB, 52), fill=INK)
d.text((76, 1318), "插件本身不值钱，这是我们第一次联系", font=f(FR, 27), fill=(120, 100, 40))

d.rectangle([0, 1372, W, H], fill=(250, 247, 238))
d.text((72, 1396), "需要 DeepSeek Harness 客户端 · 没有 DSH 无法使用 · 虚拟商品不退不换",
       font=f(FR, 22), fill=(150, 140, 110))

img.save(OUT, quality=95)
print("OK", os.path.getsize(OUT))
