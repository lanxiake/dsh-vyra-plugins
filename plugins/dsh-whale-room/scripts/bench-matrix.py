"""
Benchmark matrix: compare multiple model/param combos in one run.

Rounds (each round fixes the previous winners, so combos stay manageable):
  1. model   : hr-matting / hr / general / portrait / matting
  2. gap-punch: off / ring_dark 12 / 18 / 24 / 30
  3. feather : 0.8 / 1.0 / 1.5 / 2.0 / 2.5

Metrics (lower is better except edge/keep):
  leak  : opaque pixels that are still near-background white
  keep  : retained area % (too low = body got eaten)
  edge  : soft transition % (0 = hard aliased edge)
  flick : frames whose leak jumped >30% vs previous sampled frame
"""
import os
import sys
import io
import glob
import time
import json

# wandb hooks sys.stdout and breaks any later rewrite of it; keep it off.
os.environ.setdefault("WANDB_MODE", "disabled")
os.environ.setdefault("WANDB_SILENT", "true")
os.environ.setdefault("WANDB_DISABLED", "true")

ROOT = r"E:\my-project\dsh-vyra-plugins\plugins\dsh-whale-room"
WORK = os.path.join(ROOT, ".anim-build")
BENCH = os.path.join(ROOT, ".bench")
sys.path.insert(0, os.path.join(ROOT, "scripts"))

ACTIONS = ["idle", "greet", "talk", "think", "walk-left", "laugh", "shy"]


def erode(m, r=1):
    o = m.copy()
    for _ in range(r):
        c = o.copy()
        c[1:, :] &= o[:-1, :]
        c[:-1, :] &= o[1:, :]
        c[:, 1:] &= o[:, :-1]
        c[:, :-1] &= o[:, 1:]
        c[0, :] = c[-1, :] = False
        c[:, 0] = c[:, -1] = False
        o = c
    return o


def dilate(m, r=1):
    o = m.copy()
    for _ in range(r):
        c = o.copy()
        c[1:, :] |= o[:-1, :]
        c[:-1, :] |= o[1:, :]
        c[:, 1:] |= o[:, :-1]
        c[:, :-1] |= o[:, 1:]
        o = c
    return o


def edt(mask):
    H, W = mask.shape
    INF = 1e9
    d = __import__("numpy").where(mask, INF, 0.0)
    a, b = 1.0, 1.4142135623730951
    for y in range(H):
        row = d[y]
        up = d[y - 1] if y > 0 else None
        for x in range(W):
            if row[x] == 0.0:
                continue
            best = row[x]
            if x > 0 and row[x - 1] + a < best:
                best = row[x - 1] + a
            if up is not None:
                if up[x] + a < best:
                    best = up[x] + a
                if x > 0 and up[x - 1] + b < best:
                    best = up[x - 1] + b
                if x < W - 1 and up[x + 1] + b < best:
                    best = up[x + 1] + b
            row[x] = best
    for y in range(H - 1, -1, -1):
        row = d[y]
        dn = d[y + 1] if y < H - 1 else None
        for x in range(W - 1, -1, -1):
            if row[x] == 0.0:
                continue
            best = row[x]
            if x < W - 1 and row[x + 1] + a < best:
                best = row[x + 1] + a
            if dn is not None:
                if dn[x] + a < best:
                    best = dn[x] + a
                if x < W - 1 and dn[x + 1] + b < best:
                    best = dn[x + 1] + b
                if x > 0 and dn[x - 1] + b < best:
                    best = dn[x - 1] + b
            row[x] = best
    d[~mask] = 0.0
    return d


def comps(mask, min_area):
    import numpy as np
    from collections import deque
    H, W = mask.shape
    seen = np.zeros((H, W), bool)
    out = []
    for sy, sx in zip(*np.where(mask)):
        if seen[sy, sx]:
            continue
        q = deque([(sy, sx)])
        seen[sy, sx] = True
        ys, xs = [], []
        while q:
            y, x = q.popleft()
            ys.append(y)
            xs.append(x)
            for dy, dx in ((1, 0), (-1, 0), (0, 1), (0, -1)):
                ny, nx = y + dy, x + dx
                if 0 <= ny < H and 0 <= nx < W and mask[ny, nx] and not seen[ny, nx]:
                    seen[ny, nx] = True
                    q.append((ny, nx))
        if len(ys) >= min_area:
            out.append((np.array(ys), np.array(xs)))
    return out


def punch(src, alpha, ring_dark, bg_tol=18.0, uniformity=9.0, min_area=25):
    """ring_dark 用 0~1 的比例（不是百分数）。"""
    import numpy as np
    H, W = alpha.shape
    fg = alpha > 0.5
    bg = np.median(
        np.concatenate(
            [
                src[:4, :].reshape(-1, 3),
                src[-4:, :].reshape(-1, 3),
                src[:, :4].reshape(-1, 3),
                src[:, -4:].reshape(-1, 3),
            ]
        ),
        axis=0,
    )
    dist_bg = np.sqrt(((src - bg) ** 2).sum(axis=2))
    lum = src @ np.array([0.299, 0.587, 0.114])
    inner = erode(fg, 1)
    cand = inner & (dist_bg < bg_tol)
    out = alpha.copy()
    for ys, xs in comps(cand, min_area):
        if len(ys) > 40000:
            continue
        if src[ys, xs].std(axis=0).mean() > uniformity:
            continue
        y0, y1 = max(0, ys.min() - 2), min(H, ys.max() + 3)
        x0, x1 = max(0, xs.min() - 2), min(W, xs.max() + 3)
        ring = np.zeros((H, W), bool)
        ring[y0:y1, x0:x1] = True
        ring[ys, xs] = False
        if not ring.any():
            continue
        if (lum[ring] < 175).mean() < ring_dark:
            continue
        out[ys, xs] = 0.0
    return out


def measure(src, alpha):
    import numpy as np
    bg = np.median(
        np.concatenate(
            [
                src[:4, :].reshape(-1, 3),
                src[-4:, :].reshape(-1, 3),
                src[:, :4].reshape(-1, 3),
                src[:, -4:].reshape(-1, 3),
            ]
        ),
        axis=0,
    )
    dist = np.sqrt(((src - bg) ** 2).sum(axis=2))
    op = alpha > 0.6
    inner = erode(op, 2)
    leak = int((inner & (dist < 14.0)).sum()) if inner.any() else 0
    keep = float(op.mean())
    edge = float(((alpha > 0.1) & (alpha < 0.9)).mean() * 100)
    return leak, keep, edge


def sample_frames():
    out = []
    for name in ACTIONS:
        fs = sorted(glob.glob(os.path.join(WORK, name, "raw", "*.png")))
        if not fs:
            continue
        for r in (0.1, 0.3, 0.5, 0.7, 0.9):
            out.append((name, fs[min(int(len(fs) * r), len(fs) - 1)]))
    return out


def run_model(kind):
    import importlib
    import numpy as np
    from PIL import Image
    kg = importlib.import_module("knockout-gpu")
    model, device = kg.load_model(kind)
    cache = {}
    t0 = time.time()
    for name, fp in sample_frames():
        img = Image.open(fp).convert("RGB")
        cache[(name, os.path.basename(fp))] = kg.predict(model, device, img, 1024)
    return cache, time.time() - t0


def evaluate(cache, ring_dark=None, feather=1.5):
    import numpy as np
    from PIL import Image
    leaks, keeps, edges = [], [], []
    prev, flick = {}, 0
    for (name, fname), mask in cache.items():
        src = np.asarray(
            Image.open(os.path.join(WORK, name, "raw", fname)).convert("RGB")
        ).astype(np.float64)
        H, W = src.shape[:2]
        m = mask.astype(np.float64) / 255.0
        if m.shape != (H, W):
            m = (
                np.asarray(
                    Image.fromarray((m * 255).astype(np.uint8)).resize(
                        (W, H), Image.BILINEAR
                    )
                )
                / 255.0
            )
        al = m
        if ring_dark is not None:
            al = punch(src, al, ring_dark)
        if feather > 0:
            fg = al > 0.5
            d = edt(erode(dilate(fg, 1), 1))
            a2 = np.clip(d / feather, 0, 1)
            a2 = a2 * a2 * (3 - 2 * a2)
            a2[~fg] = 0
            al = a2
        leak, keep, edge = measure(src, al)
        leaks.append(leak)
        keeps.append(keep)
        edges.append(edge)
        if name in prev and prev[name] > 0:
            if abs(leak - prev[name]) / max(1, prev[name]) > 0.3:
                flick += 1
        prev[name] = leak
    return dict(
        leak=float(np.mean(leaks)),
        keep=float(np.mean(keeps) * 100),
        edge=float(np.mean(edges)),
        flick=int(flick),
    )


def main():
    os.makedirs(BENCH, exist_ok=True)
    print("=" * 78)
    print("BENCHMARK MATRIX")
    print("=" * 78)
    print("leak=missed white (lower better) keep=area% edge=soft% flick=jitter count")

    results = {}

    print("\n[Round 1] models (no punch, no feather)")
    print("%-14s %9s %9s %8s %8s %8s" % ("model", "leak", "keep%", "edge%", "flick", "time"))
    print("-" * 62)
    models = ["hr-matting", "hr", "general", "portrait", "matting"]
    caches = {}
    for mk in models:
        try:
            cache, dt = run_model(mk)
            caches[mk] = cache
            r = evaluate(cache)
            results.setdefault("model", {})[mk] = r
            print(
                "%-14s %9.0f %8.1f%% %7.2f%% %8d %7.0fs"
                % (mk, r["leak"], r["keep"], r["edge"], r["flick"], dt)
            )
        except Exception as e:
            print("%-14s ERR %s" % (mk, str(e)[:50]))

    if not caches:
        print("no usable model")
        return

    best_model = min(results["model"], key=lambda k: results["model"][k]["leak"])
    cache = caches[best_model]
    print("\n-> best model: %s" % best_model)

    print("\n[Round 2] gap punch strength (model=%s)" % best_model)
    print("%-18s %9s %9s %7s" % ("ring_dark", "leak", "keep%", "flick"))
    print("-" * 46)
    for rd in (None, 0.05, 0.12, 0.18, 0.25, 0.35):
        r = evaluate(cache, ring_dark=rd)
        results.setdefault("punch", {})["off" if rd is None else str(rd)] = r
        print(
            "%-18s %9.0f %8.1f%% %7d"
            % ("off" if rd is None else "%.2f" % rd, r["leak"], r["keep"], r["flick"])
        )
    punchkeys = [k for k in results["punch"]]
    best_punch = min(punchkeys, key=lambda k: results["punch"][k]["leak"])
    best_punch_v = None if best_punch == "off" else float(best_punch)
    print("-> best punch: %s" % best_punch)

    print("\n[Round 3] feather (model=%s, punch=%s)" % (best_model, best_punch))
    print("%-18s %9s %9s %7s" % ("feather", "leak", "keep%", "edge%"))
    print("-" * 46)
    for fw in (0.8, 1.0, 1.5, 2.0, 2.5):
        r = evaluate(cache, ring_dark=best_punch_v, feather=fw)
        results.setdefault("feather", {})[str(fw)] = r
        print("%-18s %9.0f %8.1f%% %7.2f%%" % ("%.1f" % fw, r["leak"], r["keep"], r["edge"]))

    print("\n" + "=" * 78)
    print("SUMMARY")
    print("=" * 78)
    bm = results["model"][best_model]
    bp = results["punch"][best_punch]
    print("  model      : %s" % best_model)
    print("  gap punch  : %s" % best_punch)
    print("  leak       : %.0f px  (raw %.0f)" % (bp["leak"], bm["leak"]))
    print("  keep area  : %.1f%%" % bp["keep"])

    with open(os.path.join(BENCH, "matrix.json"), "w", encoding="utf-8") as f:
        json.dump(results, f, ensure_ascii=False, indent=2)
    print("\ndetail -> " + os.path.join(BENCH, "matrix.json"))


if __name__ == "__main__":
    main()
