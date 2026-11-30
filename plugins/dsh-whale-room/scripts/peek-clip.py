"""看单条片子的底色实况 —— 排查「为什么这条守不住绿幕」。"""
import subprocess
import io
import sys

import numpy as np
from PIL import Image

sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8', errors='replace')


def inspect(path):
    r = subprocess.run(
        ['ffmpeg', '-v', 'error', '-i', path, '-frames:v', '1',
         '-f', 'image2pipe', '-vcodec', 'png', '-'],
        capture_output=True)
    if not r.stdout:
        print('解不出帧:', path)
        return
    im = np.asarray(Image.open(io.BytesIO(r.stdout)).convert('RGB')).astype(np.float32)
    h, w, _ = im.shape
    print('%s  %dx%d' % (path, w, h))
    for name, (y, x) in {'左上': (4, 4), '右上': (4, w - 5),
                         '左下': (h - 5, 4), '右下': (h - 5, w - 5),
                         '中上': (h // 6, w // 2)}.items():
        print('  %s rgb%s' % (name, tuple(int(v) for v in im[y, x])))
    gn = (im[:, :, 1] - np.maximum(im[:, :, 0], im[:, :, 2])) / 200.0
    print('  绿度≥0.42 占比: %.1f%%' % ((gn >= 0.42).mean() * 100))
    print('  画面平均色: %s' % (tuple(int(v) for v in im.reshape(-1, 3).mean(axis=0)),))


if __name__ == '__main__':
    for p in sys.argv[1:]:
        inspect(p)
        print()
