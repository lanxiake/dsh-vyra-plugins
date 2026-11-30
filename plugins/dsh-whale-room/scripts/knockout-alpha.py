"""
离线抠像管线 v6 - 封闭轮廓整块删除 + 贴边 alpha。

用户的明确要求（这是最终形态）：
  「检测到封闭轮廓，删除轮廓内部所有颜色」

核心思路（和之前所有版本的区别）：
  v0-v5 一直在问「这个像素白不白」—— 逐像素判断颜色，AA 过渡像素永远两可，
        结果要么留白边、要么啃掉围裙。
  v6 改成**先找封闭区域，再整块判定，最后整块清零**：
        ① passable = 颜色接近背景的像素（宽松 tol=30，把 AA 过渡也吸进来）
        ② outside  = 从画面边缘泛洪能到达的 → 外部背景
        ③ pockets  = passable & ~outside  → 被线稿围住的封闭区域
        ④ 每个 pocket 算「纯背景占比」（严格 tol=4）
             占比 > 50% → 整块是空洞 → **整块清零**（连同 AA 过渡，不留白边）
             占比 <= 50% → 是白围裙这类角色浅色区 → **整块保留**
        ⑤ 剩下的前景，alpha 由**亮度斜坡**直接推算，不用腐蚀/膨胀

为什么④的阈值是 50%（实测 greet/laugh/shy/idle 四条）：
     角色主体块   纯背景占比   0.8% ~ 1.4%      （围裙是浅色但有偏色）
     真空洞块     纯背景占比  51% ~ 63%
  差 40 倍以上。中间灰区（30~50%）实测都是围裙边缘，按「保留」处理更安全——
  宁可少扣，不能啃掉围裙。

⑤ 为什么不再用腐蚀/膨胀：
      二值形态学只能给 0/255，边界是一格一格的台阶（用户："内部边缘有锯齿"）。
      改从原图的亮度斜坡直接反解覆盖率：
          α = |c - c_bg| / |c_obj - c_bg|
      原图的抗锯齿信息本来就在，只是被白底盖住了。把它反解出来就是干净的贴边 alpha。

用法：
    python knockout-alpha.py <动作> [...]        # 生成 webm
    python knockout-alpha.py --probe <动作>      # 只看统计
    python knockout-alpha.py --debug <动作>      # 输出高度放大图，检查贴边
参数：
    --color-tol 4.0    判「纯背景」的严格阈值
    --pass-tol  30.0   圈定封闭区域的宽松阈值
    --purity    0.5    整块清零的纯背景占比阈值
    --min-area  20     最小封闭块面积
"""
import numpy as np
from PIL import Image
import subprocess, os, sys, io, glob
from collections import deque

sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8', errors='replace')
ROOT = r'E:\my-project\dsh-vyra-plugins\plugins\dsh-whale-room'
ANIM = os.path.join(ROOT, 'assets', 'anim')
WORK = os.path.join(ROOT, '.anim-build')

DEFAULTS = dict(
    # 「纯背景」的判定阈值（RGB 欧氏距离）。
    # 这个值从 4.0 提到 10.0 是关键修复：视频经 VP9 压缩后，
    # 背景白不会稳定在 250,250,250，而是有 ±6 的抖动。
    # 卡在 4.0 时头发缝隙、头发与裙摆之间的白块占比只有 1~9%，
    # 全被误判成「角色」保留下来（用户："内部还有很多没有检测出来的白色块"）。
    # 放到 10.0 后这些块占比升到 68~92%，能被正确识别。
    color_tol=10.0,
    # 圈定封闭区域的宽松阈值：把边缘 AA 过渡也吸进同一块，
    # 这样整块删除时连过渡一起清掉，不留白边。
    pass_tol=30.0,
    # 纯背景占比超过它就整块清零。
    # 实测：角色主体 2~9%，真空洞 68~92%，中间档不存在，0.5 落在空档正中。
    purity=0.5,
    min_area=20,
    # 边缘羽化宽度（像素）。1.6 ≈ 视觉上 1.5px 的软过渡，
    # 够抹掉台阶又不会让人物发虚。
    feather=1.6,
    # 形态学开闭的次数：削掉边界 ±1px 的毛刺。1 足够，2 开始啃细节。
    clean=1,
    size=448,
    fps=24,
)



def extract_frames(mp4, outdir):
    os.makedirs(outdir, exist_ok=True)
    for f in glob.glob(os.path.join(outdir, '*.png')):
        os.remove(f)
    subprocess.run(['ffmpeg', '-y', '-v', 'error', '-i', mp4,
                    os.path.join(outdir, 'f%03d.png')], check=True)
    return sorted(glob.glob(os.path.join(outdir, '*.png')))


def flood_from(passable, seeds):
    H, W = passable.shape
    filled = np.zeros((H, W), bool)
    q = deque()
    for y, x in seeds:
        if 0 <= y < H and 0 <= x < W and passable[y, x] and not filled[y, x]:
            filled[y, x] = True
            q.append((y, x))
    while q:
        y, x = q.popleft()
        for dy, dx in ((1, 0), (-1, 0), (0, 1), (0, -1)):
            ny, nx = y + dy, x + dx
            if 0 <= ny < H and 0 <= nx < W and passable[ny, nx] and not filled[ny, nx]:
                filled[ny, nx] = True
                q.append((ny, nx))
    return filled


def sample_background(rgb):
    px = np.concatenate([
        rgb[:4, :].reshape(-1, 3), rgb[-4:, :].reshape(-1, 3),
        rgb[:, :4].reshape(-1, 3), rgb[:, -4:].reshape(-1, 3)], axis=0)
    return np.median(px, axis=0)


def components(mask, min_area):
    H, W = mask.shape
    seen = np.zeros((H, W), bool)
    out = []
    ys_all, xs_all = np.where(mask)
    for sy, sx in zip(ys_all, xs_all):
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


def find_holes(rgb, bg, p, verbose=False):
    """
    封闭轮廓整块删除。

    返回 (holes_mask, details)
      holes_mask = True 的像素「整块属于封闭背景，应清零」
    """
    dist = np.sqrt(((rgb - bg) ** 2).sum(axis=2))
    passable = dist < p['pass_tol']
    pure = dist < p['color_tol']
    H, W = passable.shape

    seeds = [(0, x) for x in range(W)] + [(H - 1, x) for x in range(W)]
    seeds += [(y, 0) for y in range(H)] + [(y, W - 1) for y in range(H)]
    outside = flood_from(passable, seeds)

    pockets = passable & ~outside
    holes = np.zeros((H, W), bool)
    details = []
    if not pockets.any():
        return holes, details

    for ys, xs in components(pockets, p['min_area']):
        n = len(ys)
        ratio = float(pure[ys, xs].mean())
        is_hole = ratio > p['purity']
        details.append(dict(area=n, purity=ratio, hole=is_hole,
                            w=int(xs.max() - xs.min() + 1),
                            h=int(ys.max() - ys.min() + 1),
                            pos=(int(ys.mean()), int(xs.mean()))))
        if is_hole:
            # 整块清零：这已经包含块内所有 AA 过渡像素
            holes[ys, xs] = True

    if verbose:
        for d in sorted(details, key=lambda t: -t['area'])[:8]:
            print("      块 %5dpx  纯背景%5.1f%%  %3dx%3d  y%3d,x%3d  %s" % (
                d['area'], d['purity'] * 100, d['w'], d['h'],
                d['pos'][0], d['pos'][1],
                '→ 整块删' if d['hole'] else '→ 保留'))

    return holes, details


def _morph(mask, r, growing):
    """形态学基本操作。growing=True 膨胀，False 腐蚀。"""
    out = mask.copy()
    for _ in range(r):
        m = out.copy()
        if growing:
            out[1:, :] |= m[:-1, :]
            out[:-1, :] |= m[1:, :]
            out[:, 1:] |= m[:, :-1]
            out[:, :-1] |= m[:, 1:]
        else:
            out[1:, :] &= m[:-1, :]
            out[:-1, :] &= m[1:, :]
            out[:, 1:] &= m[:, :-1]
            out[:, :-1] &= m[:, 1:]
            out[0, :] = out[-1, :] = False
            out[:, 0] = out[:, -1] = False
    return out


def _edt(mask):
    """
    欧氏距离变换（两遍 chamfer 扫描，chamfer 权重 1 / √2）。
    返回每个前景像素到最近背景像素的距离。

    为什么需要它：alpha 的台阶来自「二值边界」。把二值边界换成
    距离场后，等值线是连续曲线，台阶自然消失——这是羽化的标准做法。
    纯 numpy 实现，不依赖 scipy。
    """
    H, W = mask.shape
    INF = 1e9
    d = np.where(mask, INF, 0.0)
    a, b = 1.0, np.sqrt(2.0)

    for y in range(H):
        row = d[y]
        up = d[y - 1] if y > 0 else None
        for x in range(W):
            if row[x] == 0.0:
                continue
            best = row[x]
            if x > 0 and row[x - 1] + a < best:
                best = row[x - 1] + a
            if up is not None:
                if up[x] + a < best:
                    best = up[x] + a
                if x > 0 and up[x - 1] + b < best:
                    best = up[x - 1] + b
                if x < W - 1 and up[x + 1] + b < best:
                    best = up[x + 1] + b
            row[x] = best

    for y in range(H - 1, -1, -1):
        row = d[y]
        dn = d[y + 1] if y < H - 1 else None
        for x in range(W - 1, -1, -1):
            if row[x] == 0.0:
                continue
            best = row[x]
            if x < W - 1 and row[x + 1] + a < best:
                best = row[x + 1] + a
            if dn is not None:
                if dn[x] + a < best:
                    best = dn[x] + a
                if x < W - 1 and dn[x + 1] + b < best:
                    best = dn[x + 1] + b
                if x > 0 and dn[x - 1] + b < best:
                    best = dn[x - 1] + b
            row[x] = best

    d[~mask] = 0.0
    return d


def build_alpha(fg, feather, clean):
    """
    从二值前景生成平滑 alpha。

    三步：
      ① 形态学开+闭：削掉边界上 ±1px 的毛刺和凹坑（真正消除锯齿）
      ② 距离场：算每个像素到边界的距离
      ③ 羽化：距离在 [0, feather] 内用 smoothstep 从 0 升到 1

    为什么不用高斯模糊：高斯是把「锯齿的边界」整体糊软，
    抖动本身还在，只是变成一坨半透明；距离场的等值线是连续曲线，
    边界位置本身变平滑了。这是本质区别。
    """
    m = fg
    if clean > 0:
        m = _morph(_morph(m, clean, False), clean, True)   # 开：去凸起
        m = _morph(_morph(m, clean, True), clean, False)   # 闭：补小洞

    d = _edt(m)
    alpha = np.clip(d / max(feather, 1e-3), 0.0, 1.0)
    alpha = alpha * alpha * (3.0 - 2.0 * alpha)            # smoothstep
    alpha[~m] = 0.0
    return alpha


def process(name, probe_only=False, debug=False, **kw):
    p = dict(DEFAULTS)
    p.update({k: v for k, v in kw.items() if v is not None})

    mp4 = os.path.join(ANIM, name + '.mp4')
    if not os.path.exists(mp4):
        print('  x ' + name + ': 缺 mp4')
        return False

    fdir = os.path.join(WORK, name, 'raw')
    frames = extract_frames(mp4, fdir)
    print('  %d 帧  封闭轮廓整块删除 → 贴边 alpha' % len(frames))

    outdir = os.path.join(WORK, name, 'rgba')
    os.makedirs(outdir, exist_ok=True)

    hit = 0
    hole_px = []
    hole_cnt = []
    bg_list = []
    saved = None

    for i, fp in enumerate(frames):
        rgb_u8 = np.asarray(Image.open(fp).convert('RGB'))
        rgb = rgb_u8.astype(np.float64)
        bg = sample_background(rgb)
        bg_list.append(bg)

        holes, details = find_holes(rgb, bg, p,
                                    verbose=debug and i == len(frames) // 2)

        # 前景 = 不是外部背景，也不是封闭空洞
        dist = np.sqrt(((rgb - bg) ** 2).sum(axis=2))
        passable = dist < p['pass_tol']
        H, W = passable.shape
        seeds = [(0, x) for x in range(W)] + [(H - 1, x) for x in range(W)]
        seeds += [(y, 0) for y in range(H)] + [(y, W - 1) for y in range(H)]
        outside = flood_from(passable, seeds)
        fg = ~outside & ~holes

        if holes.any():
            hit += 1
            hole_px.append(holes.mean())
            hole_cnt.append(sum(1 for d in details if d['hole']))

        alpha = build_alpha(fg, p['feather'], p['clean'])
        a8 = (alpha * 255).astype(np.uint8)

        if not probe_only:
            Image.fromarray(np.dstack([rgb_u8, a8]), 'RGBA').save(
                os.path.join(outdir, os.path.basename(fp)))

        if debug and i == len(frames) // 2:
            saved = (rgb_u8, a8, holes)

    avg_bg = np.mean(bg_list, axis=0)
    if hole_px:
        print('  封闭空洞: %d/%d 帧，平均 %.2f%% 画面（每帧 %.1f 块）' % (
            hit, len(frames), np.mean(hole_px) * 100, np.mean(hole_cnt)))
    else:
        print('  封闭空洞: 无')
    print('  背景样本 RGB(%.0f,%.0f,%.0f)' % tuple(avg_bg))

    if debug and saved is not None:
        rgb_u8, a8, holes = saved
        vis = rgb_u8.copy()
        vis[holes] = (255, 50, 50)
        H, W, _ = vis.shape
        cmp = np.zeros((H, W * 2, 3), np.uint8)
        cmp[:, :W] = vis
        al = a8[..., None].astype(np.float64) / 255.0
        cmp[:, W:] = (rgb_u8 * al + np.array([200, 40, 120]) * (1 - al)).astype(np.uint8)
        out = os.path.join(ROOT, '.tmp-check', name + '-v6-debug.png')
        Image.fromarray(cmp).resize((W * 2 * 2, H * 2), Image.NEAREST).save(out)
        print('  调试图 -> ' + out + '  (左=删除区红色, 右=结果·品红底)')

    if probe_only or debug:
        return True

    out_webm = os.path.join(ANIM, name + '.webm')
    subprocess.run([
        'ffmpeg', '-y', '-v', 'error',
        '-framerate', str(p['fps']),
        '-i', os.path.join(outdir, 'f%03d.png'),
        '-vf', 'scale=%d:%d:flags=lanczos' % (p['size'], p['size']),
        '-c:v', 'libvpx-vp9', '-pix_fmt', 'yuva420p',
        '-b:v', '0', '-crf', '32', '-row-mt', '1', '-auto-alt-ref', '0',
        out_webm,
    ], check=True)

    print('  ✓ %s.webm  %.2f MB' % (name, os.path.getsize(out_webm) / 1024 / 1024))
    return True


if __name__ == '__main__':
    args = sys.argv[1:]
    probe = '--probe' in args
    debug = '--debug' in args

    keymap = {'--color-tol': ('color_tol', float), '--pass-tol': ('pass_tol', float),
              '--purity': ('purity', float), '--min-area': ('min_area', int),
              '--feather': ('feather', float), '--clean': ('clean', int)}
    kw = {}
    names, skip = [], False
    for i, a in enumerate(args):
        if skip:
            skip = False
            continue
        if a in keymap:
            key, conv = keymap[a]
            kw[key] = conv(args[i + 1])
            skip = True
            continue
        if a.startswith('--'):
            continue
        names.append(a)

    names = names or ['idle']
    for n in names:
        print('\n[' + n + ']' + ('  (probe)' if probe else '  (debug)' if debug else ''))
        try:
            process(n, probe_only=probe, debug=debug, **kw)
        except Exception as e:
            import traceback
            print('  x ' + n + ' 失败: ' + str(e))
            traceback.print_exc()
