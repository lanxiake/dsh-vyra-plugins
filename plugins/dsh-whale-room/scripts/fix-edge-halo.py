"""
边缘白雾修复：unpremultiply（反解白底污染）。

问题实测（shy 中间帧）：
    外缘 3px 环带 -> 61.9% 的像素 alpha 在 0.1~0.9（半透明）
    这些半透明像素的 RGB 仍是 (247,249,249)  —— 就是背景白

后果：半透明白叠到任何底色上，都显示为一层白/灰雾。
红底、绿底、黑底上都能看到，这就是「效果不理想」的真实原因。

原理：
    BiRefNet 输出的是「前景概率」，但 RGB 用的还是原图。
    原图边缘是「角色色 × α + 白 × (1-α)」的混合结果。
    alpha 我们已经知道了，所以可以反解：
        c_obj = (c_obs - white × (1-α)) / α
    这样边缘像素恢复成角色本色，而不是白。

    这一步必须在合成前做，做完再叠任何底色都干净。

安全限制：
    · 只在 α ∈ (0.02, 0.98) 的边缘带做，内部不动
    · 反解结果钳到 [0,255]，避免过冲
    · α 太小时除法不稳定，跳过（那些像素本来就该透明）
"""
import numpy as np
from PIL import Image
import subprocess, os, sys, io, glob

sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8', errors='replace')
ROOT = r'E:\my-project\dsh-vyra-plugins\plugins\dsh-whale-room'
ANIM = os.path.join(ROOT, 'assets', 'anim')
WORK = os.path.join(ROOT, '.anim-build')

BG = 250.0        # 原图背景白（实测 247~251）
ALPHA_MIN = 0.04  # 低于此值反解不稳定，直接当透明


def unpremultiply(rgb, alpha, bg=BG):
    """
    反解白底：c_obj = (c_obs - bg*(1-α)) / α
    返回新的 RGB（alpha 不变）。
    """
    out = rgb.astype(np.float64).copy()
    a = alpha.astype(np.float64)

    # 只处理边缘带
    band = (a > ALPHA_MIN) & (a < 0.985)
    if not band.any():
        return out

    ab = np.maximum(a[band], ALPHA_MIN)[:, None]
    cb = out[band]
    solved = (cb - bg * (1.0 - ab)) / ab
    out[band] = np.clip(solved, 0.0, 255.0)
    return out


def process(name, out_size=512, crf=30):
    d = os.path.join(WORK, name, 'gpu')
    fs = sorted(glob.glob(os.path.join(d, '*.png')))
    if not fs:
        print('  缺 gpu 结果'); return

    outdir = os.path.join(WORK, name, 'unpremul')
    os.makedirs(outdir, exist_ok=True)
    for f in glob.glob(os.path.join(outdir, '*.png')):
        os.remove(f)

    for fp in fs:
        arr = np.asarray(Image.open(fp).convert('RGBA'))
        rgb = arr[:, :, :3]
        al = arr[:, :, 3] / 255.0
        fixed = unpremultiply(rgb, al)
        Image.fromarray(np.dstack([fixed.astype(np.uint8),
                                   arr[:, :, 3]]), 'RGBA').save(
            os.path.join(outdir, os.path.basename(fp)))

    # 用 4 位帧号兼容两种命名
    first = os.path.basename(fs[0])
    pat = 'f%04d.png' if len(first) == 9 else 'f%03d.png'
    out_webm = os.path.join(ANIM, name + '.webm')
    subprocess.run([
        'ffmpeg', '-y', '-v', 'error', '-framerate', '24',
        '-i', os.path.join(outdir, pat),
        '-vf', 'scale=%d:%d:flags=lanczos' % (out_size, out_size),
        '-c:v', 'libvpx-vp9', '-pix_fmt', 'yuva420p',
        '-b:v', '0', '-crf', str(crf), '-row-mt', '1', '-auto-alt-ref', '0',
        out_webm], check=True)
    print('  ✓ %s.webm  %.2f MB' % (name, os.path.getsize(out_webm) / 1024 / 1024))


if __name__ == '__main__':
    names = [a for a in sys.argv[1:] if not a.startswith('--')]
    for n in (names or ['shy']):
        print('\n[' + n + ']')
        try:
            process(n)
        except Exception as e:
            import traceback
            print('  x ' + str(e)); traceback.print_exc()
