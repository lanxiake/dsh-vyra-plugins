# -*- coding: utf-8 -*-
"""把 shots4 里的 7 张 tab 截图转成 1440x1440 商品图，并生成 docx 用的版本。"""
import os
from PIL import Image, ImageDraw, ImageFont

FB = r"C:\Windows\Fonts\msyhbd.ttc"
ROOT = r"C:\myself\projects\my\open-source\dsh-vyra-plugins\.tmp-pkg\猎手"
SRC = os.path.join(ROOT, "shots4")
PROD = os.path.join(ROOT, "产品图")

W = H = 1440
PAD = 18
HEAD = 74

BLUE = (37, 99, 235)
YEL = (255, 219, 77)
ORANGE = (255, 94, 24)

# (源文件, 商品图文件名, 标题, 顶部色)
MAP = [
    ("1-立题.png", "01-立题.png", "① 一句话需求 → AI 拆成 5 个搜索词", BLUE),
    ("2-采集.png", "02-采集.png", "② 多词多账号采集 · 按课题意图判定", BLUE),
    ("3-筛选.png", "03-筛选.png", "③ AI 逐条判相关性，带理由", ORANGE),
    ("4-分析.png", "04-分析.png", "④ 想要/价格/卖家/搜索词，一屏看完", BLUE),
    ("5-决策.png", "05-决策.png", "⑤ 机会分拆成 5 个维度", YEL),
    ("6-方案.png", "06-方案.png", "⑥ 三套方案＋必答项检查", BLUE),
    ("7-跟踪.png", "07-跟踪.png", "⑦ 每天复采看趋势", BLUE),
]

os.makedirs(PROD, exist_ok=True)

for src, dst, title, color in MAP:
    sp = os.path.join(SRC, src)
    if not os.path.exists(sp):
        print("缺:", src)
        continue
    im = Image.open(sp).convert("RGB")
    avail_w = W - PAD * 2
    avail_h = H - HEAD - PAD * 2
    r = min(avail_w / im.width, avail_h / im.height)
    im = im.resize((int(im.width * r), int(im.height * r)), Image.LANCZOS)

    canvas = Image.new("RGB", (W, H), (255, 255, 255))
    d = ImageDraw.Draw(canvas)
    d.rectangle([0, 0, W, HEAD - 4], fill=color)
    ox = (W - im.width) // 2
    oy = HEAD + PAD
    d.rectangle([ox - 1, oy - 1, ox + im.width, oy + im.height], outline=(220, 220, 220))
    canvas.paste(im, (ox, oy))

    font = ImageFont.truetype(FB, 32)
    tw = d.textlength(title, font=font)
    fg = (30, 30, 30) if color == YEL else (255, 255, 255)
    d.text(((W - tw) / 2, 16), title, font=font, fill=fg)

    out = os.path.join(PROD, dst)
    canvas.save(out, quality=95)
    print("OK", dst, im.size)
