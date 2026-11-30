"""
真正的边界平滑：距离场（EDT）+ 形态学清理。

之前失败的原因：
  · box_blur 的半径被 round(sigma) 量化，0.6/1.0 都是 1，1.5/2.0/2.5 都是 2
  · 而且高斯模糊是把「锯齿的边界」整体糊软，抖动本身没消失，
    只是变成了「一坨半透明」，seg 自然不涨

正确做法（这也是 PS 羽化/描边背后的标准算法）：
  ① 形态学开闭运算：先腐蚀再膨胀（开），再膨胀再腐蚀（闭）
     把边界上 ±1px 的毛刺和凹陷先削平 —— 这一步才真正消除锯齿
  ② 欧氏距离变换（EDT）：算出每个像素到边界的距离
     这是亚像素级平滑的关键：不是对二值图模糊，而是对「距离场」做插值
  ③ 用距离场生成 alpha：距离在 [-w/2, +w/2] 之间线性/平滑过渡
     这样边界是连续等值线，天然没有台阶
  ④ 可选：对距离场做一次小高斯，让等值线进一步圆滑

EDT 用两遍扫描的近似算法（Felzenszwalb），numpy 实现，不需要 scipy。
"""
import numpy as np


def binary_open(mask, r=1):
    """开运算 = 腐蚀 r 次 + 膨胀 r 次 → 削掉凸起毛刺"""
    e = mask.copy()
    for _ in range(r):
        c = e.copy()
        c[1:, :] &= e[:-1, :]
        c[:-1, :] &= e[1:, :]
        c[:, 1:] &= e[:, :-1]
        c[:, :-1] &= e[:, 1:]
        c[0, :] = c[-1, :] = False
        c[:, 0] = c[:, -1] = False
        e = c
    d = e
    for _ in range(r):
        c = d.copy()
        c[1:, :] |= d[:-1, :]
        c[:-1, :] |= d[1:, :]
        c[:, 1:] |= d[:, :-1]
        c[:, :-1] |= d[:, 1:]
        d = c
    return d


def binary_close(mask, r=1):
    """闭运算 = 膨胀 r 次 + 腐蚀 r 次 → 补掉细小孔洞"""
    d = mask
    for _ in range(r):
        c = d.copy()
        c[1:, :] |= d[:-1, :]
        c[:-1, :] |= d[1:, :]
        c[:, 1:] |= d[:, :-1]
        c[:, :-1] |= d[:, 1:]
        d = c
    e = d
    for _ in range(r):
        c = e.copy()
        c[1:, :] &= e[:-1, :]
        c[:-1, :] &= e[1:, :]
        c[:, 1:] &= e[:, :-1]
        c[:, :-1] &= e[:, 1:]
        c[0, :] = c[-1, :] = False
        c[:, 0] = c[:, -1] = False
        e = c
    return e


def edt(mask, polarity=True):
    """
    近似欧氏距离变换（两遍扫描）。

    polarity=True  → 返回「到最近 False 像素的距离」，即前景成员到边界的距离
    用 chamfer 近似：水平/垂直 1，对角 sqrt(2)。
    精度够用，代价是 O(N)。
    """
    H, W = mask.shape
    INF = 1e9
    dist = np.where(mask, INF, 0.0)

    a, b = 1.0, np.sqrt(2.0)

    # 前向扫描（左上 → 右下）
    for y in range(H):
        row = dist[y]
        for x in range(W):
            if row[x] == 0:
                continue
            best = row[x]
            if y > 0:
                up = dist[y - 1]
                if up[x] + a < best:
                    best = up[x] + a
                if x > 0 and up[x - 1] + b < best:
                    best = up[x - 1] + b
                if x < W - 1 and up[x + 1] + b < best:
                    best = up[x + 1] + b
            if x > 0 and row[x - 1] + a < best:
                best = row[x - 1] + a
            row[x] = best

    # 后向扫描（右下 → 左上）
    for y in range(H - 1, -1, -1):
        row = dist[y]
        for x in range(W - 1, -1, -1):
            if row[x] == 0:
                continue
            best = row[x]
            if y < H - 1:
                dn = dist[y + 1]
                if dn[x] + a < best:
                    best = dn[x] + a
                if x > 0 and dn[x - 1] + b < best:
                    best = dn[x - 1] + b
                if x < W - 1 and dn[x + 1] + b < best:
                    best = dn[x + 1] + b
            if x < W - 1 and row[x + 1] + a < best:
                best = row[x + 1] + a
            row[x] = best

    dist[~mask] = 0.0
    return dist


def smooth_alpha_from_mask(mask, feather=1.2, clean=1, sigma=0.0):
    """
    从二值掩码生成平滑 alpha。

    参数：
      clean   形态学开闭的次数（消除 ±1px 毛刺）。1 足够，2 会开始啃细节。
      feather 羽化宽度（像素）。alpha 在边界两侧 ±feather/2 内过渡。
      sigma   对距离场做的高斯半径（0 = 不做）。
    """
    m = mask
    if clean > 0:
        m = binary_open(m, clean)
        m = binary_close(m, clean)

    d = edt(m)

    # 距离场 → alpha：在 [0, feather] 内从 1 降到 0
    # 内部（d 远大于 feather）恒为 1
    half = max(feather, 1e-3) / 2.0
    alpha = np.clip(d / (2.0 * half), 0.0, 1.0)
    # 用 smoothstep 让过渡更自然
    alpha = alpha * alpha * (3.0 - 2.0 * alpha)

    if sigma > 0:
        r = max(1, int(round(sigma)))
        k = 2 * r + 1
        p = np.pad(alpha, ((r, r), (0, 0)), mode='edge')
        c = np.cumsum(p, axis=0)
        c = np.vstack([np.zeros((1, p.shape[1])), c])
        alpha = (c[k:] - c[:-k]) / k
        p = np.pad(alpha, ((0, 0), (r, r)), mode='edge')
        c = np.cumsum(p, axis=1)
        c = np.hstack([np.zeros((p.shape[0], 1)), c])
        alpha = (c[:, k:] - c[:, :-k]) / k

    return np.clip(alpha, 0.0, 1.0)
