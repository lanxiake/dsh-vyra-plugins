"""
成品体检：把 webm 按客户端 shader 的真实规则复现一遍，看看抠出来长什么样。

## 为什么要单独一个工具

`build-assets.py` 的闸门只看"背景是不是洋红""角色占比是否合理"两个数。
这两个数都过了，画面仍可能：
  · 角色内部被挖出洞（白围裙、白蕾丝被打穿）
  · 边缘残留一圈粉边（色键没反解干净）
  · 白色的衣服被当成背景吃掉

这些只有把像素**按 shader 的公式还原一遍**才看得见。

## shader 的真实规则（必须与 video-character.js 一致）

    keyness = min(min(r, b), 1 - g)        // r/g/b 归一化到 0~1
    if (keyness > 0.85) discard            // 背景
    if (keyness > 0.5) alpha *= (0.85 - keyness) / 0.35
    else alpha *= 1

用法：
    python scripts/verify-clip.py <动作名或webm> [--sheet 输出.png]
"""
import os
import sys
import io
import glob
import json
import subprocess
import tempfile

import numpy as np
from PIL import Image

sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8', errors='replace')

PLUGIN = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ANIM = os.path.join(PLUGIN, 'assets', 'anim')


def resolve(target):
    if os.path.exists(target):
        return target
    p = os.path.join(ANIM, target + '.webm')
    if os.path.exists(p):
        return p
    raise SystemExit('找不到: ' + target)


def decode(path, max_frames=24):
    tmp = tempfile.mkdtemp(prefix='verify-')
    subprocess.run(['ffmpeg', '-y', '-v', 'error', '-i', path,
                    os.path.join(tmp, 'f%04d.png')], check=True)
    files = sorted(glob.glob(os.path.join(tmp, '*.png')))
    if len(files) > max_frames:
        idx = np.linspace(0, len(files) - 1, max_frames).round().astype(int)
        files = [files[i] for i in idx]
    out = [np.asarray(Image.open(f).convert('RGB')).astype(np.float32) / 255.0
           for f in files]
    for f in glob.glob(os.path.join(tmp, '*.png')):
        os.remove(f)
    os.rmdir(tmp)
    return out


def shader_alpha(rgb):
    """复现 video-character.js 的色键公式。返回 (alpha, keyness)。"""
    r, g, b = rgb[:, :, 0], rgb[:, :, 1], rgb[:, :, 2]
    keyness = np.minimum(np.minimum(r, b), 1.0 - g)
    a = np.ones_like(keyness)
    mid = (keyness > 0.5) & (keyness <= 0.85)
    a[mid] = (0.85 - keyness[mid]) / 0.35
    a[keyness > 0.85] = 0.0
    return a, keyness


def unmultiply(rgb, a):
    """把洋红混进来的部分反解掉，恢复角色本色（shader 不做这步，
    但检查"颜色对不对"必须反解，否则看到的全是粉色）。"""
    key = np.array([1.0, 0.0, 1.0], dtype=np.float32)
    aa = np.maximum(a[:, :, None], 1e-4)
    out = (rgb - key * (1.0 - a[:, :, None])) / aa
    return np.clip(out, 0.0, 1.0)


def analyze(frames):
    stats = []
    for rgb in frames:
        a, k = shader_alpha(rgb)
        op = float((a > 0.9).mean())
        semi = float(((a > 0.05) & (a < 0.9)).mean())
        clear = float((a <= 0.05).mean())

        # 反解后的颜色里，"粉边"= 明显偏品红（R、B 都高且 G 低）
        clean = unmultiply(rgb, a)
        edge = (a > 0.05) & (a < 0.9)
        if edge.any():
            e = clean[edge]
            pinkness = float(np.mean(np.minimum(e[:, 0], e[:, 2]) - e[:, 1]))
        else:
            pinkness = 0.0

        # 角色内部是否被挖洞：把不透明区做一次填洞，差的像素就是洞
        solid = a > 0.5
        holes = 0
        if solid.sum() > 100:
            ys, xs = np.where(solid)
            y0, y1, x0, x1 = ys.min(), ys.max(), xs.min(), xs.max()
            sub = solid[y0:y1 + 1, x0:x1 + 1]
            filled = _fill_holes(sub)
            holes = int((filled & ~sub).sum())

        stats.append(dict(opaque=op, semi=semi, clear=clear,
                          pinkness=pinkness, holes=holes))
    return stats


def _fill_holes(mask):
    """从边界泛洪，走不到的背景就是洞。"""
    H, W = mask.shape
    free = ~mask
    seen = np.zeros((H, W), bool)
    stack = []
    for x in range(W):
        if free[0, x]: stack.append((0, x))
        if free[H - 1, x]: stack.append((H - 1, x))
    for y in range(H):
        if free[y, 0]: stack.append((y, 0))
        if free[y, W - 1]: stack.append((y, W - 1))
    while stack:
        y, x = stack.pop()
        if y < 0 or y >= H or x < 0 or x >= W:
            continue
        if seen[y, x] or not free[y, x]:
            continue
        seen[y, x] = True
        stack.extend(((y + 1, x), (y - 1, x), (y, x + 1), (y, x - 1)))
    return ~seen | mask


def contact_sheet(frames, path, cols=5):
    """按 shader 规则合成到棋盘格背景上——这是唯一能看出抠图对不对的看片方式。"""
    n = min(len(frames), cols * 2)
    tiles = []
    for rgb in frames[:n]:
        a, _ = shader_alpha(rgb)
        clean = unmultiply(rgb, a)
        H, W, _ = clean.shape
        # 棋盘格：透明区显示成格子，一眼能看出哪些像素没抠掉
        yy, xx = np.mgrid[0:H, 0:W]
        checker = np.where(((yy // 16) + (xx // 16)) % 2 == 0, 0.82, 0.62)
        bg = np.stack([checker, checker, checker], axis=2).astype(np.float32)
        comp = clean * a[:, :, None] + bg * (1 - a[:, :, None])
        tiles.append((comp * 255).astype(np.uint8))

    th = tiles[0].shape[0]
    rows = (len(tiles) + cols - 1) // cols
    sheet = np.zeros((rows * th, cols * th, 3), np.uint8)
    for i, t in enumerate(tiles):
        r, c = divmod(i, cols)
        sheet[r * th:(r + 1) * th, c * th:(c + 1) * th] = t
    Image.fromarray(sheet).save(path)
    return path


def main():
    args = [a for a in sys.argv[1:] if not a.startswith('--')]
    if not args:
        raise SystemExit('用法: python scripts/verify-clip.py <动作名|webm> [--sheet 输出.png]')
    target = args[0]
    path = resolve(target)
    frames = decode(path)
    stats = analyze(frames)

    op = np.mean([s['opaque'] for s in stats]) * 100
    semi = np.mean([s['semi'] for s in stats]) * 100
    clr = np.mean([s['clear'] for s in stats]) * 100
    pink = np.mean([s['pinkness'] for s in stats])
    holes = max(s['holes'] for s in stats)

    print('\n=== %s ===' % os.path.basename(path))
    print('  不透明 %.1f%%   半透明边缘 %.2f%%   全透明 %.1f%%' % (op, semi, clr))
    print('  边缘粉色残留 %.3f  %s' % (pink, '✓' if pink < 0.08 else '✗ 偏粉'))
    print('  角色内部空洞 %d px  %s' % (holes, '✓' if holes < 400 else '✗ 被打穿'))

    flags = []
    if op < 12: flags.append('角色几乎没了')
    if op > 75: flags.append('角色过大/爆框')
    if pink >= 0.08: flags.append('边缘偏粉')
    if holes >= 400: flags.append('内部被挖洞')
    print('  判定 %s %s' % ('OK' if not flags else 'CHECK',
                           ('← ' + '；'.join(flags)) if flags else ''))

    si = sys.argv.index('--sheet') if '--sheet' in sys.argv else -1
    out = sys.argv[si + 1] if si > 0 else os.path.join(
        PLUGIN, '.bench', (os.path.basename(path)[:-5] + '-verify.png'))
    os.makedirs(os.path.dirname(out), exist_ok=True)
    contact_sheet(frames, out)
    print('  看片 → %s' % out)


if __name__ == '__main__':
    main()
