"""
SAM2Matting 视频抠图 —— 接入鲸屋动作素材。

为什么它可能比 BiRefNet 好：
  BiRefNet 是**逐帧图像分割**，没有时序建模，所以：
    · 帧间会抖（我们已经用时间中值缓解，但治标）
    · 只看单帧颜色，白裙和背景白分不开
  SAM2Matting 是**视频 matting**：
    · SAM2 追踪器负责时序一致（记忆机制）
    · 专门的 alpha 头负责发丝级细节
    · 输入首帧 mask（我们已有 BiRefNet 的 mask，正好衔接）

用法：
    python knockout-sam2matting.py <动作> [...]
    # 需要首帧 mask：自动从 .anim-build/<动作>/gpu/ 的第一帧取
"""
import os
import sys
import io
import glob
import time
import subprocess

sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8', errors='replace')

SAM2_ROOT = r'E:\my-project\dsh-vyra-plugins\.tmp\SAM2Matting'
sys.path.insert(0, SAM2_ROOT)

ROOT = r'E:\my-project\dsh-vyra-plugins\plugins\dsh-whale-room'
ANIM = os.path.join(ROOT, 'assets', 'anim')
WORK = os.path.join(ROOT, '.anim-build')

CKPT = os.path.join(SAM2_ROOT, 'checkpoints', 'SAM2Matting-SAM2.1Tiny.pt')
CFG = 'sam2matting-sam2.1tiny'


def build_predictor(device='cuda'):
    import torch
    from hydra import compose, initialize_config_dir
    from hydra.utils import instantiate

    cfg_dir = os.path.join(SAM2_ROOT, 'configs')
    with initialize_config_dir(config_dir=cfg_dir, version_base=None):
        cfg = compose(config_name=CFG,
                      overrides=['++model._target_=sam2.sam2matting_video_predictor.SAM2VideoPredictor'])
    model = instantiate(cfg.model)

    ck = torch.load(CKPT, map_location='cpu', weights_only=False)
    sd = ck['model'] if 'model' in ck else ck
    missing, unexpected = model.load_state_dict(sd, strict=False)
    print('  权重加载: 缺 %d, 多余 %d' % (len(missing), len(unexpected)))
    if missing:
        print('    缺的前 5 个:', missing[:5])
    model.eval().to(device)
    return model


def run_video(name, predictor, device='cuda'):
    """用官方 predictor 接口跑一整段视频。"""
    import torch
    import numpy as np
    from PIL import Image

    fdir = os.path.join(WORK, name, 'raw')
    fs = sorted(glob.glob(os.path.join(fdir, '*.png')))
    if not fs:
        print('  缺原始帧'); return False

    # 首帧 mask：优先用已有 gpu 结果，退而用简单阈值
    gpu_dir = os.path.join(WORK, name, 'gpu')
    first_mask = os.path.join(gpu_dir, os.path.basename(fs[0]))
    if not os.path.exists(first_mask):
        print('  缺首帧 mask（先跑 knockout-gpu.py）'); return False

    m = np.asarray(Image.open(first_mask).convert('RGBA'))[:, :, 3]
    print('  帧数 %d  首帧 mask 前景 %.1f%%' % (len(fs), (m > 127).mean() * 100))

    # SAM2 的 init_state 要求目录里的帧文件名是纯数字（0000.png）。
    # 我们的原始帧叫 f001.png，所以做一份数字命名的副本。
    import shutil
    seq_dir = os.path.join(WORK, name, 'sam2seq')
    os.makedirs(seq_dir, exist_ok=True)
    for f in glob.glob(os.path.join(seq_dir, '*.png')):
        os.remove(f)
    for i, fp in enumerate(fs):
        shutil.copyfile(fp, os.path.join(seq_dir, '%04d.png' % i))

    t0 = time.time()
    with torch.inference_mode():
        state = predictor.init_state(video_path=seq_dir)

    # mask 缩放并注入
    H, W = predictor.image_size if isinstance(predictor.image_size, tuple) else (predictor.image_size, predictor.image_size)
    mt = torch.from_numpy((m > 127).astype(np.float32))[None, None]
    mt = torch.nn.functional.interpolate(mt, size=(H, W), mode='bilinear', align_corners=False)
    mt = mt.to(device)
    # SAM2 用 logits：>0 = 前景
    mt = (mt > 0.5).float() * 20 - 10

    with torch.inference_mode():
        predictor.add_new_mask(state, frame_idx=0, obj_id=1, mask=mt[0, 0])

    outdir = os.path.join(WORK, name, 'sam2matting')
    os.makedirs(outdir, exist_ok=True)
    for f in glob.glob(os.path.join(outdir, '*.png')):
        os.remove(f)

    t0 = time.time()
    n = 0
    with torch.inference_mode():
        # SAM2Matting 的 yield 是 5 元组：
        #   frame_idx, obj_ids, video_res_masks, alpha, unknown_region
        # alpha 形状 [B, N, H, W]，是发丝级连续值（0~1）——正是我们要的。
        for frame_idx, obj_ids, video_res_masks, alpha, unknown_region in \
                predictor.propagate_in_video(state):
            a = alpha
            if hasattr(a, 'detach'):
                a = a.detach().float().cpu().numpy()
            a = np.asarray(a, dtype=np.float32)
            while a.ndim > 2:
                a = a[0]
            a = np.clip(a, 0.0, 1.0)

            src = np.asarray(Image.open(fs[frame_idx]).convert('RGB'))
            h, w = src.shape[:2]
            a_img = np.asarray(
                Image.fromarray((a * 255).astype(np.uint8)).resize((w, h), Image.BILINEAR))
            Image.fromarray(np.dstack([src, a_img]), 'RGBA').save(
                os.path.join(outdir, '%04d.png' % frame_idx))
            n += 1
            if n % 15 == 0:
                print('    %d/%d  %.1fs' % (n, len(fs), time.time() - t0))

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
    os.chdir(SAM2_ROOT)
    names = [a for a in sys.argv[1:] if not a.startswith('--')]
    print('构建 SAM2Matting predictor...')
    t0 = time.time()
    pred = build_predictor()
    print('  构建 %.1fs' % (time.time() - t0))
    for n in (names or ['shy']):
        print('\n[' + n + ']')
        try:
            run_video(n, pred)
        except Exception as e:
            import traceback
            print('  x ' + str(e))
            traceback.print_exc()
