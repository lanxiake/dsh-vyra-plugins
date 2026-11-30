"""
批量生产大肥鱼的动作素材 —— 100 个动作的唯一入口。

## 一条动作的完整链路

```
action-catalog.js 里的文案
        │
        ├─ H3 Ref2VA ────────────► .anim-build/<id>/raw/*.png     （gen-actions.mjs，node 侧）
        │
        ├─ BiRefNet 抠图 ────────► <id>/gpu/*.png                 （本脚本，GPU）
        ├─ 缝隙补洞 ─────────────► <id>/holefix/*.png             （本脚本，CPU）
        ├─ 羽化并合 alpha ───────► <id>/rgba/*.png                （本脚本）
        ├─ 烘焙洋红色键 ─────────► <id>/colorkey/*.png            （本脚本）
        ├─ 循环动作首尾交叉淡化 ─► <id>/loop/*.png（可选）         （本脚本）
        └─ VP9 编码 ─────────────► assets/anim/<id>.webm          （本脚本）
```

## 为什么抠图要这么多步（每一步都有过一次翻车）

1. **BiRefNet 而不是色键/亮度**：角色是深蓝+白，裙子上的白和背景的白无法用颜色区分。
   逐像素按颜色判断会把白围裙、白蕾丝、白袜子、眼睛高光一起打穿（实测误杀 7~15%）。
   连通域/语义分割才知道"这个像素在哪"。

2. **补洞而不是相信抠图**：真实缝隙（手臂内侧、尾巴与裙摆之间）会被透出来。
   BiRefNet 常常漏掉它们，于是角色内部出现一块块不透明。`punch-gap-holes` 用
   "凹口判据"（缝隙离轮廓很近、主体离轮廓很远）区分。

3. **洋红色键而不是 alpha 通道**：Chrome 的 <video> 不解码 VP9 alpha，
   本机 ffmpeg 的 libvpx-vp9 也不支持 yuva420p（会静默降级）。
   所以把 alpha 烘焙进 RGB，运行时由 shader 按"离洋红多远"还原。

4. **循环动作交叉淡化**：H3 生成的首尾帧并不严格相同，直接 loop 会跳。

## 续跑

每个阶段都是幂等的：产物在就直接跳过。所以断了重跑即可，不会白烧 GPU。
`--force` 强制重做某阶段。

## 用法

    python scripts/build-assets.py                    # 做所有缺的
    python scripts/build-assets.py idle-tiptoe        # 只做一个
    python scripts/build-assets.py --stage colorkey   # 只跑某一阶段（调试）

    python scripts/build-assets.py --list             # 看进度

生成（H3）在 node 侧，由 `scripts/gen-actions.mjs` 驱动；本脚本只管后期。
"""
import os
import sys
import io
import json
import glob
import time
import shutil
import argparse
import subprocess
from collections import deque

import numpy as np
from PIL import Image

sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8', errors='replace')

PLUGIN = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ANIM = os.path.join(PLUGIN, 'assets', 'anim')
BUILD = os.path.join(PLUGIN, '.anim-build')
REFS = os.path.join(PLUGIN, '.refs')
CATALOG_JSON = os.path.join(BUILD, 'catalog.json')

FPS = 24
OUT_SIZE = 512
KEY = (255, 0, 255)

BIREFNET_DIR = r'E:\my-project\dsh-vyra-plugins\.tmp\birefnet'
BIREFNET_WEIGHTS = {
    'hr-matting': r'C:\Users\Administrator\.u2net\birefnet-hr-matting.safetensors',
    'general': r'C:\Users\Administrator\.u2net\birefnet-general.safetensors',
    'portrait': r'C:\Users\Administrator\.u2net\birefnet-portrait.safetensors',
}


# ════════════════════════════════════════════════════════ 通用小工具

def stage_dir(name, stage):
    return os.path.join(BUILD, name, stage)


def frames_in(path):
    return sorted(glob.glob(os.path.join(path, '*.png')))


def clean_stage(path, keep=0):
    os.makedirs(path, exist_ok=True)
    fs = frames_in(path)
    for f in fs[keep:]:
        os.remove(f)
    return len(fs)


def log(msg):
    print(msg, flush=True)


# ════════════════════════════════════════════════════════ 阶段 0：抽帧

def stage_extract(name, force=False):
    """mp4 → raw/*.png。已有就跳过。"""
    out = stage_dir(name, 'raw')
    fs = frames_in(out)
    if fs and not force:
        return len(fs)
    mp4 = os.path.join(ANIM, name + '.mp4')
    if not os.path.exists(mp4):
        raise FileNotFoundError('缺源视频: ' + mp4)
    os.makedirs(out, exist_ok=True)
    for f in fs:
        os.remove(f)
    subprocess.run(['ffmpeg', '-y', '-v', 'error', '-i', mp4,
                    os.path.join(out, 'f%04d.png')], check=True)
    return len(frames_in(out))


# ════════════════════════════════════════════════════════ 阶段 1：BiRefNet 抠图

_model_cache = {}


def load_birefnet(kind='hr-matting', device='cuda'):
    """按 kind 缓存模型。不用 from_pretrained：权重统一在 ~/.u2net。"""
    if kind in _model_cache:
        return _model_cache[kind]
    import torch
    import importlib.util
    from safetensors.torch import load_file

    w = BIREFNET_WEIGHTS[kind]
    if not os.path.exists(w):
        raise FileNotFoundError('缺权重: ' + w)

    if BIREFNET_DIR not in sys.path:
        sys.path.insert(0, BIREFNET_DIR)
    spec = importlib.util.spec_from_file_location(
        'birefnet_mod', os.path.join(BIREFNET_DIR, 'birefnet.py'))
    mod = importlib.util.module_from_spec(spec)
    sys.modules['birefnet_mod'] = mod
    spec.loader.exec_module(mod)

    model = mod.BiRefNet()
    sd = load_file(w)
    missing, unexpected = model.load_state_dict(sd, strict=False)
    if missing:
        log('    警告: %d 个参数没对上' % len(missing))
    model.eval().to(device)
    if device == 'cuda':
        model.half()
    _model_cache[kind] = (model, device)
    return _model_cache[kind]


def birefnet_predict(model, device, img, size=1024):
    """单张 → 0~255 概率图（与原图同尺寸）。"""
    import torch
    orig = img.size
    x = img.resize((size, size), Image.LANCZOS)
    arr = np.asarray(x, dtype=np.float32) / 255.0
    mean = np.array([0.485, 0.456, 0.406], dtype=np.float32)
    std = np.array([0.229, 0.224, 0.225], dtype=np.float32)
    arr = (arr - mean) / std
    t = torch.from_numpy(arr.transpose(2, 0, 1)).unsqueeze(0).to(device)
    if device == 'cuda':
        t = t.half()
    with torch.no_grad():
        out = model(t)
    pred = out[-1] if isinstance(out, (list, tuple)) else out
    pred = pred.sigmoid().cpu().float().numpy()[0, 0]
    return np.asarray(Image.fromarray((pred * 255).astype(np.uint8)).resize(
        orig, Image.BILINEAR))


def stage_cutout(name, force=False, kind='hr-matting'):
    """raw → gpu（原图 + BiRefNet mask）。"""
    src = frames_in(stage_dir(name, 'raw'))
    if not src:
        raise FileNotFoundError('缺 raw 帧: ' + name)
    out = stage_dir(name, 'gpu')
    os.makedirs(out, exist_ok=True)
    if not force and len(frames_in(out)) == len(src):
        return len(src)
    clean_stage(out)

    model, device = load_birefnet(kind)
    t0 = time.time()
    for i, fp in enumerate(src):
        img = Image.open(fp).convert('RGB')
        mask = birefnet_predict(model, device, img)
        Image.fromarray(np.dstack([np.asarray(img), mask]), 'RGBA').save(
            os.path.join(out, os.path.basename(fp)))
        if (i + 1) % 20 == 0:
            log('    %d/%d  %.0fs' % (i + 1, len(src), time.time() - t0))
    return len(src)


# ════════════════════════════════════════════════════════ 阶段 2：缝隙补洞

def _edt_fg(mask):
    """前景像素到最近背景的欧氏距离（近似，两遍扫描）。"""
    H, W = mask.shape
    INF = 1e9
    d = np.where(mask, INF, 0.0)
    a, b = 1.0, 1.4142135623730951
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


def _erode(m, r=1):
    o = m.copy()
    for _ in range(r):
        c = o.copy()
        c[1:, :] &= o[:-1, :]; c[:-1, :] &= o[1:, :]
        c[:, 1:] &= o[:, :-1]; c[:, :-1] &= o[:, 1:]
        c[0, :] = c[-1, :] = False; c[:, 0] = c[:, -1] = False
        o = c
    return o


def _components(mask, min_area):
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


GAP = dict(ring_dark=0.15, bg_tol=18.0, min_area=25,
           guard_px=22.0, uniformity=9.0, max_ratio=0.03)


def punch_holes(src, alpha, p=GAP):
    """把"离轮廓很近、四周是暗线稿、颜色接近背景"的小块 alpha 归零。"""
    H, W = alpha.shape
    fg = alpha > 0.5
    fg_total = int(fg.sum())
    if fg_total == 0:
        return alpha
    bg = np.median(np.concatenate([
        src[:4, :].reshape(-1, 3), src[-4:, :].reshape(-1, 3),
        src[:, :4].reshape(-1, 3), src[:, -4:].reshape(-1, 3)]), axis=0)
    dist_bg = np.sqrt(((src - bg) ** 2).sum(axis=2))
    lum = src @ np.array([0.299, 0.587, 0.114])
    depth = _edt_fg(fg)
    inner = _erode(fg, 1)
    cand = inner & (dist_bg < p['bg_tol'])

    out = alpha.copy()
    for ys, xs in _components(cand, p['min_area']):
        n = len(ys)
        if n > fg_total * p['max_ratio']:
            continue
        if float(np.median(depth[ys, xs])) > p['guard_px']:
            continue
        if src[ys, xs].std(axis=0).mean() > p['uniformity']:
            continue
        y0, y1 = max(0, ys.min() - 2), min(H, ys.max() + 3)
        x0, x1 = max(0, xs.min() - 2), min(W, xs.max() + 3)
        ring = np.zeros((H, W), bool)
        ring[y0:y1, x0:x1] = True
        ring[ys, xs] = False
        if not ring.any():
            continue
        if (lum[ring] < 175).mean() < p['ring_dark']:
            continue
        out[ys, xs] = 0.0
    return out


def stage_holes(name, force=False):
    """gpu → holefix。"""
    src = frames_in(stage_dir(name, 'gpu'))
    if not src:
        raise FileNotFoundError('缺 gpu 帧: ' + name)
    out = stage_dir(name, 'holefix')
    os.makedirs(out, exist_ok=True)
    if not force and len(frames_in(out)) == len(src):
        return len(src)
    clean_stage(out)
    punched = 0
    for fp in src:
        arr = np.asarray(Image.open(fp).convert('RGBA'))
        s = arr[:, :, :3].astype(np.float64)
        al = arr[:, :, 3] / 255.0
        al2 = punch_holes(s, al)
        punched += int((al > 0.5).sum() - (al2 > 0.5).sum())
        Image.fromarray(np.dstack([arr[:, :, :3],
                                   (np.clip(al2, 0, 1) * 255).astype(np.uint8)]),
                        'RGBA').save(os.path.join(out, os.path.basename(fp)))
    log('    补洞: 共挖掉 %d 像素' % punched)
    return len(src)


# ════════════════════════════════════════════════════════ 阶段 3：羽化 + 并集 mask

FEATHER = 1.5
SMOOTH = 1
# 低于这个 alpha 的一律当背景（压掉模型在空白处的零星概率）
ALPHA_FLOOR = 28
# 轻微模糊，抹掉逐帧的高频抖动。0.6 是实测：再大边缘会发虚，再小抖动还在
ALPHA_BLUR = 0.6


def _morph(mask, r, growing):
    out = mask.copy()
    for _ in range(r):
        m = out.copy()
        if growing:
            out[1:, :] |= m[:-1, :]; out[:-1, :] |= m[1:, :]
            out[:, 1:] |= m[:, :-1]; out[:, :-1] |= m[:, 1:]
        else:
            out[1:, :] &= m[:-1, :]; out[:-1, :] &= m[1:, :]
            out[:, 1:] &= m[:, :-1]; out[:, :-1] &= m[:, 1:]
            out[0, :] = out[-1, :] = False
            out[:, 0] = out[:, -1] = False
    return out


def feather(mask, width=FEATHER, smooth=SMOOTH):
    m = mask
    if smooth > 0:
        m = _morph(_morph(m, smooth, False), smooth, True)
        m = _morph(_morph(m, smooth, True), smooth, False)
    if width <= 0:
        return m.astype(np.float64)
    d = _edt_fg(m)
    al = np.clip(d / width, 0.0, 1.0)
    al = al * al * (3.0 - 2.0 * al)
    al[~m] = 0.0
    return al


def stage_alpha(name, force=False):
    """
    holefix → rgba：把 BiRefNet 的软概率图整理成可用的 alpha。

    ## 为什么**不用**并集 mask（这条推翻了旧版做法）

    旧版（knockout-video-frames.mjs）取并集，是因为它用的是**硬二值**色键蒙版：
    逐帧二值化会让轮廓一顿一顿地抖，取并集能压住抖动，代价是轮廓"发胖"。

    BiRefNet 输出的是 **0~255 的软概率**，它本身就是 matting 模型，
    边缘天然带过渡。这时再取并集是双重损失：
      · 并集把每帧的真实轮廓抹平成一个"最大外廓"，动作一帧帧走过去时，
        那些**本已透明的位置被填成不透明**，于是背景的白色留在画面上（白色"鬓角"）；
      · 还会把软边缘重新变成硬边。

    所以这里直接用**每帧自己的概率**，只做三件事：
      ① 低于 floor 的噪点清成 0（编码噪声、模型不确定的边角）
      ② 轻微高斯模糊，抹掉逐帧的高频抖动（这才是抖动真正该用的手段）
      ③ 归一化，保住半透明边缘的过渡带
    """
    src = frames_in(stage_dir(name, 'holefix'))
    if not src:
        raise FileNotFoundError('缺 holefix 帧: ' + name)
    out = stage_dir(name, 'rgba')
    os.makedirs(out, exist_ok=True)
    if not force and len(frames_in(out)) == len(src):
        return len(src)
    clean_stage(out)

    from PIL import ImageFilter
    for f in src:
        arr = np.asarray(Image.open(f).convert('RGBA'))
        rgb = arr[:, :, :3]
        a = arr[:, :, 3].astype(np.float32)
        a[a < ALPHA_FLOOR] = 0.0
        aimg = Image.fromarray(a.astype(np.uint8), 'L').filter(
            ImageFilter.GaussianBlur(ALPHA_BLUR))
        a = np.asarray(aimg).astype(np.float32)
        a[a < ALPHA_FLOOR] = 0.0
        Image.fromarray(np.dstack([rgb, a.astype(np.uint8)])).save(
            os.path.join(out, os.path.basename(f)))
    return len(src)


# ════════════════════════════════════════════════════════ 阶段 4：烘焙洋红色键

def bake_colorkey(rgba, key=KEY):
    """alpha → RGB 里的洋红。半透明按 alpha 插值，shader 能反解出来。"""
    rgb = rgba[:, :, :3].astype(np.float32)
    a = (rgba[:, :, 3:4].astype(np.float32)) / 255.0
    k = np.array(key, dtype=np.float32).reshape(1, 1, 3)
    out = rgb * a + k * (1.0 - a)
    return np.clip(out, 0, 255).astype(np.uint8)


def stage_colorkey(name, force=False):
    src = frames_in(stage_dir(name, 'rgba'))
    if not src:
        raise FileNotFoundError('缺 rgba 帧: ' + name)
    out = stage_dir(name, 'colorkey')
    os.makedirs(out, exist_ok=True)
    if not force and len(frames_in(out)) == len(src):
        return len(src)
    clean_stage(out)
    for f in src:
        arr = np.asarray(Image.open(f).convert('RGBA'))
        Image.fromarray(bake_colorkey(arr), 'RGB').save(
            os.path.join(out, os.path.basename(f)))
    return len(src)


# ════════════════════════════════════════════════════════ 阶段 5：循环交叉淡化

XFADE = 6


def make_loop(frames, nxf=XFADE):
    """
    最后 nxf 帧替换成「尾部动作」与「开头动作」的线性混合。

    朴素做法（尾部淡出、头部淡入）会砍掉一截动作长度。
    这里保留全部帧，只改尾部，让最后一帧恰好等于第一帧。
    预乘 alpha 混合，避免边缘出灰边。
    """
    N = len(frames)
    nxf = max(1, min(nxf, N // 4))
    imgs = [np.asarray(Image.open(f).convert('RGBA')).astype(np.float64) for f in frames]
    out = list(imgs[:N - nxf])
    for k in range(nxf):
        a = imgs[N - nxf + k]
        b = imgs[k]
        t = (k + 1) / (nxf + 1)
        aa = a[:, :, 3:4] / 255.0
        ba = b[:, :, 3:4] / 255.0
        pm = a[:, :, :3] * aa * (1 - t) + b[:, :, :3] * ba * t
        na = aa * (1 - t) + ba * t
        rgb = np.where(na > 1e-6, pm / np.maximum(na, 1e-6), 0)
        out.append(np.dstack([rgb, na * 255.0]))
    return out


def stage_loop(name, force=False):
    """colorkey → loop（仅循环动作）。"""
    src = frames_in(stage_dir(name, 'colorkey'))
    if not src:
        raise FileNotFoundError('缺 colorkey 帧: ' + name)
    out = stage_dir(name, 'loop')
    os.makedirs(out, exist_ok=True)
    if not force and len(frames_in(out)) == len(src):
        return len(src)
    clean_stage(out)
    # loop 阶段在 colorkey 之后做，所以要在色键空间里混合——
    # 洋红代表"透明"，直接混会混出脏色。先反解回 rgba 再混，再烘回去。
    rgba_frames = []
    for f in src:
        arr = np.asarray(Image.open(f).convert('RGB')).astype(np.float32)
        # 反解 alpha：keyness = min(min(r,b), 1-g)
        r, g, b = arr[:, :, 0] / 255, arr[:, :, 1] / 255, arr[:, :, 2] / 255
        keyness = np.minimum(np.minimum(r, b), 1.0 - g)
        a = np.clip((0.85 - keyness) / 0.35, 0.0, 1.0)
        a = np.where(keyness > 0.85, 0.0, a)
        k = np.array(KEY, dtype=np.float32).reshape(1, 1, 3)
        rgb = np.where(a[:, :, None] > 1e-4,
                       (arr - k * (1 - a[:, :, None])) / np.maximum(a[:, :, None], 1e-4),
                       0)
        rgba_frames.append(np.dstack([np.clip(rgb, 0, 255), a * 255]))
    tmp = []
    for i, arr in enumerate(rgba_frames):
        p = os.path.join(BUILD, name, '_tmprgba_%04d.png' % i)
        Image.fromarray(np.clip(arr, 0, 255).astype(np.uint8), 'RGBA').save(p)
        tmp.append(p)
    mixed = make_loop(tmp)
    for p in tmp:
        os.remove(p)

    for i, arr in enumerate(mixed):
        rgba = np.clip(arr, 0, 255).astype(np.uint8)
        Image.fromarray(bake_colorkey(rgba), 'RGB').save(
            os.path.join(out, 'x%04d.png' % (i + 1)))
    return len(mixed)


# ════════════════════════════════════════════════════════ 阶段 6：编码

CRF = 30


def stage_encode(name, looped=False, force=False):
    """loop/colorkey → assets/anim/<id>.webm（VP9，无 alpha，洋红已在 RGB 里）。"""
    src_dir = stage_dir(name, 'loop' if looped else 'colorkey')
    src = frames_in(src_dir)
    if not src:
        raise FileNotFoundError('缺编码源帧: ' + src_dir)
    out = os.path.join(ANIM, name + '.webm')
    if os.path.exists(out) and not force:
        return os.path.getsize(out)

    tmp = os.path.join(ANIM, '_new-' + name + '.webm')
    # 帧名不一定是连续编号（loop 用 x0001 起、colorkey 是 f0001 起），
    # 且本机 ffmpeg 的 libavformat 不支持 -pattern_type glob，
    # 所以先把要编的帧按顺序**重命名成连续序号**到一个临时目录。
    seq = os.path.join(BUILD, name, '_seq')
    if os.path.isdir(seq):
        shutil.rmtree(seq)
    os.makedirs(seq)
    try:
        for i, f in enumerate(src, 1):
            shutil.copyfile(f, os.path.join(seq, 'q%05d.png' % i))
        subprocess.run([
            'ffmpeg', '-y', '-v', 'error',
            '-framerate', str(FPS),
            '-i', os.path.join(seq, 'q%05d.png'),
            '-vf', 'scale=%d:%d:flags=lanczos' % (OUT_SIZE, OUT_SIZE),
            '-c:v', 'libvpx-vp9', '-pix_fmt', 'yuv420p',
            '-b:v', '0', '-crf', str(CRF), '-row-mt', '1',
            '-auto-alt-ref', '0',
            tmp], check=True)
    finally:
        shutil.rmtree(seq, ignore_errors=True)

    shutil.move(tmp, out)
    return os.path.getsize(out)


# ════════════════════════════════════════════════════════ 体检闸门

def check_clip(name):
    """
    编码后的自检。返回 (ok, 说明)。

    判据（对应 inspect-clip.py 的 flag）：
      · 四个角必须仍然是洋红 —— 说明色键区域没被编码器吃掉
      · 角色占比 12%~72% —— 太小说明没画出来，太大说明爆框
    """
    out = os.path.join(ANIM, name + '.webm')
    if not os.path.exists(out):
        return False, '文件不存在'
    p = subprocess.run(
        ['ffmpeg', '-v', 'error', '-i', out, '-frames:v', '1',
         '-pix_fmt', 'rgb24', '-f', 'rawvideo', '-'],
        capture_output=True)
    buf = np.frombuffer(p.stdout, dtype=np.uint8)
    if buf.size < 512 * 512 * 3:
        return False, '解不出帧'
    fr = buf[:512 * 512 * 3].reshape(512, 512, 3).astype(np.int16)
    k = 12
    corners = np.concatenate([fr[:k, :k].reshape(-1, 3), fr[:k, -k:].reshape(-1, 3),
                              fr[-k:, :k].reshape(-1, 3), fr[-k:, -k:].reshape(-1, 3)])
    # 洋红判据：G 低、R/B 高
    keyness = np.minimum(np.minimum(corners[:, 0], corners[:, 2]), 255 - corners[:, 1])
    key_ratio = float((keyness > 216).mean())
    if key_ratio < 0.6:
        return False, '背景不是洋红（%.0f%%）' % (key_ratio * 100)
    # 角色占比 = 非洋红像素
    allk = np.minimum(np.minimum(fr[:, :, 0], fr[:, :, 2]), 255 - fr[:, :, 1])
    fg = float((allk <= 216).mean())
    if fg < 0.12:
        return False, '角色占比过小（%.1f%%）' % (fg * 100)
    if fg > 0.72:
        return False, '角色占比过大（%.2f%%），可能爆框' % (fg * 100)
    return True, 'fg=%.1f%% bgkey=%.0f%%' % (fg * 100, key_ratio * 100)


# ════════════════════════════════════════════════════════ 编排

def load_catalog():
    if not os.path.exists(CATALOG_JSON):
        raise SystemExit('缺 catalog.json —— 先跑 node scripts/gen-actions.mjs --export-catalog')
    with open(CATALOG_JSON, encoding='utf-8') as f:
        return {a['id']: a for a in json.load(f)}


def built_ids():
    return {os.path.basename(p)[:-5] for p in glob.glob(os.path.join(ANIM, '*.webm'))
            if not os.path.basename(p).startswith('_new-')}


def build_one(name, spec, force=False, force_stage=None):
    """
    跑完一条动作的所有阶段。

    `force_stage` 只有调试时才给：只跑那一个阶段，其余跳过。
    注意阶段函数都收 `force`，含义是"重做"；调试时要重做那一阶段本身，
    所以对命中阶段传 force=True。
    """
    t0 = time.time()
    looped = bool(spec.get('loop'))
    log('\n[%s] %s' % (name, 'loop' if looped else 'once'))

    if force_stage is None and not force and os.path.exists(os.path.join(ANIM, name + '.webm')):
        ok, why = check_clip(name)
        if ok:
            log('  已存在且通过体检 (%s)，跳过' % why)
            return True
        log('  已存在但体检不过 (%s)，重做后期' % why)

    def step(stage_name, fn, *args, **kw):
        """跑一个阶段；给了 force_stage 就只跑它。"""
        if force_stage is not None and force_stage != stage_name:
            return None
        # 全量 --force 时每个阶段都重做；单阶段调试时只重做这一个
        do_force = force or (force_stage == stage_name)
        return fn(*args, force=do_force, **kw)

    try:
        n = step('extract', stage_extract, name)
        if n:
            log('  raw      %d 帧' % n)
        step('cutout', stage_cutout, name)
        step('holes', stage_holes, name)
        step('alpha', stage_alpha, name)
        step('colorkey', stage_colorkey, name)
        if looped:
            step('loop', stage_loop, name)
        size = step('encode', stage_encode, name, looped=looped)
    except Exception as e:
        log('  ✗ 失败: %s' % e)
        return False

    # 只跑中间阶段（不含 encode）时不做成品体检——那时还生不出成品
    if force_stage is not None and force_stage != 'encode':
        log('  ✓ 阶段 %s 完成  %.0fs' % (force_stage, time.time() - t0))
        return True

    ok, why = check_clip(name)
    if not ok:
        log('  ✗ 体检不过: %s' % why)
        return False
    log('  ✓ %s.webm  %.0fKB  %s  %.0fs' % (
        name, (size or 0) / 1024, why, time.time() - t0))
    return True


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('ids', nargs='*', help='只做指定动作（默认全部缺的）')
    ap.add_argument('--list', action='store_true', help='看进度')
    ap.add_argument('--force', action='store_true', help='强制重做')
    ap.add_argument('--stage', default=None,
                    choices=['extract', 'cutout', 'holes', 'alpha', 'colorkey', 'loop', 'encode'],
                    help='只跑某一阶段（调试用）')
    args = ap.parse_args()

    cat = load_catalog()
    done = built_ids()

    if args.list:
        log('动作总数: %d' % len(cat))
        log('已产出:   %d' % len([i for i in cat if i in done]))
        miss = [i for i in cat if i not in done]
        log('待产出:   %d' % len(miss))
        for g in ('base', 'move', 'emotion', 'gesture', 'interact', 'agent', 'pose', 'ambient'):
            tot = [i for i in cat if cat[i].get('group') == g]
            got = [i for i in tot if i in done]
            log('  %-10s %3d/%3d' % (g, len(got), len(tot)))
        if miss:
            log('\n缺: ' + ' '.join(miss))
        return

    targets = args.ids or [i for i in cat if i not in done]
    if not targets:
        log('全部已完成。')
        return

    log('待处理 %d 个动作' % len(targets))
    okc = 0
    fails = []
    for name in targets:
        spec = cat.get(name)
        if not spec:
            log('未知动作: %s' % name)
            continue
        if build_one(name, spec, force=args.force, force_stage=args.stage):
            okc += 1
        else:
            fails.append(name)

    log('\n完成 %d/%d' % (okc, len(targets)))
    if fails:
        log('失败: ' + ' '.join(fails))
        sys.exit(1)


if __name__ == '__main__':
    main()
