"""
抠像质量验收 —— 一次跑完所有资产，输出可对比的基线。

设计目标：**给后续 92 个动作当锚点**。
已有的 8 个动作先测出基线，新产出的动作拿来一比就知道好坏。

四个指标（都在合成后的画面上测，不是猜）：

  halo     轮廓外 2px 环带里「非背景色」占比 —— 白边/灰雾，越低越好
  holes    角色内部「本该不透明却透明」的占比 —— 挖洞，越低越好
  semi     半透明过渡带占比 —— 太高说明边缘糊，太低说明硬切
  spill    边缘带里背景色的污染强度 —— 色键溢色

用法：
    python scripts/accept-matte.py              # 全部
    python scripts/accept-matte.py idle shy     # 指定
    python scripts/accept-matte.py --json out.json
"""
import os
import sys
import io
import json
import glob
import shutil
import subprocess
import argparse

import numpy as np
from PIL import Image

sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8', errors='replace')

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ANIM = os.path.join(ROOT, 'assets', 'anim')
PROBE = os.path.join(ROOT, '.tmp-accept')

MAGENTA = np.array([255, 0, 255], dtype=np.float64)
GREEN = np.array([0, 200, 83], dtype=np.float64)


def erode(m, r=1):
    o = m.copy()
    for _ in range(r):
        c = o.copy()
        c[1:, :] &= o[:-1, :]; c[:-1, :] &= o[1:, :]
        c[:, 1:] &= o[:, :-1]; c[:, :-1] &= o[:, 1:]
        c[0, :] = c[-1, :] = False; c[:, 0] = c[:, -1] = False
        o = c
    return o


def dilate(m, r=1):
    o = m.copy()
    for _ in range(r):
        c = o.copy()
        c[1:, :] |= o[:-1, :]; c[:-1, :] |= o[1:, :]
        c[:, 1:] |= o[:, :-1]; c[:, :-1] |= o[:, 1:]
        o = c
    return o


def decode(webm, outdir, fmt='rgba'):
    os.makedirs(outdir, exist_ok=True)
    for f in glob.glob(os.path.join(outdir, '*.png')):
        os.remove(f)
    r = subprocess.run(
        ['ffmpeg', '-y', '-v', 'error', '-c:v', 'libvpx-vp9', '-i', webm,
         '-pix_fmt', fmt, os.path.join(outdir, 'f%04d.png')],
        capture_output=True, text=True)
    if r.returncode != 0:
        return [], r.stderr[:200]
    return sorted(glob.glob(os.path.join(outdir, '*.png'))), None


def analyze(name, sample=12):
    webm = os.path.join(ANIM, name + '.webm')
    if not os.path.exists(webm):
        return {'name': name, 'error': 'missing'}

    d = os.path.join(PROBE, name)
    fs, err = decode(webm, d)
    if not fs:
        return {'name': name, 'error': err or 'decode failed'}

    # 均匀采样
    if len(fs) > sample:
        step = len(fs) / sample
        fs = [fs[int(i * step)] for i in range(sample)]

    halo, holes, semi, spill = [], [], [], []
    has_alpha = True

    for f in fs:
        arr = np.asarray(Image.open(f).convert('RGBA')).astype(np.float64)
        rgb = arr[:, :, :3]
        al = arr[:, :, 3] / 255.0

        if al.max() < 0.02:
            has_alpha = False
            continue

        op = al > 0.5
        if not op.any():
            continue

        # ① halo：轮廓外 2px 环带，alpha 本该接近 0
        ring = dilate(op, 2) & ~op
        if ring.any():
            halo.append(al[ring].mean() * 100)

        # ② holes：内部被挖空（alpha 低）
        inner = erode(op, 3)
        if inner.any():
            holes.append((al[inner] < 0.5).mean() * 100)

        # ③ semi：过渡带
        semi.append(((al > 0.05) & (al < 0.95)).mean() * 100)

        # ④ spill：部分透明像素的颜色偏离前景色程度
        edge = (al > 0.1) & (al < 0.9)
        if edge.any():
            px = rgb[edge]
            # 洋红溢出：R、B 高而 G 低
            m = ((px[:, 0] > 150) & (px[:, 2] > 150) & (px[:, 1] < 110)).mean() * 100
            # 绿溢出：G 明显高于 R、B
            g = ((px[:, 1] - np.maximum(px[:, 0], px[:, 2])) > 60).mean() * 100
            spill.append(max(m, g))

    if not has_alpha:
        return {'name': name, 'error': 'alpha 全不透明（VP9 alpha 未生效）',
                'frames': len(fs)}

    return {
        'name': name,
        'frames': len(fs),
        'halo': round(float(np.mean(halo)), 2) if halo else None,
        'holes': round(float(np.mean(holes)), 2) if holes else None,
        'semi': round(float(np.mean(semi)), 2) if semi else None,
        'spill': round(float(np.mean(spill)), 2) if spill else None,
        'bytes': os.path.getsize(webm),
    }


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('names', nargs='*')
    ap.add_argument('--json')
    ap.add_argument('--sample', type=int, default=12)
    a = ap.parse_args()

    names = a.names or sorted(
        os.path.splitext(os.path.basename(p))[0]
        for p in glob.glob(os.path.join(ANIM, '*.webm')))

    rows = []
    print('%-18s %6s %7s %7s %7s %7s %8s' % (
        '动作', '帧', 'halo', 'holes', 'semi', 'spill', '大小'))
    print('-' * 70)
    for n in names:
        r = analyze(n, a.sample)
        rows.append(r)
        if 'error' in r:
            print('%-18s  ✗ %s' % (n, r['error']))
        else:
            print('%-18s %6d %6.2f%% %6.2f%% %6.2f%% %6.2f%% %7.0fKB' % (
                n, r['frames'], r['halo'], r['holes'], r['semi'], r['spill'],
                r['bytes'] / 1024))

    ok = [r for r in rows if 'error' not in r]
    if ok:
        print('-' * 70)
        print('%-18s %6s %6.2f%% %6.2f%% %6.2f%% %6.2f%%' % (
            '平均', '',
            np.mean([r['halo'] for r in ok]),
            np.mean([r['holes'] for r in ok]),
            np.mean([r['semi'] for r in ok]),
            np.mean([r['spill'] for r in ok])))

        # 离群检测：halo 超过均值 1.6 倍的动作单独点名
        # （不是所有偏高都是缺陷 —— 手部动作本来就多边缘，需要人看确认）
        mean_halo = np.mean([r['halo'] for r in ok])
        outliers = [r for r in ok if r['halo'] > mean_halo * 1.6]
        if outliers:
            print()
            print('⚠ halo 离群（%d 个，值 > 均值×1.6）：' % len(outliers))
            for r in outliers:
                print('    %-18s halo %.2f%%  semi %.2f%%  ← 可能边缘偏糊，建议肉眼确认'
                      % (r['name'], r['halo'], r['semi']))

        print()
        print('判据：halo < 8%   holes < 3%   semi 0.5~4%   spill < 2%')
        print('注：halo 偏高不一定是缺陷。手部/尾鳍动作本身边缘多，')
        print('    semi 也同步偏高属正常；若 semi 正常而 halo 高，才是白边。')

    if a.json:
        with open(a.json, 'w', encoding='utf-8') as fh:
            json.dump(rows, fh, ensure_ascii=False, indent=2)
        print('\n-> ' + a.json)


if __name__ == '__main__':
    main()
