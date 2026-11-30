"""
看批量生产进度 —— 从日志和产物两个角度对账。

## 为什么要对账而不是只看日志

日志是"尝试"的记录，产物是"结果"的事实。两者会不一致：
  · 绿幕重试会让日志里出现多条同名记录
  · 中断会留下日志写了但文件没写完整的
  · 后处理成功不代表生成成功（反之也是）

所以进度以 `assets/anim/*.mp4` 的实际文件为准，日志只用来解释原因。

用法：
    python scripts/batch-status.py
"""
import os
import io
import re
import sys
import glob

sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8', errors='replace')

PLUGIN = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ANIM = os.path.join(PLUGIN, 'assets', 'anim')
LOG = os.path.join(PLUGIN, '.bench', 'batch2.log')


def read_log():
    if not os.path.exists(LOG):
        return []
    try:
        with open(LOG, 'r', encoding='utf-8', errors='replace') as f:
            return f.read().splitlines()
    except Exception:
        return []


def main():
    lines = read_log()
    ok = [l for l in lines if '✓ ' in l]
    retry = [l for l in lines if '! ' in l and '绿幕' in l]
    fail = [l for l in lines if '✗' in l]

    # 成功的动作名（可能重复，取唯一）
    names = set()
    for l in ok:
        m = re.search(r'✓ (\S+)', l)
        if m:
            names.add(m.group(1))

    print('日志: 成功 %d 次 / 绿幕重试 %d 次 / 失败 %d 次'
          % (len(ok), len(retry), len(fail)))
    if names:
        print('去重后成功动作: %d' % len(names))

    # 产物对账
    import subprocess
    try:
        from key_reliability import key_stats, classify  # noqa
    except Exception:
        pass

    files = sorted(glob.glob(os.path.join(ANIM, '*.mp4')))
    print('\n产物: %d 个 mp4' % len(files))

    # 绿幕判定（内联，避免 import 依赖）
    import numpy as np
    from PIL import Image

    def key_of(path):
        r = subprocess.run(
            ['ffmpeg', '-v', 'error', '-i', path, '-frames:v', '1',
             '-vf', 'scale=128:128', '-pix_fmt', 'rgb24', '-f', 'rawvideo', '-'],
            capture_output=True)
        if len(r.stdout) < 128 * 128 * 3:
            return 0.0
        a = np.frombuffer(r.stdout[:128 * 128 * 3], dtype=np.uint8).reshape(128, 128, 3).astype(np.float32)
        gn = (a[:, :, 1] - np.maximum(a[:, :, 0], a[:, :, 2])) / 200.0
        return float((gn >= 0.42).mean())

    green, white = [], []
    for p in files:
        n = os.path.basename(p)[:-4]
        k = key_of(p)
        (green if k >= 0.25 else white).append((n, k))

    print('  绿幕达标: %d' % len(green))
    print('  仍白底  : %d' % len(white))
    if white:
        print('  白底清单: ' + ' '.join(n for n, _ in white))

    if lines:
        last = [l for l in lines if l.strip()][-3:]
        print('\n日志最后 3 行:')
        for l in last:
            print('  ' + l)


if __name__ == '__main__':
    main()
