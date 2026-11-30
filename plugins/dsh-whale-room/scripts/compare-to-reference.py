"""
"和原参考图有差距" —— 具体差在哪，量化出来。

## 为什么要和参考图比，而不是只看素材之间的一致

前面一直在量"素材彼此之间像不像"。但你的说法更准确：
**每一帧都和原立绘有差距**。这可能是两件不同的事：

  · 素材之间一致、但集体偏离原图  → 参考图没被忠实执行
  · 素材之间不一致               → 生成抖动

所以必须拿**参考图的角色区域**当靶子，逐项比。

## 比什么（选能反映"看起来像不像"的）

### ① 体型比例
    宽高比、头身比、肩宽比。这些是"是不是同一个人"的硬特征。

### ② 配色分布
    角色区域的主色。参考图是深蓝+白+金，如果生成偏了，
    绿色/红色分量会渗进来。用**色相直方图**比，比逐像素 RGB 距离稳定
    （姿态不同，逐像素比没有意义）。

### ③ 明度分布
    整体明暗。生成偏亮/偏暗说明渲染风格漂了。

### ④ 边缘锐度
    线稿清晰度。H3 视频常比原画软，这是"看起来差一档"的常见原因。

## 做法

参考图取角色区域（去绿幕），素材取角色区域（逐帧去绿幕），
然后比上面四项的**分布**（直方图 + 分位数），不逐像素对齐。

用法：
    python scripts/compare-to-reference.py --ref C04 idle nod
    python scripts/compare-to-reference.py --ref C04 --group ""
"""
import os
import io
import sys
import glob
import argparse
import subprocess

import numpy as np
from PIL import Image

sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8', errors='replace')

PLUGIN = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ANIM = os.path.join(PLUGIN, 'assets', 'anim')
REFS = os.path.join(PLUGIN, '.refs', 'green')

GREEN_MIN = 30


def char_pixels(path, from_video=False, n=4):
    """取出角色区域的像素（RGB）与包围盒信息。"""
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

    allpx, boxes = [], []
    for im in imgs:
        h, w, _ = im.shape
        d = im[:, :, 1] - np.maximum(im[:, :, 0], im[:, :, 2])
        fg = d < GREEN_MIN
        ys, xs = np.where(fg)
        if len(ys) < 100:
            continue
        boxes.append((int(xs.min()), int(ys.min()), int(xs.max()), int(ys.max())))
        allpx.append(im[fg])
    if not allpx:
        return None, None, None
    px = np.concatenate(allpx, axis=0)
    # 采样，避免几百万像素拖慢
    if len(px) > 60000:
        idx = np.random.default_rng(0).choice(len(px), 60000, replace=False)
        px = px[idx]
    return px, boxes, imgs


def hsv_of(px):
    """RGB(0-255) → H(0-360) S(0-1) V(0-1)"""
    a = px / 255.0
    mx = a.max(axis=1)
    mn = a.min(axis=1)
    df = mx - mn
    h = np.zeros_like(mx)
    m = df > 1e-6
    ri = m & (mx == a[:, 0])
    gi = m & (mx == a[:, 1])
    bi = m & (mx == a[:, 2])
    h[ri] = (60 * ((a[ri, 1] - a[ri, 2]) / df[ri]) + 360) % 360
    h[gi] = 60 * ((a[gi, 2] - a[gi, 0]) / df[gi]) + 120
    h[bi] = 60 * ((a[bi, 0] - a[bi, 1]) / df[bi]) + 240
    s = np.where(mx > 1e-6, df / np.maximum(mx, 1e-6), 0)
    return h, s, mx


def profile(px):
    """一条素材/参考图的"长相档案"。"""
    h, s, v = hsv_of(px)
    sat = s > 0.25
    # 色相直方图（18 个 20° 桶），只统计饱和像素
    if sat.sum() > 50:
        hist, _ = np.histogram(h[sat], bins=18, range=(0, 360))
        hist = hist / hist.sum()
    else:
        hist = np.zeros(18)
    return dict(
        hue_hist=hist,
        sat_median=float(np.median(s)),
        val_p10=float(np.percentile(v, 10)),
        val_median=float(np.median(v)),
        val_p90=float(np.percentile(v, 90)),
        # 深/中/浅三档占比
        dark=float((v < 0.35).mean()),
        mid=float(((v >= 0.35) & (v < 0.75)).mean()),
        light=float((v >= 0.75).mean()),
    )


def sharpness_of(path, from_video=True):
    """拉普拉斯响应均值，反映线稿锐度。"""
    if from_video:
        r = subprocess.run(
            ['ffmpeg', '-v', 'error', '-i', path, '-frames:v', '1',
             '-vf', 'scale=512:512', '-pix_fmt', 'gray', '-f', 'rawvideo', '-'],
            capture_output=True)
        if len(r.stdout) < 512 * 512:
            return None
        g = np.frombuffer(r.stdout[:512 * 512], dtype=np.uint8).reshape(512, 512).astype(np.float32)
    else:
        im = Image.open(path).convert('L').resize((512, 512), Image.LANCZOS)
        g = np.asarray(im).astype(np.float32)
    lap = np.abs(4 * g[1:-1, 1:-1] - g[:-2, 1:-1] - g[2:, 1:-1]
                 - g[1:-1, :-2] - g[1:-1, 2:])
    return float(lap.mean())


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--ref', default='C04')
    ap.add_argument('names', nargs='*')
    args = ap.parse_args()

    ref_path = os.path.join(REFS, args.ref + '.jpg')
    if not os.path.exists(ref_path):
        raise SystemExit('缺参考图: ' + ref_path)

    rpx, rboxes, _ = char_pixels(ref_path)
    if rpx is None:
        raise SystemExit('参考图取不到角色像素')
    rb = rboxes[0]
    r_ratio = (rb[2] - rb[0] + 1) / (rb[3] - rb[1] + 1)
    r_prof = profile(rpx)
    r_sharp = sharpness_of(ref_path, from_video=False)

    print('参考图 %s: 体型 %.3f  饱和度中位 %.2f  明度中位 %.2f  锐度 %.2f'
          % (args.ref, r_ratio, r_prof['sat_median'], r_prof['val_median'], r_sharp))
    print('  明度分布: 深 %.0f%% / 中 %.0f%% / 浅 %.0f%%'
          % (r_prof['dark'] * 100, r_prof['mid'] * 100, r_prof['light'] * 100))

    names = args.names
    if not names:
        names = sorted(os.path.basename(p)[:-4] for p in glob.glob(os.path.join(ANIM, '*.mp4')))
    names = [n for n in names if not n.startswith('_')]

    print('\n%-24s %7s %7s %7s %7s %7s %7s'
          % ('动作', '体型', 'Δ色相', '饱和度', '明度', 'Δ明度', '锐度比'))
    print('-' * 76)
    rows = []
    for n in names[:40]:
        p = os.path.join(ANIM, n + '.mp4')
        if not os.path.exists(p):
            continue
        px, boxes, _ = char_pixels(p, from_video=True)
        if px is None:
            continue
        b = boxes[0]
        ratio = (b[2] - b[0] + 1) / (b[3] - b[1] + 1)
        prof = profile(px)
        sh = sharpness_of(p, from_video=True)

        # 色相分布差异：直方图 L1 距离的一半（0=完全一样，1=完全不重叠）
        dh = float(np.abs(prof['hue_hist'] - r_prof['hue_hist']).sum() / 2)
        dv = abs(prof['val_median'] - r_prof['val_median'])
        sratio = (sh / r_sharp) if r_sharp else 0
        rows.append((n, ratio, dh, prof, dv, sratio))

        print('%-24s %7.3f %7.3f %7.2f %7.2f %7.3f %7.2f'
              % (n, ratio, dh, prof['sat_median'], prof['val_median'], dv, sratio))

    if rows:
        ratios = np.array([r[1] for r in rows])
        dhs = np.array([r[2] for r in rows])
        sr = np.array([r[5] for r in rows])
        print('\n汇总（%d 条）:' % len(rows))
        print('  体型 %.3f~%.3f (参考 %.3f)' % (ratios.min(), ratios.max(), r_ratio))
        print('  色相分布距离 中位 %.3f  最大 %.3f  （0=完全一致，>0.35 说明配色明显偏了）'
              % (np.median(dhs), dhs.max()))
        print('  锐度比 中位 %.2f  （1.0=和原画一样锐，<0.8 说明偏软）'
              % np.median(sr))


if __name__ == '__main__':
    main()
