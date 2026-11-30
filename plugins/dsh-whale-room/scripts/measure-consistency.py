"""
一致性量化 —— 把"胖瘦高矮不一样"变成能对比的数字。

## 为什么要先量化

"角色胖瘦高矮有区别"是个**印象**。印象的问题是无法判断改进有没有用：
我换一个方案，看新素材还是觉得"好像有点不一样"，然后就不知道该进还是该退。

所以先定义三组可量指标，作为**基线**。任何改进都用同一把尺子量。

## 三组指标

### ① 体型（对应"胖瘦高矮"）

    body_ratio = 包围盒宽 / 包围盒高

    胖瘦就是宽高比。同一个人物，这个数在不同动作间应该稳定。
    ⚠ 但要注意：手臂张开、侧身、蹲下会**合法地**改变宽高比。
    所以真正该看的是下面这个。

    head_h  = 头部（上 1/3）的高度
    head_ratio = head_h / 包围盒高

    Q 版角色的"三头身"比例是身份的硬特征。
    高矮变化会直接体现为这个比例漂移——**比宽高比更能反映"是不是同一个人"**。

### ② 尺度（对应"高矮"）

    fill = 包围盒高 / 画框高

    这是角色在画面里占多满。同一个角色、同一个机位，这个数应该一致。

### ③ 绿幕（对应"颜色都不一样"）

    key_rgb      四角实测色
    key_dist     各条之间绿幕色的两两距离

    色值本身漂移不算问题（后处理会归一成纯绿），
    但如果漂移大到"有些片子已经不是绿了"，那才是问题。

用法：
    python scripts/measure-consistency.py              # 全部
    python scripts/measure-consistency.py --group int  # 只看某一组
    python scripts/measure-consistency.py --json       # 存基线
"""
import os
import io
import sys
import glob
import json
import argparse
import subprocess

import numpy as np
from PIL import Image

sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8', errors='replace')

PLUGIN = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ANIM = os.path.join(PLUGIN, 'assets', 'anim')
BASE = os.path.join(PLUGIN, '.bench', 'consistency-baseline.json')

GREEN_MIN = 30


def decode(path, n=6):
    r = subprocess.run(
        ['ffmpeg', '-v', 'error', '-i', path, '-vf',
         'select=not(mod(n\\,14))', '-vsync', '0',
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
    out = []
    for b in imgs:
        try:
            out.append(np.asarray(Image.open(io.BytesIO(b)).convert('RGB')).astype(np.float32))
        except Exception:
            pass
    return out


def measure(path):
    frames = decode(path)
    if not frames:
        return None

    ratios, fills, head_ratios, keys = [], [], [], []
    for im in frames:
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
        # 头部：包围盒上 1/3 的宽度（Q 版头部最宽处在那一带）
        y0 = ys.min()
        band = fg[y0:y0 + max(1, bh // 3), :]
        bys, bxs = np.where(band)
        head_h = (bys.max() - bys.min() + 1) if len(bys) else 0
        head_ratios.append(head_h / bh if bh else 0)
        # 四角绿幕色
        corners = np.concatenate([
            im[:8, :8].reshape(-1, 3), im[:8, -8:].reshape(-1, 3),
            im[-8:, :8].reshape(-1, 3), im[-8:, -8:].reshape(-1, 3)])
        keys.append(np.median(corners, axis=0))

    if not ratios:
        return None
    return dict(
        body_ratio=float(np.median(ratios)),
        body_ratio_sd=float(np.std(ratios)),
        fill=float(np.median(fills)),
        fill_sd=float(np.std(fills)),
        head_ratio=float(np.median(head_ratios)),
        key=[float(v) for v in np.median(np.stack(keys), axis=0)],
    )


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--group', default=None)
    ap.add_argument('--json', action='store_true')
    args = ap.parse_args()

    paths = sorted(glob.glob(os.path.join(ANIM, '*.mp4')))
    if args.group:
        paths = [p for p in paths if os.path.basename(p).startswith(args.group)]

    rows = []
    for p in paths:
        m = measure(p)
        if m:
            rows.append((os.path.basename(p)[:-4], m))
    if not rows:
        raise SystemExit('没有可测的素材')

    fills = np.array([m['fill'] for _, m in rows])
    ratios = np.array([m['body_ratio'] for _, m in rows])
    heads = np.array([m['head_ratio'] for _, m in rows])
    keys = np.stack([m['key'] for _, m in rows])

    # 各条之间绿幕色的两两距离
    kd = []
    for i in range(len(keys)):
        for j in range(i + 1, len(keys)):
            kd.append(float(np.linalg.norm(keys[i] - keys[j])))
    kd = np.array(kd) if kd else np.zeros(1)

    print('素材 %d 条' % len(rows))
    print('\n【尺度】角色占画面高度')
    print('  中位 %.1f%%  标准差 %.1f%%  范围 %.1f%%~%.1f%%'
          % (np.median(fills) * 100, fills.std() * 100,
             fills.min() * 100, fills.max() * 100))
    print('\n【体型】宽高比（胖瘦）')
    print('  中位 %.3f  标准差 %.3f  范围 %.3f~%.3f'
          % (np.median(ratios), ratios.std(), ratios.min(), ratios.max()))
    print('\n【头身比】头部高度 / 全身高度（三头身比例是否稳定）')
    print('  中位 %.3f  标准差 %.3f  范围 %.3f~%.3f'
          % (np.median(heads), heads.std(), heads.min(), heads.max()))
    print('\n【绿幕】四角实测色')
    print('  中位 rgb%s' % (tuple(int(v) for v in np.median(keys, axis=0)),))
    print('  各条两两距离: 中位 %.1f  最大 %.1f  %s'
          % (np.median(kd), kd.max(),
             '（色值漂移大）' if np.median(kd) > 40 else '（较一致）'))

    # 离群项
    print('\n【离群】')
    for name, m in rows:
        flags = []
        if abs(m['fill'] - np.median(fills)) > 0.04:
            flags.append('尺度%.0f%%' % (m['fill'] * 100))
        if abs(m['body_ratio'] - np.median(ratios)) > 0.08:
            flags.append('体型%.2f' % m['body_ratio'])
        if abs(m['head_ratio'] - np.median(heads)) > 0.04:
            flags.append('头身比%.2f' % m['head_ratio'])
        if flags:
            print('  %-26s %s' % (name, ' '.join(flags)))

    out = dict(
        count=len(rows),
        fill=dict(median=float(np.median(fills)), sd=float(fills.std()),
                  lo=float(fills.min()), hi=float(fills.max())),
        body_ratio=dict(median=float(np.median(ratios)), sd=float(ratios.std())),
        head_ratio=dict(median=float(np.median(heads)), sd=float(heads.std())),
        key_dist_median=float(np.median(kd)),
        per_clip={n: m for n, m in rows},
    )
    if args.json:
        os.makedirs(os.path.dirname(BASE), exist_ok=True)
        with open(BASE, 'w', encoding='utf-8') as f:
            json.dump(out, f, ensure_ascii=False, indent=2)
        print('\n基线已存 → %s' % BASE)


if __name__ == '__main__':
    main()
