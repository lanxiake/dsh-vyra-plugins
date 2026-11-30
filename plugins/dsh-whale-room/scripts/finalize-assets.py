"""
素材后处理总入口：归一绿底 → 统一构图 → 体检。

## 为什么这三步必须按这个顺序

    生成（绿底，底色不纯）→ 归一（精确 #00FF00）→ 构图（缩放+留绿边）→ 体检

  · **先归一再构图**：构图要放大补边，补边颜色取自四角。
    如果底色还不纯就去构图，补出来的边和原底色对不上，边缘出现第三种绿。
  · **构图必须最后**：它的输入要求是"底色已确定"。

## 三步各解决什么

1. 归一（normalize-key.py）
   H3 画的底是 (105,236,138)，离纯绿 175。下游按 `#00FF00` 设容差会抠不掉整片底。
   归一后四角是精确 (0,255,0)，抠图容差可以设得很紧、很安全。

2. 构图（frame-compose.py）
   H3 把角色画到占满 91~96% 画框，向上冲的动作头顶出框（实测顶边距 0px）。
   这是**像素已经丢了**，只能在生成后统一缩小留边。所有动作缩到同一占用，
   切换时不跳。

3. 体检（check-key.py / frame-fill.py）
   只认数字：四角是不是纯绿、底色均不均匀、角色有没有出框。

用法：
    python scripts/finalize-assets.py                 # 处理所有 mp4
    python scripts/finalize-assets.py nod yawn        # 只处理指定的
    python scripts/finalize-assets.py --in-place      # 直接覆盖 assets/anim
"""
import os
import sys
import io
import glob
import argparse
import subprocess

sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8', errors='replace')

PLUGIN = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ANIM = os.path.join(PLUGIN, 'assets', 'anim')
PY = sys.executable


def run(script, *args, quiet=False):
    cmd = [PY, os.path.join(PLUGIN, 'scripts', script), *args]
    r = subprocess.run(cmd, capture_output=True, text=True, encoding='utf-8', errors='replace')
    out = (r.stdout or '') + (r.stderr or '')
    # 过滤掉 Pillow / pydantic 的无关警告
    lines = [l for l in out.splitlines()
             if l.strip() and not any(w in l for w in
                                      ('Warning', 'warn', 'Deprecation', 'Image.fromarray'))]
    if not quiet:
        for l in lines:
            if l.startswith(('  ', '输出', '目标', '处理', '归一')):
                print(l)
    if r.returncode != 0:
        raise RuntimeError('\n'.join(lines[-8:]))
    return '\n'.join(lines)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('names', nargs='*')
    ap.add_argument('--in-place', action='store_true')
    ap.add_argument('--skip-check', action='store_true')
    args = ap.parse_args()

    names = args.names
    if not names:
        names = sorted(os.path.basename(p)[:-4] for p in glob.glob(os.path.join(ANIM, '*.mp4')))
    if not names:
        raise SystemExit('没有可处理的 mp4')

    print('后处理 %d 条: %s' % (len(names), ' '.join(names[:6]) + (' …' if len(names) > 6 else '')))

    # ① 归一绿底（输出到 .bench/normalized）
    print('\n[1/3] 归一绿底 → 纯 #00FF00')
    run('normalize-key.py', *names)

    # ② 构图（读 normalized，写 .bench/composed）
    print('\n[2/3] 统一构图 → 80% 占用')
    norm_paths = []
    for n in names:
        p = os.path.join(PLUGIN, '.bench', 'normalized', n + '.mp4')
        if os.path.exists(p):
            norm_paths.append(p)
        else:
            print('  跳过 %s（归一没产出）' % n)
    if norm_paths:
        run('frame-compose.py', *norm_paths)

    # ③ 体检
    if not args.skip_check:
        print('\n[3/3] 体检')
        composed = [os.path.join(PLUGIN, '.bench', 'composed', n + '.mp4')
                    for n in names
                    if os.path.exists(os.path.join(PLUGIN, '.bench', 'composed', n + '.mp4'))]
        if composed:
            print(run('check-key.py', *composed, quiet=True))
            print(run('frame-fill.py', *composed, quiet=True))

    # ④ 落地
    if args.in_place:
        print('\n[落地] 写回 assets/anim')
        for n in names:
            src = os.path.join(PLUGIN, '.bench', 'composed', n + '.mp4')
            if not os.path.exists(src):
                print('  ✗ %s 没有成品，保留原样' % n)
                continue
            dst = os.path.join(ANIM, n + '.mp4')
            os.replace(src, dst)
            print('  ✓ %s' % n)
    else:
        print('\n成品在 .bench/composed/ —— 确认后加 --in-place 写回 assets/anim')


if __name__ == '__main__':
    main()
