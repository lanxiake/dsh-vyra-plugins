"""晴海小岛 Blender 资产构建入口。

用法（在插件根目录执行）：
  blender.exe --background --factory-startup --python scripts/island_assets/build_island_assets.py

产物：prototype/assets/island/models/*.glb
  - 自建低多边形：palm_tree / beach_umbrella / shell_scallop / starfish
  - Poly Haven CC0 免费模型低模重着色：shell_conch / rock_beach_large / rock_beach_small /
    beach_succulent / planter_box / beach_crate / beach_basket / beach_stool
"""
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
if str(HERE) not in sys.path:
    sys.path.insert(0, str(HERE))

from custom_models import build_custom_models  # noqa: E402
from restyle_polyhaven import build_polyhaven_models  # noqa: E402

PLUGIN_ROOT = HERE.parent.parent
OUT_DIR = PLUGIN_ROOT / "prototype" / "assets" / "island" / "models"


def main():
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    only = set(sys.argv[sys.argv.index("--") + 1:]) if "--" in sys.argv else set()
    if not only or "custom" in only:
        build_custom_models(OUT_DIR)
    if not only or "polyhaven" in only:
        build_polyhaven_models(OUT_DIR)
    print("[done] island models ->", OUT_DIR)


if __name__ == "__main__":
    main()