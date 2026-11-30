"""
边缘处理：业界三种流派 + 组合方案。

## 问题实测（shy 第 28 帧）

沿水平线扫 alpha：
    0.00 0.00 0.02 0.98 0.99 1.00 ... 0.85 0.84 0.01 0.02 0.88 0.89 1.00
                  ↑ 从 0.02 直接跳到 0.98，中间没有过渡像素

边界梯度宽度（>0.9 到 <0.1 的距离）：
    1px = 83 处   ← 一像素硬切，锯齿来源
    2px = 3 处
    3px = 4 处
    4+px = 126 处  ← 过宽的糊边

健康的抗锯齿应该是 2~3px 的连续过渡。现在两头都不对。

## 三种业界流派

**① 纯距离场（Nuke Matte Choker 思路）**
   alpha 完全由「到边界的有符号距离」决定，不混原始值。
   上一版的错误是 `alpha*0.35 + s*0.65` —— 保留了 35% 硬边。

**② 边缘色替换（edge extend / color from nearest solid）**
   把边缘像素颜色**完全替换**为最近的不透明像素颜色。
   业界做色键的标准收尾：边缘永远取角色本色，物理上不可能有绿。

**③ 引导滤波（guided filter，Nuke/Fusion 常用）**
   以原图 RGB 为引导，让 alpha 边缘跟随真实色彩边界。
   好处：不会把真实细节（发丝、蕾丝）一起抹平。

## 本模块实现 6 种组合，供 A/B 对比

    pure      ① 纯距离场
    pure+bleed ① + 边缘色替换
    guided    ③ 引导滤波
    guided+bleed ③ + 边缘色替换
    wide      宽过渡带（g_lo/g_hi 拉开）
    wide+bleed 宽过渡 + 替换
"""
import numpy as np

try:
    from scipy import ndimage as ndi
    HAVE_SCIPY = True
except ImportError:
    HAVE_SCIPY = False


# ══════════════════════════════════ 基础工具

def largest_component(mask, keep_ratio=0.001):
    """只保留主连通块（+ 面积超过主块 keep_ratio 的次块）。"""
    H, W = mask.shape
    if not mask.any():
        return mask.copy(), 0

    if HAVE_SCIPY:
        lab, n = ndi.label(mask)
        if n == 0:
            return mask.copy(), 0
        counts = np.bincount(lab.ravel())
        counts[0] = 0
        order = np.argsort(-counts)
        biggest = counts[order[0]]
        keep = np.zeros((H, W), bool)
        dropped = 0
        for idx in order:
            if counts[idx] == 0:
                continue
            if counts[idx] == biggest or counts[idx] >= biggest * keep_ratio:
                keep |= (lab == idx)
            else:
                dropped += 1
        return keep, dropped

    # 无 scipy 的 BFS 兜底
    from collections import deque
    seen = np.zeros((H, W), bool)
    comps = []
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
        comps.append((len(ys), np.array(ys), np.array(xs)))
    comps.sort(key=lambda t: -t[0])
    biggest = comps[0][0]
    keep = np.zeros((H, W), bool)
    dropped = 0
    for n, ys, xs in comps:
        if n == biggest or n >= biggest * keep_ratio:
            keep[ys, xs] = True
        else:
            dropped += 1
    return keep, dropped


def edt(mask):
    if HAVE_SCIPY:
        return ndi.distance_transform_edt(mask)
    # 倒角近似
    H, W = mask.shape
    INF = 1e9
    d = np.where(mask, INF, 0.0)
    for y in range(H):
        for x in range(W):
            if d[y, x] == 0:
                continue
            b = d[y, x]
            if y > 0:
                b = min(b, d[y - 1, x] + 1)
                if x > 0: b = min(b, d[y - 1, x - 1] + 1.414)
                if x < W - 1: b = min(b, d[y - 1, x + 1] + 1.414)
            if x > 0: b = min(b, d[y, x - 1] + 1)
            d[y, x] = b
    for y in range(H - 1, -1, -1):
        for x in range(W - 1, -1, -1):
            if d[y, x] == 0:
                continue
            b = d[y, x]
            if y < H - 1:
                b = min(b, d[y + 1, x] + 1)
                if x > 0: b = min(b, d[y + 1, x - 1] + 1.414)
                if x < W - 1: b = min(b, d[y + 1, x + 1] + 1.414)
            if x < W - 1: b = min(b, d[y, x + 1] + 1)
            d[y, x] = b
    return d


def smoothstep(t):
    t = np.clip(t, 0.0, 1.0)
    return t * t * (3.0 - 2.0 * t)


# ══════════════════════════════════ ① 纯距离场

def alpha_from_distance(alpha_bin, feather=1.6):
    """
    alpha 完全由有符号距离决定，不混原始值。

    这是上一版的错误所在：`alpha*0.35 + s*0.65` 保留了 35% 硬边，
    所以锯齿还在。这里彻底用距离场。
    """
    m = alpha_bin > 0.5
    if not m.any():
        return np.zeros_like(alpha_bin)
    din = edt(m)
    dout = edt(~m)
    sd = din - dout                       # 内正外负
    t = (sd + feather) / (2.0 * feather)
    return smoothstep(t)


# ══════════════════════════════════ ② 边缘色替换

def replace_edge_color(rgb, alpha, solid_at=0.92, max_px=6):
    """
    把边缘像素颜色**完全替换**为最近的不透明像素颜色。

    与「混合」的区别：
      bleed（旧）  out = out*(1-w) + avg*w   ← 还留了 (1-w) 的脏色
      replace（新） out = avg                 ← 干净，但依赖邻域质量

    实现：从 solid 区域反复膨胀，每一圈用已确定像素的均值填充。
    用切片错位累加，避免 np.roll 的整幅拷贝。
    """
    H, W = alpha.shape
    out = rgb.copy()

    known = alpha > solid_at
    if not known.any():
        return out

    target = alpha > 0.004            # 所有有 alpha 的地方都可能是脏色
    if not (target & ~known).any():
        return out

    for _ in range(max_px):
        todo = target & ~known
        if not todo.any():
            break

        acc = np.zeros_like(out)
        cnt = np.zeros((H, W), dtype=np.float64)
        m = known
        acc[1:, :, :] += out[:-1, :, :] * m[:-1, :, None]; cnt[1:, :] += m[:-1, :]
        acc[:-1, :, :] += out[1:, :, :] * m[1:, :, None];  cnt[:-1, :] += m[1:, :]
        acc[:, 1:, :] += out[:, :-1, :] * m[:, :-1, None]; cnt[:, 1:] += m[:, :-1]
        acc[:, :-1, :] += out[:, 1:, :] * m[:, 1:, None];  cnt[:, :-1] += m[:, 1:]

        fill = (cnt > 0) & todo
        if not fill.any():
            break
        out[fill] = acc[fill] / cnt[fill][:, None]
        known |= fill

    return out


# ══════════════════════════════════ ③ 引导滤波

def guided_filter(guide, src, radius=4, eps=1e-4):
    """
    以 guide（原图 RGB 单通道，此处用亮度）引导 src（alpha）滤波。

    业界（He et al. 2010）标准做法。好处：在颜色边界处
    alpha 的过渡也跟着锐利，不会把发丝/蕾丝一起抹平。

    简化实现：盒式滤波版本。
    """
    if not HAVE_SCIPY:
        return src

    g = guide.astype(np.float64)
    p = src.astype(np.float64)
    k = 2 * radius + 1

    def box(x):
        return ndi.uniform_filter(x, size=k, mode='nearest')

    mg = box(g)
    mp = box(p)
    mgp = box(g * p)
    mg2 = box(g * g)

    cov_gp = mgp - mg * mp
    var_g = mg2 - mg * mg

    a = cov_gp / (var_g + eps)
    b = mp - a * mg

    ma = box(a)
    mb = box(b)
    return np.clip(ma * g + mb, 0.0, 1.0)


# ══════════════════════════════════ 主入口

def postprocess(rgb, alpha_raw, mode='pure+bleed', cfg=None):
    """
    rgb:        HxWx3 float64（色键后的 RGB）
    alpha_raw:  HxW float64（色键得到的原始 alpha，0~1）
    mode:       见下方分支
    """
    c = dict(
        keep_ratio=0.001,
        feather=1.6,
        replace_px=6,
        guided_radius=4,
        guided_eps=1e-4,
    )
    if cfg:
        c.update(cfg)

    out = rgb.astype(np.float64).copy()
    a = alpha_raw.astype(np.float64).copy()

    # ── 通用：连通域清理（所有模式都做）
    keep, dropped = largest_component(a > 0.5, c['keep_ratio'])
    if dropped:
        dil = keep.copy()
        d = dil.copy()
        d[1:, :] |= dil[:-1, :]; d[:-1, :] |= dil[1:, :]
        d[:, 1:] |= dil[:, :-1]; d[:, :-1] |= dil[:, 1:]
        dil = d
        a = np.where(dil, a, 0.0)

    # ── 按模式处理 alpha 与颜色
    if mode == 'raw':
        pass

    elif mode == 'pure':
        a = alpha_from_distance(a, c['feather'])

    elif mode == 'pure+bleed':
        # 顺序很重要：距离场会把 alpha 向外扩 ~1.6px，
        # 那圈像素原本是纯绿背景。如果先羽化再替换颜色，
        # 替换范围（alpha>0.004）已经覆盖到扩展区，这是对的。
        # 但如果只做 pure 不替换，扩展区就会露出绿色 —— 实测 fringe 84.5%。
        a = alpha_from_distance(a, c['feather'])
        out = replace_edge_color(out, a, max_px=c['replace_px'])

    elif mode == 'guided':
        lum = (rgb @ np.array([0.299, 0.587, 0.114])) / 255.0
        a = guided_filter(lum, a, c['guided_radius'], c['guided_eps'])

    elif mode == 'guided+bleed':
        lum = (rgb @ np.array([0.299, 0.587, 0.114])) / 255.0
        a = guided_filter(lum, a, c['guided_radius'], c['guided_eps'])
        out = replace_edge_color(out, a, max_px=c['replace_px'])

    elif mode == 'wide':
        # 宽过渡带：把过渡区间拉开（alpha 0.15~0.85 → 0~1）
        a = smoothstep((a - 0.15) / 0.70)

    elif mode == 'wide+bleed':
        a = smoothstep((a - 0.15) / 0.70)
        out = replace_edge_color(out, a, max_px=c['replace_px'])

    elif mode == 'distance+bleed+guided':
        # 组合：先距离场羽化 → 替换边缘色 → 引导滤波收边
        a = alpha_from_distance(a, c['feather'])
        out = replace_edge_color(out, a, max_px=c['replace_px'])
        lum = (rgb @ np.array([0.299, 0.587, 0.114])) / 255.0
        a = guided_filter(lum, a, c['guided_radius'], c['guided_eps'])

    else:
        raise ValueError('unknown mode: ' + mode)

    a[a < 0.004] = 0.0
    return out, np.clip(a, 0.0, 1.0), dropped
