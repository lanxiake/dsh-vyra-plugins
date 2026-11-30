"""
绿幕批量抠图 —— 98 个纯绿底 mp4 → webm。

为什么是这条路线（不是 BiRefNet）：

    实测 100 个 mp4 里，98 个的角落是 (0,252,0)，离纯绿 dist=3.0。
    这种底色用绿幕色键是「数量级」的分离：
        角色最白处 (240,235,237)  vs  背景 (0,252,0)  →  差 250+
    而白底素材只有 11 的色差，必须上模型。

    所以：绿幕素材走色键（CPU，0.2s/帧），白底素材才走 BiRefNet（GPU）。

## 用法

    python scripts/key-batch.py                # 处理所有缺 webm 的
    python scripts/key-batch.py angry clap     # 指定
    python scripts/key-batch.py --all          # 全部重做
    python scripts/key-batch.py --verify       # 处理完自动验收

## 幂等

webm 比 mp4 新就跳过。断了重跑即可。
"""
import os
import sys
import io
import glob
import time
import argparse
import subprocess

import numpy as np
from PIL import Image

sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8', errors='replace')

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ANIM = os.path.join(ROOT, 'assets', 'anim')
BUILD = os.path.join(ROOT, '.anim-build')
PROBE = os.path.join(ROOT, '.tmp-key')

# ─────────────────────────────────────────── 输入源优先级
#
# 踩过的坑：一直用 assets/anim/*.mp4 当输入，那是**二次压缩**过的成品。
# 实测锐度（拉普拉斯均值）：
#     .bench/raw-originals/shy.mp4   10.83   ← 但底色不纯 (40,236,118)
#     .bench/normalized/shy.mp4       9.64   ← 纯绿 (0,254,0)，最清晰
#     assets/anim/shy.mp4             7.69   ← 我一直在用，损失 20% 锐度
#
# 所以取源顺序：normalized（纯绿且最清晰） > raw-originals > assets/anim
# 有 --source 可强制指定。
SOURCE_DIRS = [
    ('normalized', os.path.join(ROOT, '.bench', 'normalized')),
    ('raw-originals', os.path.join(ROOT, '.bench', 'raw-originals')),
    ('assets', ANIM),
]


def find_source(name, prefer=None):
    """按优先级找输入视频。返回 (标签, 路径) 或 (None, None)。"""
    order = SOURCE_DIRS
    if prefer:
        order = [x for x in SOURCE_DIRS if x[0] == prefer] + \
                [x for x in SOURCE_DIRS if x[0] != prefer]
    for label, d in order:
        p = os.path.join(d, name + '.mp4')
        if os.path.exists(p):
            return label, p
    return None, None

# 纯绿底 (0,252,0) 的安全参数：实测 beckon/handshake 那种冲淡底色
# 需要 g_lo=15/g_hi=55，纯绿底用同样参数也安全。
#
# despill 有两种模式，实测对比见 bench-despill.py：
#   'half'   旧方案，k = (1-alpha) → alpha=0.5 时只扣一半绿，残留绿边（fringe 2.0%）
#   'cap'    方案 B，G = min(G, max(R,B)) → fringe 0.0%，且不过度改色（G-dom -1.0）
# 默认用 'cap'。
#
# crf 默认 16 而不是 30，原因（关键）：
#   方案 B 在**编码前**的 PNG 上 fringe = 0.0%（逐帧都是 0）。
#   但 VP9 是有损的，crf30 会把边缘重新压缩出绿雾：
#       crf30 → fringe 均 11.3%，最差帧 31%
#       crf20 → 1.3% / 6%
#       crf16 → 0.5% / 2%   ← 取这个
#   体积代价：427KB → 827KB/条。绿边是肉眼可见的，这点体积值得花。
DEFAULTS = dict(g_lo=15.0, g_hi=55.0, despill=1.0, despill_mode='cap',
                size=512, crf=16)


def key_frame(rgb, p):
    a = rgb.astype(np.float64)
    R, G, B = a[:, :, 0], a[:, :, 1], a[:, :, 2]

    green = G - np.maximum(R, B)
    alpha = 1.0 - np.clip((green - p['g_lo']) / max(1e-6, p['g_hi'] - p['g_lo']), 0.0, 1.0)
    alpha = alpha * alpha * (3.0 - 2.0 * alpha)      # smoothstep

    mode = p.get('despill_mode', 'cap')

    if mode == 'cap':
        # 方案 B：全量裁切。
        # 绿色溢出的定义就是「G 超过 R 和 B」，把 G 压到不超过它们，
        # 恰好消除溢出，同时不动 R/B 通道 —— 实测边缘 G-dom 归零且不发紫。
        #
        # 范围必须覆盖到 alpha≈0：实测 alpha 0.001~0.02 那 1563 个像素
        # RGB 是 (44,211,52)，几乎是纯绿，G-dom 高达 156。
        # 它们视觉上看不见，但一挪到深色背景上就会透出绿雾。
        edge = alpha > 0.002
        if edge.any():
            cap = np.maximum(a[:, :, 0][edge], a[:, :, 2][edge])
            a[:, :, 1][edge] = np.minimum(a[:, :, 1][edge], cap)

    elif mode == 'half':
        # 旧方案：按 (1-alpha) 打折扣，残留一半绿
        edge = (alpha > 0.05) & (alpha < 0.95)
        if edge.any() and p['despill'] > 0:
            k = p['despill'] * (1.0 - alpha[edge])
            cap = np.maximum(a[:, :, 0][edge], a[:, :, 2][edge])
            gv = a[:, :, 1][edge]
            a[:, :, 1][edge] = gv - np.maximum(0.0, gv - cap) * k

    return alpha, a


def process(name, force=False, **kw):
    p = dict(DEFAULTS)
    p.update(kw)

    src_label, mp4 = find_source(name, p.get('source'))
    if mp4 is None:
        return 'no-source'
    webm = os.path.join(ANIM, name + '.webm')
    if not force and os.path.exists(webm) and os.path.getmtime(webm) > os.path.getmtime(mp4):
        return 'skip'

    # 解帧
    srcdir = os.path.join(PROBE, name, 'src')
    outdir = os.path.join(PROBE, name, 'out')
    os.makedirs(srcdir, exist_ok=True)
    os.makedirs(outdir, exist_ok=True)
    for d in (srcdir, outdir):
        for f in glob.glob(os.path.join(d, '*.png')):
            os.remove(f)

    r = subprocess.run(['ffmpeg', '-y', '-v', 'error', '-i', mp4,
                        os.path.join(srcdir, 's%04d.png')], capture_output=True, text=True)
    if r.returncode != 0:
        return 'decode: ' + r.stderr[:60]

    fs = sorted(glob.glob(os.path.join(srcdir, '*.png')))
    if not fs:
        return 'no-frames'

    # 后处理模块：连通域清理 + 边缘平滑 + 颜色稀释
    # 文件名带连字符，import_module 导不进来，用 spec 显式加载
    import importlib.util
    _mc_path = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'matte-cleanup.py')
    _spec = importlib.util.spec_from_file_location('matte_cleanup', _mc_path)
    mc = importlib.util.module_from_spec(_spec)
    _spec.loader.exec_module(mc)

    t0 = time.time()
    dropped_total = 0
    for fp in fs:
        rgb = np.asarray(Image.open(fp).convert('RGB')).astype(np.float64)
        al, fixed = key_frame(rgb, p)
        # ② 清理与平滑
        if p.get('cleanup', True):
            fixed, al, dropped = mc.postprocess(fixed, al, mode=p.get('cleanup_mode', 'pure+bleed'))
            dropped_total += dropped
        Image.fromarray(np.dstack([np.clip(fixed, 0, 255).astype(np.uint8),
                                   (np.clip(al, 0, 1) * 255).astype(np.uint8)]),
                        'RGBA').save(os.path.join(outdir, os.path.basename(fp)))

    r = subprocess.run([
        'ffmpeg', '-y', '-v', 'error', '-framerate', '24',
        '-i', os.path.join(outdir, 's%04d.png'),
        '-vf', 'scale=%d:%d:flags=lanczos' % (p['size'], p['size']),
        '-c:v', 'libvpx-vp9', '-pix_fmt', p.get('pix_fmt', 'yuva420p'),
        '-b:v', '0', '-crf', str(p['crf']), '-row-mt', '1', '-auto-alt-ref', '0',
        webm], capture_output=True, text=True)
    if r.returncode != 0:
        return 'encode: ' + r.stderr[:60]

    # 清理中间帧，省磁盘
    for d in (srcdir, outdir):
        for f in glob.glob(os.path.join(d, '*.png')):
            os.remove(f)

    drop_note = ' drop=%d' % dropped_total if dropped_total else ''
    return '%s %.0fKB %.1fs%s' % (src_label, os.path.getsize(webm) / 1024,
                                   time.time() - t0, drop_note)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('names', nargs='*')
    ap.add_argument('--all', action='store_true')
    ap.add_argument('--force', action='store_true')
    ap.add_argument('--verify', action='store_true')
    ap.add_argument('--list', action='store_true')
    ap.add_argument('--source', choices=['normalized', 'raw-originals', 'assets'], default=None,
                    help='强制指定输入源；默认 normalized > raw-originals > assets')
    ap.add_argument('--cleanup-mode', default='pure+bleed',
                    choices=['raw', 'pure', 'pure+bleed', 'guided', 'guided+bleed',
                             'wide+bleed', 'distance+bleed+guided'],
                    help='边缘处理方案')
    ap.add_argument('--despill-mode', choices=['cap', 'half'], default='cap',
                    help='cap=方案B全量裁切(默认，无绿边)，half=旧方案(有残留绿边)')
    a = ap.parse_args()

    all_mp4 = sorted(
        os.path.splitext(os.path.basename(p))[0]
        for p in glob.glob(os.path.join(ANIM, '*.mp4')))

    if a.list:
        have = {os.path.splitext(os.path.basename(p))[0]
                for p in glob.glob(os.path.join(ANIM, '*.webm'))}
        todo = [n for n in all_mp4 if n not in have]
        print('mp4 %d 个，已完成 webm %d 个，待处理 %d 个' % (
            len(all_mp4), len(have & set(all_mp4)), len(todo)))
        if todo:
            print('待处理: ' + ' '.join(todo))
        return

    if a.names:
        names = a.names
    elif a.all:
        names = all_mp4
    else:
        have = {os.path.splitext(os.path.basename(p))[0]
                for p in glob.glob(os.path.join(ANIM, '*.webm'))}
        names = [n for n in all_mp4 if n not in have]

    if not names:
        print('没有待处理的。')
        return

    print('处理 %d 个\n' % len(names))
    t0 = time.time()
    ok = fail = skip = 0
    for i, n in enumerate(names, 1):
        r = process(n, a.force, despill_mode=a.despill_mode,
                    source=a.source, cleanup_mode=a.cleanup_mode)
        if r == 'skip':
            skip += 1
            continue
        if r.startswith(('no-', 'decode', 'encode')):
            fail += 1
            print('[%3d/%3d] %-20s ✗ %s' % (i, len(names), n, r))
        else:
            ok += 1
            print('[%3d/%3d] %-20s %s' % (i, len(names), n, r))

    print('\n完成 %d，失败 %d，跳过 %d，用时 %.0fs' % (ok, fail, skip, time.time() - t0))

    if a.verify:
        print()
        subprocess.run([sys.executable, os.path.join(ROOT, 'scripts', 'accept-matte.py')])


if __name__ == '__main__':
    main()
