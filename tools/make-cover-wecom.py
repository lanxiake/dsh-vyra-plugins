# wecom-workflow-loop 封面 v2：企微黄 + 四场景 + 六阶段 + 定时
from PIL import Image, ImageDraw, ImageFont
import os

W = H = 1440
OUT = r"C:\myself\projects\my\open-source\dsh-vyra-plugins\.tmp-pkg\wecom\product\00-封面.png"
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

# 顶部黄区
d.rectangle([0, 0, W, 470], fill=YEL)
d.rectangle([0, 0, W, 190], fill=YEL_D)

d.rounded_rectangle([72, 42, 440, 98], radius=28, fill=INK)
d.text((100, 53), "企微表格 · 团队任务闭环", font=f(FB, 30), fill=YEL)

d.text((72, 112), "企微工作流闭环", font=f(FB, 104), fill=INK)
d.text((76, 258), "缺陷 · 需求 · 优化，一把梳子梳到底", font=f(FB, 38), fill=(70, 52, 0))

pills = ["六阶段硬判据", "自动回填", "定时巡检"]
px = 76
for t in pills:
    w = d.textlength(t, font=f(FB, 29)) + 44
    d.rounded_rectangle([px, 362, px + w, 424], radius=31, fill=INK)
    d.text((px + 22, 374), t, font=f(FB, 29), fill=YEL)
    px += w + 16

# 四种场景四宫格
py = 512
d.text((72, py), "同一套流程，四种活儿都能干", font=f(FB, 32), fill=INK)
cw, ch = 640, 128
cells = [
    ("缺陷修复", "复现 → 修 → 红转绿", "线上不再报错"),
    ("新增需求", "验收标准逐条走", "功能真的能用"),
    ("优化改进", "优化前后对比数据", "不是「感觉快了」"),
    ("日常任务", "交付物清单核对", "交付即闭环"),
]
positions = [(72, py + 52), (72 + cw + 32, py + 52),
             (72, py + 52 + ch + 22), (72 + cw + 32, py + 52 + ch + 22)]
for (x, y), (title, sub, out) in zip(positions, cells):
    d.rounded_rectangle([x, y, x + cw, y + ch], radius=18, fill=(255, 251, 235), outline=YEL_D, width=3)
    d.text((x + 26, y + 18), title, font=f(FB, 36), fill=INK)
    d.text((x + 26, y + 66), sub, font=f(FR, 24), fill=GREY)
    d.text((x + 26, y + 96), "→ " + out, font=f(FR, 22), fill=(200, 90, 20))

# 定时条
ty = 900
d.rounded_rectangle([72, ty, W - 72, ty + 112], radius=18, fill=INK)
d.text((104, ty + 16), "定时自动跑", font=f(FB, 34), fill=YEL)
timings = [("09:00", "巡检"), ("17:30", "日报"), ("周五 17:30", "周报")]
tx = 320
for t, label in timings:
    d.text((tx, ty + 22), t, font=f(FB, 32), fill=WHITE)
    d.text((tx, ty + 68), label, font=f(FR, 22), fill=(190, 190, 190))
    tx += 330 if label != "日报" else 300

# 底部
d.rectangle([0, 1052, W, H], fill=(250, 247, 238))
d.text((72, 1086), "附完整脚本 · 自带 40 项自检 · 换成飞书 / Jira / 本地文件也能用", font=f(FB, 29), fill=(90, 78, 40))
d.text((72, 1142), "拍下自动发网盘：安装教程 + 原理迁移指南 + 全部源码", font=f(FR, 26), fill=(150, 140, 110))
d.text((72, 1198), "需要 wecom-cli + 企微机器人授权（脚本自检无需账号）", font=f(FR, 24), fill=(160, 150, 120))
d.text((72, 1258), "脚本零第三方依赖，Python 3.8+ 直接跑", font=f(FR, 24), fill=(160, 150, 120))

img.save(OUT, quality=95)
print("OK", os.path.getsize(OUT))
