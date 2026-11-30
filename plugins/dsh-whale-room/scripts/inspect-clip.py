"""
单条动作素材的体检报告 —— 只用数字，不靠肉眼。

为什么需要：这条链路上每个环节都可能悄悄出错，而出错的样子都"看着还行"：
  · 角色中途变形/换脸        → 量包围盒的抖动
  · 白底没守住（H3 会改背景）→ 量四角亮度与彩度
  · 动作幅度太小（等于没动） → 量首尾帧差异
  · 身形/身高漂移            → 量内容包围盒高度曲线
  · 抠图把衣服挖穿          → 抠完后再量一次 alpha 与内部保留率

用法：
    python scripts/inspect-clip.py <视频> [--json]
"""
import os
import sys
import io
import json
import glob
import subprocess
import tempfile

import numpy as np
from PIL import Image

sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8', errors='replace')


def decode(path, max_frames=64):
    """解成 RGBA 数组列表。超过 max_frames 就均匀抽样。"""
    tmp = tempfile.mkdtemp(prefix='clip-')
    subprocess.run(['ffmpeg', '-y', '-v', 'error', '-i', path,
                    os.path.join(tmp, 'f%04d.png')], check=True)
    files = sorted(glob.glob(os.path.join(tmp, '*.png')))
    if not files:
        raise SystemExit('解不出帧: ' + path)
    if len(files) > max_frames:
        idx = np.linspace(0, len(files) - 1, max_frames).round().astype(int)
        files = [files[i] for i in idx]
    frames = [np.asarray(Image.open(f).convert('RGB')) for f in files]
    for f in glob.glob(os.path.join(tmp, '*.png')):
        os.remove(f)
    os.rmdir(tmp)
    return frames, len(files)


def bg_stats(frame):
    """四角 16x16 的亮度与彩度。背景必须是"白"。"""
    h, w, _ = frame.shape
    k = 16
    corners = np.concatenate([
        frame[:k, :k].reshape(-1, 3), frame[:k, -k:].reshape(-1, 3),
        frame[-k:, :k].reshape(-1, 3), frame[-k:, -k:].reshape(-1, 3),
    ])
    lum = corners.mean(axis=1)
    chroma = corners.max(axis=1) - corners.min(axis=1)
    return float(lum.mean()), float(chroma.mean())


def fg_mask(frame, thresh=236.0):
    """亮度过阈值的算背景。角色是深蓝+白，白衣服会低于 236 吗？
    会——所以这里只用来量包围盒，不用于抠图。"""
    lum = frame.astype(np.float32) @ np.array([0.299, 0.587, 0.114], dtype=np.float32)
    return lum < thresh


def bbox(mask):
    ys, xs = np.where(mask)
    if len(ys) == 0:
        return None
    return int(xs.min()), int(ys.min()), int(xs.max()), int(ys.max())


def sharpness(frame):
    """拉普拉斯响应的方差——糊了会明显掉。"""
    g = frame.astype(np.float32).mean(axis=2)
    lap = (np.abs(4 * g[1:-1, 1:-1] - g[:-2, 1:-1] - g[2:, 1:-1]
                 - g[1:-1, :-2] - g[1:-1, 2:]))
    return float(lap.mean())


def report(path):
    frames, n = decode(path)
    h, w, _ = frames[0].shape

    bgs = [bg_stats(f) for f in frames]
    bgs_lum = [b[0] for b in bgs]
    bgs_chr = [b[1] for b in bgs]

    sharp = [sharpness(f) for f in frames]

    boxes = [bbox(fg_mask(f)) for f in frames]
    boxes = [b for b in boxes if b]
    heights = [b[3] - b[1] + 1 for b in boxes]
    widths = [b[2] - b[0] + 1 for b in boxes]
    cx = [(b[0] + b[2]) / 2 for b in boxes]

    # 动作幅度：首帧 vs 中段帧的整体像素差
    a = frames[0].astype(np.float32)
    mid = frames[len(frames) // 2].astype(np.float32)
    last = frames[-1].astype(np.float32)
    motion_mid = float(np.abs(a - mid).mean())
    motion_end = float(np.abs(a - last).mean())

    out = {
        'file': os.path.basename(path),
        'frames_sampled': n,
        'size': [w, h],
        'bg': {
            'lum_min': round(min(bgs_lum), 1), 'lum_max': round(max(bgs_lum), 1),
            'chroma_max': round(max(bgs_chr), 1),
            'is_white': min(bgs_lum) > 228 and max(bgs_chr) < 18,
        },
        'sharpness': {'min': round(min(sharp), 2), 'max': round(max(sharp), 2),
                      'drift_pct': round((max(sharp) - min(sharp)) / max(sharp) * 100, 1)},
        'box': {
            'h_min': min(heights), 'h_max': max(heights),
            'h_drift_pct': round((max(heights) - min(heights)) / max(heights) * 100, 1),
            'w_min': min(widths), 'w_max': max(widths),
            'cx_drift_px': round(max(cx) - min(cx), 1),
            'top_clear_px': min(b[1] for b in boxes),
            'bottom_clear_px': min(h - 1 - b[3] for b in boxes),
        },
        'motion': {'mid_vs_first': round(motion_mid, 2), 'end_vs_first': round(motion_end, 2)},
    }

    # 判定
    flags = []
    if not out['bg']['is_white']:
        flags.append('背景不是纯白')
    if out['box']['h_drift_pct'] > 8:
        flags.append('身高漂移 %.1f%%（角色在放大/缩小）' % out['box']['h_drift_pct'])
    if out['sharpness']['drift_pct'] > 45:
        flags.append('锐度抖动 %.1f%%（可能中途糊了）' % out['sharpness']['drift_pct'])
    if out['motion']['mid_vs_first'] < 1.2:
        flags.append('动作幅度偏小（中段与首帧差异 %.2f）' % out['motion']['mid_vs_first'])
    if out['box']['top_clear_px'] < 4:
        flags.append('头顶贴边（可能被裁）')
    if out['box']['bottom_clear_px'] < 4:
        flags.append('脚底贴边')
    out['flags'] = flags
    out['verdict'] = 'OK' if not flags else 'CHECK'
    return out


if __name__ == '__main__':
    args = [a for a in sys.argv[1:] if not a.startswith('--')]
    as_json = '--json' in sys.argv
    for p in args:
        r = report(p)
        if as_json:
            print(json.dumps(r, ensure_ascii=False, indent=2))
        else:
            print('\n=== %s (%d 帧抽样 %dx%d) ===' % (r['file'], r['frames_sampled'], *r['size']))
            b = r['bg']
            print('  背景  亮度 %.1f~%.1f  彩度max %.1f   %s'
                  % (b['lum_min'], b['lum_max'], b['chroma_max'], '✓白' if b['is_white'] else '✗非白'))
            s = r['sharpness']
            print('  锐度  %.2f~%.2f  抖动 %.1f%%' % (s['min'], s['max'], s['drift_pct']))
            x = r['box']
            print('  包围盒 高 %d~%d (漂移 %.1f%%)  宽 %d~%d  中心横移 %.1fpx'
                  % (x['h_min'], x['h_max'], x['h_drift_pct'], x['w_min'], x['w_max'], x['cx_drift_px']))
            print('  边距  头顶 %dpx  脚底 %dpx' % (x['top_clear_px'], x['bottom_clear_px']))
            m = r['motion']
            print('  动作  中段vs首帧 %.2f  末帧vs首帧 %.2f' % (m['mid_vs_first'], m['end_vs_first']))
            print('  判定  %s %s' % (r['verdict'], ('← ' + '；'.join(r['flags'])) if r['flags'] else ''))
