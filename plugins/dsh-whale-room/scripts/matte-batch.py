"""
抠像批处理 —— 把「已生成的视频」自动跑完所有后处理阶段。

## 分工边界

那边（另一个会话）负责 H3 生成 → `.anim-build/<id>/raw/*.png`
这边（本脚本）负责后续全部：

    raw/*.png
      → gpu/*.png        BiRefNet 抠图        （GPU，可跳过）
      → holefix/*.png    缝隙补洞             （CPU）
      → rgba/*.png       羽化 + 合 alpha      （CPU）
      → colorkey/*.png   烘焙洋红色键         （CPU，可选）
      → webm             VP9 编码             （CPU）

## 两种模式

    # 只跑到 rgba（推荐：保留真 alpha，画质最好）
    python scripts/matte-batch.py --mode alpha

    # 跑到 colorkey（兼容模式：纯 RGB，任何浏览器都不怕）
    python scripts/matte-batch.py --mode colorkey

## 断点续跑

每个阶段都幂等：产物存在就跳过。断了重跑即可。

## 只处理已完成的

默认跳过 raw 为空的目录 —— 那些是还没生成完的，不浪费时间。
"""
import os
import sys
import io
import glob
import time
import shutil
import argparse
import subprocess

import numpy as np
from PIL import Image

sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8', errors='replace')

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ANIM = os.path.join(ROOT, 'assets', 'anim')
BUILD = os.path.join(ROOT, '.anim-build')

BIREFNET_DIR = r'E:\my-project\dsh-vyra-plugins\.tmp\birefnet'
BIREFNET_WEIGHTS = {
    'matting': r'C:\Users\Administrator\.u2net\birefnet-matting.safetensors',
    'hr-matting': r'C:\Users\Administrator\.u2net\birefnet-hr-matting.safetensors',
    'general': r'C:\Users\Administrator\.u2net\birefnet-general.safetensors',
    'portrait': r'C:\Users\Administrator\.u2net\birefnet-portrait.safetensors',
}

MAGENTA = np.array([255, 0, 255], dtype=np.float64)
_model = None


# ─────────────────────────────────── 通用

def frames_of(d, pat='*.png'):
    return sorted(glob.glob(os.path.join(d, pat)))


def pat_of(fs):
    """从第一个文件名推断 ffmpeg 的序号格式（f001 / f0001 混用过）。"""
    n = len(os.path.basename(fs[0]))
    return 'f%04d.png' if n == 9 else 'f%03d.png'


def erode(m, r=1):
    o = m.copy()
    for _ in range(r):
        c = o.copy()
        c[1:, :] &= o[:-1, :]; c[:-1, :] &= o[1:, :]
        c[:, 1:] &= o[:, :-1]; c[:, :-1] &= o[:, 1:]
        c[0, :] = c[-1, :] = False; c[:, 0] = c[:, -1] = False
        o = c
    return o


# ─────────────────────────────────── 阶段 1：BiRefNet

def load_birefnet(kind='matting', device='cuda'):
    global _model
    if _model is not None:
        return _model
    import torch
    import importlib.util
    if BIREFNET_DIR not in sys.path:
        sys.path.insert(0, BIREFNET_DIR)
    spec = importlib.util.spec_from_file_location(
        'birefnet_mod', os.path.join(BIREFNET_DIR, 'birefnet.py'))
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    from safetensors.torch import load_file
    m = mod.BiRefNet()
    missing, unexpected = m.load_state_dict(load_file(BIREFNET_WEIGHTS[kind]), strict=False)
    if missing or unexpected:
        print('  权重不匹配: 缺%d 多%d' % (len(missing), len(unexpected)))
    m.eval().to(device).half()
    _model = m
    return m


def stage_cutout(name, force=False):
    src = os.path.join(BUILD, name, 'raw')
    dst = os.path.join(BUILD, name, 'gpu')
    fs = frames_of(src)
    if not fs:
        return 'no-raw'
    os.makedirs(dst, exist_ok=True)
    if not force and len(frames_of(dst)) >= len(fs):
        return 'skip'

    import torch
    model = load_birefnet()
    t0 = time.time()
    for i, fp in enumerate(fs):
        out = os.path.join(dst, os.path.basename(fp))
        if not force and os.path.exists(out):
            continue
        im = Image.open(fp).convert('RGB')
        w, h = im.size
        t = torch.from_numpy(np.asarray(im)).permute(2, 0, 1).float().unsqueeze(0) / 255.0
        t = torch.nn.functional.interpolate(t, size=(1024, 1024), mode='bilinear',
                                            align_corners=False).to('cuda').half()
        with torch.inference_mode():
            pred = model(t)[-1].sigmoid()
        pred = torch.nn.functional.interpolate(pred.float(), size=(h, w),
                                               mode='bilinear', align_corners=False)
        a = (pred[0, 0].cpu().numpy() * 255).astype(np.uint8)
        Image.fromarray(np.dstack([np.asarray(im), a]), 'RGBA').save(out)
        if (i + 1) % 15 == 0:
            print('    %d/%d  %.1fs' % (i + 1, len(fs), time.time() - t0))
    return '%.1fs' % (time.time() - t0)


# ─────────────────────────────────── 阶段 2：缝隙补洞

def stage_punch(name, force=False):
    src = os.path.join(BUILD, name, 'gpu')
    dst = os.path.join(BUILD, name, 'holefix')
    fs = frames_of(src)
    if not fs:
        return 'no-gpu'
    os.makedirs(dst, exist_ok=True)
    if not force and len(frames_of(dst)) >= len(fs):
        return 'skip'

    # 复用 punch-gap-holes 的逻辑（R-G 白布保护）
    sys.path.insert(0, os.path.join(ROOT, 'scripts'))
    import importlib
    pg = importlib.import_module('punch-gap-holes')

    p = dict(pg.DEFAULTS)
    p['warm_bias'] = 0.0
    p['ring_dark'] = 0.22

    total = 0
    for fp in fs:
        out = os.path.join(dst, os.path.basename(fp))
        if not force and os.path.exists(out):
            continue
        arr = np.asarray(Image.open(fp).convert('RGBA'))
        src_rgb = arr[:, :, :3].astype(np.float64)
        al = arr[:, :, 3] / 255.0
        al2, st = pg.punch(src_rgb, al, p)
        total += st.get('punched', 0)
        Image.fromarray(np.dstack([arr[:, :, :3],
                                   (np.clip(al2, 0, 1) * 255).astype(np.uint8)]),
                        'RGBA').save(out)
    return 'punch=%d' % total


# ─────────────────────────────────── 阶段 3：羽化 + 合 alpha

def stage_rgba(name, force=False):
    src = os.path.join(BUILD, name, 'holefix')
    if not frames_of(src):
        src = os.path.join(BUILD, name, 'gpu')
    dst = os.path.join(BUILD, name, 'rgba')
    fs = frames_of(src)
    if not fs:
        return 'no-input'
    os.makedirs(dst, exist_ok=True)
    if not force and len(frames_of(dst)) >= len(fs):
        return 'skip'

    try:
        from scipy import ndimage as ndi
    except ImportError:
        ndi = None

    for fp in fs:
        out = os.path.join(dst, os.path.basename(fp))
        if not force and os.path.exists(out):
            continue
        arr = np.asarray(Image.open(fp).convert('RGBA')).astype(np.float64)
        al = arr[:, :, 3] / 255.0

        # 距离场羽化：比高斯模糊更能保住锐利边界
        if ndi is not None:
            m = al > 0.5
            inside = ndi.distance_transform_edt(m)
            outside = ndi.distance_transform_edt(~m)
            sd = inside - outside            # 有符号距离
            feathered = np.clip((sd + 0.75) / 1.5, 0.0, 1.0)
            al = al * 0.35 + feathered * 0.65

        Image.fromarray(np.dstack([arr[:, :, :3].astype(np.uint8),
                                   (np.clip(al, 0, 1) * 255).astype(np.uint8)]),
                        'RGBA').save(out)
    return 'ok'


# ─────────────────────────────────── 阶段 4：烘焙洋红色键

def stage_colorkey(name, force=False):
    src = os.path.join(BUILD, name, 'rgba')
    dst = os.path.join(BUILD, name, 'colorkey')
    fs = frames_of(src)
    if not fs:
        return 'no-rgba'
    os.makedirs(dst, exist_ok=True)
    if not force and len(frames_of(dst)) >= len(fs):
        return 'skip'

    for fp in fs:
        out = os.path.join(dst, os.path.basename(fp))
        if not force and os.path.exists(out):
            continue
        arr = np.asarray(Image.open(fp).convert('RGBA')).astype(np.float64)
        rgb = arr[:, :, :3]
        al = (arr[:, :, 3] / 255.0)[:, :, None]
        baked = rgb * al + MAGENTA * (1 - al)
        Image.fromarray(baked.astype(np.uint8), 'RGB').save(out)
    return 'ok'


# ─────────────────────────────────── 阶段 5：编码

def stage_encode(name, mode='alpha', force=False, size=512, crf=30):
    src_stage = 'rgba' if mode == 'alpha' else 'colorkey'
    src = os.path.join(BUILD, name, src_stage)
    fs = frames_of(src)
    if not fs:
        return 'no-input'

    out = os.path.join(ANIM, name + '.webm')
    if not force and os.path.exists(out):
        # 源帧比产物新 → 重编码
        if os.path.getmtime(out) > max(os.path.getmtime(f) for f in fs):
            return 'skip'

    pix = 'yuva420p' if mode == 'alpha' else 'yuv420p'
    cmd = ['ffmpeg', '-y', '-v', 'error', '-framerate', '24',
           '-i', os.path.join(src, pat_of(fs)),
           '-vf', 'scale=%d:%d:flags=lanczos' % (size, size),
           '-c:v', 'libvpx-vp9', '-pix_fmt', pix,
           '-b:v', '0', '-crf', str(crf), '-row-mt', '1', '-auto-alt-ref', '0',
           out]
    r = subprocess.run(cmd, capture_output=True, text=True)
    if r.returncode != 0:
        return 'ffmpeg: ' + r.stderr[:80]
    return '%.0fKB' % (os.path.getsize(out) / 1024)


# ─────────────────────────────────── 主流程

def done_actions():
    """raw 有帧的才算「已生成」。"""
    out = []
    for d in sorted(glob.glob(os.path.join(BUILD, '*'))):
        if not os.path.isdir(d):
            continue
        if frames_of(os.path.join(d, 'raw')):
            out.append(os.path.basename(d))
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('names', nargs='*')
    ap.add_argument('--mode', choices=['alpha', 'colorkey'], default='alpha')
    ap.add_argument('--stage', choices=['cutout', 'punch', 'rgba', 'colorkey', 'encode'])
    ap.add_argument('--force', action='store_true')
    ap.add_argument('--skip-gpu', action='store_true',
                    help='raw 已手工抠好（如来自绿幕），跳过 BiRefNet')
    ap.add_argument('--list', action='store_true')
    a = ap.parse_args()

    names = a.names or done_actions()
    if a.list:
        print('已生成（raw 有帧）: %d 个' % len(names))
        for n in names:
            marks = []
            for st in ('gpu', 'holefix', 'rgba', 'colorkey'):
                c = len(frames_of(os.path.join(BUILD, n, st)))
                marks.append('%s=%d' % (st, c))
            has = os.path.exists(os.path.join(ANIM, n + '.webm'))
            print('  %-18s %s  webm=%s' % (n, ' '.join(marks), 'Y' if has else '-'))
        return

    if not names:
        print('没有已生成的素材。那边还没产出 raw 帧。')
        return

    print('处理 %d 个动作，模式=%s\n' % (len(names), a.mode))
    widest = max(len(n) for n in names)
    for n in names:
        print('[%s]' % n)
        steps = []
        if not a.skip_gpu:
            steps.append(('cutout', lambda: stage_cutout(n, a.force)))
        if a.mode == 'colorkey':
            steps += [('punch', lambda: stage_punch(n, a.force)),
                      ('rgba', lambda: stage_rgba(n, a.force)),
                      ('colorkey', lambda: stage_colorkey(n, a.force))]
        else:
            steps += [('punch', lambda: stage_punch(n, a.force)),
                      ('rgba', lambda: stage_rgba(n, a.force))]
        steps.append(('encode', lambda: stage_encode(n, a.mode, a.force)))

        if a.stage:
            steps = [(k, f) for k, f in steps if k == a.stage]

        for label, fn in steps:
            try:
                r = fn()
                print('  %-9s %s' % (label, r))
            except Exception as e:
                import traceback
                print('  %-9s ✗ %s' % (label, e))
                traceback.print_exc()
                break
        print()


if __name__ == '__main__':
    main()
