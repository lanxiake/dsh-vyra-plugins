# -*- coding: utf-8 -*-
"""卡券管理截图 → 商品图（1440 宽，高度自适应，裁掉底部纯白）"""
import os
import numpy as np
from PIL import Image, ImageDraw, ImageFont

FB = r"C:\Windows\Fonts\msyhbd.ttc"
ROOT = r"C:\myself\projects\my\open-source\dsh-vyra-plugins\.tmp-pkg\cardvoucher"
SRC = os.path.join(ROOT, "shots")
PROD = os.path.join(ROOT, "产品图")

PAD = 16
HEAD = 70

BLUE = (37, 99, 235)
YEL = (255, 219, 77)
ORANGE = (255, 94, 24)

MAP = [
    ("1-选品.png", "01-选品.png", "3922 个商品 · 按利润/销量筛", BLUE),
    ("2-草稿.png", "02-草稿.png", "一键生成闲鱼草稿 · 合规自动校验", BLUE),
    ("3-已上架.png", "03-已上架.png", "已上架商品 · 改价改描述上下架", BLUE),
    ("4-订单.png", "04-订单.png", "买家下单 · 自动取卡发卡", ORANGE),
    ("5-价格.png", "05-价格.png", "上游调价流水 · 按策略自动跟价", BLUE),
    ("6-设置.png", "06-设置.png", "分段加价模板 · 状态一致性检测", YEL),
]

os.makedirs(PROD, exist_ok=True)

for src, dst, title, color in MAP:
    sp = os.path.join(SRC, src)
    if not os.path.exists(sp):
        print("缺:", src)
        continue
    im = Image.open(sp).convert("RGB")

    # 裁掉底部连续纯白（只看中间区域，避开左侧栏）
    arr = np.asarray(im)
    h, w = arr.shape[:2]
    sub = arr[:, int(w * 0.12):int(w * 0.97)]
    row_std = sub.reshape(sub.shape[0], -1).std(axis=1)
    blank = row_std < 8
    runs, start = [], None
    for y in range(h):
        if blank[y] and start is None:
            start = y
        elif not blank[y] and start is not None:
            runs.append((start, y - 1))
            start = None
    if start is not None:
        runs.append((start, h - 1))
    runs = [r for r in runs if r[0] > h * 0.45 and (r[1] - r[0]) > 60]
    if runs:
        runs.sort(key=lambda r: r[0])
        cut = runs[0][0] + 30
        if cut < h - 40:
            im = im.crop((0, 0, w, cut))

    out_w = 1440
    scale = (out_w - PAD * 2) / im.width
    im = im.resize((int(im.width * scale), int(im.height * scale)), Image.LANCZOS)

    canvas_h = im.height + HEAD + PAD * 2
    canvas = Image.new("RGB", (out_w, canvas_h), (255, 255, 255))
    d = ImageDraw.Draw(canvas)
    d.rectangle([0, 0, out_w, HEAD - 4], fill=color)
    ox = (out_w - im.width) // 2
    oy = HEAD + PAD
    d.rectangle([ox - 1, oy - 1, ox + im.width, oy + im.height], outline=(215, 215, 215))
    canvas.paste(im, (ox, oy))

    font = ImageFont.truetype(FB, 30)
    tw = d.textlength(title, font=font)
    fg = (30, 30, 30) if color == YEL else (255, 255, 255)
    d.text(((out_w - tw) / 2, 14), title, font=font, fill=fg)

    canvas.save(os.path.join(PROD, dst), quality=94)
    print("OK", dst, canvas.size)
