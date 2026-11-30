"""
统一构图 —— 把生成好的片子放进标准画框，给动作留出余量。

## 为什么必须在生成后做（A/B 实测结论）

H3 的 Ref2VA 把角色**归一化到画框**，构图不受两件事控制：

  · 参考图的留白       —— 加边压到 78% 后重新生成，输出仍然满框
  · 提示词里的构图句   —— 5 个变体同一动作同 seed 对照：

      A 基线                占用 96.1%  顶边距 3px
      B 中间留边            占用 95.3%  顶边距 6px
      C 明确写"占七成高"    占用 95.7%  顶边距 4px
      D "画小、上方留空"    占用 94.3%  顶边距 10px
      E "镜头拉远"          占用 94.3%  顶边距 9px

    最好的变体也只多留 7px，而向上冲的动作需要 40px 以上。
    所以**不要在提示词上继续调构图**，那是无效功。

## 做法

把整帧按比例缩小（不是裁切），四周补白，得到固定余量。

为什么统一缩到 80%：
  · 向上的动作实测抬升约为身高的 8~12%，四周各留 10% 刚好够
  · **所有动作用同一个系数**，角色在各动作之间大小一致，切换时不跳
  · 缩小是等比缩整帧，角色的形状和细节不损失，只是整体变小

## 与后面工序的衔接

输出仍是白底 512×512（和现有素材同规格），所以下游任何处理都不用改。
缩小后角色变矮了，但**这对客户端无影响**：
客户端是按视频里角色的实际高度来定缩放倍率的，所有动作同步变化，观感一致。

用法：
    python scripts/frame-compose.py                   # 处理 assets/anim 下所有 mp4
    python scripts/frame-compose.py run hop           # 只处理指定的
    python scripts/frame-compose.py --fill 0.80
    python scripts/frame-compose.py --in-place        # 直接覆盖（默认写到 .composed/）
"""
import os
import sys
import io
import glob
import argparse
import subprocess
import tempfile
import shutil

import numpy as np
from PIL import Image

sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8', errors='replace')

PLUGIN = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ANIM = os.path.join(PLUGIN, 'assets', 'anim')
OUT = os.path.join(PLUGIN, '.bench', 'composed')

# 角色内容在最终画框里占的高度比例。
# 留 20% 余量：向上冲的动作实测抬升 8~12%，四周各 10% 够用。
TARGET_FILL = 0.80
SIZE = 512
FPS = 24
BG_LUM = 236.0

# 补边颜色必须跟底色一致，否则留出来的边是另一块颜色，
# 抠图时那块就成了"要么漏抠要么误挖"的第三类区域。
# 用绿幕时补绿，用白底时补白。
KEY_GREEN = (0, 255, 0)
PAD_COLOR = KEY_GREEN


def detect_pad_color(im):
    """
    从四角自动判断该补什么颜色。

    实测踩过：构图时写死补白，结果绿幕片子被补上一圈白边，
    抠图端四角变成 (255,255,255)，离纯绿 361 —— 整条片子的边都废了。
    """
    a = np.asarray(im.convert('RGB')).astype(np.float32)
    k = 8
    corners = np.concatenate([
        a[:k, :k].reshape(-1, 3), a[:k, -k:].reshape(-1, 3),
        a[-k:, :k].reshape(-1, 3), a[-k:, -k:].reshape(-1, 3)])
    c = corners.mean(axis=0)
    # 绿幕：G 明显高出 R/B
    if c[1] - max(c[0], c[2]) > 60:
        return tuple(int(v) for v in c)
    return (255, 255, 255)


def content_h(im):
    """当前底色的反向判断：找出不属于底色的内容。"""
    a = np.asarray(im.convert('RGB')).astype(np.float32)
    pad = np.array(detect_pad_color(im), dtype=np.float32)
    dist = np.sqrt(((a - pad) ** 2).sum(axis=2))
    ys, _ = np.where(dist > 40)
    if len(ys) == 0:
        return None, None
    return int(ys.min()), int(ys.max())


def compose_one(src, dst, target_fill=TARGET_FILL):
    """
    逐帧缩放到目标占用，再居中贴回画框。

    为什么逐帧算、而不是按整条片子算一次：
    动作过程中角色高度本来就会变（下蹲、跳起），
    如果按首帧定系数，抬起来的那几帧又出框了。
    逐帧归一化到同一占用，等于**把"角色大小"这个自由度从模型手里拿回来**。

    副作用：下蹲的动作会被放大（占满 80%），看起来像"蹲下时变大"。
    为了压住这个副作用，系数取**整条片子的中位数**——
    这样大多数帧占 80%，只有明显偏离的帧（跳起/下蹲）会略多略少，
    既不出框，也不抽搐。
    """
    tmp = tempfile.mkdtemp(prefix='compose-')
    subprocess.run(['ffmpeg', '-y', '-v', 'error', '-i', src,
                    os.path.join(tmp, 'f%04d.png')], check=True)
    files = sorted(glob.glob(os.path.join(tmp, '*.png')))
    if not files:
        raise RuntimeError('解不出帧: ' + src)

    # 先量全片，取中位高度当"标准身高"
    heights = []
    for f in files:
        im = Image.open(f)
        top, bot = content_h(im)
        if top is not None:
            heights.append(bot - top + 1)
    if not heights:
        raise RuntimeError('量不出内容: ' + src)
    ref_h = float(np.median(heights))

    # 整条片子共用一个缩放系数（保尺度一致，不抽搐）
    scale = (SIZE * target_fill) / ref_h

    outdir = os.path.join(tmp, 'out')
    os.makedirs(outdir, exist_ok=True)
    for f in files:
        im = Image.open(f).convert('RGB')
        pad = detect_pad_color(im)
        new = im.resize((max(1, int(round(SIZE * scale))),
                         max(1, int(round(SIZE * scale)))), Image.LANCZOS)
        canvas = Image.new('RGB', (SIZE, SIZE), pad)
        # 垂直居中略偏下：向上冲的动作多在上方，给它多一点空间
        x = (SIZE - new.size[0]) // 2
        y = int(round((SIZE - new.size[1]) * 0.55))
        canvas.paste(new, (x, y))
        canvas.save(os.path.join(outdir, os.path.basename(f)))

    os.makedirs(os.path.dirname(dst), exist_ok=True)
    subprocess.run([
        'ffmpeg', '-y', '-v', 'error', '-framerate', str(FPS),
        '-i', os.path.join(outdir, 'f%04d.png'),
        '-c:v', 'libx264', '-crf', '16', '-pix_fmt', 'yuv420p',
        '-movflags', '+faststart', dst], check=True)
    shutil.rmtree(tmp, ignore_errors=True)
    return dict(src=os.path.basename(src), dst=dst,
                ref_h=round(ref_h, 1), scale=round(scale, 4),
                out_h=round(ref_h * scale, 1))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('names', nargs='*')
    ap.add_argument('--fill', type=float, default=TARGET_FILL)
    ap.add_argument('--in-place', action='store_true')
    args = ap.parse_args()

    if args.names:
        paths = []
        for n in args.names:
            p = n if os.path.exists(n) else os.path.join(ANIM, n + '.mp4')
            if not os.path.exists(p):
                print('缺: ' + n)
                continue
            paths.append(p)
    else:
        paths = sorted(glob.glob(os.path.join(ANIM, '*.mp4')))

    if not paths:
        raise SystemExit('没有可处理的 mp4')

    print('目标占用 %.0f%%，%d 条' % (args.fill * 100, len(paths)))
    for p in paths:
        name = os.path.basename(p)[:-4]
        dst = p if args.in_place else os.path.join(OUT, name + '.mp4')
        try:
            r = compose_one(p, dst, args.fill)
            print('  %-18s 角色高 %.0f → %.0f px  ×%.3f'
                  % (name, r['ref_h'], r['out_h'], r['scale']))
        except Exception as e:
            print('  %-18s ✗ %s' % (name, e))

    if not args.in_place:
        print('\n输出: ' + OUT + '（确认后再 --in-place）')


if __name__ == '__main__':
    main()
