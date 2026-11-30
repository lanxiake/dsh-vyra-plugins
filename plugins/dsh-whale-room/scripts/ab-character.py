"""
A/B 人物一致性对比（独立实现，不导入其它脚本）。

## 为什么单独写一份

`profile-silhouette.py` 和 `compare-to-reference.py` 在**模块级**执行
`sys.stdout = io.TextIOWrapper(...)`。把它们当库导入时，每个模块都会重新
包装一次 stdout，旧的那层被关闭，于是主脚本再 print 就报
`I/O operation on closed file`。这个坑连踩两次，改引用也没用
（第二次包装把第一次的包掉了）。

所以这里把需要的那点逻辑直接写一遍——只用到「绿幕掩码 → 轮廓/色相/锐度」，
不过几十行，比在三个文件之间绕 stdout 干净得多。

## 这个实验回答什么

"人物变化大不大"有两种可能：
  · **模型抖动** —— 只换 seed 角色就明显不同 → 调提示词没用
  · **参考/提示不足** —— 换 seed 变化小，但整体偏离参考 → 该加参考或改提示

固定其他一切、只动 seed，是唯一能分开这两种情况的实验。

用法：
    python scripts/ab-character.py a.mp4 b.mp4 [--ref C04]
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


# ───────────────────────────────────────── 基础测量

def frames_of(path, from_video=True, n=5):
    """取若干帧的 RGB 数组。"""
    if not from_video:
        return [np.asarray(Image.open(path).convert('RGB')).astype(np.float32)]

    r = subprocess.run(
        ['ffmpeg', '-v', 'error', '-i', path,
         '-vf', 'select=not(mod(n\\,16))', '-vsync', '0',
         '-f', 'image2pipe', '-vcodec', 'png', '-'],
        capture_output=True)
    data, i, imgs = r.stdout, 0, []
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


def char_mask(rgb):
    """绿幕之外 = 角色。"""
    d = rgb[:, :, 1] - np.maximum(rgb[:, :, 0], rgb[:, :, 2])
    return d < GREEN_MIN


def silhouette(mask):
    """分段轮廓（宽度按内容框宽度归一）。"""
    ys, xs = np.where(mask)
    if len(ys) < 100:
        return None
    y0, y1 = ys.min(), ys.max()
    x0, x1 = xs.min(), xs.max()
    bh, bw = y1 - y0 + 1, x1 - x0 + 1
    if bh < 10 or bw < 10:
        return None

    widths = []
    for i in range(SEGMENTS):
        ya = y0 + int(round(bh * i / SEGMENTS))
        yb = max(ya + 1, y0 + int(round(bh * (i + 1) / SEGMENTS)))
        band = mask[ya:yb, :]
        cols = np.where(band.any(axis=0))[0]
        widths.append((cols.max() - cols.min() + 1) / bw if len(cols) else 0.0)

    # 头身比：从顶部往下，逐行宽度首次跌到峰值 55% 以下的位置
    row_w = mask[y0:y1 + 1, :].sum(axis=1).astype(np.float32)
    peak = row_w.max() or 1
    head_end = 0
    for i in range(len(row_w)):
        if row_w[i] < peak * 0.55 and i > len(row_w) * 0.1:
            head_end = i
            break
    if head_end == 0:
        head_end = int(len(row_w) * 0.35)

    return dict(widths=np.array(widths), ratio=bw / bh,
                head=head_end / len(row_w), h=bh, w=bw)


def color_stats(px):
    """饱和度 / 明度中位。"""
    a = px / 255.0
    mx = a.max(axis=1)
    mn = a.min(axis=1)
    sat = np.where(mx > 1e-6, (mx - mn) / np.maximum(mx, 1e-6), 0)
    return dict(sat=float(np.median(sat)), val=float(np.median(mx)))


def sharpness(path, from_video=True):
    if from_video:
        r = subprocess.run(
            ['ffmpeg', '-v', 'error', '-i', path, '-frames:v', '1',
             '-vf', 'scale=512:512', '-pix_fmt', 'gray', '-f', 'rawvideo', '-'],
            capture_output=True)
        if len(r.stdout) < 512 * 512:
            return 0.0
        g = np.frombuffer(r.stdout[:512 * 512], dtype=np.uint8).reshape(512, 512).astype(np.float32)
    else:
        g = np.asarray(Image.open(path).convert('L').resize((512, 512), Image.LANCZOS)).astype(np.float32)
    lap = np.abs(4 * g[1:-1, 1:-1] - g[:-2, 1:-1] - g[2:, 1:-1]
                 - g[1:-1, :-2] - g[1:-1, 2:])
    return float(lap.mean())


def analyze(path, from_video=True):
    fr = frames_of(path, from_video=from_video)
    sil, cols = [], []
    for rgb in fr:
        mask = char_mask(rgb)
        s = silhouette(mask)
        if s:
            sil.append(s)
        if mask.sum() > 100:
            cols.append(rgb[mask])
    if not sil:
        return None
    px = np.concatenate(cols, axis=0)
    if len(px) > 60000:
        idx = np.random.default_rng(0).choice(len(px), 60000, replace=False)
        px = px[idx]
    cs = color_stats(px)
    return dict(
        widths=np.mean([s['widths'] for s in sil], axis=0),
        ratio=float(np.mean([s['ratio'] for s in sil])),
        head=float(np.mean([s['head'] for s in sil])),
        sat=cs['sat'], val=cs['val'],
        sharp=sharpness(path, from_video=from_video),
    )


# ───────────────────────────────────────── 主流程

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('files', nargs='+')
    ap.add_argument('--ref', default='C04')
    args = ap.parse_args()

    ref_path = os.path.join(REFS, args.ref + '.jpg')
    ref = analyze(ref_path, from_video=False)
    if ref is None:
        raise SystemExit('参考图取不到角色: ' + ref_path)
    base_sharp = ref['sharp'] or 1.0

    print('参考 %s   宽高比%.3f 头身比%.3f 饱和%.2f 明度%.2f 锐度%.2f'
          % (args.ref, ref['ratio'], ref['head'], ref['sat'], ref['val'], ref['sharp']))
    print('参考轮廓   ' + ' '.join('%5.2f' % w for w in ref['widths']))

    rows = []
    for p in args.files:
        path = p if os.path.exists(p) else os.path.join(ANIM, p + '.mp4')
        name = os.path.basename(path)[:-4]
        st = analyze(path, from_video=True)
        if st is None:
            print('%-16s 取不到角色' % name)
            continue
        d = st['widths'] - ref['widths']
        rows.append((name, st, d))
        print('\n%-16s 宽高比%.3f 头身比%.3f 饱和%.2f 明度%.2f 锐度%.2f'
              % (name, st['ratio'], st['head'], st['sat'], st['val'],
                 st['sharp'] / base_sharp))
        print('  轮廓     ' + ' '.join('%5.2f' % w for w in st['widths']))
        print('  与参考差  ' + ' '.join('%+5.2f' % v for v in d)
              + '    总差%.2f' % float(np.abs(d).sum()))

    if len(rows) >= 2:
        print('\n' + '=' * 70)
        print('两两对比（差值 = 模型抖动；与"各自和参考的差"比较才有意义）')
        for i in range(len(rows)):
            for j in range(i + 1, len(rows)):
                between = float(np.abs(rows[i][1]['widths'] - rows[j][1]['widths']).sum())
                to_ref = (float(np.abs(rows[i][2]).sum()) + float(np.abs(rows[j][2]).sum())) / 2
                print('\n  %s  vs  %s' % (rows[i][0], rows[j][0]))
                print('    两者轮廓差 %.2f' % between)
                print('    各自与参考平均差 %.2f' % to_ref)
                if between > to_ref * 0.8:
                    print('    → 抖动 ≈ 偏差：**换 seed 角色就明显变样**')
                    print('      这个量级下，调提示词的收益很小；要动就得动方案')
                elif between > to_ref * 0.4:
                    print('    → 抖动中等，偏差更主要')
                else:
                    print('    → 角色稳定，偏差来自参考图/提示词')

        print('\n关键指标波动:')
        for key, label, scale in [('ratio', '宽高比', 1.0), ('head', '头身比', 1.0),
                                  ('sat', '饱和度', 1.0), ('val', '明度', 1.0)]:
            vals = [r[1][key] * scale for r in rows]
            print('  %-6s %s    极差 %.3f'
                  % (label, ' / '.join('%.3f' % v for v in vals), max(vals) - min(vals)))


if __name__ == '__main__':
    main()
