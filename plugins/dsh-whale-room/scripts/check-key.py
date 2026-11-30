"""
底色体检 —— 绿幕「守住了没有」，要量四角，不是看着绿就行。

## 为什么绿了还不够

H3 画出来的绿底不是 `#00FF00`，而是「一片差不多的绿」：
实测四角约 `(104, 236, 138)`，离纯绿有 100+ 的距离，且四角之间也会漂。

这直接决定抠图能不能干净：
  · 抠图容差设小了 → 底抠不干净，边缘留一圈绿
  · 抠图容差设大了 → 容差会穿过角色描边，漏进围裙、发丝
  · 容差按哪个绿算？四角彼此不一致时，中间那片底可能落在容差之外

所以必须在**后期把底归一成精确纯色**（`normalize-key.py`），
而不是让下游去猜一个"大概的绿"。

## 量什么

  corner_*     四角 12×12 的均值与极值 —— 底色稳不稳
  uniformity   背景区内的标准差 —— 有没有渐变/暗角
  keyness_pct  有多少像素"够绿"（可以用作透明）
  dist_to_pure 背景均值离 `#00FF00` 多远 —— 越大越需要归一

用法：
    python scripts/check-key.py nod [--sheet out.png]
    python scripts/check-key.py --all
"""
import os
import sys
import io
import glob
import argparse
import subprocess
import tempfile

import numpy as np
from PIL import Image

sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8', errors='replace')

PLUGIN = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ANIM = os.path.join(PLUGIN, 'assets', 'anim')
PURE = np.array([0, 255, 0], dtype=np.float32)


def decode(path, max_frames=6):
    tmp = tempfile.mkdtemp(prefix='key-')
    subprocess.run(['ffmpeg', '-y', '-v', 'error', '-i', path,
                    os.path.join(tmp, 'f%04d.png')], check=True)
    files = sorted(glob.glob(os.path.join(tmp, '*.png')))
    if len(files) > max_frames:
        idx = np.linspace(0, len(files) - 1, max_frames).round().astype(int)
        files = [files[i] for i in idx]
    out = [np.asarray(Image.open(f).convert('RGB')).astype(np.float32) for f in files]
    for f in glob.glob(os.path.join(tmp, '*.png')):
        os.remove(f)
    os.rmdir(tmp)
    return out


def green_ness(rgb):
    """
    「有多绿」= 绿色通道比另外两个通道高多少，归一化到 0~1。

    用这个而不是"离纯绿的距离"：模型画的底实测是 (105,236,138)，
    G 比 R 高 131、比 B 高 98 —— 它仍然是**同一种绿**，只是偏亮偏灰。
    只要 G 明显高出 R/B 就能安全地当背景。

    归一化基准取 120（实测角色里最"绿"的像素 G-max(R,B) 也到不了这个量级），
    见 pick-keycolor.py：绿色候选离角色最近 200，所以 120 处仍有余量。
    """
    g = rgb[:, :, 1]
    other = np.maximum(rgb[:, :, 0], rgb[:, :, 2])
    return np.clip((g - other) / 120.0, 0.0, 1.0)


def analyze(frames):
    stats = []
    for rgb in frames:
        h, w, _ = rgb.shape
        k = 12
        corners = {
            'tl': rgb[:k, :k], 'tr': rgb[:k, -k:],
            'bl': rgb[-k:, :k], 'br': rgb[-k:, -k:],
        }
        cmeans = {n: c.reshape(-1, 3).mean(axis=0) for n, c in corners.items()}

        gn = green_ness(rgb)
        bg = gn > 0.55
        stats.append(dict(
            corners={n: [round(float(v), 1) for v in m] for n, m in cmeans.items()},
            corner_spread=round(float(np.std(np.stack(list(cmeans.values())), axis=0).max()), 1),
            keyness_pct=round(float(bg.mean()) * 100, 1),
            bg_std=round(float(np.std(gn[bg])) if bg.any() else 0.0, 3),
            dist_pure=round(float(np.linalg.norm(np.mean(list(cmeans.values()), axis=0) - PURE)), 1),
            min_green_in_bg=round(float(np.mean(gn[bg])) if bg.any() else 0.0, 3),
        ))
    return stats


def report(path, verbose=True):
    frames = decode(path)
    stats = analyze(frames)
    worst = max(stats, key=lambda s: s['corner_spread'])
    avg = {k: float(np.mean([s[k] for s in stats]))
           for k in ('keyness_pct', 'bg_std', 'dist_pure')}

    if verbose:
        name = os.path.basename(path)
        print('\n=== %s ===' % name)
        c = worst['corners']
        print('  四角 RGB  左上%s 右上%s' % (tuple(c['tl']), tuple(c['tr'])))
        print('            左下%s 右下%s' % (tuple(c['bl']), tuple(c['br'])))
        print('  四角漂移 %.1f   背景占比 %.1f%%   背景内标准差 %.3f'
              % (worst['corner_spread'], avg['keyness_pct'], avg['bg_std']))
        print('  背景均值离纯绿 %.1f' % avg['dist_pure'])

        flags = []
        if avg['keyness_pct'] < 25:
            flags.append('绿底面积过小，可能没守住')
        if avg['keyness_pct'] > 85:
            flags.append('绿色过多，角色可能被绿吃')
        if worst['corner_spread'] > 12:
            flags.append('四角颜色漂移 %.0f（底不纯）' % worst['corner_spread'])
        if avg['bg_std'] > 0.10:
            flags.append('背景不均匀（有渐变/暗角）')
        if avg['dist_pure'] > 40:
            flags.append('离纯绿 %.0f，下游需要归一' % avg['dist_pure'])
        print('  判定 %s %s' % ('OK' if not flags else 'CHECK',
                               ('← ' + '；'.join(flags)) if flags else ''))
    return avg, worst


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('names', nargs='*')
    ap.add_argument('--all', action='store_true')
    args = ap.parse_args()

    names = args.names
    if args.all or not names:
        names = sorted(os.path.basename(p)[:-4] for p in glob.glob(os.path.join(ANIM, '*.mp4')))
    rows = []
    for n in names:
        p = n if os.path.exists(n) else os.path.join(ANIM, n + '.mp4')
        if not os.path.exists(p):
            print('缺: %s' % n)
            continue
        avg, worst = report(p)
        rows.append((os.path.basename(p)[:-4], avg, worst))

    if len(rows) > 1:
        print('\n%-18s %8s %8s %10s' % ('动作', '绿色%', '漂移', '离纯绿'))
        print('-' * 48)
        for n, avg, w in rows:
            print('%-18s %7.1f%% %8.1f %10.1f'
                  % (n, avg['keyness_pct'], w['corner_spread'], avg['dist_pure']))


if __name__ == '__main__':
    main()
