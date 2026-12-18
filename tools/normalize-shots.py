# 把用户手动截的图统一成 1440x1000 商品图规格。
# 裁剪高度按张手动指定（实测每张内容分布不同，自动检测不可靠）。
# 顶部加标题条，四周统一留白。
import os
import sys
from PIL import Image, ImageDraw, ImageFont

OUT_W = OUT_H = 1440   # 1:1 方形，闲鱼图文标准比例；扁图放进去上下留白也好看
FONT_B = r"C:\Windows\Fonts\msyhbd.ttc"
HEAD = 76
PAD = 26

# 文件名 -> (标题, 裁剪高度；None 表示不裁)
# 文件名 -> (标题, 裁剪高度；None 表示不裁)
# 02 实测内容底边 y=416（之后全是空白 + 右下角 Windows 水印），裁到 430 留 3% 余量。
# 其余三张内容铺满整幅，不裁。
SHOTS = [
    ("01-调研",        "调研 · 核心指标与趋势",      None),
    ("02-多关键词对比",  "对比 · 多关键词横向比较",    None),
    ("03-AI洞察",      "洞察 · AI 结论与建议",       None),
    ("04-商品发布方案",  "出方案 · 可直接上架的方案",  None),
]


def make(src, dst, title, crop_h):
    im = Image.open(src).convert("RGB")
    if crop_h:
        im = im.crop((0, 0, im.width, min(crop_h, im.height)))

    avail_w = OUT_W - PAD * 2
    avail_h = OUT_H - HEAD - PAD * 2

    # 等比缩放到「完整放得下」：不裁内容，宁可留白。
    ratio = min(avail_w / im.width, avail_h / im.height)
    im = im.resize((max(1, int(im.width * ratio)), max(1, int(im.height * ratio))), Image.LANCZOS)

    canvas = Image.new("RGB", (OUT_W, OUT_H), (255, 255, 255))
    d = ImageDraw.Draw(canvas)

    ox = (OUT_W - im.width) // 2
    oy = HEAD + PAD
    d.rectangle([ox - 1, oy - 1, ox + im.width, oy + im.height], outline=(222, 226, 232))
    canvas.paste(im, (ox, oy))

    f = ImageFont.truetype(FONT_B, 34)
    tw = d.textlength(title, font=f)
    d.text(((OUT_W - tw) / 2, 22), title, font=f, fill=(26, 29, 33))

    canvas.save(dst, quality=95)
    print(f"{os.path.basename(dst):26s} {canvas.size}  content={im.size}")


if __name__ == "__main__":
    folder = sys.argv[1]
    out_dir = os.path.join(folder, "已排版")
    os.makedirs(out_dir, exist_ok=True)
    for stem, title, crop_h in SHOTS:
        src = os.path.join(folder, stem + ".png")
        if not os.path.exists(src):
            print("缺:", src)
            continue
        make(src, os.path.join(out_dir, stem + ".png"), title, crop_h)
