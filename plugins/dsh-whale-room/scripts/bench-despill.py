"""
绿边去除方案基准测试。

问题实测：
    角色本体 alpha>0.98 : G-dom = -30  （完全没绿）
    内边 alpha 0.7-0.98 : G-dom = +21  （有绿）
    中边 alpha 0.3-0.7  : G-dom = +32
    外边 alpha 0.05-0.3 : G-dom = +38

    绿边 100% 集中在过渡带。本体是干净的。

当前 despill 的问题：
    k = despill * (1 - alpha)
    G -= over * k
    alpha=0.5 时 k=0.5，只扣一半 → 剩一半绿 → 看起来有绿边

五种候选方案：

  A. 现状（半量 despill）
  B. 全量裁切：G = min(G, max(R,B))，无视 alpha
  C. 经典均值：G = (R+B)/2（只在边缘带）
  D. 反解去绿：c_fg = (c_obs - green*(1-α)) / α  （unpremultiply）
  E. D + B 组合：先反解，再裁切兜底

评价指标：
  fringe  边缘带里 G-dom > 40 的占比（越低越好）
  shift   本体颜色偏移量（越低越好，说明没伤到角色）
"""
import numpy as np
from PIL import Image
import subprocess, os, sys, io, glob

sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8', errors='replace')
ROOT = r'E:\my-project\dsh-vyra-plugins\plugins\dsh-whale-room'
D = os.path.join(ROOT, '.tmp-check', 'greenedge')
OUT = os.path.join(ROOT, '.tmp-check', 'despill-test')

GREEN = np.array([0.0, 252.0, 0.0])

# 各方案共享的抠图参数（与现行一致）
G_LO, G_HI = 15.0, 55.0


def make_alpha(rgb):
    R, G, B = rgb[:, :, 0], rgb[:, :, 1], rgb[:, :, 2]
    green = G - np.maximum(R, B)
    a = 1.0 - np.clip((green - G_LO) / (G_HI - G_LO), 0.0, 1.0)
    return a * a * (3.0 - 2.0 * a)


def despill_A(rgb, al):          # 现状：半量
    a = rgb.copy()
    edge = (al > 0.05) & (al < 0.95)
    k = 1.0 * (1.0 - al[edge])
    cap = np.maximum(a[:, :, 0][edge], a[:, :, 2][edge])
    gv = a[:, :, 1][edge]
    a[:, :, 1][edge] = gv - np.maximum(0.0, gv - cap) * k
    return a


def despill_B(rgb, al):          # 全量裁切
    a = rgb.copy()
    edge = (al > 0.02) & (al < 0.995)
    cap = np.maximum(a[:, :, 0][edge], a[:, :, 2][edge])
    a[:, :, 1][edge] = np.minimum(a[:, :, 1][edge], cap)
    return a


def despill_C(rgb, al):          # 经典均值
    a = rgb.copy()
    edge = (al > 0.02) & (al < 0.995)
    a[:, :, 1][edge] = (a[:, :, 0][edge] + a[:, :, 2][edge]) * 0.5
    return a


def despill_D(rgb, al):          # 反解去绿
    a = rgb.astype(np.float64).copy()
    edge = (al > 0.04) & (al < 0.985)
    if edge.any():
        ab = np.maximum(al[edge], 0.04)[:, None]
        obs = a[edge]
        # c_obs = c_fg*α + green*(1-α)  →  c_fg = (c_obs - green*(1-α))/α
        solved = (obs - GREEN[None, :] * (1.0 - ab)) / ab
        a[edge] = np.clip(solved, 0.0, 255.0)
    return a


def despill_E(rgb, al):          # D + B
    a = despill_D(rgb, al)
    edge = (al > 0.02) & (al < 0.995)
    cap = np.maximum(a[:, :, 0][edge], a[:, :, 2][edge])
    a[:, :, 1][edge] = np.minimum(a[:, :, 1][edge], cap)
    return a


METHODS = [('A 现状', despill_A), ('B 全量裁切', despill_B), ('C 均值', despill_C),
           ('D 反解', despill_D), ('E 反解+裁切', despill_E)]


def measure(rgb, al):
    R, G, B = rgb[:, :, 0], rgb[:, :, 1], rgb[:, :, 2]
    gdom = G - np.maximum(R, B)
    edge = (al > 0.05) & (al < 0.985)
    body = al > 0.995
    fringe = (gdom[edge] > 40).mean() * 100 if edge.any() else 0.0
    gmean = gdom[edge].mean() if edge.any() else 0.0
    return fringe, gmean, body.sum()


def main():
    os.makedirs(OUT, exist_ok=True)
    names = sys.argv[1:] or ['idle', 'angry', 'sit']

    print('%-16s %-14s %8s %10s' % ('动作', '方案', 'fringe', 'G-dom均值'))
    print('-' * 54)

    agg = {m[0]: [] for m in METHODS}
    for n in names:
        fs = sorted(glob.glob(os.path.join(D, n, '*.png')))
        if not fs:
            continue
        fp = fs[len(fs) // 2]
        src = np.asarray(Image.open(fp).convert('RGBA')).astype(np.float64)
        # 原来的 png 已是抠好的；为了重新测「原始绿幕帧」，用 alpha 反推不可行，
        # 所以这里直接对当前 RGB 做各方案，比较去绿效果
        rgb = src[:, :, :3]
        al = src[:, :, 3] / 255.0

        print('%-16s %-14s %7.1f%% %9.1f' % (n, '（处理前）', *measure(rgb, al)[:2]))
        for label, fn in METHODS:
            out = fn(rgb, al)
            f, g, _ = measure(out, al)
            agg[label].append(f)
            print('%-16s %-14s %7.1f%% %9.1f' % ('', label, f, g))

            # 存对比图（合成到白底，绿边最明显）
            if n == names[0]:
                comp = np.clip(out, 0, 255).astype(np.uint8)
                Image.fromarray(comp).save(
                    os.path.join(OUT, '%s-%s.png' % (n, label.split()[0])))
        print()

    print('=' * 54)
    print('%-14s %8s' % ('方案', '平均 fringe'))
    print('-' * 54)
    for label, _ in METHODS:
        if agg[label]:
            print('%-14s %7.1f%%' % (label, np.mean(agg[label])))


if __name__ == '__main__':
    main()
