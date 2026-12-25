# -*- coding: utf-8 -*-
"""整屏截图 → 商品图（1440x1440 白底居中，不打码不裁剪内容）"""
import os
from PIL import Image, ImageDraw, ImageFont

FB = r"C:\Windows\Fonts\msyhbd.ttc"
ROOT = r"C:\myself\projects\my\open-source\dsh-vyra-plugins\.tmp-pkg\猎手"
SRC = os.path.join(ROOT, "shots5")
PROD = os.path.join(ROOT, "产品图")

W = H = 1440
PAD = 16
HEAD = 70

BLUE = (37, 99, 235)
YEL = (255, 219, 77)
ORANGE = (255, 94, 24)

MAP = [
    ("1-立题.png", "01-立题.png", "一句话需求 → AI 拆成 5 个搜索词", BLUE),
    ("2-采集.png", "02-采集.png", "多词多账号采集 · 按课题意图判定", BLUE),
    ("3-筛选.png", "03-筛选.png", "AI 逐条判相关性，带判定理由", ORANGE),
    ("4-分析.png", "04-分析.png", "想要/价格/卖家/搜索词，一屏看完", BLUE),
    ("5-决策.png", "05-决策.png", "机会分拆成 5 个维度", YEL),
    ("6-方案.png", "06-方案.png", "三套方案 + 必答项检查", BLUE),
    ("7-跟踪.png", "07-跟踪.png", "每天复采 · 决策当时 vs 现在", BLUE),
]

os.makedirs(PROD, exist_ok=True)

for src, dst, title, color in MAP:
    sp = os.path.join(SRC, src)
    if not os.path.exists(sp):
        print("缺:", src)
        continue
    im = Image.open(sp).convert("RGB")
    # 裁掉底部纯白区域（只裁空白，不裁内容）
    import numpy as np
    arr = np.asarray(im)
    h, w = arr.shape[:2]
    x1, x2 = int(w * 0.12), int(w * 0.97)
    sub = arr[:, x1:x2]
    row_std = sub.reshape(sub.shape[0], -1).std(axis=1)
    blank = row_std < 8           # True = 该行基本是纯色（白）

    # 找「最长的一段连续空白」中位于图片下半部分的，从它上沿裁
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
        cut = runs[0][0] + 30          # 留 30px 边距
        if cut < h - 40:
            im = im.crop((0, 0, w, cut))

    # 固定输出 1440 宽；高度随图片比例，不留大片空白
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
