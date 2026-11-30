"""
从立绘自动提取切图地标 —— 把「肉眼读数」变成「可量出来的数」。

## 为什么需要这个

`cut_layers_from_illustration` **不用 ML**：每个部件都靠你读出的地标定位，
读错就会被 `CHECK ... FAIL` 拒掉。地标包括：

    samples      头发/皮肤的颜色采样点
    eyes.L/R     { box: [x0,y0,x1,y1], iris: {cx,cy,rx,ry} }
    mouth        { box, cornerL, cornerR }
    frontHair    刘海多边形
    skull        头骨多边形（毛发下的皮肤，不含耳朵）
    shellLower   后发下缘
    skinSeeds    皮肤种子点
    bodySeeds    脖子/衣服种子点
    neckTopY     脖子被抬到下巴后的那行

**人工读数是最贵的一步**，而且我没有视觉能力、读不了图。
但其中大部分**可以用像素分析客观测出来**：

  · 皮肤 / 头发 —— 按色相和饱和度分簇，能分出蓝发、白皮肤、深蓝衣
  · 眼睛 —— 深色（睫毛/瞳孔）与白色的交界区域，按连通域找
  · 嘴 —— 脸部下半的小块非肤色区域
  · 多边形轮廓 —— 用颜色掩码的边界直接生成，不用手点

剩下的（比如"哪块是左眼"）用几何位置判：角色的左 = 观者的右。

## 输出

`iki-char/landmarks.json`，直接可以喂给 cut_layers_from_illustration。
**同时打印一份人可读的核对表**，方便你一眼看出哪项可能错了。

用法：
    python scripts/iki-landmarks.py iki-char/picture.jpg
    python scripts/iki-landmarks.py iki-char/picture.jpg --out iki-char/landmarks.json
"""
import os
import io
import sys
import json
import argparse
from collections import deque

import numpy as np
from PIL import Image

sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8', errors='replace')

CANVAS_W = 1100
GREEN_MIN = 30
MIN_AREA = 40


# ───────────────────────────── 基础工具

def to_canvas(img):
    """缩到 1100 宽（iki 的工作画布），与 view_illustration_grid 一致。"""
    w, h = img.size
    if w == CANVAS_W:
        return img
    nh = int(round(h * CANVAS_W / w))
    return img.resize((CANVAS_W, nh), Image.LANCZOS)


def rgb2hsv(arr):
    a = arr / 255.0
    mx = a.max(axis=2)
    mn = a.min(axis=2)
    df = mx - mn
    h = np.zeros_like(mx)
    m = df > 1e-6
    ri = m & (mx == a[:, :, 0])
    gi = m & (mx == a[:, :, 1])
    bi = m & (mx == a[:, :, 2])
    with np.errstate(invalid="ignore", divide="ignore"):
        h[ri] = (60 * ((a[ri, 1] - a[ri, 2]) / df[ri]) + 360) % 360
        h[gi] = 60 * ((a[gi, 2] - a[gi, 0]) / df[gi]) + 120
        h[bi] = 60 * ((a[bi, 0] - a[bi, 1]) / df[bi]) + 240
    s = np.where(mx > 1e-6, df / np.maximum(mx, 1e-6), 0)
    return h, s, mx


def components(mask, min_area=MIN_AREA):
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
            ys.append(y)
            xs.append(x)
            for dy, dx in ((1, 0), (-1, 0), (0, 1), (0, -1)):
                ny, nx = y + dy, x + dx
                if 0 <= ny < H and 0 <= nx < W and mask[ny, nx] and not seen[ny, nx]:
                    seen[ny, nx] = True
                    q.append((ny, nx))
        if len(ys) >= min_area:
            out.append((np.array(ys), np.array(xs)))
    return out


def bbox(ys, xs):
    return int(xs.min()), int(ys.min()), int(xs.max()), int(ys.max())


def outline_polygon(mask, step=6):
    """
    把掩码转成多边形（沿轮廓等距采点）。
    iki 的 polygon 参数接受 PTS 列表，不需要凸多边形。
    """
    ys, xs = np.where(mask)
    if len(ys) < 20:
        return []
    # 用「每行最左/最右」拼出轮廓，顺时针走一圈
    rows = np.unique(ys)
    left, right = [], []
    for y in rows[::step]:
        cols = np.where(mask[y])[0]
        if len(cols) == 0:
            continue
        left.append([int(cols.min()), int(y)])
        right.append([int(cols.max()), int(y)])
    poly = left + right[::-1]
    return poly


# ───────────────────────────── 主分析

def analyze(path):
    img = to_canvas(Image.open(path).convert('RGB'))
    arr = np.asarray(img).astype(np.float32)
    H, W, _ = arr.shape

    h, s, v = rgb2hsv(arr)
    d = arr[:, :, 1] - np.maximum(arr[:, :, 0], arr[:, :, 2])
    fg = d < GREEN_MIN                    # 角色（非绿幕）
    bg = ~fg

    ys, xs = np.where(fg)
    if len(ys) < 1000:
        raise SystemExit('角色像素太少，这张图可能不是绿底')
    x0, y0, x1, y1 = bbox(ys, xs)
    cw, ch = x1 - x0 + 1, y1 - y0 + 1

    print('画布 %dx%d   角色内容 %dx%d  (x %d..%d, y %d..%d)'
          % (W, H, cw, ch, x0, x1, y0, y1))

    # ① 皮肤：低饱和 + 高明度 OR 暖色调（粉橙）
    skin = fg & (v > 0.62) & (s < 0.42) & ((h < 45) | (h > 330))
    # 白衣服也会落进来，用连通域取「上部最大的那块」当脸
    skin_comps = components(skin, 300)
    if not skin_comps:
        raise SystemExit('找不到皮肤区域')
    # 脸部应该在角色上部：按中心 y 排序
    skin_comps.sort(key=lambda c: c[0].mean())
    head_comp = skin_comps[0]
    hy, hx = head_comp
    hx0, hy0, hx1, hy1 = bbox(hy, hx)
    head_w, head_h = hx1 - hx0 + 1, hy1 - hy0 + 1
    print('脸部皮肤框  x %d..%d  y %d..%d  (%dx%d)'
          % (hx0, hx1, hy0, hy1, head_w, head_h))

    # ② 头发：蓝色簇（色相 190~250，饱和较高）
    hair = fg & (h > 185) & (h < 260) & (s > 0.22)
    hair_frac = float((hair & fg).sum()) / max(1, fg.sum())
    print('蓝色头发占比 %.1f%%' % (hair_frac * 100))

    # ③ 眼睛
    #
    # ⚠ 第一版把「脸框内所有暗块」当眼睛，结果左眼 box 比右眼低了 16px——
    # 因为把眉毛、鼻孔、眼下阴影也算了进去，而且左右取了不同高度的块。
    # 真实角色的双眼**必然在同一水平线上**，可以利用这个约束自我校正：
    #   1. 只在脸框上半找暗块
    #   2. 左右各取「面积最大」的那块（不是任意一块）
    #   3. 用两块的垂直中心求一个共同基线，各自按基线对齐
    face_box = (hx0, hy0, hx1, hy1)
    fx0, fy0, fx1, fy1 = face_box
    sub = np.zeros_like(fg)
    sub[fy0:fy1 + 1, fx0:fx1 + 1] = True

    # 眼睛区域限定在上半脸偏下（Q 版眼睛常在心口线上方）
    upper = np.zeros_like(fg)
    upper[fy0 + int(head_h * 0.18):fy0 + int(head_h * 0.72), fx0:fx1 + 1] = True

    dark = fg & (v < 0.40) & upper
    eye_comps = components(dark, 150)
    mid_x = (fx0 + fx1) / 2
    right_side = [c for c in eye_comps if c[1].mean() > mid_x]   # 观者右 = 角色左
    left_side = [c for c in eye_comps if c[1].mean() <= mid_x]

    # 虹膜：脸内的蓝色圆块
    iris_mask = fg & sub & upper & (s > 0.30) & (v > 0.25) & (v < 0.90) \
        & (h > 175) & (h < 265)
    iris_comps = components(iris_mask, 60)
    iris_right = [c for c in iris_comps if c[1].mean() > mid_x]
    iris_left = [c for c in iris_comps if c[1].mean() <= mid_x]

    eyes = {}
    if right_side and left_side:
        # 各取面积最大的那块
        e_R = max(right_side, key=lambda c: len(c[0]))   # 观者右 = 角色左 eye_L
        e_L = max(left_side, key=lambda c: len(c[0]))    # 观者左 = 角色右 eye_R
        i_R = max(iris_right, key=lambda c: len(c[0])) if iris_right else None
        i_L = max(iris_left, key=lambda c: len(c[0])) if iris_left else None

        # 共同基线：两块中心的平均 y
        base_y = (float(e_R[0].mean()) + float(e_L[0].mean())) / 2
        for side, e, ir in (('L', e_R, i_R), ('R', e_L, i_L)):
            ex0, ey0, ex1, ey1 = bbox(*e)
            eh = ey1 - ey0 + 1
            # 按基线重新对齐纵向范围，保留原始高度
            ncy = int(round(base_y))
            ey0n = ncy - eh // 2
            ey1n = ey0n + eh - 1
            if ir is not None:
                iy, ix = ir
                icx, icy = float(ix.mean()), float(iy.mean())
                irx = float((ix.max() - ix.min() + 1) / 2)
                iry = float((iy.max() - iy.min() + 1) / 2)
                # 虹膜中心也按基线校正
                icy = base_y
            else:
                icx = (ex0 + ex1) / 2
                icy = base_y
                irx = (ex1 - ex0 + 1) * 0.28
                iry = (ey1n - ey0n + 1) * 0.32
            eyes[side] = {
                'box': [ex0, ey0n, ex1, ey1n],
                'iris': {'cx': round(icx, 1), 'cy': round(icy, 1),
                         'rx': round(irx, 1), 'ry': round(iry, 1)},
            }
        cw_L = eyes['L']['box'][2] - eyes['L']['box'][0] + 1
        cw_R = eyes['R']['box'][2] - eyes['R']['box'][0] + 1
        print('眼睛  L(观者右) box=%s (宽%d)   R(观者左) box=%s (宽%d)'
              % (eyes['L']['box'], cw_L, eyes['R']['box'], cw_R))
        print('      共同基线 y=%.1f   两眼宽度差 %d px'
              % (base_y, abs(cw_L - cw_R)))
    else:
        print('⚠ 眼睛没找到（右侧暗块 %d，左侧暗块 %d）'
              % (len(right_side), len(left_side)))

    # ④ 嘴：脸下半的小块非肤色
    lower = np.zeros_like(fg)
    lower[fy0 + int(head_h * 0.55):fy1 + 1, fx0:fx1 + 1] = True
    mouth_mask = fg & lower & ((v < 0.55) | (s > 0.45))
    mcomps = components(mouth_mask, 60)
    mouth = None
    if mcomps:
        mcomps.sort(key=lambda c: -len(c[0]))
        my, mx = mcomps[0]
        mx0, my0, mx1, my1 = bbox(my, mx)
        mouth = {
            'box': [mx0, my0, mx1, my1],
            'cornerL': [mx0, (my0 + my1) // 2],
            'cornerR': [mx1, (my0 + my1) // 2],
        }
        print('嘴  box=%s' % (mouth['box'],))
    else:
        print('⚠ 嘴没找到')

    # ⑤ 多边形：头发前部 / 头骨 / 后发下缘
    face_poly = outline_polygon(
        fg & sub & ((h > 185) & (h < 260) | (v > 0.6)) & (s < 0.5), step=8)
    # 头骨 ≈ 脸框向上扩到头顶
    skull_y0 = max(0, hy0 - int(head_h * 0.45))
    skull_poly = [
        [hx0, skull_y0], [hx1, skull_y0], [hx1, hy1 + int(head_h * 0.3)],
        [hx0, hy1 + int(head_h * 0.3)],
    ]

    # ⑥ 后发下缘：头发掩码的最下行
    hair_ys = np.where(hair)[0]
    shell_bottom = int(hair_ys.max()) if len(hair_ys) else y1
    shell_lower = [[x0, shell_bottom // 2], [x1, shell_bottom // 2],
                   [x0, shell_bottom], [x1, shell_bottom]]
    # iki 要求 x 严格递增 → 只给两个点
    shell_lower = [[x0, shell_bottom], [x1, shell_bottom]]

    # ⑦ 采样点
    def sample_points(mask, n=3):
        cs = components(mask, 200)
        cs.sort(key=lambda c: -len(c[0]))
        pts = []
        for cy, cx in cs[:n]:
            # 取块内最靠中间的点
            mcy, mcx = int(cy.mean()), int(cx.mean())
            pts.append([mcx, mcy])
        return pts

    hair_pts = sample_points(hair, 3)
    skin_pts = sample_points(skin & sub, 3)
    # 身体种子：颈部和衣服（蓝白但不属于头发的下部）
    body_zone = np.zeros_like(fg)
    body_zone[hy1:y1 + 1, x0:x1 + 1] = True
    body_pts = sample_points(fg & body_zone & ~skin, 3)

    neck_top = int(hy1 - head_h * 0.02)

    # ⑧ 刘海多边形：脸部上 1/3 的蓝色头发
    bang_zone = np.zeros_like(fg)
    bang_zone[skull_y0:hy0 + int(head_h * 0.5), hx0:hx1 + 1] = True
    bang_poly = outline_polygon(hair & bang_zone, step=10)
    if len(bang_poly) < 3:
        bang_poly = [[hx0, skull_y0], [hx1, skull_y0],
                     [hx1, hy0 + int(head_h * 0.35)], [hx0, hy0 + int(head_h * 0.35)]]

    landmarks = {
        'samples': {
            'hair': {'base': hair_pts},
            'skin': {'base': skin_pts},
        },
        'eyes': eyes,
        'mouth': mouth,
        'frontHair': bang_poly,
        'skull': skull_poly,
        'shellLower': shell_lower,
        'skinSeeds': skin_pts[:2] if len(skin_pts) >= 2 else [[(hx0 + hx1) // 2, hy1 - 10]],
        'bodySeeds': body_pts if body_pts else [[(x0 + x1) // 2, y0 + int(ch * 0.62)]],
        'neckTopY': neck_top,
    }

    print()
    print('采样点  头发 %s' % hair_pts)
    print('        皮肤 %s' % skin_pts)
    print('        身体 %s' % body_pts)
    print('刘海多边形 %d 点   头骨 %d 点   后发下缘 %d 点'
          % (len(bang_poly), len(skull_poly), len(shell_lower)))
    print('neckTopY %d' % neck_top)

    missing = []
    if not eyes:
        missing.append('eyes')
    if not mouth:
        missing.append('mouth')
    if not hair_pts:
        missing.append('samples.hair')
    if not skin_pts:
        missing.append('samples.skin')
    if missing:
        print('\n⚠ 缺必需地标: %s' % ', '.join(missing))
    else:
        print('\n✓ 必需地标齐了')

    return landmarks, dict(H=H, W=W, content=(x0, y0, x1, y1), head=(hx0, hy0, hx1, hy1))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('image', nargs='?', default='iki-char/picture.jpg')
    ap.add_argument('--out', default='iki-char/landmarks.json')
    args = ap.parse_args()

    root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    p = args.image if os.path.exists(args.image) else os.path.join(root, args.image)
    if not os.path.exists(p):
        raise SystemExit('找不到图: ' + p)

    lm, info = analyze(p)

    out = args.out if os.path.isabs(args.out) else os.path.join(root, args.out)
    os.makedirs(os.path.dirname(out), exist_ok=True)
    with open(out, 'w', encoding='utf-8') as f:
        json.dump(lm, f, ensure_ascii=False, indent=2)
    print('\n已写出 → %s' % out)
    print('（这是自动估算，切图层前建议先看一眼 grid 图核对眼睛和嘴的位置）')


if __name__ == '__main__':
    main()
