"""
分段轮廓对比 —— 「胖瘦」是整体等比，还是某一段被拉长？

## 为什么不能只看宽高比

宽高比 0.875 vs 0.873 看起来几乎一样，但视觉上"原图更胖更矮"仍然成立。
因为宽高比是**整张图的平均**，它会互相抵消：
腿被拉长 10%、头缩小 10%，宽高比可能完全不变，但人眼一看就知道不对。

## 做法：把身高归一化，逐段量宽度

把角色内容框的高度映射到 0~1，然后按高度切 12 段，每段量
「该段内角色像素的最大宽度 / 内容框宽度」。

得到一条**轮廓曲线**。两个人像不像，看这条曲线比看一个宽高比准确得多：

    高度段   参考图   素材      差值
    0.00-0.08  ...     ...      （头顶）
    0.08-0.17  ...     ...      （额头/发际）
    ...
    0.92-1.00  ...     ...      （脚）

哪一段差得多，就是哪一段被改了：
  · 上部差 → 头的大小/形状变了
  · 中部差 → 躯干胖瘦变了
  · 下部差 → 腿长/裙摆比例变了

## 还要量头身比

Q 版角色最容易变的是**头占全身的比例**。
头越大越"胖矮"，头越小越"瘦高"。这是"胖矮感"的第一来源。
"""
import os
import io
import sys
import argparse
import subprocess

import numpy as np
from PIL import Image

sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8', errors='replace')

PLUGIN = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ANIM = os.path.join(PLUGIN, 'assets', 'anim')
REFS = os.path.join(PLUGIN, '.refs', 'green')

GREEN_MIN = 30
SEGMENTS = 12


def load_masks(path, from_video=True, n=4):
    """返回若干帧的角色掩码（布尔）。"""
    imgs = []
    if from_video:
        r = subprocess.run(
            ['ffmpeg', '-v', 'error', '-i', path, '-vf',
             'select=not(mod(n\\,16))', '-vsync', '0',
             '-f', 'image2pipe', '-vcodec', 'png', '-'],
            capture_output=True)
        data, i = r.stdout, 0
        while True:
            s = data.find(b'\x89PNG', i)
            if s < 0:
                break
            e = data.find(b'IEND', s)
            if e < 0:
                break
            imgs.append(data[s:e + 8])
            i = e + 8
        if len(imgs) > n:
            idx = np.linspace(0, len(imgs) - 1, n).round().astype(int)
            imgs = [imgs[k] for k in idx]
        imgs = [np.asarray(Image.open(io.BytesIO(b)).convert('RGB')).astype(np.float32)
                for b in imgs]
    else:
        imgs = [np.asarray(Image.open(path).convert('RGB')).astype(np.float32)]

    masks = []
    for im in imgs:
        d = im[:, :, 1] - np.maximum(im[:, :, 0], im[:, :, 2])
        fg = d < GREEN_MIN
        if fg.sum() >= 100:
            masks.append(fg)
    return masks


def silhouette(mask):
    """
    轮廓曲线 + 头身比。

    宽度按「内容框宽度」归一，这样不同分辨率的图可以直接比。
    """
    ys, xs = np.where(mask)
    y0, y1 = ys.min(), ys.max()
    x0, x1 = xs.min(), xs.max()
    bh = y1 - y0 + 1
    bw = x1 - x0 + 1
    if bh < 10 or bw < 10:
        return None

    widths = []
    for i in range(SEGMENTS):
        ya = y0 + int(round(bh * i / SEGMENTS))
        yb = y0 + int(round(bh * (i + 1) / SEGMENTS))
        band = mask[ya:max(yb, ya + 1), :]
        rows = np.where(band.any(axis=1))[0]
        if len(rows) == 0:
            widths.append(0.0)
            continue
        cols = np.where(band.any(axis=0))[0]
        w = cols.max() - cols.min() + 1
        widths.append(w / bw)

    # 头身比：头部最宽处的宽度 / 全身高度。
    # 用「逐行宽度」找头部：从顶部往下，宽度第一次明显收缩（脖子）的位置
    row_w = mask[y0:y1 + 1, :].sum(axis=1).astype(np.float32)
    peak = row_w.max() if row_w.max() > 0 else 1
    # 头部区 = 从顶到宽度首次跌到峰值 55% 以下的那个位置
    head_end = 0
    for i in range(len(row_w)):
        if row_w[i] < peak * 0.55 and i > len(row_w) * 0.1:
            head_end = i
            break
    if head_end == 0:
        head_end = int(len(row_w) * 0.35)
    head_ratio = head_end / len(row_w)

    return dict(widths=widths, head_ratio=head_ratio,
                h=bh, w=bw, ratio=bw / bh)


def avg_profile(masks):
    ss = [silhouette(m) for m in masks]
    ss = [s for s in ss if s]
    if not ss:
        return None
    return dict(
        widths=np.mean([s['widths'] for s in ss], axis=0),
        head_ratio=float(np.mean([s['head_ratio'] for s in ss])),
        ratio=float(np.mean([s['ratio'] for s in ss])),
    )


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--ref', default='C04')
    ap.add_argument('names', nargs='*')
    args = ap.parse_args()

    refp = os.path.join(REFS, args.ref + '.jpg')
    rp = avg_profile(load_masks(refp, from_video=False))
    print('参考图 %s  头身比 %.3f  宽高比 %.3f' % (args.ref, rp['head_ratio'], rp['ratio']))

    names = args.names or ['idle', 'nod', 'cry']
    profiles = {}
    for n in names:
        p = os.path.join(ANIM, n + '.mp4')
        if not os.path.exists(p):
            continue
        pr = avg_profile(load_masks(p))
        if pr:
            profiles[n] = pr

    print('\n分段轮廓（每段内最大宽度 / 内容框宽度）')
    hdr = '  段  ' + ' '.join('%5.2f' % ((i + 0.5) / SEGMENTS) for i in range(SEGMENTS))
    print(hdr)
    print('  参考 ' + ' '.join('%5.2f' % w for w in rp['widths']))
    for n, pr in profiles.items():
        print('  %-6s ' % n[:6] + ' '.join('%5.2f' % w for w in pr['widths']))
    print('  差值（素材-参考，正=更宽/更胖）')
    for n, pr in profiles.items():
        d = pr['widths'] - rp['widths']
        print('  %-6s ' % n[:6] + ' '.join('%+5.2f' % v for v in d) +
              '   头身比%+.3f' % (pr['head_ratio'] - rp['head_ratio']))

    print('\n结论:')
    for n, pr in profiles.items():
        dh = pr['head_ratio'] - rp['head_ratio']
        dmid = float(np.mean(pr['widths'][3:8] - rp['widths'][3:8]))
        print('  %-8s 头身比%+.3f（%s）  躯干段宽度平均%+.3f（%s）'
              % (n, dh,
                 '头更大→更矮胖' if dh > 0.02 else ('头更小→更瘦高' if dh < -0.02 else '头身比正常'),
                 dmid,
                 '躯干更胖' if dmid > 0.03 else ('躯干更瘦' if dmid < -0.03 else '躯干正常')))


if __name__ == '__main__':
    main()
