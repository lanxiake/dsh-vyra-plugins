"""
选一个「角色身上绝不会出现」的底色 —— 抠图能不能干净，先看这一步。

## 为什么白底难抠

角色是深蓝 + 白（围裙、蕾丝、袜子）+ 金。白底和白衣服**同一个颜色**，
逐像素判断永远分不开：要么把衣服挖穿，要么把背景留下。
分割模型也只能靠语义猜，边缘必然带一圈白毛。

## 判据：底色必须离角色所有颜色都足够远

不是"选个好看的绿"，是要量出来的。做法：

  1. 从参考立绘里取**角色实际用到的颜色**（去掉背景白）
  2. 对候选底色，算「角色最接近的那个颜色」到它的距离
  3. 取距离最大的候选

距离用哪种？用 **色键真正在意的东西**：
色键看的是 (R, G, B) 三元组，但人眼/压缩更在意色相差异。
实测最稳的是 **RGB 欧氏距离 + 色相/饱和度差** 两者都算，取最小值的候选里挑最大。

## 为什么不用绿幕

绿幕 (0,255,0) 的经典问题在这套配色上尤其明显：
角色的深蓝和青蓝里，B 是高值，抠图容差一放宽就会从蓝边漏进裙子。
而且裙摆的青蓝高光和绿幕在 HSV 里色相距离只有 ~60°。

## 候选清单

挑的是**与冷色系（蓝/青/白/金）在色相上最远**的颜色：
洋红、正红、橙、紫。逐个数地量距离再定。
"""
import os
import sys
import io
import glob

import numpy as np
from PIL import Image

sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8', errors='replace')

PLUGIN = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
REFS = os.path.join(PLUGIN, '.refs')

# 背景亮度阈值：参考图的白底约 248~255
BG_LUM = 236.0

# 候选底色。都是"角色配色里不该出现"的极端色。
CANDIDATES = {
    'magenta':  (255, 0, 255),
    'red':      (255, 0, 0),
    'green':    (0, 255, 0),
    'blue':     (0, 0, 255),
    'cyan':     (0, 255, 255),
    'yellow':   (255, 255, 0),
    'orange':   (255, 128, 0),
    'purple':   (128, 0, 255),
    'lime':     (128, 255, 0),
    'chartreuse': (170, 255, 0),
}


def character_pixels(paths):
    """收集参考图里角色本身的颜色（排除白底）。"""
    px = []
    for p in paths:
        a = np.asarray(Image.open(p).convert('RGB')).astype(np.float32)
        lum = a @ np.array([0.299, 0.587, 0.114], dtype=np.float32)
        fg = lum < BG_LUM
        if fg.sum() == 0:
            continue
        # 采样，别把几百万像素全塞进来
        sel = a[fg]
        idx = np.random.default_rng(0).choice(len(sel), size=min(40000, len(sel)), replace=False)
        px.append(sel[idx])
    if not px:
        raise SystemExit('取不到角色像素')
    return np.concatenate(px, axis=0)


def rgb_to_hsv(rgb):
    """0~1 输入，返回 H(0~360) S V。"""
    r, g, b = rgb[:, 0], rgb[:, 1], rgb[:, 2]
    mx = rgb.max(axis=1)
    mn = rgb.min(axis=1)
    d = mx - mn
    h = np.zeros_like(mx)
    mask = d > 1e-6
    # 分通道算色相
    ri = mask & (mx == r)
    gi = mask & (mx == g)
    bi = mask & (mx == b)
    h[ri] = (60 * ((g[ri] - b[ri]) / d[ri]) + 360) % 360
    h[gi] = 60 * ((b[gi] - r[gi]) / d[gi]) + 120
    h[bi] = 60 * ((r[bi] - g[bi]) / d[bi]) + 240
    s = np.where(mx > 1e-6, d / np.maximum(mx, 1e-6), 0)
    return h, s, mx


def score(px, color):
    """
    返回 (min_rgb_dist, hue_dist_for_saturated, worst_score)。

    关键：只有**足够饱和**的角色像素才参与色相比较——
    白色围裙的饱和度接近 0，色相是无意义的随机值，
    拿它算色相距离会得出错误结论。
    """
    c = np.array(color, dtype=np.float32)
    d = np.sqrt(((px - c) ** 2).sum(axis=1))
    min_rgb = float(d.min())

    h, s, v = rgb_to_hsv(px / 255.0)
    ch, cs, cv = rgb_to_hsv(np.array([[c[0] / 255.0, c[1] / 255.0, c[2] / 255.0]]))
    sat = s > 0.25
    if sat.sum() > 100:
        dh = np.abs(h[sat] - ch[0])
        dh = np.minimum(dh, 360 - dh)
        min_hue = float(dh.min())
    else:
        min_hue = 180.0
    return min_rgb, min_hue


def main():
    paths = sorted(glob.glob(os.path.join(REFS, '*.jpg')))
    if not paths:
        raise SystemExit('没有参考图: ' + REFS)
    print('从 %d 张参考图取角色颜色…' % len(paths))
    px = character_pixels(paths)
    print('采样 %d 个角色像素\n' % len(px))

    print('%-12s %10s %10s %10s' % ('候选', '最小RGB距', '最小色相差', '综合'))
    print('-' * 48)
    rows = []
    for name, color in CANDIDATES.items():
        d_rgb, d_hue = score(px, color)
        # 综合分：RGB 距离归一化到 0~1（最大约 441），色相 0~1（最大 180）
        composite = min(d_rgb / 441.0, d_hue / 180.0)
        rows.append((name, color, d_rgb, d_hue, composite))
        print('%-12s %10.1f %9.1f° %10.3f' % (name, d_rgb, d_hue, composite))

    rows.sort(key=lambda r: -r[4])
    print('\n推荐顺序（综合分越高越安全）:')
    for name, color, d_rgb, d_hue, comp in rows[:4]:
        print('  %-12s rgb%s  RGB距%.0f  色相差%.0f°'
              % (name, color, d_rgb, d_hue))

    best = rows[0]
    print('\n最佳: %s  rgb%s' % (best[0], best[1]))
    print('  最接近的角色颜色距它 %.0f（安全线 ≥150）' % best[2])
    if best[2] < 150:
        print('  ⚠ 低于安全线，抠图容差会穿过角色描边')


if __name__ == '__main__':
    main()
