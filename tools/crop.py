# 从全屏截图里裁出指定区域，并缩放到适合放进 docx 的宽度。
# 参数：输入 输出 x y w h
import sys
from PIL import Image

src, dst = sys.argv[1], sys.argv[2]
x, y, w, h = (int(v) for v in sys.argv[3:7])
im = Image.open(src)
box = (x, y, x + w, y + h)
crop = im.crop(box)
# 太宽的图缩到 1800px 以内，docx 里 5.9 英寸不会糊
if crop.width > 1800:
    ratio = 1800 / crop.width
    crop = crop.resize((1800, int(crop.height * ratio)), Image.LANCZOS)
crop.save(dst)
print(f"{dst} {crop.width}x{crop.height}")
