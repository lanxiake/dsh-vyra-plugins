"""
量「下半身细节还原度」—— 打印 DIFF / LOWER 两个数给 node 侧解析。

## 为什么单独一个脚本

A/B 需要机器可读的输出（`DIFF=… LOWER=…`），而 `ab-character.py` 是给人看的
多行报告。混用会让 node 侧解析变脆，所以这里只做一件事：给两个数。

## LOWER 的定义

把角色内容框按高度切成 12 段，取**第 6~11 段**（裙摆中下端、膝、小腿、脚），
逐段量「该段内角色宽度的最大值 / 内容框宽度」，与该区间的参考值求绝对差之和。

实测参考 C04 的这一段是 `0.84 1.00 1.00 0.94 0.80 0.51`——
即裙摆撑满、往下缓慢收窄到脚。生成的素材常在这一段**快速收窄**，
所以这个指标直接反映"裙摆蕾丝和腿是不是被简化了"。

上半身（段 0~5）已经基本对得上，不该被稀释进总分，所以单独看 LOWER。

用法：
    python scripts/measure-lower.py <参考图> <素材.mp4>
    → DIFF=<总差> LOWER=<下半身差>
"""
import os
import io
import sys
import subprocess

import numpy as np
from PIL import Image

sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8', errors='replace')

GREEN_MIN = 30
SEGMENTS = 12
# 下半身从第 6 段开始（0-based）：0~5 是头到腰，6~11 是裙摆到脚
LOWER_FROM = 6


def mask_of(img):
    d = img[:, :, 1] - np.maximum(img[:, :, 0], img[:, :, 2])
    return d < GREEN_MIN


def profile(mask):
    ys, xs = np.where(mask)
    if len(ys) < 100:
        return None
    y0, y1 = ys.min(), ys.max()
    x0, x1 = xs.min(), xs.max()
    bh, bw = y1 - y0 + 1, x1 - x0 + 1
    if bh < 10 or bw < 10:
        return None
    out = []
    for i in range(SEGMENTS):
        ya = y0 + int(round(bh * i / SEGMENTS))
        yb = max(ya + 1, y0 + int(round(bh * (i + 1) / SEGMENTS)))
        cols = np.where(mask[ya:yb, :].any(axis=0))[0]
        out.append((cols.max() - cols.min() + 1) / bw if len(cols) else 0.0)
    return np.array(out)


def load(path, from_video):
    if not from_video:
        return [np.asarray(Image.open(path).convert('RGB')).astype(np.float32)]
    r = subprocess.run(
        ['ffmpeg', '-v', 'error', '-i', path,
         '-vf', 'select=not(mod(n\\,16))', '-vsync', '0',
         '-f', 'image2pipe', '-vcodec', 'png', '-'],
        capture_output=True)
    data, i, out = r.stdout, 0, []
    while True:
        s = data.find(b'\x89PNG', i)
        if s < 0:
            break
        e = data.find(b'IEND', s)
        if e < 0:
            break
        try:
            out.append(np.asarray(
                Image.open(io.BytesIO(data[s:e + 8])).convert('RGB')).astype(np.float32))
        except Exception:
            pass
        i = e + 8
    if len(out) > 5:
        idx = np.linspace(0, len(out) - 1, 5).round().astype(int)
        out = [out[k] for k in idx]
    return out


def main():
    if len(sys.argv) < 3:
        print('用法: python scripts/measure-lower.py <参考图> <素材.mp4>')
        sys.exit(1)

    ref_path, clip_path = sys.argv[1], sys.argv[2]

    ref_prof = None
    for img in load(ref_path, False):
        p = profile(mask_of(img))
        if p is not None:
            ref_prof = p
            break
    if ref_prof is None:
        print('DIFF=999 LOWER=999')
        return

    profs = []
    for img in load(clip_path, True):
        p = profile(mask_of(img))
        if p is not None:
            profs.append(p)
    if not profs:
        print('DIFF=999 LOWER=999')
        return

    # 逐帧算差再取中位，避免某一帧抖动主导结果
    diffs = [np.abs(p - ref_prof) for p in profs]
    total = float(np.median([d.sum() for d in diffs]))
    lower = float(np.median([d[LOWER_FROM:].sum() for d in diffs]))
    print('DIFF=%.3f LOWER=%.3f' % (total, lower))


if __name__ == '__main__':
    main()
