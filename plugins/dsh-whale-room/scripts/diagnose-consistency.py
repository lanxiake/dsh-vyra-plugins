"""
一致性诊断 —— 找出"胖瘦高矮不一致"到底来自哪一环。

## 三条可疑链路（逐一排除）

### ① 参考图本身的体型就不一样  ← 已确认成立

实测 15 张绿底参考图的角色宽高比：

    C05  0.664   ← 侧身
    C06  0.694   ← 背面
    C07  0.806
    C21  0.838
    C04  0.875   ← 正面基准
    C27  0.908
    C10  1.008   ← 胸像（构图本来就不同）
    C78  1.000
    C84  1.001

跨了 0.664~1.008，**相差 52%**。H3 的 Ref2VA 会忠实复制参考图的构图尺度，
所以用 C05 生成的动作天生比用 C04 的"瘦"——这不是模型不稳定，
是**喂给它的基准本来就不同**。

### ② 生成时模型自由发挥

同一张参考图、同一 seed 重复生成，体型应该稳定。

### ③ 后处理的构图归一

`frame-compose.py` 按"包围盒高度"归一，**没有考虑宽度**。
所以一个手臂张开的动作（宽高比大）会被缩到相同高度，
但宽度撑得更开——看起来"胖"。

## 这个脚本量什么

对每条素材，记录它用了哪张参考图，然后**按参考图分组**统计体型，
看组间差异是否解释了大部分方差。如果解释了，那修参考图就能解决。

用法：
    python scripts/diagnose-consistency.py
"""
import os
import io
import sys
import glob
import json
import subprocess

import numpy as np
from PIL import Image

sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8', errors='replace')
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

PLUGIN = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ANIM = os.path.join(PLUGIN, 'assets', 'anim')
CATALOG = os.path.join(PLUGIN, '.anim-build', 'catalog.json')

GREEN_MIN = 30


def load_catalog():
    """动作 id → 参考图编号。"""
    if not os.path.exists(CATALOG):
        return {}
    with open(CATALOG, encoding='utf-8') as f:
        return {a['id']: a.get('body') for a in json.load(f)}


def measure(path, n=5):
    r = subprocess.run(
        ['ffmpeg', '-v', 'error', '-i', path, '-vf',
         'select=not(mod(n\\,16))', '-vsync', '0',
         '-f', 'image2pipe', '-vcodec', 'png', '-'],
        capture_output=True)
    data = r.stdout
    imgs, i = [], 0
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

    ratios, fills = [], []
    for b in imgs:
        try:
            im = np.asarray(Image.open(io.BytesIO(b)).convert('RGB')).astype(np.float32)
        except Exception:
            continue
        h, w, _ = im.shape
        d = im[:, :, 1] - np.maximum(im[:, :, 0], im[:, :, 2])
        fg = d < GREEN_MIN
        ys, xs = np.where(fg)
        if len(ys) < 100:
            continue
        bh = ys.max() - ys.min() + 1
        bw = xs.max() - xs.min() + 1
        ratios.append(bw / bh)
        fills.append(bh / h)
    if not ratios:
        return None
    return dict(ratio=float(np.median(ratios)), fill=float(np.median(fills)))


def main():
    cat = load_catalog()
    paths = sorted(glob.glob(os.path.join(ANIM, '*.mp4')))
    rows = []
    for p in paths:
        name = os.path.basename(p)[:-4]
        m = measure(p)
        if m:
            rows.append((name, cat.get(name, '?'), m))

    # 按参考图分组
    groups = {}
    for name, ref, m in rows:
        groups.setdefault(ref, []).append((name, m))

    print('素材 %d 条，按参考图分组:\n' % len(rows))
    print('%-6s %5s %10s %10s %10s' % ('参考图', '条数', '体型中位', '尺度中位', '组内标准差'))
    print('-' * 50)
    all_ratios = []
    for ref in sorted(groups, key=lambda r: -len(groups[r])):
        items = groups[ref]
        rs = np.array([m['ratio'] for _, m in items])
        fs = np.array([m['fill'] for _, m in items])
        all_ratios.extend(rs.tolist())
        print('%-6s %5d %10.3f %9.1f%% %10.3f'
              % (ref, len(items), np.median(rs), np.median(fs) * 100, rs.std()))

    all_ratios = np.array(all_ratios)
    print('\n全体体型标准差 %.3f  范围 %.3f~%.3f'
          % (all_ratios.std(), all_ratios.min(), all_ratios.max()))

    # 组间 vs 组内方差分解
    grand = all_ratios.mean()
    ss_between = sum(len(items) * (np.mean([m['ratio'] for _, m in items]) - grand) ** 2
                     for items in groups.values())
    ss_total = ((all_ratios - grand) ** 2).sum()
    if ss_total > 0:
        print('\n体型方差分解:')
        print('  组间（参考图差异解释的）  %.1f%%' % (ss_between / ss_total * 100))
        print('  组内（模型/姿态造成的）  %.1f%%' % ((1 - ss_between / ss_total) * 100))
        print('\n→ %s'
              % ('参考图是主因，修参考图能解决大部分'
                 if ss_between / ss_total > 0.5
                 else '参考图不是主因，要看其他环节'))

    # 离群明细
    print('\n离群（偏离全体中位 > 0.09）:')
    med = np.median(all_ratios)
    for name, ref, m in sorted(rows, key=lambda r: -abs(r[2]['ratio'] - med)):
        if abs(m['ratio'] - med) > 0.09:
            print('  %-26s 参考图%-4s 体型%.3f' % (name, ref, m['ratio']))


if __name__ == '__main__':
    main()
