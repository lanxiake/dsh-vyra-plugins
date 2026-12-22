# v0.11 物件碰撞 + 细节贴图

本轮在 v0.10 的 13 件主角物件 GLB 上补齐两项：**A. 碰撞与寻路**（人物 / 摆放编辑都不再穿模）、**B. 精细花色贴图**（木纹 / 藤编 / 条纹布 / 热带印花 / 水磨石 / 手绘花砖，由 ComfyUI 生成、Blender 重出盒投影 UV）。

## A. 碰撞逻辑（`prototype/src/collision.js`）

| 模块 | 说明 |
|---|---|
| 形状 | 每个物件可给若干局部碰撞体：圆 `circle {x,z,r}` 或旋转盒 `box {x,z,hw,hd,rot}`，由 `localToWorldShape` 随物件位置 / 旋转 / 缩放（含摆放编辑实时拖动）变换 |
| 判定 | `shapesOverlap`（圆-圆、圆-盒、盒-盒 SAT）、`shapeHitsPoint`；场景边界 `constrain(x,z)` 把出生点 / 落点推到最近空位（`nearestFree`，16 方向螺旋，半径 ≤ 2.4） |
| 寻路 | `route(from,to)`：网格 A*（格距 0.22，8 邻域且禁止斜穿墙角）+ 视线拉直（0.1m 采样）；终点先 `nearestFree` 吸附到物件旁空位 |
| 物件碰撞体 | 13 件物件（`scenes.js` 的 `colliders`）：工作台（桌面盒 + 靠背椅 + 后左木箱 + 沙地矮凳 + 4 根立柱）、鱼缸柜、工具箱、全息底座、潮汐站、小推车、海边厨房（柜体 + 前方小凳）、躺椅休闲角（躺椅 / 圆几 / 木桩 / 吉他 / 野餐篮）、篝火角（石圈 + 三根原木）、吊床；场景级 `staticColliders`（近景椰树干）。**钓鱼栈桥刻意不加**（桥面可行走半宽仅 0.62，放凳子会堵死去抛竿位的路） |
| 折叠联动 | `isEntryActive`：工位折叠（`fold ≤ 0.5`）或物件隐藏时碰撞体同步失效，人物可穿过收起后的工位区域 |
| 人物移动 | `character.js` 新增 `slideMove`（`SLIDE_ANGLES = ±30°/±60°/±90°`）：WASD 与 `walkTo` 先试完整位移，被挡则旋转位移贴边滑行，完全走不动才停下回 idle |
| 主循环兜底 | `prefabs.js` 的 `buildScene` 产出运行期 `world.bounds`（带 `constrain`）与 `world.collision`，不改写共享的 `def.bounds`（静态水线寻路断言不变）；若工位展开或拖动物件把角色压在碰撞体内，自动 `nearestFree` 挪出 |
| 摆放编辑 | 拖动物件时 `collision.overlapsAt` 命中已有物件则拒绝落位：选框变红、提示「会和「xxx」重叠，换个位置」；`__whale.placeConflict(id, x, z)` 供测试读取 |
| 锚点调整 | 避开新碰撞体微调了若干 `stand / activity` 与一个 `lifeSpots`：desk、bottle、toolbox、beach-kitchen、lounge、campfire、hammock |

## B. 细节贴图

### 管线

1. **GLB 盒投影 UV**：`scripts/island_assets/blender52/propkit.py` 的 `_emit` 在 bevel 之前按面法线最大轴做盒投影（1 UV 单位 = 1 米，图层 `UVMap`），用 `build_v10_props.py` 重出全部 13 件 GLB（`v10-manifest.json` 已刷新，13 件全部带 `TEXCOORD_0`，三角面仍 40 352）。
2. **ComfyUI 新贴图**：`scripts/island_assets/comfy_jobs.json` 新增 5 个任务（Qwen-Image 2.1 Turbo，1024²，复用 `vyra-free-theme` 的 `createComfyClient` / `buildQwenImageWorkflow`），`generate_comfy_textures.mjs` 生成到 `textures/raw/`（不提交）。
3. **后处理**：`postprocess_textures.py`（ComfyUI 内置 Python，带 numpy）无缝化 + 调色 + 压到 512²；新增 `make_fabric_stripe()` 以 `fabric_cream.png` 织纹为底叠加奶油 / 陶土 / 青绿 / 沙色条纹合成条纹布。
4. **运行时挂图**：`prototype/shared/island-assets/manifest.js` 的 `ISLAND_PBR_MATERIAL_TEXTURES`（GLB 材质名 → `{texture, repeat, tint?}`）；`assets.js` 的 `glbTexture(key, repeat)` 克隆底图（`flipY=false`、RepeatWrapping）并按 repeat 缓存变体，`tunePbrMaterial` 在 PBR 分支按材质名挂 `map` / `color` / `roughness`。`preloadIslandAssets` 改为先等全部贴图就绪再加载模型，避免挂图时序落空。

### 新贴图与材质映射

| 贴图 | 内容 | 主要挂到 |
|---|---|---|
| `wood_honey.png` | 蜜色木纹 | 中 / 深木色材质：`*_WoodMid/WoodDark/WoodDeep`、吉他木 / 深色、砧板、鱼竿、吊床深木等（`tint` 压暗） |
| `wicker_weave.png` | 藤编 | `FishTank_Basket/BasketLid`、`Lounge_Basket` |
| `fabric_stripe.png` | 海滨条纹布（程序合成） | `Hammock_Cloth`、`Lounge_Towel`、`Pergola_Cushion`、`Pier_StoolPad` |
| `fabric_tropical.png` | 奶油底热带叶 + 鸡蛋花印花 | `Hammock_Pillow`、`Hammock_Cushion`、`Lounge_CreamDark` |
| `tile_mediterranean.png` | 蓝 / 橙手绘花砖 | `Kitchen_Lining`（厨房抽屉侧面） |
| `terrazzo.png` | 奶油底水磨石 | `Kitchen_Stone`（厨房台面 / 凳面） |

浅木材质（`*_WoodLight`、`FishTank_Wood`、`Hammock_Wood`、`Kitchen_Tray` 等）继续用既有 `wood_light.png`；`Lounge_Cream` 用 `fabric_cream.png`。运行期共 46 个材质实例命中映射。

## 验证

| 项 | 结果 |
|---|---|
| 浏览器探针（锚点 / 模拟寻路 / 真实引擎 `navWalk`） | 28 个 stand / activity 锚点全部空位且可达；8 个代表锚点 `navWalk` 全部到达，全程 blocked 采样 0 次；厨房中心被拒后自动绕行到柜前；工位折叠碰撞 true→false→true |
| `node prototype/test/island.e2e.mjs` | 78/78（新增 3 条：碰撞挡人 / 锚点与吸附 / 摆放冲突与绕行寻路；全程无控制台错误） |
| `node prototype/test/glass-water.e2e.mjs` | 18/18 |
| `node test/mock-dsh.e2e.mjs` | 90/90 |
| `node test/plugin.test.mjs` + `build-client.mjs --check` | 15/15，client.js 与源码同步 |
| 贴图观感 | 截图核对：厨房花砖 / 水磨石台面、条纹布吊床与躺椅垫、藤编收纳筐、蜜色木纹；白天 / 夜晚均正常，46 个材质实例挂图成功，无 404 / 控制台错误 |

> 备注：旧浏览器 `localStorage['whale.room.layout.v1']` 里保存过的摆放覆盖若含旧 `stand / activity` 坐标，会盖过 `scenes.js` 新锚点；需要复位时点摆放编辑的「全部复位」即可。