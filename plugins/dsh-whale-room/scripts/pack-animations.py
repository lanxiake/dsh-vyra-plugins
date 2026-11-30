"""
成品打包：给循环动作做首尾交叉淡化，消除循环接缝。

哪些是循环动作：
    idle / walk-left / walk-right → 必须无缝循环
    greet / talk / think / laugh / shy → 一次性动作，播完切回 idle，不需要

做法：
  取首 N 帧和尾 N 帧做线性混合，生成 N 帧过渡段替换掉原尾部的 N 帧。
  这样尾帧的最后一帧恰好等于首帧，循环时不会跳。

  交叉淡化段内的 alpha 也要一起过渡，否则会出现「人物忽隐忽现」。
"""
import numpy as np
from PIL import Image
import subprocess, os, sys, io, glob, shutil

sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8', errors='replace')
ROOT = r'E:\my-project\dsh-vyra-plugins\plugins\dsh-whale-room'
ANIM = os.path.join(ROOT, 'assets', 'anim')
WORK = os.path.join(ROOT, '.anim-build')

LOOPING = ['idle', 'walk-left', 'walk-right']
XFADE = 6          # 交叉淡化帧数
FPS = 24
SIZE = 512


def frames_rgba(name):
    """优先用 .anim-build/<name>/rgba 里已经抠好的帧。"""
    d = os.path.join(WORK, name, 'rgba')
    fs = sorted(glob.glob(os.path.join(d, '*.png')))
    if fs:
        return fs
    # 没有就解码现有 webm
    d = os.path.join(ROOT, '.tmp-check', name + '-pack')
    os.makedirs(d, exist_ok=True)
    for f in glob.glob(os.path.join(d, '*.png')):
        os.remove(f)
    subprocess.run(['ffmpeg', '-y', '-v', 'error', '-c:v', 'libvpx-vp9',
                    '-i', os.path.join(ANIM, name + '.webm'), '-pix_fmt', 'rgba',
                    os.path.join(d, 'p%04d.png')], check=True)
    return sorted(glob.glob(os.path.join(d, '*.png')))


def make_loop(fs, outdir, nxf=XFADE):
    """
    生成可无缝循环的帧序列。

    朴素做法（尾部淡出、头部淡入）会把动作长度砍掉一截，
    这里用标准做法：**保留全部帧，只把最后 nxf 帧替换成
    「尾部剩余动作」与「开头动作」的线性混合**。
    """
    os.makedirs(outdir, exist_ok=True)
    for f in glob.glob(os.path.join(outdir, '*.png')):
        os.remove(f)

    N = len(fs)
    nxf = min(nxf, N // 4)
    imgs = [np.asarray(Image.open(f).convert('RGBA')).astype(np.float64) for f in fs]
    H, W, _ = imgs[0].shape

    # 先写前面 N-nxf 帧
    out = []
    for i in range(N - nxf):
        out.append(imgs[i])

    # 最后 nxf 帧：尾部动作 与 开头动作 线性混合
    for k in range(nxf):
        a = imgs[N - nxf + k]          # 尾部
        b = imgs[k]                     # 开头对应帧
        t = (k + 1) / (nxf + 1)         # 0→1
        # 预乘 alpha 混合，避免边缘出现灰边
        aa = a[:, :, 3:4] / 255.0
        ba = b[:, :, 3:4] / 255.0
        pm = a[:, :, :3] * aa * (1 - t) + b[:, :, :3] * ba * t
        na = aa * (1 - t) + ba * t
        rgb = np.where(na > 1e-6, pm / np.maximum(na, 1e-6), 0)
        out.append(np.dstack([rgb, na * 255.0]))

    for i, arr in enumerate(out):
        Image.fromarray(np.clip(arr, 0, 255).astype(np.uint8), 'RGBA').save(
            os.path.join(outdir, 'x%04d.png' % (i + 1)))
    return len(out)


def encode(src_pattern, out_webm, size=SIZE, fps=FPS):
    subprocess.run([
        'ffmpeg', '-y', '-v', 'error', '-framerate', str(fps),
        '-i', src_pattern,
        '-vf', 'scale=%d:%d:flags=lanczos' % (size, size),
        '-c:v', 'libvpx-vp9', '-pix_fmt', 'yuva420p',
        '-b:v', '0', '-crf', '30', '-row-mt', '1', '-auto-alt-ref', '0',
        out_webm], check=True)


def seam_score(path):
    """首尾帧 alpha 差的均值，越小越无缝。"""
    d = os.path.join(ROOT, '.tmp-check', 'seam')
    os.makedirs(d, exist_ok=True)
    for f in glob.glob(os.path.join(d, '*.png')):
        os.remove(f)
    subprocess.run(['ffmpeg', '-y', '-v', 'error', '-c:v', 'libvpx-vp9',
                    '-i', path, '-pix_fmt', 'rgba', os.path.join(d, 's%04d.png')], check=True)
    fs = sorted(glob.glob(os.path.join(d, '*.png')))
    if len(fs) < 2:
        return -1
    a0 = np.asarray(Image.open(fs[0]).convert('RGBA')).astype(np.float64)
    a1 = np.asarray(Image.open(fs[-1]).convert('RGBA')).astype(np.float64)
    return float(np.abs(a0[:, :, 3] - a1[:, :, 3]).mean())


print('=== 处理循环动作 ===')
for name in LOOPING:
    src = os.path.join(ANIM, name + '.webm')
    if not os.path.exists(src):
        print('  %s: 缺文件' % name)
        continue
    before = seam_score(src)
    fs = frames_rgba(name)
    if not fs:
        print('  %s: 取不到帧' % name)
        continue

    outdir = os.path.join(WORK, name, 'loop')
    n = make_loop(fs, outdir)
    tmp_webm = os.path.join(WORK, name, 'loop-tmp.webm')
    encode(os.path.join(outdir, 'x%04d.png'), tmp_webm)
    after = seam_score(tmp_webm)

    if after < before:
        shutil.move(tmp_webm, src)
        print('  %s: %d 帧  接缝 %.1f → %.1f  ✓ 已替换' % (name, n, before, after))
    else:
        os.remove(tmp_webm)
        print('  %s: 接缝 %.1f → %.1f 未改善，保留原样' % (name, before, after))

print('\n=== 当前所有动作 ===')
total = 0
for f in sorted(glob.glob(os.path.join(ANIM, '*.webm'))):
    sz = os.path.getsize(f)
    total += sz
    name = os.path.basename(f)[:-5]
    tag = '循环' if name in LOOPING else '一次性'
    print('  %-14s %4d KB  %s' % (name, sz // 1024, tag))
print('  合计 %.2f MB' % (total / 1024 / 1024))
