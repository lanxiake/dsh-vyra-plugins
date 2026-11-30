# 鲸屋（dsh-whale-room）· 设计文档

> 版本 v1.0 · 2026-11-28
> 配套文档：`requirements.md`（需求）、`plan.md`（开发计划）

---

## 1. 整体架构

```
┌─────────────────────────────────────────────────────────┐
│  DSH 应用（React）                                       │
│                                                         │
│  ┌───────────────────────────────────────────────────┐  │
│  │ shell.overlay（本插件注册，inset:0, z-index:20）   │  │
│  │                                                   │  │
│  │   ┌──────────────────────┐  ┌─────────────────┐  │  │
│  │   │  <canvas> 3D 层      │  │  HTML 覆盖层     │  │  │
│  │   │                      │  │                 │  │  │
│  │   │  · 房间背景（贴图）   │  │  · 名牌（按钮）  │  │  │
│  │   │  · 角色（视频贴图）   │  │  · 聊天面板      │  │  │
│  │   │  · 光圈 / 粒子       │  │  · 功能面板      │  │  │
│  │   │  · 射线拾取          │  │  · 输入框        │  │  │
│  │   └──────────────────────┘  └─────────────────┘  │  │
│  │          ↑ 点击/悬停              ↑ 原生 DOM      │  │
│  └───────────────────────────────────────────────────┘  │
│                                                         │
│  DSH 原生界面（被覆盖，Esc 退出后可见）                    │
└─────────────────────────────────────────────────────────┘
```

### 1.1 为什么分三层

| 层 | 技术 | 负责 |
|---|---|---|
| 背景 | Three.js MeshBasicMaterial + 平面 | 房间图、光尘、光圈 |
| 角色 | Three.js VideoTexture | 立绘动作视频 |
| 覆盖层 | 原生 DOM | 一切文字和交互控件 |

**分界线**：凡是渲染出来**好看**的交给 WebGL，凡是需要**输入/无障碍**的交给 DOM。

### 1.2 锚点 / 能力 / 绑定

房间里有三件互相独立的事。**重构前它们混在 `STATIONS` 一个数组里**，
改任何一件都要动另外两件。现在拆成三层：

| 层 | 回答的问题 | 谁改 | 存在哪 |
|---|---|---|---|
| **锚点** Anchor | 房间里**哪里**能点？坐标是多少？ | 换背景图的人 | `layout/anchors.js` |
| **能力** Capability | 点了**能做什么**？面板长什么样？ | 宿主 / 插件 | `layout/capabilities.js` |
| **绑定** Binding | 谁**连**谁？演出怎么演？ | **用户** | `layout/defaults.js` + 用户配置覆盖 |

```js
// 锚点：只有坐标，不知道自己是干什么的
{ id: 'bookshelf', zone: 'learn', rect: {...}, anchor: {...}, approach: 'auto' }

// 能力：只有功能，不知道自己在房间哪里
{ id: 'sessions.list', label: '历史会话', render(ctx) {...}, preview: { kind: 'count' } }

// 绑定：把两者接起来，并决定演出形态
{ bookshelf: { capability: 'sessions.list', presentation: 'side-panel', approach: 'walk-greet' } }
```

合成的入口是 `resolveLayout()`，优先级 **user > defaults**。

**为什么必须拆**：新设计图是 8 个区、20+ 个可交互物。同一个「会话列表」能力
可以绑到书架，也可以绑到通讯塔，还能同时绑两处——硬编码做不到这件事。

**三个设计决定，都有理由：**

1. **`presentation` / `approach` 是枚举，不是自由参数。**
   可配置 ≠ 什么都可调。四种呈现形态、三种演出形态覆盖了绝大多数场景，
   而且每一种都能保证不崩。给用户一个无级滑块只会让他调坏。

2. **能力消失时不报错，标记 `missing`。**
   用户卸载了一个插件，它贡献的能力就没了。房间应该优雅地显示「还没接上」，
   而不是白屏。`resolveLayout` 会把 `binding.capability` 清空并记进 `missing`。

3. **用户的非法配置被修正，不是抛错。**
   手改 JSON 写错一个枚举值，不该让整个房间打不开。`normalizeBinding` 宽松
   修正并给一条警告，其余字段照常生效。

### 1.3 能力怎么拿到运行时依赖

能力表要在**场景建好之前**注册（绑定要在建场景前解析），但能力的 `render`
需要 `world` / `close` 这些运行时对象。解法是**懒绑定**：

```js
// index.js
let overlay = null
const lazy = (fn) => { const g = () => fn(); g.__lazy = true; return g }
createCapabilities({
  host, world,
  chat: lazy(() => (text) => overlay?.addMessage(text)),
  close: lazy(() => () => overlay?.interactions?.closePanel()),
})
```

`render(ctx)` 时 `ctx` 里也有完整依赖，两条路都通。

**踩过的坑**：`const overlay = createOverlay(...)` 会让闭包在 TDZ 里抛错。
必须 `let` + 可选链。

---

## 2. 场景层设计

### 2.1 相机

```js
const CAMERA = {
  position: new THREE.Vector3(0, 2.4, 9.5),
  target:   new THREE.Vector3(0, 1.75, -6),
  fov: 40,
};
```

固定的斜俯视。每一帧加极小的呼吸位移（`sin(t*0.19)*0.05`），让画面不像静止截图。

### 2.2 背景铺满视口

背景是一个 Plane，必须**精确覆盖视锥**，否则图会被拉伸变模糊。

**踩过的坑**：用 `|camera.z - backdrop.z|` 算距离是错的——相机的视线是斜的，
应该把视锥中心投影到平面上，再用视线方向的距离：

```js
function fitBackdrop() {
  const forward = new THREE.Vector3();
  camera.getWorldDirection(forward);
  const dz = forward.z === 0 ? -1 : forward.z;
  const along = Math.abs((backdrop.position.z - camera.position.z) / dz);
  const vh = 2 * Math.tan((camera.fov * Math.PI) / 360) * along;
  const vw = vh * camera.aspect;
  // 按图片和视口的宽高比取覆盖（不是包含）
  ...
}
```

### 2.2.1 背景可以是视频

静态图和视频**走同一条渲染路径**——出口都是一个 `THREE.Texture`：

| 类型 | 加载方式 | `texture.image` |
|---|---|---|
| 静态图 | `TextureLoader.loadAsync` | `HTMLImageElement`（有 `width/height`） |
| 视频 | `VideoTexture` | `HTMLVideoElement`（只有 `videoWidth/videoHeight`） |

`fitBackdrop` 不能写死 `image.width`，必须两种都认（见 `textureSize()`）。

**两个视频特有的坑**：

1. **`videoWidth` 在 metadata 就绪前是 0**。`createWorld` 执行时可能还没解析完，
   `fitBackdrop` 会直接返回，背景停在 1×1 平面（屏幕上就是一条线）。
   必须监听 `loadedmetadata` 再布局一次。

2. **宽高比差太多会裁掉大块**。背景按 cover 缩放，448×448 的视频放到 16:9 屏上
   横向能裁掉 60%，家具热区（图像归一化坐标）就和画面对不上了。
   **房间视频应该按 16:9（或 2:1 以内）制作**，不要用 1:1。

切换方式（`/config` 下发）：

```json
{ "backdrop": "video" }                              // 用内置的 room/room.mp4
{ "backdrop": { "kind": "video", "path": "room/x.mp4" } }  // 自定义
```

### 2.3 热区

**热区是图像归一化坐标**（0~1），对着 `room.png` 量出来的。

用 `tools/calibrate.html`（预览服务器下访问 `/calibrate`）可以可视化重标：
在图上拖框，导出 `ANCHORS` 代码。

### 2.3.1 站位点必须写死，不能反解

新房间图是广角俯视，8 个分区铺满整个画面。上半部分区的 `rect.y1`
投影到屏幕时在**地平线以上**，反解不出地面点——实测全部落在二分下界
`z = -11.4`，角色会跑到地毯外面。

所以每个锚点带一个 `stand: { x, z }`（世界坐标），是地毯上的固定站位点。
光圈也画在这个位置，角色走过去正好踩进去。

```js
{ id: 'work', rect: {...}, anchor: {...}, stand: { x: 0, z: -2.4 } }
```

**代价**：站位是手工调的，换房间图要重调。**收益**：完全可控，
跑一次截图就能看出对不对，不用和反解算法的边界情况搏斗。

`stationApproachPoint()` 的优先级：
1. `stand`（写死）
2. `approach` 是坐标对象（旧写法）
3. 从 `rect.y1` 反解（只对贴近地平线的家具有效）

```js
const STATIONS = [
  { id: "bookshelf", title: "书架", sub: "历史会话", accent: "#ffc98a",
    rect: { x0: 0.0, y0: 0.28, x1: 0.215, y1: 0.62 }, anchor: { x: 0.1, y: 0.5 } },
  // ...
];
```

- `rect`：点击判定范围
- `anchor`：光圈落在地面的位置

**为什么用屏幕坐标而不是世界坐标**：相机固定，屏幕位置就是最可靠的判据。
量坐标的办法是对着图看像素位置，除以图宽高。

### 2.4 光效

| 效果 | 实现 |
|---|---|
| 地面光圈 | 环状 mesh + AdditiveBlending，悬停时 opacity 0.45 → 0.95 |
| 空气光尘 | 140 个点，自定义 shader，缓慢上浮 + 闪烁 |
| 泛光 | UnrealBloomPass，threshold 0.88 / strength 0.3 |

**泛光参数不能高**：threshold 低于 0.8 会把整张图洗白。

---

## 3. 角色层设计

### 3.1 方案演进（这段是重点）

试过三条路，前两条走不通：

| 方案 | 结果 | 原因 |
|---|---|---|
| ① 3D 网格（Hunyuan3D） | ❌ 破的 | 见 3.2 |
| ② 多帧立绘切帧 | ❌ 忽大忽小 | 见 3.3 |
| ③ **视频贴图** | ✅ 采用 | 见 3.4 |

### 3.2 为什么 3D 网格走不通

不是没调好，是能力边界。做了完整的排除实验：

| 怀疑 | 验证 | 结果 |
|---|---|---|
| 减面太狠 | 渲染原始高模 66.7 万面 | 破得一模一样 |
| 分辨率不够 | octree 256 → 512（**面数 ×16**） | 破得一模一样 |
| 贴图/UV | 换纯色材质 | 破洞还在 |

几何诊断：**6872 条开口边（占全部边的 23%）**。
一个可用的角色网格开口边应该接近 0。

结论：Hunyuan3D 对「薄壳高频结构」（蕾丝、发丝、裙摆褶皱）的重建能力不够。
提高精度只是把碎片做得更精细。

### 3.3 为什么多帧切帧走不通

混用了两批素材，宽高比差太多：

| 朝向 | 素材 | 内容宽高比 | 世界宽度 |
|---|---|---|---|
| 正面 | 姿势帧 1024×1024 | 0.51 | 1.19 |
| 侧面 | 三视图 542×625 | 0.67 | 1.56 |
| 背面 | 三视图 542×625 | 0.79 | 1.86 |

**同一个角色，正面宽 1.19、背面宽 1.86，差 56%。** 切帧时身材就跳。

用户原话：「立绘的人物、交互都更顺畅自然，不会忽大忽小」。

### 3.4 最终方案：视频贴图

```
参考立绘 → MiniMax H3 Ref2VA → 512×512 mp4 → 调色 → VideoTexture
```

**为什么用 H3 而不是 HunyuanVideo 1.5 I2V**：

HunyuanVideo 的 I2V 把立绘当**首帧**，白底会被当成内容去生成，
从第 2 帧起崩成彩色噪点。

H3 的 Ref2VA 把图当**参考**（"这个人长什么样"），背景和构图由 prompt 重新描述，
对白底立绘稳得多。

### 3.5 尺寸约束（铁律）

> **所有动作视频统一 512×512。渲染时高度恒定，只有宽度按视频宽高比微调。**

这一条直接来自用户的反馈。实现上：

```js
setAspect(aspect) {
  plane.geometry.dispose();
  // 高度恒定 height，宽度随 aspect 变 —— 身材不会跳
  plane.geometry = new THREE.PlaneGeometry(height * aspect, height);
}
```

### 3.6 动作清单

| 动作 | 时长 | 触发 | prompt 要点 |
|---|---|---|---|
| `idle` | 2s | 默认循环 | breathes, blinks slowly, shifts weight, hair sways |
| `greet` | 2s | 点击她 / 点家具 | raises right hand, waves three times, bright smile |
| `talk` | 3s | 收到消息 | speaks with lively expression, mouth moving, tilts head |
| `think` | 2s | 等待响应 | tilts head, looks upward, hand near chin |

**prompt 写法**（`scripts/gen-video-h3.mjs`）：

角色描述必须**逐项抄原画**，越具体越好：

```
chibi anime style, about three heads tall, large round head, small plump body,
deep sea-blue hair graduating from dark blue at the roots to bright sea-blue at the tips,
layered diagonal bangs, a single curved ahoge on the crown,
an arched white lace maid headband with a bright blue ribbon bow on each side,
a pair of whale-fin-like ears spreading out at the sides of the head,
a thick deep-blue whale tail curving up from behind the waist,
white lace ankle socks and round-toed navy Mary Jane shoes with pale-gold bows,
...
```

**教训**：只写 "deep-blue hair" 时模型画成灰蓝色；写清楚每个部件
（呆毛、鳍状耳、围裙上的小鲸鱼、鞋面的金蝴蝶结）它才会跟着画，
否则会用"通用女仆装"模板补全，结果"像但不是她"。

### 3.7 调色

H3 出的视频偏灰（a\* 3.3 vs 原画 8.2）。用 Reinhard 色彩迁移对齐**色相和饱和度**：

```js
// 只调 a*/b*，L* 保持不动
const scale = [1, (R.std[1] / S.std[1]) * 1.15, (R.std[2] / S.std[2]) * 1.15];
```

**不动 L\***：视频曝光是 H3 定的，拉亮度会让高光过曝或暗部死黑。
**1.15 倍增益**：原画的蓝是高饱和的，视频经编码会掉一点色，稍微补回来。

**所有帧共用一组参数**：逐帧自适应会让相邻帧色调忽明忽暗，看起来像闪烁。

---

## 4. 覆盖层设计

### 4.1 层级

```css
.ww-root       { position: fixed; inset: 0; z-index: 20; pointer-events: none; }
.ww-canvas     { pointer-events: auto; }     /* 画布吃点击 */
.ww-labels     { pointer-events: none; }     /* 容器不吃 */
.ww-label      { pointer-events: auto; }     /* 按钮自己吃 */
.ww-chat       { pointer-events: auto; }
```

**关键**：容器设 `pointer-events: none`，只有真正的可交互元素设 `auto`。
这样画布能收到点击，而覆盖层上的空白区域不会挡住它。

### 4.2 名牌

每件家具对应一个 HTML 按钮，绝对定位到 `imageToScreen(anchor)`。

用 HTML 而不是 canvas 文字：
- 文字清晰（canvas 文字在高 DPI 下容易糊）
- 可以做悬停动画（CSS transition）
- 能被屏幕阅读器读到

### 4.3 聊天面板

右侧浮动，毛玻璃背景。**输入框是真 DOM `<input>`**，输入法、复制粘贴全部正常。

消息流是普通 div 列表，不用虚拟滚动（消息量不大）。

### 4.4 Esc 优先级

```
按 Esc：
  ├─ 有面板打开 → 关面板
  ├─ 在聊天输入中 → 失焦
  └─ 都没有     → 退出沉浸模式，回到原生界面
```

---

## 5. 数据接入（P1）

### 5.1 会话列表

```js
const sessions = useSessions();   // SessionListState
```

书架面板渲染 `sessions.list`，每本书 = 一个会话，书脊颜色按会话活跃度。

### 5.2 子 Agent

```js
const catalog = ctx.projection('subagentCatalog');
```

房间里的玩偶数量 = `catalog.running` 的数量。
玩偶头顶的灯：`running` 时亮、`inactive` 时暗。

### 5.3 发消息

```js
// 两步，没有一次性 API
inputActions.setDraft(text);
inputActions.submit();
```

---

## 6. 性能

| 措施 | 说明 |
|---|---|
| 视频只解码 1 个 | 同一时间只播一个动作，其余 `pause()` |
| 纹理不生成 mipmap | `generateMipmaps = false`，视频每帧都变，mipmap 没意义 |
| 像素比上限 2 | `setPixelRatio(Math.min(devicePixelRatio, 2))` |
| 泛光分辨率减半 | 只在必要尺寸上做 |
| 粒子固定数量 | 140 个，不动态增删 |
| 离屏暂停 | `document.hidden` 时暂停渲染循环 |

**目标**：桌面 60 FPS，Web 40 FPS。

---

## 7. 降级策略

| 情况 | 降级 |
|---|---|
| WebGL 不可用 | 退回纯静态图 + HTML 名牌（v1 的形态） |
| 视频加载失败 | 用静态三视图 |
| 动作视频全失败 | 静态图 + CSS 呼吸动画 |
| 窗口太小（< 800px） | 隐藏房间，直接用原生界面 |

**原则**：任何一级失败都不能白屏。

---

## 8. 与宿主的边界

参照 `dsh-boot-duel` 的四条铁律：

1. **只用一个入口**：`window.__ModuleLoader__.load({ id, factory })`，
   factory 里只能拿 `require`，不能碰 `host`/`styles`/`console` 座位
2. **样式自己注入**：`<style data-plugin="dsh-whale-room">`，
   用 `dsh-whale-room-` 前缀避免冲突
3. **卸载干净**：`dispose()` 里断开所有监听器、停止 RAF、移除 DOM、
   暂停视频、销毁 three 对象
4. **不劫持键盘**：只在沉浸模式激活时监听，且排除输入框和可编辑区域

---

## 9. 目录结构

```
plugins/dsh-whale-room/
├── package.json
├── cordis.patch.yml          # 注册到 DSH
├── icon.svg
├── README.md
├── LICENSE
│
├── src/
│   └── client/
│       ├── index.js          # 入口：注册 slot、装配三层
│       ├── model.js          # 锚点/能力/绑定的定义、校验、合并（纯函数）
│       ├── render.js         # 面板 DOM 构造器（无状态，谁都能用）
│       ├── scene.js          # three 场景（相机/背景/热区/光效）
│       ├── video-character.js# 视频角色
│       ├── host.js           # 宿主适配层（失败不 reject）
│       ├── interactions.js   # 交互状态机
│       ├── overlay.js        # HTML 覆盖层
│       └── layout/
│           ├── anchors.js      # 房间里有什么、在哪
│           ├── capabilities.js # 能做什么
│           └── defaults.js     # 出厂绑定
│
├── client.js                 # 构建产物（由 scripts/build-client.mjs 生成）
│
├── assets/
│   ├── room/room.mp4         # 房间背景视频（1470×630，10s 循环）
│   ├── room/room.png         # 首帧，视频不可用时兜底
│   ├── character/*.png       # 三视图（视频失败时兜底）
│   └── anim/*.mp4            # 动作视频
│
├── tools/
│   └── calibrate.html        # 锚点校准器（/calibrate，开发用）
│
├── scripts/                  # 素材生产管线（不随插件分发）
│   ├── gen-video-h3.mjs
│   ├── build-animations.mjs
│   ├── grade-video-frames.mjs
│   └── ...
│
├── locale/{zh,en}.json
├── docs/
│   ├── requirements.md
│   ├── design.md
│   └── plan.md
└── skill/SKILL.md            # 给 AI 用的技能说明
```

---

## 10. 已知限制

| 限制 | 影响 | 缓解 |
|---|---|---|
| 家具位置锁死在背景图里 | 换布局要重出图 | 对"一间固定房间"可接受 |
| 角色动作只有 4 个 | 表现力有限 | 动作可随时用脚本新增 |
| 侧面图只有一张 | 左右靠镜像 | Q 版侧面辨识度本来就低 |
| 不能自由旋转相机 | 看不到房间其他角度 | 固定机位是为了交互可靠性 |
| 鲸鱼娘形象有 IP 风险 | 商用有隐患 | README 写明，定位个人/开源 |