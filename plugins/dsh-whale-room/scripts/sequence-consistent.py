"""
序列级抠像稳定性处理。

问题（实测）：
    walk-left  漏抠均值 1803px，但最差帧 6455px  → 3.6 倍波动
    laugh      均值 4566px，最差 8234px
    帧间抖动 1~8 次不等

这种波动才是「违和感」的来源——不是漏抠本身，而是**白斑在帧间忽大忽小**，
看起来像角色身上有东西在闪。

三个改善手段：

  ① **时间一致性约束**（核心）
     模型对每一帧独立推理，同一块布料在相邻帧可能一个判前景一个判背景。
     做法：把相邻 3 帧的 mask 取中值（median filter along time axis）。
     单帧被误判时，前后帧会把它拉回来。

  ② **逐帧自适应阈值**
     BiRefNet/isnet 输出的是概率图，不是二值。
     固定 0.5 会让某些帧整体偏保守。改成按每帧的 alpha 分布取分位数。

  ③ **小连通块过滤**
     面积 < N 的孤立前景块，多半是噪声，直接清掉。

用法：
    python sequence-consistent.py <动作> [...] --model <模型名>
"""
import numpy as np
from PIL import Image
import subprocess, os, sys, io, glob, time

sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8', errors='replace')
ROOT = r'E:\my-project\dsh-vyra-plugins\plugins\dsh-whale-room'
ANIM = os.path.join(ROOT, 'assets', 'anim')
WORK = os.path.join(ROOT, '.anim-build')
sys.path.insert(0, os.path.join(ROOT, 'scripts'))

DEFAULTS = dict(
    model='isnet-anime',
    temporal=3,      # 时间中值窗口（奇数）
    low_q=1.0,       # alpha 下限分位（%）
    high_q=99.0,     # alpha 上限分位（%）
    min_blob=40,     # 最小孤立前景块面积
    feather=1.5,
    size=512,
    crf=30,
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


def dilate(m, r=1):
    o = m.copy()
    for _ in range(r):
        c = o.copy()
        c[1:, :] |= o[:-1, :]; c[:-1, :] |= o[1:, :]
        c[:, 1:] |= o[:, :-1]; c[:, :-1] |= o[:, 1:]
        o = c
    return o


def _edt(mask):
    H, W = mask.shape
    INF = 1e9
    d = np.where(mask, INF, 0.0)
    a, b = 1.0, np.sqrt(2.0)
    for y in range(H):
        row = d[y]; up = d[y - 1] if y > 0 else None
        for x in range(W):
            if row[x] == 0.0: continue
            best = row[x]
            if x > 0 and row[x - 1] + a < best: best = row[x - 1] + a
            if up is not None:
                if up[x] + a < best: best = up[x] + a
                if x > 0 and up[x - 1] + b < best: best = up[x - 1] + b
                if x < W - 1 and up[x + 1] + b < best: best = up[x + 1] + b
            row[x] = best
    for y in range(H - 1, -1, -1):
        row = d[y]; dn = d[y + 1] if y < H - 1 else None
        for x in range(W - 1, -1, -1):
            if row[x] == 0.0: continue
            best = row[x]
            if x < W - 1 and row[x + 1] + a < best: best = row[x + 1] + a
            if dn is not None:
                if dn[x] + a < best: best = dn[x] + a
                if x < W - 1 and dn[x + 1] + b < best: best = dn[x + 1] + b
                if x > 0 and dn[x - 1] + b < best: best = dn[x - 1] + b
            row[x] = best
    d[~mask] = 0.0
    return d


def feather_alpha(mask, width):
    if width <= 0:
        return mask.astype(np.float64)
    m = erode(dilate(mask, 1), 1)   # 开运算去毛刺
    d = _edt(m)
    al = np.clip(d / width, 0.0, 1.0)
    al = al * al * (3.0 - 2.0 * al)
    al[~m] = 0.0
    return al


def drop_small_blobs(mask, min_area):
    """去掉面积过小的孤立前景块（噪声）。"""
    H, W = mask.shape
    seen = np.zeros((H, W), bool)
    out = mask.copy()
    from collections import deque
    for sy, sx in zip(*np.where(mask)):
        if seen[sy, sx]:
            continue
        q = deque([(sy, sx)])
        seen[sy, sx] = True
        pts = []
        while q:
            y, x = q.popleft()
            pts.append((y, x))
            for dy, dx in ((1, 0), (-1, 0), (0, 1), (0, -1)):
                ny, nx = y + dy, x + dx
                if 0 <= ny < H and 0 <= nx < W and mask[ny, nx] and not seen[ny, nx]:
                    seen[ny, nx] = True
                    q.append((ny, nx))
        if len(pts) < min_area:
            for y, x in pts:
                out[y, x] = False
    return out


def process(name, **kw):
    p = dict(DEFAULTS)
    p.update({k: v for k, v in kw.items() if v is not None})

    fdir = os.path.join(WORK, name, 'raw')
    fs = sorted(glob.glob(os.path.join(fdir, '*.png')))
    if not fs:
        os.makedirs(fdir, exist_ok=True)
        subprocess.run(['ffmpeg', '-y', '-v', 'error', '-i',
                        os.path.join(ANIM, name + '.mp4'),
                        os.path.join(fdir, 'f%03d.png')], check=True)
        fs = sorted(glob.glob(os.path.join(fdir, '*.png')))

    from rembg import remove, new_session
    print('  %d 帧  模型 %s  时间窗口 %d' % (len(fs), p['model'], p['temporal']))
    sess = new_session(p['model'])

    # ---- 第一遍：逐帧取概率图 ----
    t0 = time.time()
    masks = []
    srcs = []
    for i, fp in enumerate(fs):
        img = Image.open(fp).convert('RGB')
        cut = remove(img, session=sess, only_mask=True, post_process_mask=False)
        masks.append(np.asarray(cut, dtype=np.float64) / 255.0)
        srcs.append(np.asarray(img))
        if (i + 1) % 15 == 0:
            print('    预测 %d/%d  %.0fs' % (i + 1, len(fs), time.time() - t0))

    print('  预测完成 %.0fs' % (time.time() - t0))

    # ---- 第二遍：时间中值 + 自适应阈值 + 去噪 ----
    t0 = time.time()
    n = len(masks)
    k = max(1, p['temporal'] // 2)
    outdir = os.path.join(WORK, name, 'rgba')
    os.makedirs(outdir, exist_ok=True)

    prev_m = None
    for i in range(n):
        lo = max(0, i - k)
        hi = min(n, i + k + 1)
        stack = np.stack(masks[lo:hi], axis=0)
        med = np.median(stack, axis=0)          # ① 时间中值

        # ② 自适应阈值：按本帧 alpha 分布取分位
        q_lo = np.percentile(med, p['low_q'])
        q_hi = np.percentile(med, p['high_q'])
        thr = np.clip((q_lo + q_hi) / 2, 0.15, 0.85)
        m = med > thr

        # ③ 去小噪点
        m = drop_small_blobs(m, p['min_blob'])

        al = feather_alpha(m, p['feather'])
        Image.fromarray(np.dstack([srcs[i], (al * 255).astype(np.uint8)]), 'RGBA').save(
            os.path.join(outdir, os.path.basename(fs[i])))
        prev_m = m

        if (i + 1) % 15 == 0:
            print('    合成 %d/%d' % (i + 1, n))

    print('  后处理完成 %.0fs' % (time.time() - t0))

    out_webm = os.path.join(ANIM, name + '.webm')
    subprocess.run([
        'ffmpeg', '-y', '-v', 'error', '-framerate', '24',
        '-i', os.path.join(outdir, 'f%03d.png'),
        '-vf', 'scale=%d:%d:flags=lanczos' % (p['size'], p['size']),
        '-c:v', 'libvpx-vp9', '-pix_fmt', 'yuva420p',
        '-b:v', '0', '-crf', str(p['crf']), '-row-mt', '1', '-auto-alt-ref', '0',
        out_webm], check=True)
    print('  ✓ %s.webm  %.2f MB' % (name, os.path.getsize(out_webm) / 1024 / 1024))


if __name__ == '__main__':
    args = sys.argv[1:]
    keymap = {'--model': ('model', str), '--temporal': ('temporal', int),
              '--feather': ('feather', float), '--min-blob': ('min_blob', int),
              '--size': ('size', int)}
    kw, names, skip = {}, [], False
    for i, a in enumerate(args):
        if skip:
            skip = False; continue
        if a in keymap:
            k2, conv = keymap[a]
            kw[k2] = conv(args[i + 1]); skip = True; continue
        if a.startswith('--'):
            continue
        names.append(a)

    for nm in (names or ['walk-left']):
        print('\n[' + nm + ']')
        try:
            process(nm, **kw)
        except Exception as e:
            import traceback
            print('  x ' + nm + ': ' + str(e))
            traceback.print_exc()
