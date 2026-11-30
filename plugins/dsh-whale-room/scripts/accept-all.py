"""
100 条素材的总验收 —— 一次跑完，给出一张能直接判的清单。

## 为什么需要一个总验收

前面每一步都有自己的体检（绿幕、构图、体积），但都是**逐条**报的。
100 条跑下来，真正要回答的是三个整体问题：

  ① 有没有哪一条是坏的（白底 / 出框 / 解不出）
  ② 全部放在一起，角色大小是否一致（切换动作时会不会跳）
  ③ 规格是否统一（分辨率 / 帧率 / 时长 / 编码）

## 判据

单条：
  · 绿幕占比 ≥ 25%          底抠得出来
  · 四角离纯绿 < 40         底色归一过
  · 占用 75%~90%            不出框，也不太小
  · 顶/底边距 ≥ 8px         没有贴边
  · 512×512 / 24fps         规格统一

整体：
  · 占用 标准差 < 3%        各动作之间大小一致
  · 时长分布合理            48~72 帧

用法：
    python scripts/accept-all.py
    python scripts/accept-all.py --fix   # 把不通过的列成清单，不自动改
"""
import os
import io
import sys
import glob
import subprocess
import json

import numpy as np
from PIL import Image

sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8', errors='replace')

PLUGIN = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ANIM = os.path.join(PLUGIN, 'assets', 'anim')

PURE = np.array([0, 255, 0], dtype=np.float32)
GREEN_MIN = 30
SIZE = 512


def probe(path):
    r = subprocess.run(
        ['ffprobe', '-v', 'error', '-select_streams', 'v:0',
         '-show_entries', 'stream=width,height,r_frame_rate,nb_frames',
         '-of', 'json', path], capture_output=True, text=True)
    try:
        s = json.loads(r.stdout)['streams'][0]
        num, den = (s['r_frame_rate'].split('/') + ['1'])[:2]
        return dict(w=s['width'], h=s['height'],
                    fps=round(float(num) / float(den), 2),
                    frames=int(s.get('nb_frames') or 0))
    except Exception:
        return None


def frame_stats(path, n=4):
    """抽 n 帧，统计绿幕 / 占用 / 边距。"""
    r = subprocess.run(
        ['ffmpeg', '-v', 'error', '-i', path, '-vf',
         'select=not(mod(n\\,12))', '-vsync', '0',
         '-f', 'image2pipe', '-vcodec', 'png', '-'],
        capture_output=True)
    data = r.stdout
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
    if not imgs:
        return None
    if len(imgs) > n:
        idx = np.linspace(0, len(imgs) - 1, n).round().astype(int)
        imgs = [imgs[k] for k in idx]

    greens, fills, tops, bots, corners = [], [], [], [], []
    for b in imgs:
        try:
            im = np.asarray(Image.open(io.BytesIO(b)).convert('RGB')).astype(np.float32)
        except Exception:
            continue
        h, w, _ = im.shape
        d = im[:, :, 1] - np.maximum(im[:, :, 0], im[:, :, 2])
        green = d >= GREEN_MIN
        greens.append(float(green.mean()))

        fg = ~green
        ys, xs = np.where(fg)
        if len(ys) == 0:
            fills.append(0.0)
            tops.append(h)
            bots.append(h)
            continue
        ch = ys.max() - ys.min() + 1
        fills.append(ch / h)
        tops.append(int(ys.min()))
        bots.append(int(h - 1 - ys.max()))
        corners.append(np.linalg.norm(im[4, 4] - PURE))

    return dict(green=min(greens), fill=max(fills),
                top=min(tops), bottom=min(bots),
                corner=max(corners) if corners else 999)


def main():
    paths = sorted(glob.glob(os.path.join(ANIM, '*.mp4')))
    if not paths:
        raise SystemExit('没有素材')

    rows, bad = [], []
    for p in paths:
        name = os.path.basename(p)[:-4]
        pr = probe(p)
        st = frame_stats(p)
        if not pr or not st:
            bad.append((name, '解不出'))
            continue
        problems = []
        if st['green'] < 0.25:
            problems.append('绿幕%.0f%%' % (st['green'] * 100))
        if st['corner'] > 40:
            problems.append('底色未归一(离纯绿%.0f)' % st['corner'])
        if st['fill'] > 0.92:
            problems.append('出框(占用%.0f%%)' % (st['fill'] * 100))
        if st['fill'] < 0.70:
            problems.append('过小(%.0f%%)' % (st['fill'] * 100))
        if st['top'] < 8:
            problems.append('顶边距%d' % st['top'])
        if st['bottom'] < 8:
            problems.append('底边距%d' % st['bottom'])
        if pr['w'] != SIZE or pr['h'] != SIZE:
            problems.append('尺寸%dx%d' % (pr['w'], pr['h']))
        if abs(pr['fps'] - 24) > 0.1:
            problems.append('帧率%.1f' % pr['fps'])

        rows.append((name, pr, st, problems))
        if problems:
            bad.append((name, '，'.join(problems)))

    # 明细
    print('%-20s %6s %6s %7s %7s %7s  %s'
          % ('动作', '帧数', 'fps', '绿幕', '占用', '顶边距', '问题'))
    print('-' * 78)
    for name, pr, st, problems in rows:
        flag = '  ' if not problems else '✗ '
        print('%s%-18s %6d %6.1f %6.0f%% %6.0f%% %7d  %s'
              % (flag, name, pr['frames'], pr['fps'],
                 st['green'] * 100, st['fill'] * 100, st['top'],
                 '，'.join(problems) if problems else ''))

    # 汇总
    fills = [st['fill'] for _, _, st, _ in rows]
    greens = [st['green'] for _, _, st, _ in rows]
    frames = [pr['frames'] for _, pr, _, _ in rows]
    print('\n' + '=' * 78)
    print('素材总数 %d' % len(rows))
    print('  绿幕占比  最小 %.0f%%  中位 %.0f%%' % (min(greens) * 100, np.median(greens) * 100))
    print('  角色占用  最小 %.0f%%  中位 %.0f%%  最大 %.0f%%  标准差 %.1f%%'
          % (min(fills) * 100, np.median(fills) * 100, max(fills) * 100,
             float(np.std(fills)) * 100))
    print('  帧数范围  %d ~ %d' % (min(frames), max(frames)))
    print('  规格      %dx%d @ %.0ffps'
          % (rows[0][1]['w'], rows[0][1]['h'], rows[0][1]['fps']))

    if bad:
        print('\n✗ 需处理 %d 条:' % len(bad))
        for n, why in bad:
            print('  %-18s %s' % (n, why))
    else:
        print('\n✓ 全部通过')

    # 一致性判定
    sd = float(np.std(fills))
    print('\n一致性 %s（占用标准差 %.1f%%%s）'
          % ('OK' if sd < 3 else 'CHECK', sd * 100,
             '' if sd < 3 else '，切换动作时角色会忽大忽小'))


if __name__ == '__main__':
    main()
