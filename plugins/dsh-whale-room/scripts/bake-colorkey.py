"""
把抠好的 RGBA 帧转成「色键」版本的 RGB 帧。

## 为什么需要这一步

Chrome 的 `<video>` **不解码 VP9 的 alpha 通道**（实测：洋红背景上显示白底）。
而本地这份 ffmpeg 的 libvpx-vp9 也不支持 `yuva420p`（指定了会静默降级成 yuv420p）。
所以「带 alpha 的 webm」这条路两头都堵死。

## 解法：色键

把 alpha=0 的像素填成一个**角色里绝不会出现的颜色**，然后在 shader 里
按颜色 discard 掉。这样：
  · 视频只需要普通 RGB，任何编码器都支持
  · 抠图的精度完全保留（用的是真实 alpha 数据，不是亮度猜测）
  · shader 只需一次比较，开销可以忽略

## 为什么选洋红 (255, 0, 255)

  · 角色配色是深蓝 + 白 + 金，不会有洋红
  · 三个通道的值都极端，JPEG/H.264 压缩下也不会飘到别处
  · 绿幕 (0,255,0) 不行——裙子上的青色高光可能接近

## 边缘处理

alpha 在 1~254 之间的半透明像素不能直接二值化，否则边缘会硬。
做法：**按 alpha 把 RGB 向洋红插值**：
    out = rgb * a + magenta * (1 - a)
这样边缘像素会变成「偏粉的原色」，shader 再按「离洋红多远」判断透明，
就能恢复出抗锯齿的边缘。

用法：
    python scripts/bake-colorkey.py            # 处理所有动作
    python scripts/bake-colorkey.py idle think # 只处理指定的
"""

import os
import sys
import io
import glob
import shutil
import subprocess

from PIL import Image

sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8', errors='replace')

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ANIM = os.path.join(ROOT, 'assets', 'anim')
BUILD = os.path.join(ROOT, '.anim-build')

# 色键颜色。必须和 shader 里的常量一致。
KEY = (255, 0, 255)
FPS = 24
SIZE = 512
CRF = 30


def bake_frames(src_dir, dst_dir):
    """把一个目录的 RGBA 帧转成填色键的 RGB 帧。"""
    os.makedirs(dst_dir, exist_ok=True)
    files = sorted(glob.glob(os.path.join(src_dir, 'f*.png')))
    if not files:
        return 0

    for path in files:
        out_path = os.path.join(dst_dir, os.path.basename(path))
        im = Image.open(path).convert('RGBA')
        px = im.load()
        w, h = im.size

        out = Image.new('RGB', (w, h))
        opx = out.load()

        for y in range(h):
            for x in range(w):
                r, g, b, a = px[x, y]
                if a == 0:
                    opx[x, y] = KEY
                elif a == 255:
                    opx[x, y] = (r, g, b)
                else:
                    # 半透明：按 alpha 往色键插值。
                    # 这样 shader 能从「离洋红多远」反推出原来的 alpha。
                    t = a / 255.0
                    opx[x, y] = (
                        int(r * t + KEY[0] * (1 - t)),
                        int(g * t + KEY[1] * (1 - t)),
                        int(b * t + KEY[2] * (1 - t)),
                    )
        out.save(out_path)

    return len(files)


def encode(frames_dir, out_webm):
    """编码成普通 h264/VP9 视频——不需要任何 alpha 支持。"""
    pattern = os.path.join(frames_dir, 'f%03d.png')
    subprocess.run([
        'ffmpeg', '-y', '-v', 'error',
        '-framerate', str(FPS),
        '-i', pattern,
        '-vf', f'scale={SIZE}:{SIZE}:flags=lanczos',
        # 用 webm/vp9：比 h264 小，而且我们的浏览器环境都支持
        '-c:v', 'libvpx-vp9',
        '-pix_fmt', 'yuv420p',
        '-b:v', '0', '-crf', str(CRF),
        '-row-mt', '1',
        # 关键：不加 auto-alt-ref，避免某些颜色被平滑掉导致边缘渗色
        '-auto-alt-ref', '0',
        out_webm,
    ], check=True)


def process(name):
    src = os.path.join(BUILD, name, 'rgba')
    if not os.path.isdir(src):
        print(f'  跳过 {name}：没有 {src}')
        return False

    dst = os.path.join(BUILD, name, 'colorkey')
    count = bake_frames(src, dst)
    if not count:
        print(f'  跳过 {name}：没有帧')
        return False

    out = os.path.join(ANIM, name + '.webm')
    # 不覆盖原文件——确认没问题再换。
    # 注意临时文件必须也用 .webm 后缀：ffmpeg 靠后缀判断容器格式，
    # `xxx.webm.new` 会直接报错。
    tmp = os.path.join(ANIM, '_new-' + name + '.webm')
    encode(dst, tmp)
    print(f'  {name}: {count} 帧 → {os.path.basename(tmp)}')
    return True


def main():
    names = sys.argv[1:]
    if not names:
        names = sorted(
            d for d in os.listdir(BUILD)
            if os.path.isdir(os.path.join(BUILD, d, 'rgba'))
        )

    print(f'处理 {len(names)} 个动作：{", ".join(names)}')
    done = [n for n in names if process(n)]
    print(f'\n完成 {len(done)} 个。')
    print('验证满意后执行：')
    for n in done:
        print(f'  mv assets/anim/_new-{n}.webm assets/anim/{n}.webm')


if __name__ == '__main__':
    main()