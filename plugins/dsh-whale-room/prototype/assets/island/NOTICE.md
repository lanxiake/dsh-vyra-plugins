# 晴海无人小岛 · 3D 素材来源与许可（NOTICE）

本目录（`prototype/assets/island/`）是「晴海无人小岛」场景的模型与贴图素材，
均由仓库内可复现的脚本生成或从 Poly Haven 下载后二次加工，除特别注明外与插件一致采用 **MIT** 许可。

## Poly Haven 模型（CC0 1.0）

来源：<https://polyhaven.com/>（API：`https://api.polyhaven.com/assets?t=models`）。
下列模型以 1k glTF 原件为底，经 `scripts/island_assets/restyle_polyhaven.py` 减面（约 600–1200 面）、
平面着色，并从原贴图采样平均色写入顶点色 `Col` 做柔和粉彩化重着色后导出为低模 GLB。
Poly Haven 资产全部以 **CC0 1.0 Universal**（公有领域贡献）发布，无署名义务，以下署名仅作来源记录：

| 输出文件 | Poly Haven ID | 名称 | 作者 | 来源 |
|---|---|---|---|---|
| `models/shell_conch.glb` | `lambis_shell` | Lambis Shell | Kuutti Siitonen | <https://polyhaven.com/a/lambis_shell> |
| `models/rock_beach_large.glb` | `rock_09` | Rock 09 | Jenelle van Heerden | <https://polyhaven.com/a/rock_09> |
| `models/rock_beach_small.glb` | `moon_rock_03` | Moon Rock 03 | Greg Zaal、Rico Cilliers（摄影）；Jenelle van Heerden（处理） | <https://polyhaven.com/a/moon_rock_03> |
| `models/beach_succulent.glb` | `potted_plant_04` | Potted Plant 04 | James Ray Cock | <https://polyhaven.com/a/potted_plant_04> |
| `models/planter_box.glb` | `planter_box_01` | Planter Box 01 | James Ray Cock | <https://polyhaven.com/a/planter_box_01> |
| `models/beach_crate.glb` | `wooden_crate_01` | Wooden Crate 01 | James Ray Cock | <https://polyhaven.com/a/wooden_crate_01> |
| `models/beach_basket.glb` | `wicker_basket_01` | Wicker Basket 01 | Kuutti Siitonen | <https://polyhaven.com/a/wicker_basket_01> |
| `models/beach_stool.glb` | `wooden_stool_01` | Wooden Stool 01 | Kuutti Siitonen | <https://polyhaven.com/a/wooden_stool_01> |

## 自建程序化模型（MIT）

由 `scripts/island_assets/custom_models.py`（Blender 4.2 后台 Python，无外部贴图、仅顶点材质与轻量 UV）
从零建模并导出，属于本仓库原创资产：

| 输出文件 | 说明 |
|---|---|
| `models/palm_tree.glb` | 弯干分节椰树（15 片羽状叶 + 椰子），高约 5.9 m |
| `models/beach_umbrella.glb` | 12 瓣扇贝边遮阳伞（珊瑚边 + 伞骨 + 木杆），高约 3.0 m |
| `models/shell_scallop.glb` | 放射棱扇贝 |
| `models/starfish.glb` | 五臂海星 |
| `models/beach_cart.glb` | 沙滩小推车（木板车斗、辐条轮、储物罐 / 毛巾 / 点心盒 / 盆栽） |

## v0.10 主角物件 GLB（Blender 5.2 自建，MIT）

由 `scripts/island_assets/blender52/`（`propkit.py` + `props_workstation.py` + `props_leisure.py` + `build_v10_props.py`，
Blender 5.2 后台 Python，从零建模、纯材质 PBR 无外部贴图）生成；`.blend` 源文件在 `assets-src/blender/`，
面数 / 节点 / 材质清单在 `v10-manifest.json`。v0.11 起 `propkit.py` 在建模时自动生成盒投影 UV（`UVMap`，1 UV 单位 = 1 米），13 件 GLB 均已重出并带 `TEXCOORD_0`，用于挂载下方细节贴图。全部为本仓库原创资产：

| 输出文件 | 说明 | 面数 |
|---|---|---|
| `models/pergola.glb` | 镂空花架 + 工作台 + 靠背椅 + 桌面物件 | 6 894 |
| `models/lamp.glb` | 黄铜台灯（灯罩 + 灯泡） | 632 |
| `models/bottle.glb` | 玻璃漂流瓶（含软木塞、纸条、标签） | 620 |
| `models/memo-pad.glb` | 便签本 + 线圈 + 铅笔（亮色便签由 JS 叠加） | 768 |
| `models/fish-tank.glb` | 浅木双格柜 + 玻璃缸 + 水草石子 | 1 422 |
| `models/toolbox.glb` | 红色金属工具箱 | 436 |
| `models/hologram.glb` | 全息投影底座（发射环 + 指示灯） | 1 368 |
| `models/tide-station.glb` | 三脚镂空潮汐风车信息塔（风车 / 罗盘 / 风速杯 / 浮球灯 / 风铃 / 信息框） | 6 978 |
| `models/beach-kitchen.glb` | 海边厨房（L 台面 + 圆顶烤炉 + 砧板果碗 + 收纳） | 7 114 |
| `models/fishing-pier.glb` | 钓鱼栈桥（栈板 / 栏杆 / 鱼竿 / 木桶 / 折凳 / 救生圈 / 灯笼） | 5 220 |
| `models/lounge-set.glb` | 躺椅休闲角（躺椅 / 圆几 / 吉他 / 木桩 / 野餐篮） | 5 580 |
| `models/campfire.glb` | 篝火角（石圈 / 柴堆 / 三根原木坐凳） | 1 768 |
| `models/hammock.glb` | 吊床（立柱 + 下垂布面 + 枕头靠垫 + 吊绳） | 1 552 |

## ComfyUI 生成贴图（本仓库原创，MIT）

由 `scripts/island_assets/generate_comfy_textures.mjs`（本机 ComfyUI + Qwen-Image 2.1 Turbo）生成，
经 `scripts/island_assets/postprocess_textures.py` 做边缘无缝化、调色与压缩，属于 AI 生成素材，
与插件一致采用 MIT 许可：

| 文件 | 说明 |
|---|---|
| `textures/sand_albedo.png` | 奶油沙面细波纹可平铺贴图（512×512） |
| `textures/wood_light.png` | 浅桦木纹可平铺贴图（512×512） |
| `textures/fabric_cream.png` | 奶油帆布织纹可平铺贴图（512×512） |
| `textures/sky_panorama.png` | 晴空 + 暖色地平线 + 柔和云层天空全景（1536×768） |
| `textures/wood_honey.png` | v0.11 蜜色木纹可平铺贴图（512×512，中 / 深木色材质挂图） |
| `textures/wicker_weave.png` | v0.11 藤编可平铺贴图（512×512，收纳筐 / 篮盖） |
| `textures/fabric_tropical.png` | v0.11 奶油底热带叶 + 鸡蛋花印花布（512×512，抱枕 / 靠垫） |
| `textures/tile_mediterranean.png` | v0.11 蓝 / 橙手绘花砖可平铺贴图（512×512，厨房抽屉侧面） |
| `textures/terrazzo.png` | v0.11 奶油底水磨石可平铺贴图（512×512，厨房台面） |
| `textures/fabric_stripe.png` | v0.11 海滨条纹布（512×512；由 `postprocess_textures.py` 的 `make_fabric_stripe()` 以 `fabric_cream.png` 织纹为底程序合成，非 AI 直出） |

> 复现：在插件根执行 `node scripts/island_assets/generate_comfy_textures.mjs` 生成 `textures/raw/` 原图，
> 再执行 `E:\ComfyUI_windows_portable\python_embeded\python.exe scripts/island_assets/postprocess_textures.py` 生成上述成品；
> 模型重建执行 `blender --background --factory-startup --python scripts/island_assets/build_island_assets.py`。
> 原始未处理图（`textures/raw/`）仅作生成中间产物，不随仓库提交。

## 相关许可

- 角色模型 `prototype/assets/character/whale_chibi_anim.glb` 及其署名见 `prototype/assets/character/NOTICE.md`（CC BY-NC-SA 4.0，**仅限非商业用途**），不适用本文件。
- 本目录素材不改变插件主体代码的 MIT 许可，也不改变上述角色模型各自的许可。