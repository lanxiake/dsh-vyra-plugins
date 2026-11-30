"""
缝隙洞挖掘 v5 — 白布保护（最终版）。

失败的三个版本，根因都是同一个：**想靠几何/位置推断「这是不是布料」**。

  v3 深度保护   → 裙摆本身贴轮廓、深度小，保护不住
  v4 外部可达性 → 候选块都在前景内部，永远碰不到外部，判据失效

真正稳的判据是**颜色**，但要用对方向：

  背景白    RGB(250,250,250)  亮 250，几乎无彩度
  白裙布    RGB(239,235,237)  亮 238，**有轻微暖/冷偏移**
  缝隙白    同背景（因为就是背景透出来）

关键差别不在亮度，在**色偏方向**：
    背景是纯中性灰白（R≈G≈B，且 G 最高或相等）
    布料白带一点点洋红/暖调（R 略高于 G）

实测 shy：
    背景  (248, 250, 250)   R-G = -2
    裙摆  (239, 235, 237)   R-G = +4

所以判据加一条：**候选块的平均 R-G > 0 时视为布料，不挖**。
这条规则简单、稳定，且不依赖位置。

另外保留：
  · ring_dark 0.22（缝隙有线稿围）
  · max_ratio 2%（大块不挖）
  · uniformity 8（缝隙均匀）
"""
import numpy as np
from PIL import Image
import subprocess, os, sys, io, glob
from collections import deque

sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8', errors='replace')
ROOT = r'E:\my-project\dsh-vyra-plugins\plugins\dsh-whale-room'
ANIM = os.path.join(ROOT, 'assets', 'anim')
WORK = os.path.join(ROOT, '.anim-build')

DEFAULTS = dict(
    bg_tol=18.0,
    ring_dark=0.22,
    min_area=25,
    max_ratio=0.02,
    uniformity=8.0,
    warm_bias=0.0,       # 平均 (R-G) > 该值 → 判为布料，保护
    sat_max=6.0,         # 彩度超过它也不是背景白
)


def erode(m, r=1):
    o = m.copy()
    for _ in range(r):
        c = o.copy()
        c[1:, :] &= o[:-1, :]; c[:-1, :] &= o[1:, :]
        c[:, 1:] &= o[:, :-1]; c[:, :-1] &= o[:, 1:]
        c[0, :] = c[-1, :] = False; c[:, 0] = c[:, -1] = False
        o = c
    return o


def comps(mask, min_area):
    H, W = mask.shape
    seen = np.zeros((H, W), bool)
    out = []
    for sy, sx in zip(*np.where(mask)):
        if seen[sy, sx]:
            continue
        q = deque([(sy, sx)])
        seen[sy, sx] = True
        ys, xs = [], []
        while q:
            y, x = q.popleft()
            ys.append(y); xs.append(x)
            for dy, dx in ((1, 0), (-1, 0), (0, 1), (0, -1)):
                ny, nx = y + dy, x + dx
                if 0 <= ny < H and 0 <= nx < W and mask[ny, nx] and not seen[ny, nx]:
                    seen[ny, nx] = True
                    q.append((ny, nx))
        if len(ys) >= min_area:
            out.append((np.array(ys), np.array(xs)))
    return out


def punch(src, alpha, p, verbose=False):
    H, W = alpha.shape
    fg = alpha > 0.5
    fg_total = int(fg.sum())
    if fg_total == 0:
        return alpha, {}

    bg = np.median(np.concatenate([
        src[:4, :].reshape(-1, 3), src[-4:, :].reshape(-1, 3),
        src[:, :4].reshape(-1, 3), src[:, -4:].reshape(-1, 3)]), axis=0)
    dist_bg = np.sqrt(((src - bg) ** 2).sum(axis=2))
    lum = src @ np.array([0.299, 0.587, 0.114])

    inner = erode(fg, 1)
    cand = inner & (dist_bg < p['bg_tol'])

    out = alpha.copy()
    stats = dict(total=0, kept_warm=0, kept_area=0, kept_dark=0, kept_std=0, punched=0)

    for ys, xs in comps(cand, p['min_area']):
        n = len(ys)
        stats['total'] += 1

        if n > fg_total * p['max_ratio']:
            stats['kept_area'] += 1
            continue

        px = src[ys, xs]
        mean_rgb = px.mean(axis=0)

        # ① 白布保护：暖偏（R 明显高于 G）→ 是布料，绝不挖
        rg = mean_rgb[0] - mean_rgb[1]
        if rg > p['warm_bias']:
            stats['kept_warm'] += 1
            continue

        # ② 彩度：真背景白几乎无彩度
        sat = float((px.max(axis=1) - px.min(axis=1)).mean())
        if sat > p['sat_max']:
            stats['kept_warm'] += 1
            continue

        # ③ 均匀性
        if px.std(axis=0).mean() > p['uniformity']:
            stats['kept_std'] += 1
            continue

        # ④ 线稿包围度
        y0, y1 = max(0, ys.min() - 2), min(H, ys.max() + 3)
        x0, x1 = max(0, xs.min() - 2), min(W, xs.max() + 3)
        ring = np.zeros((H, W), bool)
        ring[y0:y1, x0:x1] = True
        ring[ys, xs] = False
        if not ring.any():
            continue
        if (lum[ring] < 175).mean() < p['ring_dark']:
            stats['kept_dark'] += 1
            continue

        out[ys, xs] = 0.0
        stats['punched'] += 1

    return out, stats


def process(name, **kw):
    p = dict(DEFAULTS)
    p.update({k: v for k, v in kw.items() if v is not None})

    gpu_dir = os.path.join(WORK, name, 'gpu')
    fs = sorted(glob.glob(os.path.join(gpu_dir, '*.png')))
    if not fs:
        print('  缺 gpu 结果'); return

    outdir = os.path.join(WORK, name, 'holefix')
    os.makedirs(outdir, exist_ok=True)
    for f in glob.glob(os.path.join(outdir, '*.png')):
        os.remove(f)

    agg = {}
    for fp in fs:
        arr = np.asarray(Image.open(fp).convert('RGBA'))
        src = arr[:, :, :3].astype(np.float64)
        al = arr[:, :, 3] / 255.0
        al2, st = punch(src, al, p)
        for k, v in st.items():
            agg[k] = agg.get(k, 0) + v
        Image.fromarray(np.dstack([arr[:, :, :3],
                                   (np.clip(al2, 0, 1) * 255).astype(np.uint8)]),
                        'RGBA').save(os.path.join(outdir, os.path.basename(fp)))

    print('  候选 %d | 挖 %d | 白布保护 %d | 面积超 %d | 线稿不足 %d' % (
        agg.get('total', 0), agg.get('punched', 0), agg.get('kept_warm', 0),
        agg.get('kept_area', 0), agg.get('kept_dark', 0)))

    out_webm = os.path.join(ANIM, name + '.webm')
    subprocess.run([
        'ffmpeg', '-y', '-v', 'error', '-framerate', '24',
        '-i', os.path.join(outdir, 'f%03d.png'),
        '-vf', 'scale=512:512:flags=lanczos',
        '-c:v', 'libvpx-vp9', '-pix_fmt', 'yuva420p',
        '-b:v', '0', '-crf', '30', '-row-mt', '1', '-auto-alt-ref', '0',
        out_webm], check=True)
    print('  ✓ %s.webm  %.2f MB' % (name, os.path.getsize(out_webm) / 1024 / 1024))


if __name__ == '__main__':
    args = sys.argv[1:]
    keymap = {'--bg-tol': ('bg_tol', float), '--ring-dark': ('ring_dark', float),
              '--max-ratio': ('max_ratio', float), '--warm-bias': ('warm_bias', float),
              '--sat-max': ('sat_max', float)}
    kw, names, skip = {}, [], False
    for i, a in enumerate(args):
        if skip:
            skip = False; continue
        if a in keymap:
            k2, conv = keymap[a]
            kw[k2] = conv(args[i + 1]); skip = True; continue
        if a.startswith('--'): continue
        names.append(a)

    for nm in (names or ['shy']):
        print('\n[' + nm + ']')
        try:
            process(nm, **kw)
        except Exception as e:
            import traceback
            print('  x ' + str(e)); traceback.print_exc()
