"""
验证循环是否闭合 —— 量接缝处跳不跳。

## 为什么必须量

交叉淡化"看起来做了"，但可能：
  · fade 帧数不够，接缝仍在跳
  · 混合权重写错，尾部被推到一个既不是头也不是尾的中间态
  · 总帧数被改（砍头补尾那种做法会少帧）

这些只有**逐帧比对接缝两端**才看得出来。

## 判据

对一条循环片，取所有相邻帧的差值 D[i] = |frame[i] - frame[i-1]|；
接缝差 S = |frame[0] - frame[N-1]|（因为播完最后一帧就回到第一帧）。

接缝是否"跳"要看它相对**片子内部**的正常帧间差有多大：

    ratio = S / median(D)

    ratio ≤ 2.0   接缝和普通帧间变化同量级 → 闭合良好
    ratio ≤ 4.0   轻微可察觉
    ratio > 4.0   明显跳

这个比值比"差值绝对值"有意义得多：动作剧烈的片子帧间差本来就大，
拿绝对阈值判会把快动作误判成没闭合。

用法：
    python scripts/check-loop.py loop-working-long-8s
    python scripts/check-loop.py --compare 原片 淡化后
"""
import os
import io
import sys
import glob
import argparse
import subprocess
import tempfile

import numpy as np
from PIL import Image

sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8', errors='replace')

PLUGIN = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ANIM = os.path.join(PLUGIN, 'assets', 'anim')


def frames_of(path, maxn=400):
    tmp = tempfile.mkdtemp(prefix='loop-')
    subprocess.run(['ffmpeg', '-y', '-v', 'error', '-i', path,
                    os.path.join(tmp, 'f%05d.png')], check=True)
    files = sorted(glob.glob(os.path.join(tmp, '*.png')))
    if len(files) > maxn:
        idx = np.linspace(0, len(files) - 1, maxn).round().astype(int)
        files = [files[i] for i in idx]
    out = [np.asarray(Image.open(f).convert('L')).astype(np.float32) for f in files]
    for f in glob.glob(os.path.join(tmp, '*.png')):
        os.remove(f)
    os.rmdir(tmp)
    return out


def analyze(path, verbose=True):
    fr = frames_of(path)
    N = len(fr)
    if N < 4:
        raise SystemExit('帧数太少: ' + path)

    diffs = np.array([np.abs(fr[i] - fr[i - 1]).mean() for i in range(1, N)])
    seam = float(np.abs(fr[0] - fr[-1]).mean())
    med = float(np.median(diffs))
    ratio = seam / med if med > 1e-6 else 999.0

    # 接缝附近的帧间差：理想情况下最后几帧的差值和接缝对得上
    tail = diffs[-6:] if len(diffs) >= 6 else diffs
    head = diffs[:6] if len(diffs) >= 6 else diffs

    if verbose:
        name = os.path.basename(path)
        print('\n=== %s ===' % name)
        print('  帧数 %d   时长 %.2fs' % (N, N / 24))
        print('  帧间差中位 %.2f  最大 %.2f  最小 %.2f'
              % (med, diffs.max(), diffs.min()))
        print('  尾部帧间差 %s' % ' '.join('%.2f' % d for d in tail))
        print('  头部帧间差 %s' % ' '.join('%.2f' % d for d in head))
        print('  接缝差（末帧 vs 首帧） %.2f' % seam)
        print('  接缝 / 中位帧间差 = %.2f' % ratio)

        if ratio <= 2.0:
            print('  判定 OK —— 接缝与普通帧间变化同量级，循环看不出来')
        elif ratio <= 4.0:
            print('  判定 MINOR —— 轻微可察觉')
        else:
            print('  判定 JUMP —— 明显跳，需要加 fade 或重做')
    return dict(frames=N, seam=seam, median=med, ratio=ratio)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('names', nargs='*')
    ap.add_argument('--compare', nargs=2, metavar=('BEFORE', 'AFTER'))
    args = ap.parse_args()

    if args.compare:
        a, b = args.compare
        ra = analyze(a)
        rb = analyze(b)
        print('\n对比: 接缝比 %.2f → %.2f  (%+.0f%%)'
              % (ra['ratio'], rb['ratio'],
                 (rb['ratio'] - ra['ratio']) / max(ra['ratio'], 1e-6) * 100))
        print('帧数: %d → %d %s'
              % (ra['frames'], rb['frames'],
                 '（一致）' if ra['frames'] == rb['frames'] else '（⚠ 变了）'))
        return

    names = args.names
    if not names:
        names = sorted(
            os.path.basename(p)[:-4] for p in glob.glob(os.path.join(ANIM, '*.mp4'))
            if 'loop' in os.path.basename(p))
    for n in names:
        p = n if os.path.exists(n) else os.path.join(ANIM, n + '.mp4')
        if not os.path.exists(p):
            print('缺: %s' % n)
            continue
        analyze(p)


if __name__ == '__main__':
    main()
