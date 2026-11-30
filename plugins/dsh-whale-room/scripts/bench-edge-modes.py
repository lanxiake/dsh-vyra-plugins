"""
Edge treatment benchmark: 7 combinations.

Metrics:
  step1    share of boundaries collapsing in <=1px  (jagged edge cause, lower better)
  soft     share in 2-3px                          (healthy AA, higher better)
  wide     share in 4px+                           (over-blurred, lower better)
  fringe   green dominance > 40 on the edge band   (green fringe)
  holes    interior punched out
"""
import os
import sys
import io
import glob
import shutil
import subprocess
import importlib.util

import numpy as np
from PIL import Image, ImageDraw, ImageFont

sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8', errors='replace')

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PROBE = os.path.join(ROOT, '.tmp-check', 'mode-bench')

_spec = importlib.util.spec_from_file_location(
    'mc', os.path.join(ROOT, 'scripts', 'matte-cleanup.py'))
mc = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(mc)

G_LO, G_HI = 15.0, 55.0
MODES = ['raw', 'pure', 'pure+bleed', 'guided', 'guided+bleed',
         'wide+bleed', 'distance+bleed+guided']


def key_frame(rgb):
    a = rgb.astype(np.float64)
    R, G, B = a[:, :, 0], a[:, :, 1], a[:, :, 2]
    green = G - np.maximum(R, B)
    alpha = 1.0 - np.clip((green - G_LO) / (G_HI - G_LO), 0.0, 1.0)
    alpha = alpha * alpha * (3.0 - 2.0 * alpha)

    edge = alpha > 0.002
    if edge.any():
        cap = np.maximum(a[:, :, 0][edge], a[:, :, 2][edge])
        a[:, :, 1][edge] = np.minimum(a[:, :, 1][edge], cap)
    return a, alpha


def gradient_stats(alpha):
    """
    Boundary gradient width, measured along the outward normal only.

    The old version searched a window for >0.9 and <0.1 and would
    pick up interior texture as a transition band, inflating wide% to 65%+.
    """
    H, W = alpha.shape
    widths = []
    for y in range(2, H - 2, 4):
        row = alpha[y]
        prof = (row > 0.5).astype(np.int8)
        d = np.diff(prof)
        for x in np.where(d != 0)[0]:
            if d[x] != -1:          # inside -> outside only
                continue
            xi = x
            while xi > 0 and row[xi] > 0.9:
                xi -= 1
            if row[xi] <= 0.9:
                xi += 1
            xo = x + 1
            while xo < W and row[xo] >= 0.1:
                xo += 1
            if xo >= W:
                continue
            wdt = xo - xi
            if 0 < wdt < 20:
                widths.append(wdt)
    if not widths:
        return 0.0, 0.0, 0.0
    w = np.array(widths)
    return ((w <= 1).mean() * 100,
            ((w >= 2) & (w <= 3)).mean() * 100,
            (w >= 4).mean() * 100)


def measure(rgb, alpha):
    R, G, B = rgb[:, :, 0], rgb[:, :, 1], rgb[:, :, 2]
    g = G - np.maximum(R, B)
    edge = (alpha > 0.05) & (alpha < 0.4)
    inner = mc.edt(alpha > 0.5) > 3
    fringe = (g[edge] > 40).mean() * 100 if edge.sum() > 10 else 0.0
    holes = (alpha[inner] < 0.5).mean() * 100 if inner.sum() > 10 else 0.0
    s1, s2, s3 = gradient_stats(alpha)
    return dict(fringe=fringe, holes=holes, step1=s1, soft=s2, wide=s3)


def main():
    names = [a for a in sys.argv[1:] if not a.startswith('--')] or ['shy', 'idle']
    os.makedirs(PROBE, exist_ok=True)

    per_action = {}
    for name in names:
        d = os.path.join(PROBE, name)
        if os.path.exists(d):
            shutil.rmtree(d)
        os.makedirs(d)
        r = subprocess.run(
            ['ffmpeg', '-y', '-v', 'error', '-i',
             os.path.join(ROOT, 'assets', 'anim', name + '.mp4'),
             os.path.join(d, 's%03d.png')], capture_output=True, text=True)
        if r.returncode != 0:
            print(name, 'decode failed')
            continue
        fs = sorted(glob.glob(os.path.join(d, 's*.png')))
        mid = fs[len(fs) // 2]
        rgb = np.asarray(Image.open(mid).convert('RGB')).astype(np.float64)
        keyed, alpha0 = key_frame(rgb)
        per_action[name] = (rgb, keyed, alpha0)

    print('%-22s %8s %8s %8s %8s %8s' % ('mode', 'step1%', 'soft%', 'wide%', 'fringe%', 'holes%'))
    print('-' * 70)

    for m in MODES:
        row = []
        for name in per_action:
            rgb, keyed, alpha0 = per_action[name]
            try:
                out, a, _ = mc.postprocess(keyed, alpha0, mode=m)
                row.append(measure(out, a))
            except Exception as e:
                print('  %s failed: %s' % (m, e))
                row = []
                break
        if not row:
            continue
        print('%-22s %7.1f%% %7.1f%% %7.1f%% %7.1f%% %7.1f%%' % (
            m,
            np.mean([r['step1'] for r in row]),
            np.mean([r['soft'] for r in row]),
            np.mean([r['wide'] for r in row]),
            np.mean([r['fringe'] for r in row]),
            np.mean([r['holes'] for r in row])))

    print()
    print('step1 lower=better (jagged) | soft higher=better (healthy AA)')
    print('wide lower=better (over-blur) | fringe/holes lower=better')

    # visual comparison on the first action
    name = list(per_action)[0]
    rgb, keyed, alpha0 = per_action[name]
    try:
        font = ImageFont.truetype('C:/Windows/Fonts/msyh.ttc', 13)
    except Exception:
        font = ImageFont.load_default()

    BGS = [('white', (255, 255, 255)), ('black', (0, 0, 0)), ('magenta', (255, 0, 255))]
    CELL = 200
    h, w = alpha0.shape
    y0, y1 = int(h * 0.28), int(h * 0.62)
    x0, x1 = int(w * 0.30), int(w * 0.70)

    sheet = Image.new('RGB', (len(MODES) * (CELL + 5) + 12,
                              len(BGS) * (CELL + 22) + 30), (18, 18, 20))
    dr = ImageDraw.Draw(sheet)

    for r, (bn, bc) in enumerate(BGS):
        for c, m in enumerate(MODES):
            try:
                out, a, _ = mc.postprocess(keyed, alpha0, mode=m)
            except Exception:
                continue
            comp = np.clip(out * a[..., None] +
                           np.array(bc, dtype=np.float64) * (1 - a[..., None]),
                           0, 255).astype(np.uint8)
            im = Image.fromarray(comp).crop((x0, y0, x1, y1))
            im = im.resize((CELL, CELL), Image.NEAREST)
            sheet.paste(im, (8 + c * (CELL + 5), 24 + r * (CELL + 22)))
            if r == 0:
                dr.text((8 + c * (CELL + 5) + 2, 6), m,
                        fill=(255, 210, 130), font=font)
        dr.text((9, 26 + r * (CELL + 22)), bn, fill=(120, 200, 255), font=font)

    p = os.path.join(ROOT, '.tmp-check', 'mode-compare.png')
    sheet.save(p, quality=95)
    print('\n-> ' + p)


if __name__ == '__main__':
    main()
