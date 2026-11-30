"""
MatAnyone 视频抠图 —— 接入鲸屋动作素材。

与 SAM2Matting 的关系：
  两者都是「首帧 mask + 视频传播」范式，但侧重不同：
    SAM2Matting = SAM2 追踪器 + alpha 头，任意主体，通用
    MatAnyone 2 = 记忆库传播 + 专为人像/角色训练，画质上限更高

技术要点：
  · read_frame_from_videos() 支持帧文件夹（非 mp4 时走 cv2.imread 分支），
    正好绕开新版 torchvision 移除 io.read_video 的问题
  · 需要首帧 mask（用已有 BiRefNet 的结果）
  · 有 warmup：把首帧重复 N 次，让记忆库稳定下来

用法：
    python knockout-matanyone.py <动作> [...]
"""
import os
import sys
import io
import glob
import time
import subprocess
import shutil

sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8', errors='replace')

MA_ROOT = r'E:\my-project\dsh-vyra-plugins\.tmp\MatAnyone'
sys.path.insert(0, MA_ROOT)

ROOT = r'E:\my-project\dsh-vyra-plugins\plugins\dsh-whale-room'
ANIM = os.path.join(ROOT, 'assets', 'anim')
WORK = os.path.join(ROOT, '.anim-build')

CKPT = os.path.join(MA_ROOT, 'pretrained_models', 'matanyone.pth')

_cached = {}


def load_matanyone(device='cuda'):
    """加载 MatAnyone 2 模型。

    直接用官方的 get_matanyone_model()，它负责：
      · 用 eval_matanyone_config 组配置
      · 构造 MatAnyone(cfg, single_object=True)
      · 调 model.load_weights()（内部处理 key 前缀）
    自己拼 instantiate 会因为缺 cfg 里的键失败。
    """
    if 'm' in _cached:
        return _cached['m']

    from matanyone.utils.get_default_model import get_matanyone_model

    t0 = time.time()
    model = get_matanyone_model(CKPT, device=device)
    print('  MatAnyone 加载 %.1fs  设备=%s' % (time.time() - t0, device))
    _cached['m'] = model
    return model


def build_inference(model, frames, first_mask, warmup=10, r_erode=10, r_dilate=10, device='cuda'):
    """用官方 InferenceCore 包装。"""
    from matanyone.utils.get_default_model import get_matanyone_model
    from matanyone.inference.inference_core import InferenceCore

    proc = InferenceCore(model, cfg=None)
    return proc


def run_video(name, device='cuda'):
    import torch
    import numpy as np
    from PIL import Image
    import cv2

    fdir = os.path.join(WORK, name, 'raw')
    fs = sorted(glob.glob(os.path.join(fdir, '*.png')))
    if not fs:
        print('  缺原始帧'); return False

    gpu_dir = os.path.join(WORK, name, 'gpu')
    first_mask_path = os.path.join(gpu_dir, os.path.basename(fs[0]))
    if not os.path.exists(first_mask_path):
        print('  缺首帧 mask'); return False

    model = load_matanyone(device)

    # 官方 API：InferenceCore + 逐帧 step
    from matanyone.inference.inference_core import InferenceCore
    from matanyone.utils.inference_utils import gen_dilate, gen_erosion

    processor = InferenceCore(model, cfg=None)

    # 读首帧 mask
    m = cv2.imread(first_mask_path, cv2.IMREAD_UNCHANGED)
    if m.ndim == 3:
        m = m[:, :, 3] if m.shape[2] == 4 else cv2.cvtColor(m, cv2.COLOR_BGR2GRAY)
    mask = (m > 127).astype(np.float32)

    # 官方顺序：先 dilate 再 erode（inference_matanyone.py L77-L81）。
    # 注意 gen_dilate/gen_erosion 返回的是 0~255 的 float32，
    # 而模型期望 0~1 —— 之前直接把 255 传进去，导致前景恒为 0。
    mask = gen_dilate(mask, 10, 10)
    mask = gen_erosion(mask, 10, 10)
    mask = mask / 255.0

    mask_t = torch.from_numpy(mask).float().to(device)
    print('  mask 前景 %.1f%%' % (mask.mean() * 100))

    outdir = os.path.join(WORK, name, 'matanyone')
    os.makedirs(outdir, exist_ok=True)
    for f in glob.glob(os.path.join(outdir, '*.png')):
        os.remove(f)

    warmup = 10
    n_warmup = warmup
    objects = [1]
    t0 = time.time()
    n = 0

    with torch.inference_mode():
        # 严格照官方 inference_matanyone.py 的循环：
        #   首帧：step(image, mask, objects) 编码 mask，
        #         紧接着 step(image, first_frame_pred=True) 出预测
        #   之后 ti<=n_warmup：step(image, first_frame_pred=True) 重新初始化
        #   其余：step(image) 正常传播
        #   每步都用 processor.output_prob_to_mask() 转成 alpha，
        #   不是自己猜通道 —— 官方 API 才是对的。
        for ti in range(len(fs)):
            img = cv2.cvtColor(cv2.imread(fs[ti]), cv2.COLOR_BGR2RGB)
            h, w = img.shape[:2]
            img_t = torch.from_numpy(img).permute(2, 0, 1).float().to(device) / 255.0

            if ti == 0:
                processor.step(img_t, mask_t, objects=objects)
                prob = processor.step(img_t, first_frame_pred=True)
            elif ti <= n_warmup:
                prob = processor.step(img_t, first_frame_pred=True)
            else:
                prob = processor.step(img_t)

            mask_out = processor.output_prob_to_mask(prob)
            alpha = mask_out.float().cpu().numpy()
            if alpha.ndim > 2:
                alpha = alpha.reshape(-1, alpha.shape[-2], alpha.shape[-1])[-1]
            alpha = np.clip(alpha, 0.0, 1.0)

            a_img = np.asarray(
                Image.fromarray((alpha * 255).astype(np.uint8)).resize((w, h), Image.BILINEAR))
            Image.fromarray(np.dstack([img, a_img]), 'RGBA').save(
                os.path.join(outdir, '%04d.png' % ti))
            n += 1
            if n % 15 == 0:
                print('    %d/%d  %.1fs  alpha均值%.3f' % (n, len(fs), time.time() - t0, alpha.mean()))

    print('  完成 %d 帧 %.1fs (%.3fs/帧)' % (n, time.time() - t0, (time.time() - t0) / max(1, n)))

    webm = os.path.join(ANIM, name + '.webm')
    subprocess.run([
        'ffmpeg', '-y', '-v', 'error', '-framerate', '24',
        '-i', os.path.join(outdir, '%04d.png'),
        '-vf', 'scale=512:512:flags=lanczos',
        '-c:v', 'libvpx-vp9', '-pix_fmt', 'yuva420p',
        '-b:v', '0', '-crf', '30', '-row-mt', '1', '-auto-alt-ref', '0',
        webm], check=True)
    print('  ✓ %s.webm  %.2f MB' % (name, os.path.getsize(webm) / 1024 / 1024))
    return True


if __name__ == '__main__':
    os.chdir(MA_ROOT)
    names = [a for a in sys.argv[1:] if not a.startswith('--')]
    for n in (names or ['shy']):
        print('\n[' + n + ']')
        try:
            run_video(n)
        except Exception as e:
            import traceback
            print('  x ' + str(e))
            traceback.print_exc()
