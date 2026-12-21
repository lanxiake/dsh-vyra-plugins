# 玻璃海 · 胖墩船长（独立页面场景）

从 chat 项目 `C:\Users\Administrator\Doubao\chats\2026-12-19\new-chat-1` 移植的
《玻璃海 · 胖墩船长》：一个全程序化的 Three.js 小游戏（玻璃海、天气、昼夜四季、
两栖飞船、流式岛屿、海洋生物、钓鱼 / 撒网 / 登岛 / 喝茶 / 烤鱼 / 鸣笛、合成音效）。

它**不是**鲸屋 3D 引擎里那种「SceneDef → prefab → 世界」的场景，而是一个**独立页面**：
鲸屋通过 `src/adapters/glass-water.js` 用 iframe 把它挂进同一套 `switchScene` 流程。

> 为什么用 iframe 而不是拆进鲸屋引擎？
> 游戏用全局 `window.THREE`（旧版 API）、`html/body/#c` 全局样式、window 级监听、
> 自己的相机与输入循环——和鲸屋的模块化 three r170 引擎同页会互相污染；
> 而 `game.js` 是一个 259 KB 的 IIFE 闭包，拆模块风险大、且会与上游脱节。
> 用 iframe 隔离，游戏本体可以原样跟随上游更新。

## 目录

| 路径 | 说明 |
|---|---|
| `src/game.js` | 游戏本体（上游基础上只改了船长角色一段：改用共享角色套件装配的鲸鱼女仆 Chibi 模型） |
| `src/style.css` | 游戏样式（上游原样） |
| `src/three.min.js` | 游戏自带的 Three.js（上游原样） |
| `src/gltf-loader.r149.js` | 新增：three r149 经典脚本版 `GLTFLoader`（从 r149 源码抽出并包成 `window.GLTFLoader`） |
| `src/template.html` | 页面壳：上游模板 + 两个内联挂点 `__GLTF_LOADER__` / `__SHARED_CHARACTER__` + 末尾 `__BRIDGE__` 桥接挂点 |
| `src/bridge.js` | 新增：宿主桥接（postMessage 暂停 / 静音 / 就绪） |
| `build.mjs` | 构建：把 src/ 与 `prototype/shared/character/` 去模块化内联包拼成一个 `index.html` |
| `index.html` | 构建产物（适配器的 iframe 加载它；也能直接双击打开） |

## 船长角色（共享角色套件）

船长与主原型的鲸鱼女仆是**同一套模型**：模型路径、动作表、表情表、弹簧骨与材质配置都声明在
`prototype/shared/character/manifest.js`（`modelPath` 默认 `assets/character/whale_chibi_anim.glb`），
**换模型只需改 manifest 一处**，主原型与玻璃海重新构建后同步生效。

- 构建时 `build.mjs` 把 `shared/character/` 下 6 个 ESM 文件去模块化，包成经典脚本 `window.WhaleCharacter`
  （不依赖 three 模块，运行时由 `createWhaleCharacterKit(THREE)` 注入游戏自己的 `window.THREE`）。
- `game.js` 里船长装配改用 `WhaleCharacter.createWhaleCharacterKit(...)` + `GLTFLoader` 异步加载 GLB，
  就绪前保留隐形的点击代理占位；旧程序化船长的身体/眼睛/水手帽/围巾已移除，钓鱼竿、书、三明治、茶杯等
  状态道具保留并按 `setCapState` 显隐；行为状态机（`CAPTAIN_CLIPS` → 动作/表情映射）仍在 `game.js`。
- 无头 e2e 断言船长就绪后 `capRig.ready=true` 且骨骼/弹簧骨/表情/动画均到位（23 网格 / 92 骨 / 43 弹簧关节 / 8 表情 / 11 动作）。

## 构建

```bash
node prototype/scenes/glass-water/build.mjs
```

## 上游基线

同步自 2026-12-20 11:32 的 `new-chat-1/src/`，其中 `style.css` 与 `three.min.js` 与上游**字节一致**：

| 文件 | 字节 | SHA-256 |
|---|---|---|
| `style.css` | 10236 | `4eb45451339dded28eaa264029f02464b855ff615c33c918dc641548dbe8c278` |
| `three.min.js` | 608081 | `8a5f7249903b54d30f79f708699d2fed2d6a1d0741a4cd41377d1f01bb5a2271` |

`game.js` / `template.html` 在上游基线之上只做了「船长换共享角色」与「追加两个内联挂点」两处本地改动；
`src/gltf-loader.r149.js` 与 `shared/character/` 包内联是新增内容。

从上游更新：把新的 `style.css` / `three.min.js` 覆盖进 `src/`；`game.js` 以补丁方式合入上游更新（保留船长角色段）→
重新 `build.mjs` → 更新上表。

## 接入方式（宿主桥接协议）

`src/bridge.js` 在 `game.js` 之后同步执行，只通过 postMessage 与宿主通信：

| 方向 | 消息 `{ source, type }` | 作用 |
|---|---|---|
| whale-room → 页面 | `glass-water:pause` | `window.__gw.S.paused = true` + 主音量拉到 0 |
| whale-room → 页面 | `glass-water:resume` | 恢复暂停前的 paused 状态 + 主音量还原 0.9 |
| 页面 → whale-room | `glass-water:ready` | 游戏已 boot（iframe 首载握手） |

- 暂停 / 恢复复用游戏自带的 `S.paused`（与 P 键同款，dt 归零），**不改 `game.js`**；
  游戏的 `window.__gw` 就是唯一接口。
- 离开场景时 iframe 只是 `hidden` + 暂停 + 静音，**不销毁** → 船位 / 天气 / 时间 / 背包状态保留。
- 「← 返回鲸屋」按钮画在宿主页面左下角（`.adapter-exit`），不属于本页面。
- 单独直接打开本页时桥接不生效（只发 ready 给 `window.parent`，自己就是顶层窗口则什么都不做），
  游戏按原样独立运行。

## 相关文件

- 适配器：`prototype/src/adapters/glass-water.js`
- 场景定义 & 入口：`prototype/src/scenes.js`（`glass-water` + island 的 `portal-sea`）
- e2e：`prototype/test/glass-water.e2e.mjs`