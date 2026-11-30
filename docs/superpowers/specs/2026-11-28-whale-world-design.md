# 鲸屋（Whale World）— 3D 虚拟空间主题插件 设计规格

- 日期：2026-11-28
- 状态：视觉原型已通过（`prototypes/whale-world/`），本文档是接线前的规格
- 关系：**新插件**，与 `vyra-free-theme`（皮肤/壁纸）互补，不互相替代

## 1. 一句话

把 DSH 主界面换成一个可交互的 3D 房间：打开软件像走进一个虚拟空间，主 Agent「大肥鱼」以角色立绘站在房间里，子 Agent 是几个玩偶，左侧功能菜单变成房间里的实体物件（信箱、书架、控制台、杂货铺），点物件即打开对应功能。

## 2. 已确认的需求（2026-11-28 用户拍板）

| # | 问题 | 决定 |
|---|---|---|
| 1 | 沉浸深度 | **B 全沉浸 + HTML 覆盖层**：3D 房间铺满，原生聊天/输入框作为 HTML 浮在上面，不是重做成 3D 物件 |
| 2 | 视角 | **斜俯视固定视角**（近似《星露谷》/《动森》），点哪走哪 |
| 3 | 大肥鱼形态 | 有官方社区资产（[鲸鱼娘开源资产库](https://treapgogo.github.io/deepseek-whale-girl/)）；当前用三视图立绘 billboard，后续可升级 |
| 4 | 第一批物件 | 4 个：信箱（新会话）、书架（历史会话）、控制台（设置）、杂货铺（插件市场） |
| 5 | 平台 | Desktop 与 Web 都要 |

## 3. 技术可行性（已核实，带证据）

调研范围 `E:\my-project\dsh-Veyra`（DSH 上游 monorepo）。

| 关键问题 | 结论 | 证据 |
|---|---|---|
| 能否跑 WebGL / wasm / blob | **能**。主应用文档没有任何 CSP | `apps/web/index.html`、`packages/host/frontend-static/src/index.ts`、`apps/desktop/src/web-document.ts` |
| 有没有全屏层 | **有**。`shell.overlay` 是 `position:absolute; inset:0; z-index:20`，子元素 `pointer-events:auto` | `packages/client/ui-layout/src/client/AppFrame.tsx:281,328-330`、`AppFrame.module.css:363-372` |
| 能否读会话列表 / 当前会话 | **能**。`useSessions` → `SessionListState`；当前会话用 `byId[x].retainedBy.mainView > 0` 判定 | `packages/client/ui-session/src/client/index.ts:140-157,442-457` |
| 能否读子 Agent 状态 | **能，但只有粗粒度**：`subagentCatalog` 给出 `id/mode/name/label/createdAt` + 派生 `activity: running\|inactive`；`subagentTiming` 给耗时。**没有自由文本的"正在做什么"** | `packages/client/ui-subagent/src/client/SubagentCatalog.tsx:19-22,82-96,458-478` |
| 能否从插件发用户消息 | **能，但要两步**：`inputActions.setDraft(text)` 再 `submit()`；无一步 API | `packages/client/ui-conversation/src/client/contract/input.ts:277-306` |
| 桌面壳是否禁 GPU | **不禁**。全仓无 `--disable-gpu` / `disableHardwareAcceleration` 痕迹 | `apps/desktop/src/main.ts:288-296` |
| 插件静态资源 URL | `/plugins/<包名>/assets/<路径>`，构建时 `require.asset(...)` 解析 | `packages/client/modules/src/assets.ts:26-85` |

### 三个影响设计的发现

1. **全沉浸不用冒险**：原生聊天面板是 React DOM，可直接作为 HTML 覆盖层浮在 canvas 上，输入法/快捷键/无障碍/复制粘贴全部保持原生行为。不需要把输入框重做成 3D 物件。
2. **子 Agent 只能驱动粗粒度表演**：玩偶的表演只能映射到「闲（发呆/打哈欠）／跑（忙碌动作）／完成（蹦一下）」。要说"它正在做的具体事"，得另读会话投影里的 tool 调用，这是二期增强。
3. **全屏层会吃指针事件**：`shell.overlay` 子元素默认铺满且可点，所以沉浸模式必须是**显式模式开关**，并保留一键退回原生界面（同 `dsh-boot-duel` 的 Esc 语义）。

### 未来风险

现在没有 CSP，所以 blob/wasm/srcdoc 都能用。若上游将来给主文档套上仓库里那种 `default-src 'none'` 的严格策略，这些会全部失效。**缓解：3D 运行时与资产尽量走插件自己的 `/plugins/.../assets/` 静态路由，少依赖 blob/srcdoc。**

## 4. 视觉原型（已交付并验证）

目录：`prototypes/whale-world/`

```
prototypes/whale-world/
├── index.html          覆盖层骨架（顶栏/聊天/面板/提示）
├── world.css           视觉系统（深蓝玻璃 + 青蓝主色）
├── serve.mjs           静态服务器（ES module + 纹理需要 http 源）
├── vendor/three.module.js   three.js r170（MIT，本地化，不依赖 CDN）
├── assets/sprites/     三张立绘（去白底后的 RGBA）
└── js/
    ├── scene.js        3D 场景：房间、四个物件、角色、玩偶、射线拾取
    └── main.js         主控：场景 ↔ 覆盖层，ESC/面板/聊天/状态条
```

### 原型已验证的能力（10/10 自动化断言通过）

- canvas 正常渲染、三张立绘加载成功
- 悬停物件 → 出现提示气泡（物件名称 + 功能说明）
- 点击物件 → 打开右侧功能面板；面板内点击 → 执行并关闭
- 点击地面 → 角色走过去（位移 > 0.4 世界单位）
- 角色走动时按方向换朝向（横向走侧面、往里走背面、停下回正面）
- 点击玩偶 → 大肥鱼替它回答（子 Agent 互动的占位实现）
- 发送消息 → 收到回复
- Esc：面板打开时优先关面板，否则触发"退回原生界面"
- 无运行时错误

验证脚本：`scripts/verify-whale-world.mjs`（用系统 Chrome，Playwright 自带 chromium 未安装）。

### 资产处理链

原始三视图是白底 RGB PNG。用 `scripts/knockout-bg.mjs` 去白底，**关键点是从画面边缘做连通域填充，而不是按亮度阈值**：

- 亮度阈值会把角色浅色皮肤/白围裙一起打穿，脸上出现黑洞
- 正确判据是「和画面边缘连在一起的白色才是背景」——角色内部浅色被深色轮廓包住，填不进去
- 还需一次「中性浅色」扩展：画师在脚下画的浅灰阴影是中性色（R≈G≈B），要一起吃掉，否则地面留一条白带
- 边缘羽化 + 反解白边，避免轮廓镶白雾

## 5. 架构：怎么接进 DSH

### 5.1 分层

```
┌──────────────────────────────────────────┐
│  HTML 覆盖层（原生 DOM，可点击）          │
│  顶栏 · 聊天面板 · 功能面板 · 提示气泡     │
├──────────────────────────────────────────┤
│  World 适配层（本插件的真正价值）          │
│  场景 ↔ DSH 数据：把会话/子代理/消息映射   │
│  成角色状态；把物件点击映射成宿主动作       │
├──────────────────────────────────────────┤
│  3D 渲染层（three.js，命中即上报）        │
│  房间 · 物件 · 角色 · 玩偶 · 射线拾取      │
└──────────────────────────────────────────┘
```

三层之间只有两条契约：
1. 渲染层只上报「什么被点到了」（`{kind: 'station'|'character'|'doll'|'floor'}`），不决定点了之后做什么
2. 覆盖层只负责呈现，不知道 3D 的存在

### 5.2 与 DSH 的接口映射

| 房间里的事件 | DSH 侧的调用 |
|---|---|
| 点信箱 → 新会话 | `useSessions` 导航到新会话 |
| 点书架 → 历史 | 读 `SessionListState.byId` 渲染列表；点条目导航 |
| 点控制台 → 设置 | 打开宿主设置面板（或内嵌 `settings.general.item` 等价物） |
| 点杂货铺 → 插件市场 | 打开 `ui-plugin-market` |
| 玩偶状态 | `projectionsBySession[id].values.subagentCatalog` → `activity` 映射到待机/忙碌 |
| 聊天发送 | `inputActions.setDraft(text)` + `submit()`（**注意是两步**） |
| 点物件时角色动作 | 场景层内部负责，不涉及宿主 |

### 5.3 挂载点

注册进 `shell.overlay`（`list` / `scope: root`）。三条硬约束：

1. **必须显式开关**：因为子元素默认铺满吃指针，沉浸模式不能是"默认盖住一切"
2. **必须有逃生门**：Esc 一键退回原生界面，语义同 `dsh-boot-duel`
3. **Canvas 用命令式 rAF 驱动**，避免 React 频繁重渲染；React 只管理覆盖层 DOM

## 6. 参考项目的授权结论（重要）

调研了 8 个同类项目，**授权陷阱不少，必须记清楚**：

| 项目 | 可否复用 | 授权 |
|---|---|---|
| [aniongrey/Servant](https://github.com/aniongrey/Servant) | **仅参考架构**，代码不可抄 | 🔴 PolyForm Noncommercial 1.0.0（禁商用）；模型/动作第三方单独授权 |
| [Sutera-Diffusus/dsh-whale-musume](https://github.com/Sutera-Diffusus/dsh-whale-musume) | ✅ **可放心复用**：DSH 插件嵌入范式、读宿主状态做状态机 | 🟢 MIT |
| [aceice01/dsh-whale-pet](https://github.com/aceice01/dsh-whale-pet) | 仅参考形态 | 🔴 自定义非商用许可 |
| [大肥鱼卡丁车](https://github.com/JerryZRic/ai-friends-kart-playcanvas) | **仅学习**，不可并入 | 🔴 AGPL-3.0（强 copyleft，会传染整个产品）；角色模型 Tripo Free 非商用 |
| [xemxwy/steel-fat-fish](https://xemxwy.github.io/steel-fat-fish/) | ❌ 不可复用 | 🔴 无 LICENSE（默认保留所有权利）；BGM 授权不明 |
| [TreapGoGo/deepseek-whale-girl](https://github.com/TreapGoGo/deepseek-whale-girl) | 提示词/文案可用（需署名+相同方式共享）；**图片不可整体商用** | 代码 MIT / 文案 CC BY-SA 4.0 / 图逐张授权不明 |
| [AATINF 93 张素材](https://github.com/AATINF/deepseek-whale-girl-assets) | 仅作建模参考 | 🟠 无 LICENSE |
| ComfyUI 鲸鱼娘工作流 | 提示词可复用；**只出静态图**，不出动画/3D | 作者分享 |

### 共同风险（必须正视）

鲸鱼娘形象本身是**社区二创 + 借用「DeepSeek」品牌**。即便拿到某个仓库的 MIT，角色形象与 DeepSeek 商标用于商用仍有独立 IP/商标风险。

**建议：商用前自建原创 3D 形象，或取得明确书面授权。** 本项目当前定位为个人/社区二创工具，不涉及商用分发。

## 7. 技术选型建议

| 层 | 选择 | 理由 |
|---|---|---|
| 3D 渲染 | **three.js**（已验证 r170） | 体积可控、与 React 同栈、生态最全；原型已跑通 |
| React 绑定（接线时） | 可选 `@react-three/fiber` | 若覆盖层与场景要深度联动；纯命令式也能跑 |
| 场景/角色动画 | 先用 billboard + 程序化变换；后续 `three-vrm` + VRM 模型 | VRM 规范开放（VRM Consortium），`three-vrm` 是 MIT |
| 状态驱动 | 宿主投影（`subagentCatalog` 等） | 不自己造 store，直接读 DSH 已有投影 |
| 资产生产 | 本地 ComfyUI（8188，需鉴权）出立绘/表情；Hunyuan3D / TRELLIS 出 3D | 已有环境 |

**不推荐**：Live2D（Cubism 运行时是商业授权）；Godot Web 导出（包体大、两套技术栈、通信要过桥）。

## 8. 分期计划

### P0 — 视觉原型（✅ 已完成）
3D 房间 + 四个物件 + 大肥鱼立绘 + 玩偶 + 覆盖层 + 交互验证。

### P1 — 接入 DSH，只读
- 注册进 `shell.overlay`，带显式开关与 Esc 逃生门
- 书架接真实会话列表；玩偶接 `subagentCatalog` 的 running/inactive
- 不动任何宿主状态，只读

### P2 — 可写
- 信箱开新会话、书架导航、控制台/杂货铺打开对应面板
- 聊天走 `setDraft + submit`
- 所有写操作失败都要有降级路径（退回原生界面仍可用）

### P3 — 角色表现
- 立绘升级：骨骼动画（呼吸/眨眼/尾鳍）或 VRM 模型
- 子 Agent 玩偶：按 tool 调用类型做更细的表演
- 语音（本地 TTS，参考 `breez-tts-cli` / sherpa-onnx）

### P4 — 房间可换
- 多套房间主题（复用 `vyra-free-theme` 的主题模型）
- 物件摆位可自定义

## 9. 硬约束清单（写代码时逐条对照）

1. 沉浸模式**必须**有显式开关，不能默认盖住一切
2. Esc **永远**能退回原生界面，任何阶段都有效
3. Canvas 用命令式 rAF，React 只碰覆盖层 DOM
4. 3D 资产走 `/plugins/<包名>/assets/`，不依赖 blob/srcdoc（为未来 CSP 收紧留后路）
5. 子 Agent 状态只有 `running/inactive` + `label`，**不要**在 UI 上假装知道更多
6. 发消息是 `setDraft` + `submit` 两步，失败要能降级
7. 任何 3D 失败（WebGL 不可用、贴图加载失败）都**不能**扣住用户，必须直通原生界面

## 10. 下一步

1. 用户确认原型观感（房间构图、物件摆位、角色比例、配色）
2. 按 P1 写接线代码：先做一个最小可跑的 `shell.overlay` 插件，房间能显示、Esc 能退
3. 再逐条接数据（书架 → 玩偶 → 信箱）