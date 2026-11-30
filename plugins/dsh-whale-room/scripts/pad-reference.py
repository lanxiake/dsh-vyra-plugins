"""
给参考图加白边 —— 解决「H3 把角色画满画框、向上动作必然出框」的根因。

## 问题

参考立绘（.refs/C0x.jpg）**本身就已经填满画框**：实测内容占 97.8%，
四边只有 8~14px 留白。

H3 的 Ref2VA 会忠实复制参考图的构图尺度。于是生成出来的每条片子，
角色也几乎顶满画框（实测所有动作中位占用 93.9%，shy 到 99.2%）。
后果不是"难看"，是**像素已经丢了**：

  · run   顶边距 1px   → 上面 1 行被裁
  · shy   顶边距 3px   → 头顶被削
  · yawn  顶边距 5px   → 打哈欠抬头就碰边

这些后期救不回来——出框的像素在生成时就不存在了。

## 解法：把参考图里的角色缩小，四周补白

不是把输出放大再缩，而是**先让参考图里的角色变小**，让模型从一开始
就把"角色 + 周围留白"当成整体构图。这样：

  · 角色在画框里的位置和大小都由参考图决定，可控
  · 向上的动作有地方去
  · 所有动作共用同一张加边后的参考图 → 尺度天然一致

## 为什么是 78%

向上冲的动作（跳、欢呼、伸懒腰）实测抬升量约为身高的 8~12%。
留 22% 的总余量（上下各 ~11%），刚好够，又不至于让角色在屏幕上变小
（客户端是按视频里的角色高度来定缩放的，占用从 94% 降到 78% 意味着
同一条视频里角色矮了 16%，但这个比例是**所有动作统一的**，所以切换动作时不会跳）。

如果实测发现 78% 还是偏满/偏空，改 TARGET_FILL 一个数即可。

用法：
    python scripts/pad-reference.py            # 处理 .refs 下所有参考图
    python scripts/pad-reference.py --fill 0.80
    python scripts/pad-reference.py --check    # 只报告当前占用
"""
import os
import sys
import io
import glob
import argparse

import numpy as np
from PIL import Image

sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8', errors='replace')

PLUGIN = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
REFS = os.path.join(PLUGIN, '.refs')
OUT = os.path.join(REFS, 'padded')

# 目标：角色内容占画框高度的比例
TARGET_FILL = 0.78
BG_LUM = 236.0
CANVAS = 1024


def content_box(img):
    """非白内容的包围盒。用亮度阈值，不依赖 alpha。"""
    a = np.asarray(img.convert('RGB')).astype(np.float32)
    lum = a @ np.array([0.299, 0.587, 0.114], dtype=np.float32)
    ys, xs = np.where(lum < BG_LUM)
    if len(ys) == 0:
        return None
    return int(xs.min()), int(ys.min()), int(xs.max()), int(ys.max())


def report():
    print('%-14s %8s %8s %8s' % ('参考图', '内容高', '占用', '顶边距'))
    for p in sorted(glob.glob(os.path.join(REFS, '*.jpg'))):
        img = Image.open(p)
        box = content_box(img)
        if not box:
            continue
        h = img.size[1]
        # 同时报告加边后的版本
        name = os.path.basename(p)
        pp = os.path.join(OUT, name)
        extra = ''
        if os.path.exists(pp):
            pb = content_box(Image.open(pp))
            ph = Image.open(pp).size[1]
            extra = '   → 加边后 %.1f%%' % ((pb[3] - pb[1] + 1) / ph * 100)
        print('%-14s %8d %7.1f%% %8d%s'
              % (name, box[3] - box[1] + 1,
                 (box[3] - box[1] + 1) / h * 100, box[1], extra))


def pad_one(path, out_path, target_fill=TARGET_FILL, canvas=CANVAS, pad_color=(255, 255, 255)):
    """
    裁到内容框 → 缩放到 (canvas × target_fill) → 居中放到白底画布上。

    为什么先裁再缩：原图四周的留白大小不一致（上 9 下 14），
    直接缩放会让角色略微偏心。裁到内容框再居中，角色一定在正中间。
    """
    img = Image.open(path).convert('RGB')
    box = content_box(img)
    if not box:
        raise ValueError('量不出内容: ' + path)
    cropped = img.crop((box[0], box[1], box[2] + 1, box[3] + 1))

    target_h = int(round(canvas * target_fill))
    ratio = target_h / cropped.size[1]
    target_w = max(1, int(round(cropped.size[0] * ratio)))
    if target_w > canvas:
        # 极宽的动作（比如躺倒）以宽为准
        ratio = canvas / cropped.size[0]
        target_w = canvas
        target_h = max(1, int(round(cropped.size[1] * ratio)))
    scaled = cropped.resize((target_w, target_h), Image.LANCZOS)

    out = Image.new('RGB', (canvas, canvas), pad_color)
    # 垂直居中略偏下：给向上的动作更多空间（实测抬升是单方向的）
    x = (canvas - target_w) // 2
    y = int(round((canvas - target_h) * 0.55))
    out.paste(scaled, (x, y))
    os.makedirs(os.path.dirname(out_path), exist_ok=True)
    out.save(out_path, quality=95)
    return dict(src=os.path.basename(path), out=os.path.basename(out_path),
                content_before=box[3] - box[1] + 1,
                content_after=target_h,
                fill=round(target_h / canvas, 4),
                top=y, bottom=canvas - (y + target_h))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--fill', type=float, default=TARGET_FILL)
    ap.add_argument('--canvas', type=int, default=CANVAS)
    ap.add_argument('--check', action='store_true')
    args = ap.parse_args()

    if args.check:
        report()
        return

    files = sorted(glob.glob(os.path.join(REFS, '*.jpg')))
    if not files:
        raise SystemExit('没有参考图: ' + REFS)
    print('加边到 %.0f%% 占用，画布 %d×%d' % (args.fill * 100, args.canvas, args.canvas))
    for p in files:
        r = pad_one(p, os.path.join(OUT, os.path.basename(p)),
                    target_fill=args.fill, canvas=args.canvas)
        print('  %-10s 内容 %4d → %4d   顶 %d 底 %d'
              % (r['src'], r['content_before'], r['content_after'],
                 r['top'], r['bottom']))
    print('\n输出目录: ' + OUT)


if __name__ == '__main__':
    main()
