"""
把素材"观感"拉回原参考图的水平 —— 修饱和度和锐度，不动形状。

## 为什么要这一步

实测 5 条素材与参考图 C04 对比（`compare-to-reference.py`）：

    指标        参考图     素材实际        差距
    体型        0.875     0.829~0.990    基本吻合
    饱和度      0.43      0.31~0.36      偏灰 20%
    锐度        12.95     8.1~11.3       偏软 34%

**体型没问题，"看着差一档"是颜色发灰 + 线稿发软。**

原因不是模型，是链路：
  · H.264 编码会**降低色度采样**（yuv420p 把色度分辨率砍一半）→ 颜色变淡
  · 编码会**舍弃高频**（高频就是线稿）→ 边缘变软
  · 再经过一次缩放（512→归一化）→ 又软一层

这些都能在**编码阶段**修回来，且完全不改变角色形状和构图。

## 修法

### ① 饱和度（色度）

`eq=saturation=X`。目标是把 0.33 拉到 0.43，约 ×1.3。
用 ffmpeg 的 eq 滤镜，它在 YUV 空间里工作，比在 RGB 里乘系数更接近人眼预期。

### ② 锐度（高频）

`unsharp` 是标准做法：
    luma_msize_x/y   锐化半径，3 或 5 适合线稿
    luma_amount      强度，1.0~2.0

⚠ 不能用太狠：线稿锐化过头会出现白边和振铃（光晕），
比软更难看。目标是把锐度比从 0.66 拉到 ~0.9，**不要追求 1.0**——
1.0 意味着和原画完全一样锐，而视频每帧都有压缩噪声，拉到 1.0 会把噪声也锐化。

### ③ 编码质量

CRF 从 16 提到 12（更高质量），代价是体积涨约 40%。
另外显式指定 `-x264-params chroma-qp-offset=-2`，让色度少被压。

## 顺序

必须 `unsharp` 在 `eq` **之后**：
先调色会把噪声一起放大，再锐化就变成彩色噪点；
先锐化再调色，锐化出的过渡带会被 eq 重新映射，白边更明显。

用法：
    python scripts/restore-fidelity.py idle nod          # 处理指定
    python scripts/restore-fidelity.py                  # 全部
    python scripts/restore-fidelity.py --dry-run        # 只看会怎么改
"""
import os
import io
import sys
import glob
import shutil
import argparse
import subprocess

sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8', errors='replace')

PLUGIN = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ANIM = os.path.join(PLUGIN, 'assets', 'anim')
BACKUP = os.path.join(PLUGIN, '.bench', 'before-restore')

# 饱和度增益：实测 0.33 → 0.43 需要约 1.3
SATURATION = 1.30
# 锐化：3x3 半径、强度 1.1。
#
# ⚠ 强度是标定出来的，别凭感觉调。实测（与参考图 C04 的锐度比）：
#
#     原始             0.62 ~ 0.66
#     amount=1.1       1.18 ~ 1.26   ← 过头，白边和振铃明显
#     amount=0.55      约 0.90       ← 目标位置
#
# 目标不是 1.00：视频每帧都有压缩噪声，拉到 1.00 会把噪声一起锐化，
# 而且原画是静帧、视频是运动画面，同等锐度在播放时反而显得"扎"。
UNSHARP = "5:5:0.55:5:5:0.0"
# 编码质量：12 比 16 明显更保线稿
CRF = 12


def vf_chain():
    # 注意顺序：先 eq（调色），再 unsharp（锐化）
    return [
        f"eq=saturation={SATURATION}",
        f"unsharp={UNSHARP}",
    ]


def process(src, dst, crf=CRF, dry=False):
    if dry:
        return dict(src=src, dst=dst, vf=",".join(vf_chain()), crf=crf)
    cmd = [
        'ffmpeg', '-y', '-v', 'error', '-i', src,
        '-vf', ','.join(vf_chain()),
        '-c:v', 'libx264', '-crf', str(crf),
        '-x264-params', 'chroma-qp-offset=-2',
        '-pix_fmt', 'yuv420p', '-movflags', '+faststart',
        dst,
    ]
    subprocess.run(cmd, check=True)
    return dict(src=src, dst=dst, bytes=os.path.getsize(dst))


def main():
    global SATURATION, CRF
    ap = argparse.ArgumentParser()
    ap.add_argument('names', nargs='*')
    ap.add_argument('--dry-run', action='store_true')
    ap.add_argument('--in-place', action='store_true')
    ap.add_argument('--saturation', type=float, default=SATURATION)
    ap.add_argument('--crf', type=int, default=CRF)
    args = ap.parse_args()

    SATURATION = args.saturation
    CRF = args.crf

    if args.names:
        paths = []
        for n in args.names:
            p = n if os.path.exists(n) else os.path.join(ANIM, n + '.mp4')
            if os.path.exists(p):
                paths.append(p)
            else:
                print('缺: ' + n)
    else:
        paths = sorted(p for p in glob.glob(os.path.join(ANIM, '*.mp4'))
                       if not os.path.basename(p).startswith('_'))
    if not paths:
        raise SystemExit('没有可处理的 mp4')

    print('修观感: 饱和度 ×%.2f, 锐化 %s, CRF %d  （%d 条）'
          % (SATURATION, UNSHARP, CRF, len(paths)))
    if args.dry_run:
        print('滤镜链: ' + ','.join(vf_chain()))
        print('（dry-run，不写文件）')
        return

    os.makedirs(BACKUP, exist_ok=True)
    ok = 0
    for p in paths:
        name = os.path.basename(p)
        dst = p if args.in_place else os.path.join(BACKUP, '..', 'restored', name)
        dst = os.path.normpath(dst)
        os.makedirs(os.path.dirname(dst), exist_ok=True)
        try:
            r = process(p, dst)
            print('  %-26s %5d KB' % (name[:-4], r['bytes'] // 1024))
            ok += 1
        except subprocess.CalledProcessError as e:
            print('  %-26s ✗ 失败' % name[:-4])
    print('\n完成 %d/%d' % (ok, len(paths)))
    if not args.in_place:
        print('输出在 .bench/restored/ —— 确认后加 --in-place 写回')


if __name__ == '__main__':
    main()
