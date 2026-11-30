"""
空洞定性分析 —— 区分「真实的缝隙」和「被挖穿的衣料」。

## 为什么需要这个

`verify-clip.py` 报的「内部空洞 N px」是个**没有方向的数字**：
手臂内侧的透空、尾巴与裙摆之间的缝、以及白围裙被挖穿，
三者在像素数上可能完全一样。只看数字无法判断，而误判的代价很大：

  · 把真实缝隙当成"打穿"去调参 → 越调越保守，缝隙永远抠不干净
  · 把打穿当成"真实缝隙"放过 → 素材上桌宠的围裙上有个洞

## 判据（几何 + 位置，不靠颜色）

按连通块逐个判。先算角色内容的包围盒，再把包围盒中央区域划成**躯干保护区**
（围裙、蕾丝、胸前装饰都在这里）：

  1. 块在躯干保护区内、且面积 > TRUNK_AREA_PX
     → **打穿**（衣料被当背景挖掉了，这是必须修的错误）

  2. 块贴着内容包围盒的外边缘
     → **轮廓缺口**（抠图在边界上的正常不精确，不影响观感）

  3. 其余（躯干外，或细长/小块）
     → **真实缝隙**（手臂内侧、腿之间、尾巴与裙摆之间的缝）

用法：
    python scripts/analyze-holes.py idle heart-hands
    python scripts/analyze-holes.py --all
"""
import os
import sys
import io
import glob
import json
import subprocess
import tempfile
from collections import deque

import numpy as np
from PIL import Image

sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8', errors='replace')

PLUGIN = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ANIM = os.path.join(PLUGIN, 'assets', 'anim')

# 躯干保护区（相对内容包围盒的归一化坐标）
# 依据：Q 版三头身，头占上 1/3，躯干+裙摆占中下 2/3，手臂在两侧之外
TRUNK = dict(x0=0.32, x1=0.68, y0=0.30, y1=0.84)
TRUNK_AREA_PX = 260        # 保护区内超过这个面积就算打穿
SLIVER_RATIO = 3.0         # 长宽比超过这个算细长（真实缝隙的典型形状）


def load_frames(path, max_frames=8):
    tmp = tempfile.mkdtemp(prefix='holes-')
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
    """复现 video-character.js 的色键公式。"""
    r, g, b = rgb[:, :, 0], rgb[:, :, 1], rgb[:, :, 2]
    keyness = np.minimum(np.minimum(r, b), 1.0 - g)
    a = np.ones_like(keyness)
    mid = (keyness > 0.5) & (keyness <= 0.85)
    a[mid] = (0.85 - keyness[mid]) / 0.35
    a[keyness > 0.85] = 0.0
    return a


def find_holes(solid):
    """内部空洞 = 不属于实体、且从画面边界走不到的区域。"""
    H, W = solid.shape
    free = ~solid
    seen = np.zeros((H, W), bool)
    stack = []
    for x in range(W):
        if free[0, x]:
            stack.append((0, x))
        if free[H - 1, x]:
            stack.append((H - 1, x))
    for y in range(H):
        if free[y, 0]:
            stack.append((y, 0))
        if free[y, W - 1]:
            stack.append((y, W - 1))
    while stack:
        y, x = stack.pop()
        if y < 0 or y >= H or x < 0 or x >= W or seen[y, x] or not free[y, x]:
            continue
        seen[y, x] = True
        stack.extend(((y + 1, x), (y - 1, x), (y, x + 1), (y, x - 1)))
    return free & ~seen


def components(mask, min_area=30):
    H, W = mask.shape
    seen = np.zeros((H, W), bool)
    out = []
    for sy, sx in zip(*np.where(mask)):
        if seen[sy, sx]:
            continue
        q = deque([(sy, sx)])
        seen[sy, sx] = True
        ys, xs = [], []
        while q:
            y, x = q.popleft()
            ys.append(y); xs.append(x)
            for dy, dx in ((1, 0), (-1, 0), (0, 1), (0, -1)):
                ny, nx = y + dy, x + dx
                if 0 <= ny < H and 0 <= nx < W and mask[ny, nx] and not seen[ny, nx]:
                    seen[ny, nx] = True
                    q.append((ny, nx))
        if len(ys) >= min_area:
            out.append((np.array(ys), np.array(xs)))
    return out


def classify(frame):
    """返回这一帧的空洞分类。"""
    a = shader_alpha(frame)
    solid = a > 0.5
    ys, xs = np.where(solid)
    if len(ys) == 0:
        return dict(error='没有实体')
    by0, by1, bx0, bx1 = ys.min(), ys.max(), xs.min(), xs.max()
    bh, bw = by1 - by0 + 1, bx1 - bx0 + 1

    tx0 = bx0 + bw * TRUNK['x0']
    tx1 = bx0 + bw * TRUNK['x1']
    ty0 = by0 + bh * TRUNK['y0']
    ty1 = by0 + bh * TRUNK['y1']

    holes = find_holes(solid)
    comps = components(holes, 30)

    punched, slivers, notches = [], [], []
    for cys, cxs in comps:
        area = len(cys)
        cy, cx = float(cys.mean()), float(cxs.mean())
        h = int(cys.max() - cys.min() + 1)
        w = int(cxs.max() - cxs.min() + 1)
        ratio = max(h, w) / max(1, min(h, w))
        in_trunk = tx0 <= cx <= tx1 and ty0 <= cy <= ty1
        near_edge = (cys.min() <= by0 + 3 or cys.max() >= by1 - 3
                     or cxs.min() <= bx0 + 3 or cxs.max() >= bx1 - 3)
        rec = dict(area=area, cx=int(cx), cy=int(cy), h=h, w=w,
                   ratio=round(float(ratio), 1),
                   rel=(round((cx - bx0) / bw, 3), round((cy - by0) / bh, 3)))
        if in_trunk and area > TRUNK_AREA_PX:
            punched.append(rec)
        elif near_edge:
            notches.append(rec)
        else:
            slivers.append(rec)

    return dict(content_box=(int(bx0), int(by0), int(bx1), int(by1)),
                trunk_box=(int(tx0), int(ty0), int(tx1), int(ty1)),
                total_hole=int(holes.sum()), n_components=len(comps),
                punched=punched, slivers=slivers, notches=notches,
                opaque=float((a > 0.9).mean()))


def report(path, verbose=True):
    frames = load_frames(path)
    worst = 0
    worst_info = None
    for fr in frames:
        r = classify(fr)
        if 'error' in r:
            continue
        if len(r['punched']) > worst:
            worst = len(r['punched'])
            worst_info = r

    if verbose:
        print('\n=== %s ===' % os.path.basename(path))
        r0 = classify(frames[0])
        if 'error' in r0:
            print('  %s' % r0['error'])
            return False
        cb, tb = r0['content_box'], r0['trunk_box']
        print('  内容 x%d~%d y%d~%d   躯干保护区 x%d~%d y%d~%d'
              % (cb[0], cb[2], cb[1], cb[3], tb[0], tb[2], tb[1], tb[3]))
        print('  实体占比 %.1f%%   空洞 %dpx / %d 块'
              % (r0['opaque'] * 100, r0['total_hole'], r0['n_components']))

        if r0['punched']:
            print('  ✗ 躯干内打穿 %d 块:' % len(r0['punched']))
            for p in sorted(r0['punched'], key=lambda x: -x['area'])[:6]:
                print('      %dpx @(%d,%d) %dx%d 比%.1f rel%s'
                      % (p['area'], p['cx'], p['cy'], p['w'], p['h'],
                         p['ratio'], p['rel']))
        else:
            print('  ✓ 躯干保护区内无打穿')

        if r0['slivers']:
            top = sorted(r0['slivers'], key=lambda x: -x['area'])[:4]
            print('  · 缝隙/小缺口 %d 块（正常）: %s'
                  % (len(r0['slivers']),
                     ', '.join('%dpx@%s' % (s['area'], s['rel']) for s in top)))
        if r0['notches']:
            print('  · 轮廓缺口 %d 块（边界不精确，正常）' % len(r0['notches']))
        print('  判定 %s（多帧最差 %d 块打穿）'
              % ('PASS' if worst == 0 else 'FAIL', worst))
    return worst == 0


def main():
    args = [a for a in sys.argv[1:] if not a.startswith('--')]
    if '--json' in sys.argv:
        res = {}
        targets = args or sorted(os.path.basename(p)[:-5] for p in
                                 glob.glob(os.path.join(ANIM, '*.webm'))
                                 if not os.path.basename(p).startswith('_new-'))
        for a in targets:
            p = a if os.path.exists(a) else os.path.join(ANIM, a + '.webm')
            if os.path.exists(p):
                frames = load_frames(p)
                rs = [classify(f) for f in frames]
                rs = [r for r in rs if 'error' not in r]
                res[a] = dict(worst_punched=max((len(r['punched']) for r in rs), default=0),
                              worst_hole=max((r['total_hole'] for r in rs), default=0),
                              opaque=round(float(np.mean([r['opaque'] for r in rs])), 3))
        print(json.dumps(res, indent=2))
        return

    if '--all' in sys.argv:
        args = sorted(os.path.basename(p)[:-5] for p in
                      glob.glob(os.path.join(ANIM, '*.webm'))
                      if not os.path.basename(p).startswith('_new-'))
    if not args:
        raise SystemExit('用法: python scripts/analyze-holes.py <动作...> | --all | --json')

    ok = 0
    for a in args:
        p = a if os.path.exists(a) else os.path.join(ANIM, a + '.webm')
        if not os.path.exists(p):
            print('缺: %s' % a)
            continue
        if report(p):
            ok += 1
    print('\n%d/%d 通过' % (ok, len(args)))


if __name__ == '__main__':
    main()
