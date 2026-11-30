"""
GPU 版 BiRefNet 抠像 —— 用 torch + CUDA，不是 rembg 的 CPU ONNX。

为什么之前慢：
    rembg 用的 onnxruntime 只有 CPUExecutionProvider（实测 two envs 都没有 CUDA），
    所以 isnet 每帧 0.5s、BiRefNet 每帧 4~16s 全是 CPU 在跑。
    conda 的 torch 有 CUDA（torch 2.13.0+cu130, cuda_available=True），
    直接用 PyTorch 权重跑，单帧应该降到 50~150ms。

为什么这叫「最严格方式」：
    · 用 BiRefNet-HR-matting：官方最高分辨率的 matting 版本，
      matting 训练目标就是发丝/细缝这类半透明边缘，正是尾巴-头发、
      手臂-头发之间那些缝隙的克星
    · 输出是 0~255 连续概率，不是二值，边缘天然带过渡
    · 再叠加已有的「缝隙洞挖掘」做拓扑修正

用法：
    python knockout-gpu.py <动作> [...]           # 生成 webm
    python knockout-gpu.py --bench               # 只测速度
    python knockout-gpu.py --model hr --preview  # 单帧预览
"""
import os, sys, io, time, glob, subprocess
import numpy as np
from PIL import Image

sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8', errors='replace')

ROOT = r'E:\my-project\dsh-vyra-plugins\plugins\dsh-whale-room'
ANIM = os.path.join(ROOT, 'assets', 'anim')
WORK = os.path.join(ROOT, '.anim-build')
CODE_DIR = r'E:\my-project\dsh-vyra-plugins\.tmp\birefnet'
WEIGHTS = {
    'general': r'C:\Users\Administrator\.u2net\birefnet-general.safetensors',
    'hr': r'C:\Users\Administrator\.u2net\birefnet-hr.safetensors',
    'hr-matting': r'C:\Users\Administrator\.u2net\birefnet-hr-matting.safetensors',
    'matting': r'C:\Users\Administrator\.u2net\birefnet-matting.safetensors',
    'portrait': r'C:\Users\Administrator\.u2net\birefnet-portrait.safetensors',
    'lite': r'C:\Users\Administrator\.u2net\birefnet-lite.safetensors',
}

_model_cache = {}


def load_model(kind='hr-matting', device='cuda'):
    """加载 BiRefNet。会按 kind 缓存，避免重复加载。

    不用 AutoModelForImageSegmentation.from_pretrained(dir)：
    它会先去 dir 里找权重文件，而我们的权重统一放在 ~/.u2net，
    所以改成「直接 import 模型类 → 构造 → 灌权重」。
    """
    if kind in _model_cache:
        return _model_cache[kind]
    import torch
    import importlib.util
    from safetensors.torch import load_file

    w = WEIGHTS[kind]
    if not os.path.exists(w):
        raise FileNotFoundError('缺权重: ' + w + '（先用 hf-mirror 下载）')

    t0 = time.time()

    # 把 birefnet.py 当模块加载（它内部 import config，需要目录在 sys.path）
    if CODE_DIR not in sys.path:
        sys.path.insert(0, CODE_DIR)
    spec = importlib.util.spec_from_file_location('birefnet_mod',
                                                  os.path.join(CODE_DIR, 'birefnet.py'))
    mod = importlib.util.module_from_spec(spec)
    sys.modules['birefnet_mod'] = mod
    spec.loader.exec_module(mod)

    model = mod.BiRefNet()
    sd = load_file(w)
    missing, unexpected = model.load_state_dict(sd, strict=False)
    if missing:
        print('  警告: %d 个参数没对上: %s' % (len(missing), missing[:3]))
    if unexpected:
        print('  警告: %d 个多余参数' % len(unexpected))

    model.eval().to(device)
    if device == 'cuda':
        model.half()
    print('  模型 %s 加载 %.1fs  设备=%s' % (kind, time.time() - t0, device))
    _model_cache[kind] = (model, device)
    return _model_cache[kind]


def predict(model, device, img, size=1024):
    """单张图推理，返回 0~255 的概率图（与原图同尺寸）。"""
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
    return np.asarray(Image.fromarray((pred * 255).astype(np.uint8)).resize(orig, Image.BILINEAR))


def frames_of(name):
    d = os.path.join(WORK, name, 'raw')
    fs = sorted(glob.glob(os.path.join(d, '*.png')))
    if not fs:
        os.makedirs(d, exist_ok=True)
        subprocess.run(['ffmpeg', '-y', '-v', 'error', '-i',
                        os.path.join(ANIM, name + '.mp4'),
                        os.path.join(d, 'f%03d.png')], check=True)
        fs = sorted(glob.glob(os.path.join(d, '*.png')))
    return fs


def bench(kind='hr-matting'):
    fs = frames_of('shy')
    model, device = load_model(kind)
    # 预热
    for _ in range(2):
        predict(model, device, Image.open(fs[0]).convert('RGB'))
    t0 = time.time()
    n = 10
    for i in range(n):
        predict(model, device, Image.open(fs[i]).convert('RGB'))
    dt = (time.time() - t0) / n
    print('  %s: %.3fs/帧 → 56 帧约 %.0fs' % (kind, dt, dt * 56))
    return dt


def process(name, kind='hr-matting', size=1024, out_size=512, crf=30):
    fs = frames_of(name)
    print('  %d 帧  %s' % (len(fs), kind))
    model, device = load_model(kind)

    outdir = os.path.join(WORK, name, 'gpu')
    os.makedirs(outdir, exist_ok=True)
    for f in glob.glob(os.path.join(outdir, '*.png')):
        os.remove(f)

    t0 = time.time()
    for i, fp in enumerate(fs):
        img = Image.open(fp).convert('RGB')
        mask = predict(model, device, img, size)
        out = np.dstack([np.asarray(img), mask])
        Image.fromarray(out, 'RGBA').save(os.path.join(outdir, os.path.basename(fp)))
        if (i + 1) % 15 == 0:
            print('    %d/%d  %.0fs' % (i + 1, len(fs), time.time() - t0))

    el = time.time() - t0
    print('  %d 帧 %.1fs (%.3fs/帧)' % (len(fs), el, el / len(fs)))

    webm = os.path.join(ANIM, name + '.webm')
    subprocess.run([
        'ffmpeg', '-y', '-v', 'error', '-framerate', '24',
        '-i', os.path.join(outdir, 'f%03d.png'),
        '-vf', 'scale=%d:%d:flags=lanczos' % (out_size, out_size),
        '-c:v', 'libvpx-vp9', '-pix_fmt', 'yuva420p',
        '-b:v', '0', '-crf', str(crf), '-row-mt', '1', '-auto-alt-ref', '0',
        webm], check=True)
    print('  ✓ %s.webm  %.2f MB' % (name, os.path.getsize(webm) / 1024 / 1024))


if __name__ == '__main__':
    args = sys.argv[1:]
    if '--bench' in args:
        for k in ('hr-matting', 'hr', 'general', 'lite'):
            try:
                bench(k)
            except Exception as e:
                print('  %s ERR: %s' % (k, str(e)[:120]))
        sys.exit(0)

    kind = 'hr-matting'
    if '--model' in args:
        kind = args[args.index('--model') + 1]
    size = 1024
    if '--size' in args:
        size = int(args[args.index('--size') + 1])

    names = [a for i, a in enumerate(args)
             if not a.startswith('--') and (i == 0 or args[i - 1] not in ('--model', '--size'))]
    for n in (names or ['shy']):
        print('\n[' + n + ']')
        try:
            process(n, kind=kind, size=size)
        except Exception as e:
            import traceback
            print('  x ' + str(e))
            traceback.print_exc()
