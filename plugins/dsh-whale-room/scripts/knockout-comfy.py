"""
离线抠像管线 v8 —— ComfyUI BiRefNet（当前最强的开源抠图模型）。

为什么换 BiRefNet：
  · isnet-anime 是针对动漫微调的 U2Net 系模型，对「白色衣服 vs 白色背景」
    这种低对比边界仍然会漏（实测视频里胸部、裙摆仍有残留白）。
  · BiRefNet 是 2024 年的双参考高分辨率分割网络，在 DIS5K / HRSOD 上
    显著优于 U2Net 系；它对硬边线稿和半透明边缘的处理好很多。
  · 本机 ComfyUI 里已经有 birefnet.safetensors（423MB），直接可用。

流程：
  逐帧 PNG → 上传 ComfyUI → LoadBackgroundRemovalModel(birefnet)
           → RemoveBackground → 拿 MASK → 与原图合成 alpha
           → 距离场羽化 → VP9 alpha 编码 webm

为什么要走 ComfyUI 而不是 rembg：
  rembg 只有 isnet-anime / u2net 这些；BiRefNet 的 ONNX 版在 rembg 里
  叫 birefnet-general，但需要另外下载 900MB+。本机 ComfyUI 已有权重，
  复用最省事。

用法：
    python knockout-comfy.py <动作> [...]
    python knockout-comfy.py --single <图片>   # 单图测试
"""
import numpy as np
from PIL import Image
import subprocess, os, sys, io, glob, time, json, base64, urllib.request

sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8', errors='replace')

ROOT = r'E:\my-project\dsh-vyra-plugins\plugins\dsh-whale-room'
ANIM = os.path.join(ROOT, 'assets', 'anim')
WORK = os.path.join(ROOT, '.anim-build')
TMP = os.path.join(ROOT, '.tmp-check')

COMFY = 'http://127.0.0.1:8188'
AUTH = os.environ.get('COMFYUI_AUTH', '')
MODEL = 'birefnet.safetensors'

DEFAULTS = dict(feather=1.5, smooth=1, size=512, fps=24, crf=30)


# ---------------------------------------------------------------- Comfy 通信

def _headers():
    h = {'Content-Type': 'application/json'}
    if AUTH:
        h['Authorization'] = 'Basic ' + base64.b64encode(AUTH.encode()).decode()
    return h


def comfy_upload(png_path, name):
    """把 PNG 传到 ComfyUI 的 input 目录。用 /upload/image 接口。"""
    boundary = '----whale' + str(int(time.time() * 1000))
    with open(png_path, 'rb') as f:
        data = f.read()

    body = b''
    body += ('--' + boundary + '\r\n').encode()
    body += b'Content-Disposition: form-data; name="image"; filename="' + name.encode() + b'"\r\n'
    body += b'Content-Type: image/png\r\n\r\n'
    body += data + b'\r\n'
    body += ('--' + boundary + '\r\n').encode()
    body += b'Content-Disposition: form-data; name="overwrite"\r\n\r\ntrue\r\n'
    body += ('--' + boundary + '--\r\n').encode()

    req = urllib.request.Request(COMFY + '/upload/image', data=body, method='POST')
    req.add_header('Content-Type', 'multipart/form-data; boundary=' + boundary)
    if AUTH:
        req.add_header('Authorization', 'Basic ' + base64.b64encode(AUTH.encode()).decode())
    with urllib.request.urlopen(req, timeout=120) as r:
        return json.loads(r.read())['name']


def comfy_graph(image_name):
    return {
        '1': {'class_type': 'LoadBackgroundRemovalModel',
              'inputs': {'bg_removal_name': MODEL}},
        '2': {'class_type': 'LoadImage', 'inputs': {'image': image_name}},
        '3': {'class_type': 'RemoveBackground',
              'inputs': {'bg_removal_model': ['1', 0], 'image': ['2', 0]}},
        # MASK → IMAGE 才能通过 SaveImage 取回；同时保留原图
        '4': {'class_type': 'MaskToImage', 'inputs': {'mask': ['3', 0]}},
        '5': {'class_type': 'SaveImage',
              'inputs': {'images': ['4', 0], 'filename_prefix': 'whale_mask'}},
        '6': {'class_type': 'SaveImage',
              'inputs': {'images': ['2', 0], 'filename_prefix': 'whale_src'}},
    }


def _get(url, timeout=30):
    """带认证的 GET。ComfyUI 开了 Basic Auth 时所有接口都要。"""
    req = urllib.request.Request(url)
    if AUTH:
        req.add_header('Authorization', 'Basic ' + base64.b64encode(AUTH.encode()).decode())
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return r.read()


def comfy_run(image_name, timeout=180):
    """提交并等待，返回 (mask_array, src_array)"""
    payload = json.dumps({'prompt': comfy_graph(image_name)}).encode()
    req = urllib.request.Request(COMFY + '/prompt', data=payload, method='POST',
                                 headers=_headers())
    with urllib.request.urlopen(req, timeout=60) as r:
        pid = json.loads(r.read())['prompt_id']

    t0 = time.time()
    while time.time() - t0 < timeout:
        h = json.loads(_get(COMFY + '/history/' + pid))
        if pid in h:
            out = h[pid]['outputs']
            mask_img = out['5']['images'][0]
            return _fetch(mask_img), None
        time.sleep(0.25)
    raise TimeoutError('ComfyUI 超时: ' + image_name)


def _fetch(info):
    q = 'filename=%s&subfolder=%s&type=%s' % (
        urllib.parse.quote(info['filename']),
        urllib.parse.quote(info.get('subfolder', '')),
        info.get('type', 'output'))
    return np.asarray(Image.open(io.BytesIO(_get(COMFY + '/view?' + q, 60))).convert('L'))


import urllib.parse  # noqa: E402


# ---------------------------------------------------------------- 图像处理

def _morph(mask, r, growing):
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


def edt(mask):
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


def feather(mask, width, smooth):
    m = mask
    if smooth > 0:
        m = _morph(_morph(m, smooth, False), smooth, True)
        m = _morph(_morph(m, smooth, True), smooth, False)
    if width <= 0:
        return m.astype(np.float64)
    d = edt(m)
    al = np.clip(d / width, 0.0, 1.0)
    al = al * al * (3.0 - 2.0 * al)
    al[~m] = 0.0
    return al


# ---------------------------------------------------------------- 主流程

def cut_one(png_path, p, tag='tmp'):
    name = comfy_upload(png_path, 'whale_%s.png' % tag)
    mask_l, _ = comfy_run(name)
    src = np.asarray(Image.open(png_path).convert('RGB'))
    # ComfyUI 的 MASK → IMAGE 是灰度；尺寸可能和原图一致
    if mask_l.shape != src.shape[:2]:
        mask_l = np.asarray(Image.fromarray(mask_l).resize(
            (src.shape[1], src.shape[0]), Image.BILINEAR))
    m = mask_l > 127
    al = feather(m, p['feather'], p['smooth'])
    return src, al


def process(name, **kw):
    p = dict(DEFAULTS)
    p.update({k: v for k, v in kw.items() if v is not None})

    fdir = os.path.join(WORK, name, 'raw')
    fs = sorted(glob.glob(os.path.join(fdir, '*.png')))
    if not fs:
        os.makedirs(fdir, exist_ok=True)
        mp4 = os.path.join(ANIM, name + '.mp4')
        subprocess.run(['ffmpeg', '-y', '-v', 'error', '-i', mp4,
                        os.path.join(fdir, 'f%03d.png')], check=True)
        fs = sorted(glob.glob(os.path.join(fdir, '*.png')))
    print('  %d 帧  BiRefNet  羽化 %.1fpx' % (len(fs), p['feather']))

    outdir = os.path.join(WORK, name, 'rgba')
    os.makedirs(outdir, exist_ok=True)

    t0 = time.time()
    stats = []
    for i, fp in enumerate(fs):
        src, al = cut_one(fp, p, '%s_%03d' % (name, i))
        stats.append(dict(op=(al > 0.9).mean(), semi=((al > 0.05) & (al < 0.9)).mean()))
        Image.fromarray(np.dstack([src, (al * 255).astype(np.uint8)]), 'RGBA').save(
            os.path.join(outdir, os.path.basename(fp)))
        if (i + 1) % 10 == 0 or i == len(fs) - 1:
            el = time.time() - t0
            print('    %d/%d  %.1fs  (%.2fs/帧)' % (i + 1, len(fs), el, el / (i + 1)))

    avg_op = np.mean([s['op'] for s in stats]) * 100
    avg_semi = np.mean([s['semi'] for s in stats]) * 100
    print('  alpha: 不透明 %.1f%%  半透明 %.2f%%' % (avg_op, avg_semi))

    out = os.path.join(ANIM, name + '.webm')
    sz = p['size']
    subprocess.run([
        'ffmpeg', '-y', '-v', 'error', '-framerate', str(p['fps']),
        '-i', os.path.join(outdir, 'f%03d.png'),
        '-vf', 'scale=%d:%d:flags=lanczos' % (sz, sz),
        '-c:v', 'libvpx-vp9', '-pix_fmt', 'yuva420p',
        '-b:v', '0', '-crf', str(p['crf']), '-row-mt', '1', '-auto-alt-ref', '0',
        out], check=True)
    print('  ✓ %s.webm  %.2f MB' % (name, os.path.getsize(out) / 1024 / 1024))


if __name__ == '__main__':
    args = sys.argv[1:]
    if '--single' in args:
        img = args[args.index('--single') + 1]
        src, al = cut_one(img, dict(feather=1.5, smooth=1), 'single')
        out = os.path.join(TMP, 'comfy-single.png')
        Image.fromarray(np.dstack([src, (al * 255).astype(np.uint8)]), 'RGBA').save(out)
        print('-> ' + out)
        sys.exit(0)

    keymap = {'--feather': ('feather', float), '--smooth': ('smooth', int),
              '--size': ('size', int), '--crf': ('crf', int)}
    kw, names, skip = {}, [], False
    for i, a in enumerate(args):
        if skip:
            skip = False
            continue
        if a in keymap:
            k, conv = keymap[a]
            kw[k] = conv(args[i + 1])
            skip = True
            continue
        if a.startswith('--'):
            continue
        names.append(a)

    for n in (names or ['think']):
        print('\n[' + n + ']')
        try:
            process(n, **kw)
        except Exception as e:
            import traceback
            print('  x ' + n + ': ' + str(e))
            traceback.print_exc()
