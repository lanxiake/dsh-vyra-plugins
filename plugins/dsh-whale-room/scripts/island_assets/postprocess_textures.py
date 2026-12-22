"""ComfyUI 原始贴图的后处理：边缘融合无缝化、柔和调色、压缩到运行时尺寸。"""
from pathlib import Path

import numpy as np
from PIL import Image

HERE = Path(__file__).resolve().parent
PLUGIN_ROOT = HERE.parent.parent
RAW_DIR = PLUGIN_ROOT / "prototype/assets/island/textures/raw"
OUT_DIR = PLUGIN_ROOT / "prototype/assets/island/textures"


def edge_blend(arr, band):
    """把右/下边缘带渐变过渡到左/上边缘，消除平铺接缝（H×W×C float 0..1）。"""
    h, w, _ = arr.shape
    band_x = min(band, w // 6)
    band_y = min(band, h // 6)
    t_x = np.linspace(0.0, 1.0, band_x, dtype=np.float32)[None, :, None]
    left = arr[:, :band_x].copy()
    right = arr[:, -band_x:].copy()
    arr[:, -band_x:] = right * (1.0 - t_x) + left * t_x
    t_y = np.linspace(0.0, 1.0, band_y, dtype=np.float32)[:, None, None]
    top = arr[:band_y, :, :].copy()
    bottom = arr[-band_y:, :, :].copy()
    arr[-band_y:, :, :] = bottom * (1.0 - t_y) + top * t_y
    return arr


def grade(arr, lift=0.0, gain=1.0, saturation=1.0, gamma=1.0):
    arr = np.clip(arr, 0.0, 1.0)
    if gamma != 1.0:
        arr = arr ** gamma
    lum = arr[..., 0:1] * 0.2126 + arr[..., 1:2] * 0.7152 + arr[..., 2:3] * 0.0722
    arr = np.clip(lum + (arr - lum) * saturation, 0.0, 1.0)
    arr = np.clip(arr * gain, 0.0, 1.0)
    arr = np.clip(arr * (1.0 - lift) + lift, 0.0, 1.0)
    return arr


def process(name, out_name, size, band, grade_kwargs, sky=False):
    src = RAW_DIR / f"{name}.png"
    if not src.exists():
        # v0.11：旧 raw（sand/wood/fabric/sky）只在重新生成时存在；成品已在 textures/ 下，跳过缺失原图
        print(f"[texture] skip {out_name}（缺少 raw：{name}.png）")
        return
    img = Image.open(src).convert("RGB")
    if img.size != size:
        img = img.resize(size, Image.Resampling.LANCZOS)
    arr = np.asarray(img, dtype=np.float32) / 255.0
    arr = edge_blend(arr, band)
    arr = grade(arr, **grade_kwargs)
    out = Image.fromarray((np.clip(arr, 0.0, 1.0) * 255.0 + 0.5).astype(np.uint8))
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    out_path = OUT_DIR / out_name
    out.save(out_path, optimize=True)
    print(f"[texture] {out_name} {out.size} {out_path.stat().st_size} bytes")


def make_fabric_stripe(out_name="fabric_stripe.png"):
    """v0.11 海滨条纹布：以 ComfyUI 帆布贴图为底，叠加奶油 / 陶土 / 青绿的周期性条纹（保留织物明暗纹理）。"""
    size = (512, 512)
    base = Image.open(OUT_DIR / "fabric_cream.png").convert("RGB").resize(size, Image.Resampling.LANCZOS)
    arr = np.asarray(base, dtype=np.float32) / 255.0
    lum = arr.mean(axis=2)
    weave = lum / max(float(lum.mean()), 1e-6)  # ≈1 的织物肌理调制
    h, w = lum.shape
    t = np.arange(h, dtype=np.float32) / h
    p = (t % 0.5) / 0.5  # 每张贴图 2 个条纹周期 → 1 UV 米内平铺时更细密

    def band(center, width, feather=0.045):
        d = np.abs(p - center)
        return np.clip((width * 0.5 + feather * 0.5 - d) / feather, 0.0, 1.0)

    cream = np.array([0.968, 0.930, 0.862], dtype=np.float32)
    terracotta = np.array([0.855, 0.545, 0.435], dtype=np.float32)
    teal = np.array([0.520, 0.735, 0.695], dtype=np.float32)
    sand = np.array([0.918, 0.790, 0.545], dtype=np.float32)
    stripe = np.ones((h, 1, 3), dtype=np.float32) * cream
    for center, width, color in (
        (0.26, 0.17, terracotta),
        (0.50, 0.055, teal),
        (0.66, 0.040, sand),
        (0.84, 0.028, terracotta),
    ):
        m = band(center, width)[:, None, None]
        stripe = stripe * (1.0 - m) + color * m
    mod = (0.86 + 0.14 * weave)[:, :, None]
    out_arr = np.clip(stripe * mod, 0.0, 1.0)
    out = Image.fromarray((out_arr * 255.0 + 0.5).astype(np.uint8))
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    out_path = OUT_DIR / out_name
    out.save(out_path, optimize=True)
    print(f"[texture] {out_name} {out.size} {out_path.stat().st_size} bytes")


def main():
    process("sand_albedo_raw", "sand_albedo.png", (512, 512), 64,
            dict(lift=0.05, gain=1.02, saturation=0.82, gamma=0.96))
    process("wood_light_raw", "wood_light.png", (512, 512), 56,
            dict(lift=0.08, gain=1.02, saturation=0.8, gamma=0.95))
    process("fabric_cream_raw", "fabric_cream.png", (512, 512), 56,
            dict(lift=0.08, gain=1.02, saturation=0.7, gamma=0.95))
    process("sky_panorama_raw", "sky_panorama.png", (1536, 768), 140,
            dict(lift=0.02, gain=1.0, saturation=1.06, gamma=0.97), sky=True)
    # v0.11：细节 / 花色贴图
    process("wood_honey_raw", "wood_honey.png", (512, 512), 64,
            dict(lift=0.06, gain=1.0, saturation=0.72, gamma=0.98))
    process("wicker_weave_raw", "wicker_weave.png", (512, 512), 44,
            dict(lift=0.05, gain=1.0, saturation=0.8, gamma=0.98))
    process("fabric_tropical_raw", "fabric_tropical.png", (512, 512), 36,
            dict(lift=0.05, gain=1.01, saturation=0.9, gamma=0.98))
    process("tile_mediterranean_raw", "tile_mediterranean.png", (512, 512), 14,
            dict(lift=0.05, gain=1.02, saturation=0.92, gamma=0.98))
    process("terrazzo_raw", "terrazzo.png", (512, 512), 64,
            dict(lift=0.05, gain=1.02, saturation=0.95, gamma=0.98))
    make_fabric_stripe()


if __name__ == "__main__":
    main()