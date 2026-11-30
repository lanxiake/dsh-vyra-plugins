"""
绿幕色键抠图 —— 从根本上解决白底分离问题。

为什么绿幕优于白底（这次最重要的结论）：

    白底：角色白布 RGB(239,235,237) vs 背景 (250,250,250)
          色差 = 11        → 任何阈值都在噪声里
    绿幕：角色最白处 (240,235,237) vs 背景 (38,239,102)
          色差 = 200+      → 分离是数量级的，不是百分比

H3 实测生成的绿幕质量：
    角落 RGB(38,239,102)，三帧稳定
    G 通道比 R/B 高出 130~200
    → 用一个「G 占优」判据就能完美分离，且角色身上没有绿色

算法：
    ① 绿色度 = G - max(R, B)
    ② 绿色度 > 阈值 → 背景 → alpha=0
    ③ 绿色度 < 低阈值 → 前景 → alpha=1
    ④ 中间区 → 线性过渡（这就是天然的羽化）
    ⑤ 边缘做轻微 despill（去掉绿边）

好处：
    · 不需要 BiRefNet，不需要缝隙修补
    · 边缘 alpha 由色键直接给出，天然平滑
    · 白裙、头戴、蕾丝完全不受影响（它们不是绿的）

局限：
    · 素材必须重新生成（H3 出绿幕版）
    · 角色不能有绿色部件（本角色是蓝白配色，安全）
"""
import numpy as np
from PIL import Image
import subprocess, os, sys, io, glob

sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8', errors='replace')
ROOT = r'E:\my-project\dsh-vyra-plugins\plugins\dsh-whale-room'
ANIM = os.path.join(ROOT, 'assets', 'anim')
WORK = os.path.join(ROOT, '.anim-build')

DEFAULTS = dict(
    g_lo=18.0,      # 绿色度低于它 → 完全前景
    g_hi=48.0,      # 绿色度高于它 → 完全背景
    despill=0.35,   # 去绿边强度
    erode_bg=0,     # 背景再腐蚀几像素（收边）
    size=512,
    crf=30,
)


def key_frame(rgb, p):
    """
    返回 (alpha, despilled_rgb)
    """
    a = rgb.astype(np.float64)
    R, G, B = a[:, :, 0], a[:, :, 1], a[:, :, 2]

    # ① 绿色度：G 相对 R/B 的优势
    green = G - np.maximum(R, B)

    # ②③④ 三区过渡
    alpha = 1.0 - np.clip((green - p['g_lo']) / max(1e-6, p['g_hi'] - p['g_lo']), 0.0, 1.0)
    # smoothstep 让过渡更自然
    alpha = alpha * alpha * (3.0 - 2.0 * alpha)

    # ⑤ despill：把边缘像素里的绿吸掉，避免绿边
    #    只在部分透明的像素上做（全前景不该动）
    edge = (alpha > 0.05) & (alpha < 0.95)
    if edge.any() and p['despill'] > 0:
        k = p['despill'] * (1.0 - alpha[edge])
        cap = np.maximum(a[:, :, 0][edge], a[:, :, 2][edge])
        gv = a[:, :, 1][edge]
        over = np.maximum(0.0, gv - cap)
        a[:, :, 1][edge] = gv - over * k

    return alpha, a


def process(name, **kw):
    p = dict(DEFAULTS)
    p.update({k: v for k, v in kw.items() if v is not None})

    # 输入：绿幕原始帧
    srcdir = os.path.join(WORK, name, 'green-raw')
    fs = sorted(glob.glob(os.path.join(srcdir, '*.png')))
    if not fs:
        mp4 = os.path.join(WORK, name, 'green-src.mp4')
        if not os.path.exists(mp4):
            print('  缺绿幕素材: ' + mp4); return
        os.makedirs(srcdir, exist_ok=True)
        subprocess.run(['ffmpeg', '-y', '-v', 'error', '-i', mp4,
                        os.path.join(srcdir, 'f%03d.png')], check=True)
        fs = sorted(glob.glob(os.path.join(srcdir, '*.png')))

    outdir = os.path.join(WORK, name, 'keyed')
    os.makedirs(outdir, exist_ok=True)
    for f in glob.glob(os.path.join(outdir, '*.png')):
        os.remove(f)

    stats = []
    for fp in fs:
        rgb = np.asarray(Image.open(fp).convert('RGB'))
        al, fixed = key_frame(rgb, p)
        stats.append(al.mean())
        Image.fromarray(np.dstack([fixed.astype(np.uint8),
                                   (np.clip(al, 0, 1) * 255).astype(np.uint8)]), 'RGBA').save(
            os.path.join(outdir, os.path.basename(fp)))

    print('  %d 帧  平均 alpha %.3f  (前景占比 %.1f%%)' % (
        len(fs), np.mean(stats), (1 - np.mean(stats)) * 100))

    # 帧号位数自适应
    first = os.path.basename(fs[0])
    pat = 'f%04d.png' if len(first) == 9 else 'f%03d.png'
    out_webm = os.path.join(ANIM, name + '.webm')
    subprocess.run([
        'ffmpeg', '-y', '-v', 'error', '-framerate', '24',
        '-i', os.path.join(outdir, pat),
        '-vf', 'scale=%d:%d:flags=lanczos' % (p['size'], p['size']),
        '-c:v', 'libvpx-vp9', '-pix_fmt', 'yuva420p',
        '-b:v', '0', '-crf', str(p['crf']), '-row-mt', '1', '-auto-alt-ref', '0',
        out_webm], check=True)
    print('  ✓ %s.webm  %.2f MB' % (name, os.path.getsize(out_webm) / 1024 / 1024))


if __name__ == '__main__':
    args = sys.argv[1:]
    keymap = {'--g-lo': ('g_lo', float), '--g-hi': ('g_hi', float),
              '--despill': ('despill', float)}
    kw, names, skip = {}, [], False
    for i, a in enumerate(args):
        if skip:
            skip = False; continue
        if a in keymap:
            k2, conv = keymap[a]
            kw[k2] = conv(args[i + 1]); skip = True; continue
        if a.startswith('--'): continue
        names.append(a)

    for n in (names or ['shy']):
        print('\n[' + n + ']')
        try:
            process(n, **kw)
        except Exception as e:
            import traceback
            print('  x ' + str(e)); traceback.print_exc()
