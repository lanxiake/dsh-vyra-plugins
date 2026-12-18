# 文件管理商品图排版：用用户提供的 8 张功能截图，统一 1440x1440
from PIL import Image, ImageDraw, ImageFont
import os

OUT_W = OUT_H = 1440
FB = r"C:\Windows\Fonts\msyhbd.ttc"
HEAD = 78
PAD = 24

SHOTS = r"C:\myself\projects\my\open-source\dsh-vyra-plugins\.tmp-pkg\fm\shots"
PROD = r"C:\myself\projects\my\open-source\dsh-vyra-plugins\.tmp-pkg\fm\product"

YEL = (255, 219, 77)
INK = (33, 33, 33)

# (源文件名, 输出名, 标题)
MAP = [
    ("01-网格-图片.png",        "01-图片网格.png",   "图片网格 · 缩略图就是内容"),
    ("02-网格-视频.png",        "02-视频网格.png",   "视频 · 直接查看与播放"),
    ("03-网格-音频.png",        "03-音频网格.png",   "音频 · 分类汇总"),
    ("04-网格-文档.png",        "04-文档网格.png",   "文档 · PDF/Word 一键预览"),
    ("05-只看会话-时间线视图.png", "05-时间线.png",   "只看本会话 · 按轮次时间线"),
    ("06-图片视频轮播.png",      "06-轮播预览.png",  "大图轮播 · 左右翻看"),
    ("01-文件树列表-图片.png",   "07-文件树.png",    "文件树 · 按目录浏览"),
    ("01-列表-图片.png",        "08-列表视图.png",  "列表视图 · 紧凑浏览"),
]


def make(src, dst, title):
    im = Image.open(src).convert("RGB")
    avail_w = OUT_W - PAD * 2
    avail_h = OUT_H - HEAD - PAD * 2
    ratio = min(avail_w / im.width, avail_h / im.height)
    im = im.resize((max(1, int(im.width * ratio)), max(1, int(im.height * ratio))), Image.LANCZOS)

    canvas = Image.new("RGB", (OUT_W, OUT_H), (255, 255, 255))
    d = ImageDraw.Draw(canvas)

    # 顶部黄色标题条
    d.rectangle([0, 0, OUT_W, HEAD - 6], fill=YEL)

    ox = (OUT_W - im.width) // 2
    oy = HEAD + PAD
    d.rectangle([ox - 1, oy - 1, ox + im.width, oy + im.height], outline=(225, 225, 225))
    canvas.paste(im, (ox, oy))

    f = ImageFont.truetype(FB, 34)
    tw = d.textlength(title, font=f)
    d.text(((OUT_W - tw) / 2, 18), title, font=f, fill=INK)

    canvas.save(dst, quality=95)
    print(f"{os.path.basename(dst):22s} content={im.size}")


for src_name, out_name, title in MAP:
    src = os.path.join(SHOTS, src_name)
    if not os.path.exists(src):
        print("缺:", src_name)
        continue
    make(src, os.path.join(PROD, out_name), title)

# 清掉上一版遗留的图
for old in ["01-分类筛选.png", "02-文件网格.png", "03-预览.png", "04-文件操作.png"]:
    p = os.path.join(PROD, old)
    if os.path.exists(p):
        os.remove(p)
        print("删除旧图:", old)
