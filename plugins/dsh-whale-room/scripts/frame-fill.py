"""对比所有已生成动作的构图占用：角色在画框里占了多满。

## 为什么单独量这一项

"H3 出来的角色比参考图更大" 这件事，光看单条片子的指标发现不了——
每一条自己看都"头顶没贴边"，只有把它们**排在一起比**才看得出来。

量的是：内容包围盒的最大高度 ÷ 画框高度。这个数越大，说明 H3 把角色画得越满。
一旦接近 0.95，任何往上冲的动作都必然出框。

用法：
    python scripts/frame-fill.py [动作...]
"""
import os
import sys
import io
import glob
import subprocess
import tempfile

import numpy as np
from PIL import Image

sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8', errors='replace')

PLUGIN = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ANIM = os.path.join(PLUGIN, 'assets', 'anim')

# 白底：亮度阈值，白底约 250+，角色最深 ~30
BG_LUM = 236.0


def detect_pad(frame):
    """四角均值 → 判断这是白底还是绿幕。返回 (pad_rgb, is_green)。"""
    h, w, _ = frame.shape
    k = 8
    corners = np.concatenate([
        frame[:k, :k].reshape(-1, 3), frame[:k, -k:].reshape(-1, 3),
        frame[-k:, :k].reshape(-1, 3), frame[-k:, -k:].reshape(-1, 3)])
    c = corners.mean(axis=0)
    is_green = bool(c[1] - max(c[0], c[2]) > 60)
    return c, is_green


def content_mask(frame):
    """
    内容掩码。两种底分别处理：

      白底 —— 亮度 < 236
      绿幕 —— 离四角绿色足够远（用距离而不是绿度，
              因为角色身上可能有偏绿的装饰，但不会有"四角那种绿"）
    """
    pad, is_green = detect_pad(frame)
    if is_green:
        d = np.sqrt(((frame - pad) ** 2).sum(axis=2))
        return d > 60
    lum = frame @ np.array([0.299, 0.587, 0.114], dtype=np.float32)
    return lum < BG_LUM


def measure(path, every=8):
    tmp = tempfile.mkdtemp(prefix='fill-')
    subprocess.run(['ffmpeg', '-y', '-v', 'error', '-i', path,
                    '-vf', 'select=not(mod(n\\,%d))' % every, '-vsync', '0',
                    os.path.join(tmp, 'f%04d.png')], check=True)
    files = sorted(glob.glob(os.path.join(tmp, '*.png')))
    hs, tops, bots = [], [], []
    for f in files:
        im = np.asarray(Image.open(f).convert('RGB')).astype(np.float32)
        fg = content_mask(im)
        ys, xs = np.where(fg)
        if len(ys) == 0:
            continue
        hs.append(int(ys.max() - ys.min() + 1))
        tops.append(int(ys.min()))
        bots.append(int(im.shape[0] - 1 - ys.max()))
    for f in files:
        os.remove(f)
    os.rmdir(tmp)
    if not hs:
        return None
    return dict(h_max=max(hs), h_min=min(hs), top=min(tops), bottom=min(bots),
                fill=max(hs) / 512.0)


def main():
    args = [a for a in sys.argv[1:] if not a.startswith('--')]
    if args:
        # 参数可以是动作名（自动补 .mp4/.webm）也可以是完整路径
        paths = []
        for a in args:
            if os.path.exists(a):
                paths.append(a)
            elif os.path.exists(os.path.join(ANIM, a + '.mp4')):
                paths.append(os.path.join(ANIM, a + '.mp4'))
            else:
                paths.append(a)  # 让下面的存在性检查报出来
    else:
        paths = sorted(glob.glob(os.path.join(ANIM, '*.mp4')))
    rows = []
    for p in paths:
        if not os.path.exists(p):
            print('缺: %s' % p)
            continue
        r = measure(p)
        if r is None:
            print('%-16s 量不出内容' % os.path.basename(p))
            continue
        rows.append((os.path.basename(p)[:-4], r))

    print('%-18s %6s %6s %6s %7s %s' % ('动作', '高max', '高min', '顶边距', '占用', '风险'))
    print('-' * 68)
    for name, r in rows:
        risk = ''
        if r['fill'] >= 0.96:
            risk = '★★ 满框，往上动必出框'
        elif r['fill'] >= 0.92:
            risk = '★ 偏满'
        elif r['top'] <= 3:
            risk = '顶边贴死'
        print('%-18s %6d %6d %6d %6.1f%% %s'
              % (name, r['h_max'], r['h_min'], r['top'], r['fill'] * 100, risk))

    if rows:
        fills = [r['fill'] for _, r in rows]
        print('\n占用 中位 %.1f%%  最大 %.1f%%  最小 %.1f%%'
              % (np.median(fills) * 100, max(fills) * 100, min(fills) * 100))
        worst = max(rows, key=lambda x: x[1]['fill'])
        print('最满: %s (%.1f%%)' % (worst[0], worst[1]['fill'] * 100))


if __name__ == '__main__':
    main()
