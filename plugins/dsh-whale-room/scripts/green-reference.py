"""
把参考图的白底换成色键绿底 —— 绿幕能不能守住，前提是参考图本身就是绿的。

## 为什么必须换

H3 的 Ref2VA 会**连参考图的背景一起抄**。白底参考图 → 出来白底视频，
提示词里写多少遍 "green (#00FF00)" 都压不过参考图给的那一眼。
另外白底和白围裙同色，模型自己也会把两者画混。

## 为什么用填充而不是抠图

参考图的背景是干净的白（四角 250~255），**不需要语义分割**：
从四边泛洪，只填「一路能走到边框的白」。
被角色轮廓围住的白（围裙、蕾丝、袜子、眼睛高光）走不到边框，因此原样保留。

这是拓扑判断，不是颜色判断——同一种白，在背景里填掉、在身上留住。
（这条经验来自 video-character.js 里那段被推翻又改回来的说明。）

## 边缘

角色与背景的边界是抗锯齿的，会有 1~2px 的白色过渡带。
直接二值填充会在边缘留下一圈白毛。做法：
  · 泛洪得到的背景区：**硬填**绿
  · 边界 2px 过渡带：按「离背景多远」把角色色往绿里插值
这样抠图时 `绿分量高 → 透明` 的判断在边缘上是连续的，不会出白边。

用法：
    python scripts/green-reference.py               # 白底参考图 → 绿底
    python scripts/green-reference.py --check       # 只看四角是不是纯绿
"""
import os
import sys
import io
import glob
import argparse
from collections import deque

import numpy as np
from PIL import Image

sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8', errors='replace')

PLUGIN = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
REFS = os.path.join(PLUGIN, '.refs')
OUT = os.path.join(REFS, 'green')

KEY = np.array([0, 255, 0], dtype=np.float32)

# 背景白的判定：亮度高 + 彩度低
BG_LUM = 236.0
BG_SPREAD = 22.0
# 边界过渡带宽度（像素）
EDGE_BAND = 2


def background_mask(rgb):
    """从四边泛洪，标出「与边框连通的近白像素」。"""
    H, W, _ = rgb.shape
    lum = rgb @ np.array([0.299, 0.587, 0.114], dtype=np.float32)
    spread = rgb.max(axis=2) - rgb.min(axis=2)
    accept = (lum >= BG_LUM) | ((lum >= BG_LUM - 46) & (spread <= BG_SPREAD))

    bg = np.zeros((H, W), bool)
    stack = []
    for x in range(W):
        if accept[0, x]:
            stack.append((0, x))
        if accept[H - 1, x]:
            stack.append((H - 1, x))
    for y in range(H):
        if accept[y, 0]:
            stack.append((y, 0))
        if accept[y, W - 1]:
            stack.append((y, W - 1))
    while stack:
        y, x = stack.pop()
        if y < 0 or y >= H or x < 0 or x >= W:
            continue
        if bg[y, x] or not accept[y, x]:
            continue
        bg[y, x] = True
        stack.extend(((y + 1, x), (y - 1, x), (y, x + 1), (y, x - 1)))
    return bg


def edge_band_of(bg, w):
    """背景区向内膨胀 w 像素，减去原背景 = 边界圈。"""
    outer = bg.copy()
    for _ in range(w):
        m = outer.copy()
        outer[1:, :] |= m[:-1, :]
        outer[:-1, :] |= m[1:, :]
        outer[:, 1:] |= m[:, :-1]
        outer[:, :-1] |= m[:, 1:]
    return outer & ~bg


def to_green(path, dst, band=EDGE_BAND):
    rgb = np.asarray(Image.open(path).convert('RGB')).astype(np.float32)
    bg = background_mask(rgb)
    H, W, _ = rgb.shape

    out = rgb.copy()
    # 背景：硬填
    out[bg] = KEY

    # 边界圈：按「该像素有多像背景」往绿里插值。
    # 越白越靠绿（等于"半透明"），保住抗锯齿的过渡。
    if band > 0:
        edge = edge_band_of(bg, band)
        if edge.any():
            lum = (rgb[edge] @ np.array([0.299, 0.587, 0.114], dtype=np.float32))
            # 亮度 215 → 0（全角色色），255 → 1（全绿）
            t = np.clip((lum - 215.0) / 40.0, 0.0, 1.0)[:, None]
            out[edge] = rgb[edge] * (1 - t) + KEY * t

    Image.fromarray(np.clip(out, 0, 255).astype(np.uint8)).save(dst, quality=95)
    return dict(bg_pct=float(bg.mean()))


def check():
    print('%-12s %-22s %-22s %6s' % ('文件', '左上角 RGB', '右下角 RGB', '背景%'))
    print('-' * 68)
    for p in sorted(glob.glob(os.path.join(OUT, '*.jpg'))):
        a = np.asarray(Image.open(p).convert('RGB')).astype(np.float32)
        tl = a[4, 4]
        br = a[-5, -5]
        lum = a @ np.array([0.299, 0.587, 0.114], dtype=np.float32)
        # 绿色背景：G 高、R/B 低
        isgreen = (a[:, :, 1] > 200) & (a[:, :, 0] < 60) & (a[:, :, 2] < 60)
        print('%-12s %-22s %-22s %5.1f%%'
              % (os.path.basename(p), tuple(int(v) for v in tl),
                 tuple(int(v) for v in br), isgreen.mean() * 100))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--check', action='store_true')
    ap.add_argument('--band', type=int, default=EDGE_BAND)
    args = ap.parse_args()

    if args.check:
        check()
        return

    os.makedirs(OUT, exist_ok=True)
    # 优先处理加边版：构图统一，且白边更宽不容易切到角色
    srcs = sorted(glob.glob(os.path.join(REFS, 'padded', '*.jpg')))
    if not srcs:
        srcs = sorted(glob.glob(os.path.join(REFS, '*.jpg')))
    if not srcs:
        raise SystemExit('没有参考图')

    print('底换绿 (%s)，共 %d 张' % ('加边版' if 'padded' in srcs[0] else '原图', len(srcs)))
    for p in srcs:
        name = os.path.basename(p)
        r = to_green(p, os.path.join(OUT, name), args.band)
        print('  %-10s 背景 %.1f%%' % (name, r['bg_pct'] * 100))
    print('\n输出: ' + OUT)


if __name__ == '__main__':
    main()
