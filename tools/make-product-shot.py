# 统一规格截取商品图：固定画布 1600x1000，等比缩放 + 白底居中。
# 用法：python make-product-shot.py <源图> <输出> <x> <y> <w> <h> [标题]
import sys
from PIL import Image, ImageDraw, ImageFont

W, H = 1600, 1000
FONT_B = r"C:\Windows\Fonts\msyhbd.ttc"

src, dst = sys.argv[1], sys.argv[2]
x, y, w, h = (int(v) for v in sys.argv[3:7])
title = sys.argv[7] if len(sys.argv) > 7 else ""

crop = Image.open(src).crop((x, y, x + w, y + h))

# 顶部留 90px 放标题，剩余区域放截图
HEAD = 90 if title else 0
avail_w = W - 80
avail_h = H - HEAD - 40

ratio = min(avail_w / crop.width, avail_h / crop.height)
new_w = int(crop.width * ratio)
new_h = int(crop.height * ratio)
crop = crop.resize((new_w, new_h), Image.LANCZOS)

canvas = Image.new("RGB", (W, H), (255, 255, 255))
d = ImageDraw.Draw(canvas)

# 淡灰底衬托截图边界
ox = (W - new_w) // 2
oy = HEAD + (avail_h - new_h) // 2 + 20
d.rectangle([ox - 1, oy - 1, ox + new_w, oy + new_h], outline=(225, 228, 232))
canvas.paste(crop, (ox, oy))

if title:
    f = ImageFont.truetype(FONT_B, 40)
    tw = d.textlength(title, font=f)
    d.text(((W - tw) / 2, 26), title, font=f, fill=(26, 29, 33))

canvas.save(dst, quality=95)
print(f"{dst} {canvas.size}")
