"""
绿幕守得住吗？—— 用重复生成量出成功率，而不是靠单次观察下结论。

## 为什么必须量

实测到的情况：**同一张绿底参考图 (0,255,1)、同一个提示词**，
  · nod         → 绿 (104,235,137)   ✓
  · cry         → 绿 (14,233,76)     ✓
  · heart-hands → 白 (251,251,251)   ✗

也就是说，绿幕守住与否**不是提示词能保证的，是概率性的**。
这种情况不能靠"多写几句 no floor"去赌，必须：

  ① 量出真实成功率，才知道要不要加保险
  ② 有一个**确定性判据**在生成后立刻判定，不通过的当场重生成
     （而不是等后处理发现、再回头查是哪一步坏的）

本脚本就是干这两件事的。

## 判据

不是看四角某个色值，而是看**绿度够高的像素占多大比例**：

    greenness = (G - max(R, B)) / 200
    绿色的底 → greenness 很高（0.6~1.0）
    角色     → 深蓝/白/金，greenness ≈ 0
    白底     → greenness ≈ 0（G 和 R/B 齐平）

所以 `绿度 ≥ 0.42 的像素占比` 直接反映"背景有多少是绿幕"：
    ≥ 25%  绿幕守住了
    < 5%   完全白底，失败
    中间   半绿半白，也算失败（后处理修不了，见下）

## 为什么半绿半白必须重生成

heart-hands 那次是**上绿下白**：H3 在画面下方画了一片白色反光/地面。
那片白色区域 greenness 接近 0，和角色本体无法区分——
后处理只能把它当角色留着，于是绿幕边缘多出一大块白。

这不是后处理的锅，是生成时就没守住。只能在生成侧重来。

用法：
    python scripts/key-reliability.py            # 检查现有全部
    python scripts/key-reliability.py --repeat 5 # 重复生成同一动作量成功率
"""
import os
import sys
import io
import glob
import json
import argparse
import subprocess

import numpy as np
from PIL import Image

sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8', errors='replace')

PLUGIN = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ANIM = os.path.join(PLUGIN, 'assets', 'anim')

GREEN_BASE = 200.0
OK_RATIO = 0.25      # 绿度够高的像素 ≥ 25% 算守住
FAIL_RATIO = 0.05    # < 5% 算完全没守住


def key_stats(path, frames=4):
    """返回 (绿度占比列表, 四角颜色列表)。"""
    tmp = subprocess.run(
        ['ffmpeg', '-v', 'error', '-i', path, '-vf',
         'select=not(mod(n\\,10))', '-vsync', '0',
         '-f', 'image2pipe', '-vcodec', 'png', '-'],
        capture_output=True)
    data = tmp.stdout
    imgs, i = [], 0
    while True:
        s = data.find(b'\x89PNG', i)
        if s < 0:
            break
        e = data.find(b'IEND', s)
        if e < 0:
            break
        imgs.append(data[s:e + 8])
        i = e + 8
    if len(imgs) > frames:
        idx = np.linspace(0, len(imgs) - 1, frames).round().astype(int)
        imgs = [imgs[k] for k in idx]

    ratios, corners = [], []
    for b in imgs:
        try:
            im = np.asarray(Image.open(io.BytesIO(b)).convert('RGB')).astype(np.float32)
        except Exception:
            continue
        gn = (im[:, :, 1] - np.maximum(im[:, :, 0], im[:, :, 2])) / GREEN_BASE
        ratios.append(float((gn >= 0.42).mean()))
        corners.append([int(v) for v in im[4, 4]])
    return ratios, corners


def classify(ratios):
    """按最差的一帧判。半绿半白（帧间差异大）也判失败。"""
    if not ratios:
        return 'unknown', 0.0
    lo, hi = min(ratios), max(ratios)
    if lo >= OK_RATIO and (hi - lo) < 0.15:
        return 'OK', lo
    if hi < FAIL_RATIO:
        return 'WHITE', hi
    if hi - lo >= 0.15:
        return 'MIXED', lo
    return 'WEAK', lo


def scan_existing():
    print('%-18s %8s %8s %-8s %s' % ('动作', '最低', '最高', '判定', '说明'))
    print('-' * 66)
    ok = 0
    total = 0
    for p in sorted(glob.glob(os.path.join(ANIM, '*.mp4'))):
        name = os.path.basename(p)[:-4]
        ratios, corners = key_stats(p)
        if not ratios:
            continue
        total += 1
        verdict, lo = classify(ratios)
        note = ''
        if verdict == 'OK':
            ok += 1
        elif verdict == 'WHITE':
            note = '全白底 → 需重生成'
        elif verdict == 'MIXED':
            note = '半绿半白 → 需重生成（后处理修不了）'
        elif verdict == 'WEAK':
            note = '绿幕偏弱 → 需重生成'
        print('%-18s %7.1f%% %7.1f%% %-8s %s'
              % (name, lo * 100, max(ratios) * 100, verdict, note))
    if total:
        print('\n守住 %d/%d (%.0f%%)' % (ok, total, ok / total * 100))
    return ok, total


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--repeat', type=int, default=0,
                    help='重复生成同一动作 N 次，量成功率（耗 GPU）')
    ap.add_argument('--action', default='heart-hands')
    args = ap.parse_args()

    if args.repeat:
        # 交给 node 侧生成，这里只统计
        print('重复生成 %s × %d 次…' % (args.action, args.repeat))
        names = []
        for i in range(args.repeat):
            out = os.path.join(PLUGIN, '.bench', 'keytest', '%s_%d.mp4' % (args.action, i))
            os.makedirs(os.path.dirname(out), exist_ok=True)
            cmd = ['node', os.path.join(PLUGIN, 'scripts', 'gen-one.mjs'),
                   args.action, out, str(20260000 + i * 1000)]
            subprocess.run(cmd, cwd=PLUGIN, check=False)
            names.append(out)
        print('\n%-8s %8s %8s %-8s' % ('样本', '最低', '最高', '判定'))
        print('-' * 40)
        okc = 0
        for i, p in enumerate(names):
            if not os.path.exists(p):
                print('%-8s 生成失败' % ('#%d' % i))
                continue
            ratios, _ = key_stats(p)
            verdict, lo = classify(ratios)
            if verdict == 'OK':
                okc += 1
            print('%-8s %7.1f%% %7.1f%% %-8s'
                  % ('#%d' % i, lo * 100, max(ratios) * 100, verdict))
        print('\n成功率 %d/%d' % (okc, len(names)))
        return

    scan_existing()


if __name__ == '__main__':
    main()
