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
| `src/game.js` | 游戏本体（上游原样，IIFE） |
| `src/style.css` | 游戏样式（上游原样） |
| `src/three.min.js` | 游戏自带的 Three.js（上游原样） |
| `src/template.html` | 页面壳：上游模板 + 末尾一行 `__BRIDGE__` 桥接挂点 |
| `src/bridge.js` | 新增：宿主桥接（postMessage 暂停 / 静音 / 就绪） |
| `build.mjs` | 构建：把 src/ 内联成一个 `index.html` |
| `index.html` | 构建产物（适配器的 iframe 加载它；也能直接双击打开） |

## 构建

```bash
node prototype/scenes/glass-water/build.mjs
```

## 上游基线

同步自 2026-12-20 11:32 的 `new-chat-1/src/`，下列三个文件与上游**字节一致**：

| 文件 | 字节 | SHA-256 |
|---|---|---|
| `game.js` | 264729 | `88132f85b1e43268f795212190155e9171d29c4ffc14d87e9b7e0416c55854d4` |
| `style.css` | 10236 | `4eb45451339dded28eaa264029f02464b855ff615c33c918dc641548dbe8c278` |
| `three.min.js` | 608081 | `8a5f7249903b54d30f79f708699d2fed2d6a1d0741a4cd41377d1f01bb5a2271` |

`src/template.html` 是上游模板的拷贝，只多一行 `<script>/*__BRIDGE__*/</script>`。

从上游更新：把新的 `game.js` / `style.css` / `three.min.js` 覆盖进 `src/` →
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