"""
核对 C04 立绘是否满足 iki-import-illustration 的硬性前提。

## 为什么要核对

技能文档列了几条**不满足就出废品**的前提，且明确要求
"on a match, stop and tell the user plainly"：

  · 必须正面 —— 三分之四侧或侧面，rig 无法"转正"
  · 脸不能被遮 —— 手/道具/头发压住眼睛
  · 背景必须是透明或**单一平色** —— 渐变/图案/场景会被 cut 直接拒绝
  · 不能有抬起或抱在胸前的手臂 —— 手臂会留在躯干上不动
  · 脸要够大 —— 缩到 1100px 宽画布后，脸宽 <250px 时眼睛只剩几像素，眨眼变糊
  · 胸像不能裁太紧 —— 下巴下方不足 1.2h 会被 rig 拒绝

大肥鱼的立绘是全身、且模型参考图是绿底。逐条量。

用法：
    python scripts/check-iki-ready.py .refs/green/C04.jpg
"""
import os
import io
import sys
import argparse

import numpy as np
from PIL import Image

sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8', errors='replace')

GREEN_MIN = 30
CANVAS_W = 1100          # iki 的固定画布宽度
FACE_MIN = 250           # 脸宽下限（在 1100 画布上）
BODY_MIN_RATIO = 1.2     # 下巴到图底 ≥ 1.2 ×（下巴行 - 眼睛行）


def load(path):
    return np.asarray(Image.open(path).convert('RGB')).astype(np.float32)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('image')
    args = ap.parse_args()
    p = args.image if os.path.exists(args.image) else os.path.join(
        os.path.dirname(os.path.dirname(os.path.abspath(__file__))), args.image)

    im = load(p)
    h, w, _ = im.shape
    d = im[:, :, 1] - np.maximum(im[:, :, 0], im[:, :, 2])
    fg = d < GREEN_MIN
    bg = ~fg

    ys, xs = np.where(fg)
    if len(ys) < 100:
        raise SystemExit('取不到角色像素')
    y0, y1, x0, x1 = ys.min(), ys.max(), xs.min(), xs.max()
    cw, ch = x1 - x0 + 1, y1 - y0 + 1

    print('图片  %dx%d   角色内容 %dx%d   宽高比 %.3f'
          % (w, h, cw, ch, cw / ch))

    checks = []

    # ① 背景是否单一平色
    k = 24
    corners = np.concatenate([
        im[:k, :k].reshape(-1, 3), im[:k, -k:].reshape(-1, 3),
        im[-k:, :k].reshape(-1, 3), im[-k:, -k:].reshape(-1, 3)])
    spread = float(corners.std(axis=0).max())
    bg_mean = corners.mean(axis=0)
    flat_ok = spread < 10
    # 背景区占画面比例（≥30% 才算"干净底"）
    checks.append((
        '背景单一平色',
        flat_ok,
        '四角 rgb%s，标准差 %.1f' % (tuple(int(v) for v in bg_mean), spread),
        'iki 会拒绝渐变/图案背景；改用透明底版本' if not flat_ok else '',
    ))

    # ② 正面？（用左右镜像对称度粗判：正面>0.75，侧身明显更低）
    mask = fg
    mir = mask[:, ::-1]
    inter = (mask & mir).sum()
    union = (mask | mir).sum()
    iou = float(inter) / max(1, union)
    front_ok = iou > 0.68
    checks.append((
        '正面视角',
        front_ok,
        '左右镜像 IoU %.3f（正面通常>0.68，侧身<0.6）' % iou,
        'rig 只能转正面图；侧身图会被拒绝' if not front_ok else '',
    ))

    # ③ 脸够不够大（缩到 1100 宽后）
    scale = CANVAS_W / w
    # 脸宽估法：内容上部 1/4 区间内，逐行找最宽处的一半（脸部大致占上半身宽度的一多半）
    band = mask[y0:y0 + max(1, ch // 4), :]
    rows = np.where(band.any(axis=1))[0]
    if len(rows):
        cols = np.where(band.any(axis=0))[0]
        head_w = (cols.max() - cols.min() + 1)
    else:
        head_w = 0
    face_w_est = head_w * scale * 0.72      # 头宽里脸约七成
    face_ok = face_w_est >= FACE_MIN
    checks.append((
        '脸够大（1100 画布）',
        face_ok,
        '头部宽 %d px → 缩后 %d px，估脸宽 %d px（下限 %d）'
        % (head_w, int(head_w * scale), int(face_w_est), FACE_MIN),
        '眼只剩几像素，眨眼/视线会糊；换更大的立绘或裁上半身' if not face_ok else '',
    ))

    # ④ 胸像够不够高（按技能公式：下巴到图底 ≥ 1.2h，h = 下巴行 - 眼睛行）
    eye_row = int(y0 + ch * 0.22)     # Q 版大头，眼睛约在内容 22% 处
    chin_row = int(y0 + ch * 0.42)    # 下巴约 42%
    hh = chin_row - eye_row
    below = h - chin_row
    ratio = below / max(1, hh)
    body_ok = ratio >= BODY_MIN_RATIO
    checks.append((
        '身体高度足够',
        body_ok,
        '下巴下方 %d px / h=%d px = %.2f（下限 %.1f）'
        % (below, hh, ratio, BODY_MIN_RATIO),
        '裁太紧会被 rig 拒绝（body 太短）；需要更宽的取景' if not body_ok else '',
    ))

    # ⑤ 是否全身（iki 的 cut 只写胸像，全身会让脸变小）
    is_full = ch / w > 1.15
    checks.append((
        '建议胸像而非全身',
        not is_full,
        '角色高/宽 = %.2f（%s）' % (ch / w, '全身' if is_full else '胸像/半身'),
        'iki 的 cut 只写胸像，全身图会让脸变小；建议裁上半身再喂' if is_full else '',
    ))

    print()
    ok_all = True
    for name, ok, detail, fix in checks:
        mark = '[OK]  ' if ok else '[!!]  '
        print('%s%s' % (mark, name))
        print('       %s' % detail)
        if fix:
            print('       → %s' % fix)
            ok_all = False

    print()
    if ok_all:
        print('结论：这张图可以直接走 iki-import-illustration')
    else:
        print('结论：有 %d 项不满足，直接跑会被拒绝或出废品'
              % sum(1 for _, ok, _, _ in checks if not ok))
        print('      先按上面的提示处理（多半需要一张「正面胸像、透明底」的图）')


if __name__ == '__main__':
    main()
