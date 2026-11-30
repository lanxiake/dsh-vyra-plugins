"""
离线抠像管线 v7 —— rembg AI 分割 + 距离场羽化。

这是最终方案。前面 6 个版本的教训：

  v0~v6 全是「按颜色猜」。不管算法多精巧（亮度阈值 → 连通域 →
         形态学填洞 → 颜色取样器），根本问题在于：
             背景白 RGB(250,250,250)
             白围裙 RGB(239,235,237)   差 11
             头发缝隙 RGB(248,248,250) 差 2
         差 2 个像素值，任何阈值都会在「留白块」和「啃围裙」之间摇摆。
         实测 v6 内部残留 2.01%，反复调参都下不去。

  v7 换成语义分割（rembg / isnet-anime）。模型理解「这是人物、那是背景」，
     不靠颜色。实测内部残留 0.00%，一次解决。

  边缘平滑单独处理：rembg 输出二值 mask，用距离场羽化变成连续过渡。
  为什么不用高斯：高斯只是把锯齿边界糊软，抖动还在；
  距离场的等值线是连续曲线，边界位置本身变平滑了。

用法：
    python knockout-rembg.py <动作> [...]     # 生成 webm
    python knockout-rembg.py --preview <动作> # 只出一张预览图
参数：
    --model    isnet-anime   分割模型
    --feather  1.5           羽化宽度（像素）
    --smooth   1             形态学开闭次数，削边界毛刺
    --size     512           输出边长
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
    feather=1.5,
    smooth=1,
    size=512,
    fps=24,
    crf=30,
)


# ---------------------------------------------------------------- 图像工具

def _morph(mask, r, growing):
    out = mask.copy()
    for _ in range(r):
        m = out.copy()
        if growing:
            out[1:, :] |= m[:-1, :]
            out[:-1, :] |= m[1:, :]
            out[:, 1:] |= m[:, :-1]
            out[:, :-1] |= m[:, 1:]
        else:
            out[1:, :] &= m[:-1, :]
            out[:-1, :] &= m[1:, :]
            out[:, 1:] &= m[:, :-1]
            out[:, :-1] &= m[:, 1:]
            out[0, :] = out[-1, :] = False
            out[:, 0] = out[:, -1] = False
    return out


def edt(mask):
    """欧氏距离变换（两遍 chamfer 扫描）。返回前景像素到最近背景的距离。"""
    H, W = mask.shape
    INF = 1e9
    d = np.where(mask, INF, 0.0)
    a, b = 1.0, np.sqrt(2.0)

    for y in range(H):
        row = d[y]
        up = d[y - 1] if y > 0 else None
        for x in range(W):
            if row[x] == 0.0:
                continue
            best = row[x]
            if x > 0 and row[x - 1] + a < best:
                best = row[x - 1] + a
            if up is not None:
                if up[x] + a < best:
                    best = up[x] + a
                if x > 0 and up[x - 1] + b < best:
                    best = up[x - 1] + b
                if x < W - 1 and up[x + 1] + b < best:
                    best = up[x + 1] + b
            row[x] = best

    for y in range(H - 1, -1, -1):
        row = d[y]
        dn = d[y + 1] if y < H - 1 else None
        for x in range(W - 1, -1, -1):
            if row[x] == 0.0:
                continue
            best = row[x]
            if x < W - 1 and row[x + 1] + a < best:
                best = row[x + 1] + a
            if dn is not None:
                if dn[x] + a < best:
                    best = dn[x] + a
                if x < W - 1 and dn[x + 1] + b < best:
                    best = dn[x + 1] + b
                if x > 0 and dn[x - 1] + b < best:
                    best = dn[x - 1] + b
            row[x] = best

    d[~mask] = 0.0
    return d


def feather_mask(mask, feather, smooth):
    """
    二值 mask → 平滑 alpha。

      ① 形态学开+闭：削掉边界 ±1px 的毛刺和凹坑
      ② 距离场：算到边界的距离
      ③ smoothstep 羽化：0 → feather px 内 alpha 从 0 升到 1
    """
    m = mask
    if smooth > 0:
        m = _morph(_morph(m, smooth, False), smooth, True)
        m = _morph(_morph(m, smooth, True), smooth, False)

    if feather <= 0:
        return m.astype(np.float64)

    d = edt(m)
    al = np.clip(d / feather, 0.0, 1.0)
    al = al * al * (3.0 - 2.0 * al)
    al[~m] = 0.0
    return al


# ---------------------------------------------------------------- 主流程

def frames_of(name):
    d = os.path.join(WORK, name, 'raw')
    fs = sorted(glob.glob(os.path.join(d, '*.png')))
    if not fs:
        os.makedirs(d, exist_ok=True)
        mp4 = os.path.join(ANIM, name + '.mp4')
        if not os.path.exists(mp4):
            raise FileNotFoundError('缺 mp4: ' + mp4)
        subprocess.run(['ffmpeg', '-y', '-v', 'error', '-i', mp4,
                        os.path.join(d, 'f%03d.png')], check=True)
        fs = sorted(glob.glob(os.path.join(d, '*.png')))
    return fs


def process(name, preview_only=False, **kw):
    p = dict(DEFAULTS)
    p.update({k: v for k, v in kw.items() if v is not None})

    from rembg import remove, new_session

    fs = frames_of(name)
    print('  %d 帧  模型 %s  羽化 %.1fpx' % (len(fs), p['model'], p['feather']))

    t0 = time.time()
    sess = new_session(p['model'])
    print('  模型加载 %.1fs' % (time.time() - t0))

    if preview_only:
        fs = [fs[len(fs) // 2]]

    outdir = os.path.join(WORK, name, 'rgba')
    os.makedirs(outdir, exist_ok=True)

    t0 = time.time()
    stat_acc = []
    for i, fp in enumerate(fs):
        rgb = Image.open(fp).convert('RGB')
        cut = remove(rgb, session=sess, post_process_mask=True)
        arr = np.asarray(cut)
        mask = arr[:, :, 3] > 127

        al = feather_mask(mask, p['feather'], p['smooth'])
        stat_acc.append(dict(
            opaque=(al > 0.9).mean(),
            semi=((al > 0.05) & (al < 0.9)).mean(),
            clear=(al < 0.05).mean(),
        ))

        out = np.dstack([arr[:, :, :3], (al * 255).astype(np.uint8)])
        Image.fromarray(out, 'RGBA').save(
            os.path.join(outdir, os.path.basename(fp)))

        if (i + 1) % 10 == 0 or i == len(fs) - 1:
            print('    %d/%d  %.1fs' % (i + 1, len(fs), time.time() - t0))

    avg = {k: np.mean([s[k] for s in stat_acc]) * 100 for k in stat_acc[0]}
    print('  alpha: 不透明 %.1f%%  半透明 %.2f%%  透明 %.1f%%' % (
        avg['opaque'], avg['semi'], avg['clear']))

    if preview_only:
        print('  (preview 模式，未编码)')
        return True

    out_webm = os.path.join(ANIM, name + '.webm')
    sz = p['size']
    subprocess.run([
        'ffmpeg', '-y', '-v', 'error',
        '-framerate', str(p['fps']),
        '-i', os.path.join(outdir, 'f%03d.png'),
        '-vf', 'scale=%d:%d:flags=lanczos' % (sz, sz),
        '-c:v', 'libvpx-vp9', '-pix_fmt', 'yuva420p',
        '-b:v', '0', '-crf', str(p['crf']), '-row-mt', '1', '-auto-alt-ref', '0',
        out_webm,
    ], check=True)

    print('  ✓ %s.webm  %.2f MB' % (name, os.path.getsize(out_webm) / 1024 / 1024))
    return True


if __name__ == '__main__':
    args = sys.argv[1:]
    preview = '--preview' in args
    keymap = {'--model': ('model', str), '--feather': ('feather', float),
              '--smooth': ('smooth', int), '--size': ('size', int),
              '--crf': ('crf', int)}
    kw, names, skip = {}, [], False
    for i, a in enumerate(args):
        if skip:
            skip = False
            continue
        if a in keymap:
            key, conv = keymap[a]
            kw[key] = conv(args[i + 1])
            skip = True
            continue
        if a.startswith('--'):
            continue
        names.append(a)

    for n in (names or ['think']):
        print('\n[' + n + ']' + ('  (preview)' if preview else ''))
        try:
            process(n, preview_only=preview, **kw)
        except Exception as e:
            import traceback
            print('  x ' + n + ' 失败: ' + str(e))
            traceback.print_exc()
