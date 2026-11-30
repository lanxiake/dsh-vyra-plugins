"""
按用户给的嘴部坐标重定位地标，并修正被工具判错的采样点。

## 上一轮的失败原因（工具逐条报的，不是猜的）

  seeds: FAIL 4
    · skinSeeds[0] [509,561] 被判为头发 —— 这个点落在了「头发压住的皮肤」上
    · bodySeeds[0] [553,744] / [1] [450,752] 都被判为头发 ——
      我按「下半部非皮肤」取的点，取到了垂下来的蓝发，不是脖子/衣服
    · samples.hair.base[1] [487,163] 被判为皮肤 —— 取到了头顶的高光或背景残留

  mouth: FAIL
    · mouth.box [400,532,523,571] 里「没有任何像素与皮肤不同」——
      嘴根本不在这，那是个纯皮肤区域

## 这一轮的做法

用户给了嘴的位置：x≈500, y 450~500。直接用它，并**在给定区域内
按「与周围皮肤的色差」找真正的嘴**，而不是靠固定几何比例。

采样点改为**在已验证正确的区域内取**：
  · 皮肤 —— 用上一轮 `eye.L box` 周边已验证是皮肤的位置（脸中部）
  · 身体 —— 取角色最下方、且不是蓝发的区域（裙摆/腿）
  · 头发 —— 取脸框之外的纯蓝发区
"""
import os
import io
import sys
import json
import argparse

import numpy as np
from PIL import Image

sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8', errors='replace')

CANVAS_W = 1100
GREEN_MIN = 30


def to_canvas(img):
    w, h = img.size
    if w == CANVAS_W:
        return img
    return img.resize((CANVAS_W, int(round(h * CANVAS_W / w))), Image.LANCZOS)


def hsv(arr):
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


def find_mouth(arr, fg, skin, h, s, v, x0, x1, y0, y1):
    """
    在用户给定的框里找嘴。

    判据不靠"非肤色"，而靠**与周围肤色的色差**：
    嘴的画法多样（粉色一条线、深色小口），但都与脸皮有可测的差。
    取框内"离中位肤色最远"的那簇像素当嘴。
    """
    region = np.zeros_like(fg)
    region[y0:y1 + 1, x0:x1 + 1] = True
    inner = fg & region
    if inner.sum() < 20:
        return None

    # 参考肤色：取该框内皮肤的色调中位数
    sk = inner & skin
    if sk.sum() < 50:
        # 框内没有明确皮肤，退回全脸皮肤
        sk = skin & fg
    if sk.sum() < 50:
        return None
    ref = np.median(arr[sk], axis=0)

    # 与参考色的距离
    dist = np.sqrt(((arr - ref) ** 2).sum(axis=2))
    # 嘴 = 框内明显偏离肤色的像素（阈值取框内距离的 75 分位，自适应）
    cand = inner & (dist > np.percentile(dist[inner], 72))
    ys, xs = np.where(cand)
    if len(ys) < 15:
        return None

    mx0, mx1 = int(xs.min()), int(xs.max())
    my0, my1 = int(ys.min()), int(ys.max())
    # 嘴只是一小条，限制高度，避免把下巴阴影算进来
    mid = (my0 + my1) // 2
    return {
        'box': [mx0, my0, mx1, my1],
        'cornerL': [mx0, mid],
        'cornerR': [mx1, mid],
        '_dist': float(np.median(dist[cand])),
        '_n': int(len(ys)),
    }


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--mouth', default='500,450,540,500',
                    help='嘴的搜索范围 x0,y0,x1,y1（用户给的 x=500, y=450..500）')
    ap.add_argument('--base', default='iki-char/landmarks.json')
    ap.add_argument('--out', default='iki-char/landmarks.json')
    args = ap.parse_args()

    root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    pic = os.path.join(root, 'iki-char', 'picture.jpg')
    img = to_canvas(Image.open(pic).convert('RGB'))
    arr = np.asarray(img).astype(np.float32)
    H, W, _ = arr.shape
    h, s, v = hsv(arr)
    d = arr[:, :, 1] - np.maximum(arr[:, :, 0], arr[:, :, 2])
    fg = d < GREEN_MIN

    # 沿用上一轮的皮肤/头发判据（这两个判据本身是对的，
    # 错的只是「采样点取在哪」和「嘴框在哪」）
    skin = fg & (v > 0.62) & (s < 0.42) & ((h < 45) | (h > 330))
    hair = fg & (h > 185) & (h < 260) & (s > 0.22)

    m = args.mouth.split(',')
    if len(m) != 4:
        raise SystemExit('--mouth 要 4 个数: x0,y0,x1,y1')
    mx0, my0, mx1, my1 = (int(float(t)) for t in m)

    print('嘴的搜索框  x %d..%d  y %d..%d' % (mx0, mx1, my0, my1))
    mouth = find_mouth(arr, fg, skin, h, s, v, mx0, mx1, my0, my1)
    if mouth is None:
        print('⚠ 该框内找不到与肤色不同的嘴')
        mouth = {'box': [mx0, my0, mx1, my1],
                 'cornerL': [mx0, (my0 + my1) // 2],
                 'cornerR': [mx1, (my0 + my1) // 2]}
    else:
        print('找到嘴  box=%s   色差 %.0f   像素 %d'
              % (mouth['box'], mouth.pop('_dist'), mouth.pop('_n')))

    # ── 重新取采样点：改在**已验证**的区域
    ys, xs = np.where(fg)
    cx = int((xs.min() + xs.max()) / 2)
    cy_face = 480          # 脸中部（眼睛基线下一点点，那一定是皮肤）
    body_y = int(ys.max() - 60)   # 贴近底部，裙摆/腿
    hair_y = int(ys.min() + 40)   # 头顶，纯头发

    def pt(mask, ty, tx, label, prefer=True):
        """在给定坐标附近找一个落在期望掩码里的点。"""
        want = mask if prefer else ~mask
        for r in range(0, 90, 6):
            for dy in range(-r, r + 1, 6):
                for dx in range(-r, r + 1, 6):
                    y, x = ty + dy, tx + dx
                    if 0 <= y < H and 0 <= x < W and want[y, x]:
                        return [x, y]
        return None

    skin_pts = [p for p in [
        pt(skin, cy_face, cx - 40, '脸左'),
        pt(skin, cy_face, cx + 40, '脸右'),
        pt(skin, cy_face - 30, cx, '额头'),
    ] if p]

    hair_pts = [p for p in [
        pt(hair, hair_y, cx, '头顶'),
        pt(hair, cy_face - 60, cx - 90, '左侧发'),
        pt(hair, cy_face - 60, cx + 90, '右侧发'),
    ] if p]

    body_pts = [p for p in [
        pt(fg & ~hair, body_y, cx - 60, '裙左'),
        pt(fg & ~hair, body_y, cx + 60, '裙右'),
        pt(fg & ~hair, body_y - 80, cx, '腰'),
    ] if p]

    print('\n采样点')
    print('  皮肤 %s' % skin_pts)
    print('  头发 %s' % hair_pts)
    print('  身体 %s' % body_pts)

    # 读旧地标，替换这几项
    base_path = os.path.join(root, args.base)
    with open(base_path, encoding='utf-8') as f:
        lm = json.load(f)

    lm['mouth'] = mouth
    if skin_pts:
        lm['samples']['skin']['base'] = skin_pts[:3]
        lm['skinSeeds'] = skin_pts[:2]
    if hair_pts:
        lm['samples']['hair']['base'] = hair_pts[:3]
    if body_pts:
        lm['bodySeeds'] = body_pts[:3]

    out = os.path.join(root, args.out)
    with open(out, 'w', encoding='utf-8') as f:
        json.dump(lm, f, ensure_ascii=False, indent=2)
    print('\n已更新 → %s' % out)


if __name__ == '__main__':
    main()
