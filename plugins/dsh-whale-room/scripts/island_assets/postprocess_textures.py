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


def main():
    process("sand_albedo_raw", "sand_albedo.png", (512, 512), 64,
            dict(lift=0.05, gain=1.02, saturation=0.82, gamma=0.96))
    process("wood_light_raw", "wood_light.png", (512, 512), 56,
            dict(lift=0.08, gain=1.02, saturation=0.8, gamma=0.95))
    process("fabric_cream_raw", "fabric_cream.png", (512, 512), 56,
            dict(lift=0.08, gain=1.02, saturation=0.7, gamma=0.95))
    process("sky_panorama_raw", "sky_panorama.png", (1536, 768), 140,
            dict(lift=0.02, gain=1.0, saturation=1.06, gamma=0.97), sky=True)


if __name__ == "__main__":
    main()