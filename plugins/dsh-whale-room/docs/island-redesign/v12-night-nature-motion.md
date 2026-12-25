# v0.12 夜景精细化 + 操作恢复 + 自然动效与动态光照

对应反馈：
1. 深色模式下星空、夜景和远处景物太粗糙；
2. WASD 移动与固定视角等控制消失；
3. 外部景色、可活动物体需要自然运动/变换，光照也要有变化。

本版本没有引入新的外部素材：星空、月面、流云、海鸥、帆船、浪花全部是运行时程序化生成（CanvasTexture / 几何体 / 着色器），许可同仓库 MIT。配色与夜景氛围参考 `prototype-island-life-night-v2.webp`。

## 1. 操作恢复：`paused` 不再持久化 + 操作自动恢复

**根因**：Host 偏好文件 `~/.dsh/dsh-whale-room-prefs.json` 里存过 `"paused": true`（点过右下角浮钮「暂停动画」）。原型 `animate()` 每帧 `if (embed.active && embedPaused) return`，`embedKey / embedOrbitCamera / embedOrbitZoom` 也在 paused 时提前返回，导致重启后整个场景冻结：WASD、固定机位拖动、滚轮、点击全都没反应。

**修复**：
- `runtime/state.js`：`PERSIST_KEYS` 移除 `paused`；`readLocal()` / `loadRemote()` 读入时丢弃 `paused`（仅允许内存态 patch）。
- `index.js` `sanitizePrefs()`：布尔白名单只剩 `officeOpen / dockExpanded / hudVisible`，Host 不再保存 paused，旧文件里的 paused 在下次写入时清掉。
- `runtime/interactions.js`：新增 `onUserInteract` 回调，在 `onKeyDown`、固定机位 `pointerdown`、`onWheel`、场景 `click` 真正生效前调用；`runtime/entries/main.js` 里注册为「若当前为暂停态则 `store.patch({ paused: false }, { persist: false })`」。
- `runtime/knob.js`：暂停开关文案改为「暂停动画（操作时自动恢复）」。
- 重新 `node scripts/build-client.mjs` 生成 `client.js`；`test/plugin.test.mjs`、`test/mock-dsh.e2e.mjs` 新增「旧偏好残留 paused:true 回归」「暂停后拖动/按 W 自动恢复并生效」断言。

## 2. 深色模式夜景与远景精细化

### 星空与月亮（`prototype/src/prefabs/island/atmosphere.js`）
- **银河全景重画**：所有星云、星尘、星座改画在「等距虚拟画布」`3072 × 264` 上再纵向拉伸到穹顶 `3072 × 1536`（避免直接画圆被横向拉宽 ~6 倍变成椭圆 / 拖影）。底色深空靛蓝 → 地平线蓝紫；190 个蓝紫/青/暖核星云 + 42 个品红/青绿/琥珀星云团 + 9200 颗带内碎星尘 + 560 颗暖核亮斑；3 条 260 个深色软渐变组成的尘埃带；2400 颗全天前景星 + 44 颗带光晕/十字星芒的亮星（1/7 带星芒）；猎户座、仙后座、天鹅座、天琴座、北斗七星、天蝎座 6 组细线星座；30 片地平线薄云 + 大气辉光。
- **闪烁星 Shader**：680 颗 Points，自定义顶点/片元 shader：`tw = 0.72 + 0.28·sin(uTime·aSpeed + aPhase)` 独立闪烁；圆点 `core + halo`，大星额外十字星芒；地平线淡出、`uPixelRatio` 限幅、Additive 混合；整体缓慢自转。
- **月面/月晕**：512² 程序化月面（12 组月海暗斑 + 54 个环形山 + 第谷亮斑与 22 条放射纹 + 5200 颗月壤颗粒 + 临边昏暗 + 边缘亮线）；独立月晕 Sprite（scale 42）与海面月光倒影呼吸。
- **流云与流星**：双层共 7 片柔和云带 Sprite（64 个低透明云团叠出柔边，不再糊成实心白块），贴近地平线（y 11–17 / z −160…−205），白天 / 黄昏 / 黎明分别染色，夜晚转为暗蓝；2 条周期性流星（11.5s / 17.5s）只在深夜出现。

### 远处帆船（`scenery.js`）
- 船壳重做：深色吃水线 + 收尖船艏 + 圆尾 + 甲板压条 + 船舱与两侧舷窗 + 栏杆；桅杆 + 横桁 + 船首斜桅。
- 主帆 / 前帆改为 `ShapeGeometry` 鼓风弧线轮廓（原先是两个 4 面锥体），侧看是饱满的三角帆；帆面夜里吃一点月色 `emissive`。
- 船灯：船尾灯 + 桅顶灯 + 甲板灯 3 个暖色光晕 Sprite，白天几乎隐形，夜里亮起并呼吸，舷窗同步点亮；船尾新增拖尾水痕（白天淡、夜里更柔），保留往返掉头与轻微横摇/纵摇。

### 其他夜景与海面
- 海面 `streak` 水痕夜里压暗成蓝灰月光色并降低透明度，不再出现扎眼的亮白横条。
- 帆船、月亮、星点、萤火虫、船灯在默认机位的夜景里层次清晰（见 `review` 验收图 `v12-night` / `v12b-night` / `v12b-boat-night`）。

## 3. 自然动效与动态光照

| 对象 | 行为 |
|---|---|
| 椰树（`furniture.js` + `island.js`） | `palm_tree.glb` 加载后按材质名 `PalmLeaf*` 找到 8 个羽状叶网格，绕树冠枢轴 `(1.28, 5.82, 0)` 各包一层 pivot；每帧按不同相位 / 频率 + 阵风包络摆动（`rotation.x / z`），两棵椰树共用调用（`island.js` shell 的 `animate` 里调 `palmNear/palmFar.userData.animate`）。 |
| 盘旋海鸥（`scenery.js`） | 除偶发过境编队外，新增 4 只常驻盘旋海鸥沿椭圆航线滑翔（高度 6.8–10.4，低于默认视野顶端），带缓慢扇翅-滑翔节奏、侧倾和上下起伏；海鸥模型重做：流线水滴身体 + 三角尾羽 + `ShapeGeometry` 后掠渐尖双翼（带深色翼尖）。 |
| 过境海鸥 | 保留原有 44s/30s 周期编队，夜晚归巢。 |
| 远海碎浪（`scenery.js`） | 新增 9 片柔边白沫带，在岛后海面（z −13…2）缓缓漂移、明暗呼吸、长度伸缩；夜晚淡到几乎隐去。 |
| 涌浪（`ocean.js`） | 海面顶点与近岸碎面起伏叠加 0.17 / 0.061 Hz 的长浪包络，一阵强一阵弱；原有 glint、岸线浪花圈、泡沫环保留。 |
| 帆船 | 往返、转向、横摇 / 纵摇、船灯呼吸、水痕流动，见上。 |
| 鲸鱼 / 跃鱼 / 鱼群 / 虾 / 螃蟹 / 萤火虫 / 全息屏 / 风车风铃 / 蒸汽炉火 / 篝火 / 吊床 | 原有动效保留。 |
| 动态光照（`prefabs.js` + `main.js`） | `buildScene` 记录主方向光与冷色补光的 `userData.basePos`；`applyTimeRuntime()` 每帧在时间预设之上叠加：日光方位 ±(1.7, 0.6, 1.1) 缓慢漂移（影子跟着滑动，周期约 2 分钟）、主光强度 0.955 + 0.045·sin(0.11t) + 0.022·sin(0.37t) 的云影般起伏、补光与半球光微弱呼吸；夜晚幅度自动收敛到 40%。 |

## 4. 验证

- 插件单测 `test/plugin.test.mjs`：15/15；`build-client --check` 同步。
- 模拟宿主 `test/mock-dsh.e2e.mjs`：93/93（含暂停自动恢复 2 条 + 旧偏好残留 paused:true 回归 1 条）。
- 原型 `prototype/test/island.e2e.mjs`：78/78；`prototype/test/glass-water.e2e.mjs`：18/18。
- 真实 DSH 客户端（`--remote-debugging-port=9222` + 临时 `--user-data-dir` 隔离实例，备份并临时清空 Host prefs 验证默认值后恢复）：`test/dsh-desktop.e2e.mjs` **72/72** 通过；深色主题下真实客户端截图确认银河夜景生效。
- 数值探针确认：椰叶 pivot 旋转随时间变化、4 只盘旋海鸥位置随时间移动、方向光位置与强度随时间漂移。