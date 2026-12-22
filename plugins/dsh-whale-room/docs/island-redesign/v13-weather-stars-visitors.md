# v0.13 暂停相机自由 + 真实夜空流星 + 风场生态 + 天气模型迁入

对应反馈：
1. 暂停动画时画面停在当前帧，但仍可以移动、旋转、缩放相机；
2. 星空需要模拟真实夜空，并且有偶发流星或流星雨；
3. 海水、树叶随风飘动；海里的鱼、船、鸟像路过一样偶尔停留；动画更丰富，并把开船游戏《玻璃海》的天气模型等搬进小岛。

本版本未新增外部素材：天气、流星、行星、海豚、鱼群、钓舟、彩鸟、蝴蝶与停栖海鸥全部为运行时程序化生成（几何体 / CanvasTexture / 着色器），许可同仓库 MIT。

## 1. 暂停动画时相机仍可移动

- `prototype/src/main.js`
  - `embedOrbitCamera` / `embedOrbitZoom` 移除 `embedPaused` 提前返回；暂停时拖动旋转、滚轮缩放、双击复位照常生效。
  - 新增 `pausedNeedRender`、`pausedResumeGuard`、`stepEmbedCamera(dt)`、`renderPausedFrame(wallDt)`：暂停帧不推进 `time / animatables / character`，只在相机变化或 `pausedNeedRender` 时重绘，保持当前动画帧。
  - 恢复播放的首帧用 `pausedResumeGuard` 重置 `clock.oldTime`，避免暂停期间累计的 `dt` 造成跳帧。
  - `world.animatables` 回调统一为 `fn(time, dt)`，暂停时全部不调用。
- `runtime/interactions.js`：`onPointerDown` / `onWheel` 不再触发自动恢复，暂停中拖拽旋转/缩放不会把动画打开；`onKeyDown` / `onClick` 仍保留「操作自动恢复」。
- `runtime/knob.js`：暂停文案改为「暂停动画（相机仍可移动）」。
- 测试：`test/mock-dsh.e2e.mjs` §7.1 重写为暂停时拖动 / 滚轮可旋转缩放且 `paused` 保持 `true`，按 W 才恢复并进入跟随。

## 2. 真实夜空 + 偶发流星 / 流星雨

`prototype/src/prefabs/island/atmosphere.js`
- **银河降噪**：2a 辉光 190→130 并降饱和；2b 彩色星云团 42→26；2c 星点 9200→3800，半径与亮度收细；2d 核心亮斑 560→190；银河不再像彩色碎钻。
- **主画布全分辨率星点**：删除 3072×264 虚拟画布上的前景星（该画布纵向拉伸约 5.8 倍会把圆星点拉成椭圆），改在 3072×1536 主画布直接绘制：2500 颗普通星（正圆半径 0.6–2.45，偏默认视角，38% 沿银带分布）+ 950 颗暗星尘 + 40 颗带柔光晕亮星（约 1/7 带细十字星芒）。星座连线与节点仍保留在独立前景层。
- **闪烁星 Shader**：680→640 颗；大星阈值 0.968、中星 0.9；尺寸 big 3.7–5.2 / mid 1.9–2.8 / small 0.8–2.05；34% 白 / 32% 蓝白 / 其余低饱和光谱色。
- **流星系统**：新增对象池（26 颗）流星，支持偶发流星与 `triggerMeteorShower(duration, count, opts)` 流星雨（多颗错峰、从辐射点方向拖尾划过），`getMeteorState()` 返回 `active / pool / showerActive / showerPending / showers / spawned / nextSporadicIn / nextShowerIn / auto`；夜里有行星（金星 / 木星 / 火星）常驻点缀。
- **阴云与夜隐**：新增暴风雨阴云层（`stormClouds.group`），白天随 `dark` 压暗天空（`1 - dark*0.26` 后调至 `0.34`）；彩虹在夜间按 `1 - n*1.06` 彻底隐藏。
- 调试接口（`window.__whale`）：`triggerMeteor / triggerMeteorShower / getMeteorState`。

## 3. 共享风场 + 生态与路过访客

### 共享风场（`prototype/src/prefabs/island/wind.js`）
- 提供基础风 + 阵风包络 + 天气风速/风向的统一采样 `islandWind.sample(t)`，供海面、椰叶、潮汐站、船与天气粒子共用，风速变化连续不跳变。

### 风与天气接入
| 模块 | 行为 |
|---|---|
| `ocean.js` | 海浪叠加 `waveMul`（晴好 ≈1.0，起风/暴雨更高更碎）+ 额外高频 chop；glint / foam / shoreFoam / streak 随天气缩放；新增 `setWeather` 与 `applyTint()` 把 `dark/gray/flash` 混入海面与近景调色。 |
| `furniture.js` | `palm_tree.glb` 的 `PalmLeaf*` pivot 摆动乘风速并顺风压弯（`windK = 0.35 + speed*1.45`，偏移 `w.x/w.z*0.034`）；程序化兜底分支树冠也随风轻摆。 |
| `workstation.js` | 潮汐站（GLB 与程序化）相位累加驱动风车 / 风速杯 / 风向标 / 风铃，风铃振幅 `0.1 + speed*0.19`。 |
| `scenery.js` | 云移动随云量；盘旋/过境海鸥、鲸鱼、跃鱼、远海碎浪、帆船横摇随昼夜/雨/雾/风显隐与增减。 |
| `weather-fx.js` | 落花瓣尺寸 0.46→0.34，风门槛 `(speed-0.5)/0.42` 且透明度 ×0.78（微风天只偶尔飘几片）；彩虹夜间隐藏。 |

### 新增访客（`scenery.js`）
- **海豚群 3 只**：椭圆航线 `(6.5, −13.5)` RX 20 / RZ 7.4，轮流跃水 1.55s 并带水面涟漪环。
- **过路鱼群 7 条**：`(10.5, −8.4)` 成群巡游摆尾。
- **钓鱼小木船**：150s 周期——左远海驶向锚点 `(2.6, −13.6)` → 停靠钓鱼 / 咬钩抖竿 / 浮标涟漪 → 驶离；带暖木船身、条纹凉棚、草帽乘客、船头灯笼（夜间亮）、鱼竿垂线与船尾水痕。
- **彩色小鸟 4 只**：花架顶 3 处 + 远椰树锚点，按时段在花架、树梢与沙地间跳飞。
- **蝴蝶 7 只**：花架与泻湖边 7 组花草点翩飞。
- **停栖海鸥 3 只**：从泻湖/花架周边候选点按地形/水域条件筛选落地。
- 统一通过 `scenery.group.userData.visitors = { dolphins, fishSchool, fishingBoat, songbirds, butterflies, perchedGulls }` 暴露给调试与 e2e。

## 4. 从《玻璃海》迁入天气模型

### 模块
- `weather.js`（新建）：8 预设 `clear(万里无云) / fair(微风和煦) / overcast(阴云密布) / rain(细雨绵绵) / storm(雷雨交加) / fog(海雾弥漫) / hurricane(狂风飓风) / tornado(海上龙卷)`，默认 `fair`、`auto:true`，首场自动切换 58+rand·30 秒后，状态间平滑渐变；包含闪电计时、雨后/手动彩虹、龙卷计时与风向；`getInfo()` 输出当前名称/标签/过渡进度与 `cover/wind/waves/rain/gray/fogMul/lightning/dark/flash/rainbow/tornado/windDir`。
- `weather-fx.js`（新建）：世界坐标斜雨幕（固定铺在岛周 70×88m，不随相机移动）、落地涟漪、彩虹拱（红在外紫在内的逐段着色）、低空海雾团、落花瓣、海上龙卷漏斗 + 碎屑 + 水雾；闪电时提亮雨幕。
- `island.js`：`createWeather({start:'fair',auto:true})` + `createWeatherFx(kit,islandWind)` 加入 shell；`syncWeather()` 把 `weather.state` 同步给 atmosphere / ocean / scenery / weatherFx；`animate(t, dt)` 先 `weather.update(dt, t)` 再同步后驱动子模块；`g.userData` 暴露 `weather / sky / weatherFx / scenery / ocean`。
- `prefabs.js`：`buildScene` 返回新增 `shell / weather / sky`。
- `main.js`：`applyTimeRuntime()` 读 `world.weather.state`，按 `wGray / wDark / wRain / wFlash / wFogMul / wStorm / wLum` 混合背景色、雾色与雾密度、曝光、bloom、GradeShader 饱和度/对比度/暗角、hemi/dir/fill 颜色与强度，并叠加闪电提亮；保留 v0.12 日光漂移。新增 `window.__whale` 调试接口：`setWeather(name, {snap}) / getWeatherState / setWeatherAuto / nextWeather / weatherPresets / triggerRainbow(seconds) / triggerLightning / triggerMeteorShower / triggerMeteor / getMeteorState`。

## 5. 验证

- `node scripts/build-client.mjs --check`：同步。
- `node --test test/plugin.test.mjs`：**15/15**。
- `test/mock-dsh.e2e.mjs`：**96/96**（含 §7.1 暂停相机拖动/滚轮旋转缩放、按 W 恢复跟随）。
- `prototype/test/island.e2e.mjs`：**84/84**（新增断言：fair 默认 + 5 类访客数量、鱼群/彩鸟/蝴蝶运动、切雨雨幕+曝光+雾、雷暴更暗+雨丝拉长、手动彩虹可见、夜晚流星雨激活且已有流星、夜间彩虹隐藏；并保留昼夜/工位/寻路/全屏断言）。
- `prototype/test/glass-water.e2e.mjs`：**18/18**。
- 真实 DSH 客户端（`--remote-debugging-port=9222` + 临时 `--user-data-dir` 隔离实例；测前备份并临时清空 Host prefs，测后恢复）：`test/dsh-desktop.e2e.mjs` **72/72**，过程中无 whale-room 相关控制台错误。
- 截图验收（探针 `probe_v13_shots.mjs`）：白天（海鸥停栖/小鸟/蝴蝶/海豚）、细雨、雷暴、海雾、海上龙卷、彩虹、黄昏、夜晚纯星空、夜间流星雨全部通过；夜间画面为深蓝夜空 + 柔和银河带 + 圆形星点 + 行星/流星，彩虹夜间消失。