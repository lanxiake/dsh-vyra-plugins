"""
把绿底归一成精确纯色 —— 让抠图有一个确定的靶子。

## 为什么必须做（实测数据）

H3 画出来的绿底是「一片差不多的绿」，不是 `#00FF00`：

    nod.mp4 四角   (104.6,235.6,137.6) (106.8,236.8,138.1)
                   (105.0,236.0,138.0) (107.2,236.9,139.0)
                   离纯绿 175

好消息是它**很均匀**（四角漂移 1.1、背景内标准差 0.032），
坏消息是它离纯绿有 175 —— 下游如果按 `#00FF00` 设容差，整片底都抠不掉。

## 做法：按"绿度"重映射，不动角色

逐像素算 `greenness = (G - max(R,B)) / 120`，然后：

    greenness ≥ BG_THRESH        → 硬铺纯绿（背景）
    EDGE_LO ≤ greenness < BG_THRESH → 按比例在「角色色」和纯绿之间插值（过渡带）
    greenness < EDGE_LO          → 原样保留（角色本体）

这样：
  · 底变成**精确** `#00FF00`，抠图容差可以设得很紧、很安全
  · 角色的绿度到不了 EDGE_LO（选色时实测离绿 200），所以一个像素都不动
  · 边缘按绿度连续插值，抗锯齿不会变成硬齿

## 为什么按绿度、不按键色距离

距离判断要求"底色是某个已知值"，而底本来就不纯，那就得先猜一个值。
绿度是**相对量**（G 比 R/B 高多少），底不纯但仍然是绿，绿度照样够高。
角色是深蓝+白+金，任何颜色的绿度都远低于底色。

用法：
    python scripts/normalize-key.py            # 处理 assets/anim 下所有 mp4
    python scripts/normalize-key.py nod yawn
    python scripts/normalize-key.py --in-place
"""
import os
import sys
import io
import glob
import shutil
import argparse
import subprocess
import tempfile

import numpy as np
from PIL import Image

sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8', errors='replace')

PLUGIN = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ANIM = os.path.join(PLUGIN, 'assets', 'anim')
OUT = os.path.join(PLUGIN, '.bench', 'normalized')

PURE = np.array([0, 255, 0], dtype=np.float32)
FPS = 24

# 「这是绿底」的弱判据：G 比 max(R,B) 至少高这么多。
# 实测：白底 0，淡绿（真绿幕）63，标准绿 126，角色 < 20。
GREEN_MIN = 30
# 「这个像素就是背景，直接铺纯绿」的强判据。
# 淡绿底 G 只高出 63，所以不能定太高，否则浅绿片子的底抠不掉。
BG_GREEN = 46
# 过渡带下沿：低于它完全不动（保护角色）
EDGE_LO = 14


def green_delta(rgb):
    """G 比 max(R,B) 高多少（原始 0~255 刻度）。"""
    g = rgb[:, :, 1]
    other = np.maximum(rgb[:, :, 0], rgb[:, :, 2])
    return g - other


def is_key_clip(rgb):
    """
    判断这条片子是不是绿幕。

    用**弱判据**（绿倾向占比），不是饱和绿：idle-cold 的底是淡绿 (170,238,175)，
    G 只比 R/B 高 63，用饱和阈值会误判成白底、被整条跳过，素材就白跑了。
    """
    d = green_delta(rgb)
    return float((d >= GREEN_MIN).mean()) > 0.15


def normalize_frame(rgb, key=None):
    """
    按「绿倾向」归一到纯 #00FF00。

    三层：
      ① delta ≥ BG_GREEN        → 硬铺纯绿（背景）
      ② EDGE_LO ≤ delta < BG    → 按比例向纯绿插值（抗锯齿过渡带）
      ③ delta < EDGE_LO         → 一个像素都不动（角色本体）

    角色是深蓝+白+金，delta 通常 < 20，所以 ③ 能保证衣服不被染色。
    淡绿底（delta 63）落在 ① 里，能正确铺成纯绿。
    """
    d = green_delta(rgb)
    out = rgb.copy()

    bg = d >= BG_GREEN
    out[bg] = PURE

    edge = (d >= EDGE_LO) & ~bg
    if edge.any():
        t = (d[edge] - EDGE_LO) / (BG_GREEN - EDGE_LO)
        out[edge] = rgb[edge] * (1 - t[:, None]) + PURE * t[:, None]

    return out, float(bg.mean())


def normalize_one(src, dst):
    tmp = tempfile.mkdtemp(prefix='norm-')
    subprocess.run(['ffmpeg', '-y', '-v', 'error', '-i', src,
                    os.path.join(tmp, 'f%04d.png')], check=True)
    files = sorted(glob.glob(os.path.join(tmp, '*.png')))
    if not files:
        raise RuntimeError('解不出帧: ' + src)

    outdir = os.path.join(tmp, 'out')
    os.makedirs(outdir, exist_ok=True)
    bg_pcts = []
    # 是否绿幕片，用首帧判断一次，全片共用
    first = np.asarray(Image.open(files[0]).convert('RGB')).astype(np.float32)
    if not is_key_clip(first):
        print('    跳过（不是绿幕片）')
        return None
    for f in files:
        rgb = np.asarray(Image.open(f).convert('RGB')).astype(np.float32)
        out, pct = normalize_frame(rgb, True)
        bg_pcts.append(pct)
        Image.fromarray(np.clip(out, 0, 255).astype(np.uint8)).save(
            os.path.join(outdir, os.path.basename(f)))

    os.makedirs(os.path.dirname(dst), exist_ok=True)
    subprocess.run([
        'ffmpeg', '-y', '-v', 'error', '-framerate', str(FPS),
        '-i', os.path.join(outdir, 'f%04d.png'),
        '-c:v', 'libx264', '-crf', '16', '-pix_fmt', 'yuv420p',
        '-movflags', '+faststart', dst], check=True)
    shutil.rmtree(tmp, ignore_errors=True)
    return dict(bg_pct=float(np.mean(bg_pcts)) * 100,
                bg_min=float(np.min(bg_pcts)) * 100,
                bg_max=float(np.max(bg_pcts)) * 100)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('names', nargs='*')
    ap.add_argument('--in-place', action='store_true')
    args = ap.parse_args()

    if args.names:
        paths = []
        for n in args.names:
            p = n if os.path.exists(n) else os.path.join(ANIM, n + '.mp4')
            if os.path.exists(p):
                paths.append(p)
            else:
                print('缺: ' + n)
    else:
        paths = sorted(glob.glob(os.path.join(ANIM, '*.mp4')))

    if not paths:
        raise SystemExit('没有可处理的 mp4')

    print('归一绿底 → 纯 #00FF00，%d 条' % len(paths))
    for p in paths:
        name = os.path.basename(p)[:-4]
        dst = p if args.in_place else os.path.join(OUT, name + '.mp4')
        try:
            r = normalize_one(p, dst)
            if r is None:
                print('  %-18s · 非绿幕片，跳过' % name)
                continue
            print('  %-18s 背景 %.1f%% (%.1f~%.1f)'
                  % (name, r['bg_pct'], r['bg_min'], r['bg_max']))
        except Exception as e:
            print('  %-18s ✗ %s' % (name, e))

    if not args.in_place:
        print('\n输出: %s（确认后 --in-place）' % OUT)


if __name__ == '__main__':
    main()
