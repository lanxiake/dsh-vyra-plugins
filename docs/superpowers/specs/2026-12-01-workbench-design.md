# 工作台（Workbench）设计

> 状态：待评审（第二稿，按市场调研修订）｜ 日期：2026-12-01 ｜ 作者：lead（与 lanxiake 对齐）｜ 仓库：`dsh-vyra-plugins`
>
> **一句话**：插件市场的下一版不再只卖"插件"，而是卖**工作台**。每个工作台是一个业务场景（自媒体、开发、办公、电商客服……），市场里的预设只是**模板**；装下来之后它变成**用户自己的、可改、可换、可删、可导出**的工作台，而 **Agent 能直接在对话里帮你改**。
>
> **术语变更（本稿）**：第一稿叫"套装 / Suite"。市场调研发现生态里 `dsh-suite-store`、`@dsh-suite/plugin-manager` 已占用 "suite / 套装"，而"工作台"在生态里有更一致的用法（`dsh-preset-workshop` 预设工作台、`ityyq777/dsh-workbench`、`OpenWrite 小说工作台`）。**本稿起统一用"工作台 / Workbench"**，内部 schema 名仍保留 `vyra.workbench/1`。
>
> 市场依据见 [`docs/research/2026-12-01-workbench-suite-market-research.md`](../research/2026-12-01-workbench-suite-market-research.md)：生态 8,950+ 插件、`market` 类 83 个（红海）、最接近的 6 个竞品星标合计仅 7，**没有竞品把「模板 → 我的工作台 → 一键切换 → Agent 代改」连成闭环**。
>
> 本文是架构设计。评审通过后再写实施计划（`docs/superpowers/plans/`），不会先动代码。

---

## 1. 要解决的问题

### 1.1 用户原话拆成需求

| # | 需求 | 本文对应 |
|---|---|---|
| R1 | 插件做成**工作台**形态：一个插件完成一个业务，不是一堆工具 | §3.1 工作台定义、§3.2 插件分级、§10 工作台化改造范围 |
| R2 | 市场提供**推荐工作台模板**，不同用户/场景组合不同插件 | §5.1 模板与推荐规则 |
| R3 | 用户可以**一键安装 / 切换 / 卸载**工作台 | §4 生命周期、§5.3 切换语义 |
| R4 | 用户可以**修改或自定义自己的工作台** | §5.2 用户工作台 |
| R5 | **市场预设只是模板**，不是绑死的组合 | §5.4 漂移规则 |
| R6 | **Agent 能帮用户配置/修改工作台** | **§3 Agent 通道**（本稿提到设计首位） |

### 1.2 调研结论如何改变了设计（逐条对应）

| 调研结论 | 设计变更 | 位置 |
|---|---|---|
| "工作台"一词在生态里有共识用法，"suite/套装" 已被占用 | 全面改名 Workbench；数据服务 `dsh-vyra-workbench` | 全文 |
| **Agent 通道是唯一竞品都没有、且只有 DSH 能讲的能力** | 从原第 8 章提到**第 3 章**，成为设计的首要差异化 | §3 |
| 同类产品"组合"本身不吸引人（星标 0–2） | 明确**止损点与验证信号**：三件事任一不成立就缩回最小形态 | §11.3 |
| 生态有大量"同仓 14–30 个插件"的作者 | 模板支持**作者套件**形态，同一份数据表达，不加新机制 | §5.1.3 |
| `market` 类 83 个，是红海 | 明确**不做第 84 个市场**；只做市场里的"工作台"这一层 | §11.4 |
| `dsh-suite-store` 的 HTTP 路由无访问检查 | 我们的端点安全要求写成硬性条款 | §9 |
| 我们自己的插件正好能凑出竞品没有的工作台 | 阶段 B 的落地模板直接给出（§10.3） | §10.3 |
| 用户信任是最大变量 | 新增 **§6.3 信任与撤销**：装了什么、谁装的、怎么退回 | §6.3 |

### 1.3 成功标准（可验收）

- **S1** 新用户打开市场，看到按场景分组的工作台模板；任一模板**一键装上**，装完能在侧栏看到该工作台入口（30 秒内）。
- **S2** 已装的工作台可**切换启用**（无需下载），切过去后侧栏只出现该工作台的入口，切回来恢复原样。
- **S3** 用户能**新建 / 改名 / 加减插件 / 排序**自己的工作台；刷新或重启后改动仍在，**模板更新不会覆盖用户改动**。
- **S4** 在任意会话里说"帮我把工作台换成写作模式，加上录屏"，Agent 能**先给计划、再改**，并回报差异。
- **S5** 卸载一个工作台，**只卸载这个工作台装进来、且不再被任何工作台或用户自己使用的插件**。
- **S6**（新增）任何一次自动/Agent 驱动的改动都能**一条命令退回**上一次的状态。

---

## 2. 现状调研：宿主能提供什么（只读实测）

证据来自本机 DSH 源码 `C:\myself\projects\my\open-source\dsh-Veyra\packages\`，以及本仓库插件实测。

| 事实 | 出处 | 对设计的约束 |
|---|---|---|
| `pluginManager` 写操作**逐个持 profile 文件锁**，pnpm 串行；单插件安装实测 26–32 s | `boot/plugin-manager/src/index.ts` `change()` | 5 插件工作台 ≈ 2.5 min → **必须队列化、可见、可取消** |
| 有 HMR 时 `installBundle` 对已装包直接 `already-installed`；无 HMR 时同版本重装会静默回滚 | 同上 `installBundle` | 应用前必须先读 `listBundles()` 再决定 install / update / skip |
| `removeBundle` 在无 HMR 且 bundle 运行中会 `stop-profile` | 同上 | 卸载即时只在 HMR 宿主可行，否则提示重启后执行 |
| `setBundleEnabled(name, bool)` 只改 `dsh.profile.bundles`，**不动 dependencies / node_modules**；HMR 即时生效，否则 `restart-required` | 同上 `selectBundle` | **"切换工作台"最便宜且最安全的实现 = 批量启停** |
| `setBundleEnabled(false)` 对提供插件管理行的 bundle 会拒（`management-required`） | 同上 `protectsManager` | 市场、控制台这类插件**不能被工作台停用**，计划里标出并跳过 |
| `dsh.bundle.platforms` 只接受 Node 平台名或 `wsl`，**无 arch** | `boot/app-boot/src/bundle-platform.ts` | 可按平台过滤，**不能按架构** |
| `dsh.bundle.listedByDefault: boolean` 被读进 `BundleInfo`，宿主 UI 目前**不使用** | `plugin-manager/src/index.ts:563-568` | 记录包设 `false`，不污染官方插件页 |
| 包清单**白名单式**解析，未知 `dsh.*` 键不被拒 | `app-boot/src/profile.ts` | `package.json` 可安全携带 `dsh.workbench` |
| `pluginMarket` 只接受 format-1 已知字段，但**未知顶层键原样保留** | `util/plugin-market-index/src/index.ts` | 模板放进同一个 Veyra 索引（顶层 `workbenches`），官方 Discover 不受影响 |
| format-1 **没有** bundles / collection 语义 | 同上 | 模板是本仓库扩展，不冒充官方语义 |
| `ctx.systemPrompt.section()` 是通用机制 | `core/system-prompt/src/index.ts`；参考 `dsh-superpowers/lib/bootstrap.js:59` | **Agent 知道自己在哪个工作台**：注入一段能力说明 |
| `webServer.register({kind:'exact'|'prefix', path, handler})`；**重复路径直接抛错**；必须自包鉴权 | `dsh-host-webserver`；`vyra-agent-manager/index.js:77`；`vyra-dsh-console/index.js:638` 的 bindHost fence | 工作台服务用**一个唯一前缀**，安全要求见 §9 |
| Client 侧已有 `sidebar.panellist` / `main` / `settings.section` / `plugins.tab` / `shell.overlay` | 市场 `client.js:4850-4962`、`vyra-agent-manager/client.js:1438` | 入口注册/撤销有成熟写法（`slots.inject` + dispose） |
| `ctx.layout.selectPanel(id)` 只接受**已注册**的 main 面板 | `client/ui-layout/src/client/service.ts:28-77` | "打开工作台"要么有面板，要么给 action-fallback |
| Agent 工具注册：`ctx.tools.register(...)` | `vyra-dsh-console/index.js`、`vyra-agent-manager/index.js` | Agent 改工作台 = Host 工具 |
| 市场客户端已有：`planBulk()` / `orders()` / `runner` 队列（串行、可取消、跨标签页）/ `buildBundleIndex()` / `alignUpdateSpec()` | `plugins/vyra-plugin-market/client.js` | 工作台的操作全部在**这些既有能力上编排**，不改其语义 |

**本仓库插件现状**：27 个已发布插件中，`vyra-media-desk`（完整业务工作台）、`vyra-wechat-local`、`vyra-xianyu-delivery`、`vyra-file-manager` 是工作台型；`vyra-dsh-console`、`vyra-skill-mcp-manager`、`vyra-agent-manager`、`vyra-agent-cli-manager`、`tool-usage-stats` 是工具型，需要改造（§10）。全部是 1–40k 行单文件 `client.js`，**不能靠复制代码派生** → 工作台必须是**数据**。

---

## 3. Agent 通道（本设计的首要差异化）

### 3.1 为什么放在最前面

调研结论：生态里 `dsh-need-finder`、`dsh-insight`、`dsh-autocompose`、`dsh-plugin-packs`、`dsh-suite-store` 都能"装一组 / 分一组 / 组一次"，**但没有一个让 Agent 在对话里读写这个对象**。而 DSH 恰好有 `ctx.tools.register()` 与 `ctx.systemPrompt.section()`，所以"一句话改工作台"是**只有这里能讲的故事**。

由此推出两条设计约束：

1. 工作台必须是**可被工具序列化的数据**（不是散在各插件里的状态），否则 Agent 改不动；
2. 工作台的**能力说明必须能进系统提示**，否则 Agent 不知道自己此刻在哪套工作台里。

### 3.2 四个工具（Host 侧，随 `dsh-vyra-workbench` 发布）

| 工具 | 输入 | 输出 | 副作用 |
|---|---|---|---|
| `workbench_list` | 无 | 模板列表（含"已装比例"）+ 本地工作台列表（含 active） | 只读 |
| `workbench_get` | `id` | 一个工作台全量（成员、nav、actions、capabilities、来源） | 只读 |
| `workbench_preview` | `{ template?, workbench?, changes[] }` | **变更计划**：增/减成员、启用变化、冲突、平台跳过、需重启、风险提示 | 只读（纯函数） |
| `workbench_apply` | `{ id, changes[], confirm }` | 写入后的工作台 + 差异 + 需要用户确认的事项 | **写** |

**`workbench_apply` 的硬规则**

- 必须先 `workbench_preview`；`confirm !== true` 时**只回计划、不写盘**（与 `plugin_manager` 需要批准的语义一致）。
- 只能改**用户自己的工作台**；索引模板只读。
- 允许的变更：加/减成员、改启用标记、改名/描述、在成员声明的 `nav/actions` 里挑选子集。
- **禁止**：删除用户没点名的工作台、停用市场与记录包自身、写绝对路径、绕过 schema、把模板写成用户工作台。
- 每次写入**自动留一份快照**（§6.3），保证可退回。

### 3.3 技能 `workbench`

随包发布 `skills/workbench/SKILL.md`，规则：

1. 先 `workbench_list`，再说话；用户说"换工作台 / 加 / 删 / 改"时**先 `workbench_preview` 出计划**，讲清增删与重启代价，用户点头才 `workbench_apply`。
2. 组工作台时优先选 `dsh.workbench.kind == "workbench"` 的插件，`tool` 类只作补充。
3. 不确定用哪个插件时，先用 `plugin_market` / `vyra-market` 搜，**不要凭印象编包名**。
4. 涉及"这台机器装不装得下"（平台、DSH 版本）时，以 `workbench_preview` 的结论为准，不自己推断。

### 3.4 当前工作台注入系统提示

当前工作台处于 active 时，由 `dsh-vyra-workbench` 用 `ctx.systemPrompt.section({ name: 'vyra-workbench:active', order, text })` 注入（≤ 400 字）：

```
【当前工作台：自媒体创作】
成员：自媒体工作台（dsh-vyra-media-desk）、文件管理（dsh-vyra-file-manager）、音视频处理（dsh-ffmpeg）
可帮你做：把一句话扩写成脚本；按你的风格出封面和分镜；把素材拼成成片；安排发布时间。
用户问"这个工作台能干什么"，按上面回答；超出范围的事，先建议切换工作台或加装插件，再动手。
```

- 只在 active 时存在；切换时通过 `ctx.effect` 重算。
- 不注入完整成员清单（用 `workbench_get` 按需查），控制 token。
- 注入段落**不包含**任何密钥、路径、用户私数据。

---

## 4. 术语与工作台定义

### 4.1 工作台（Workbench）

用户视角：**一个业务场景的门面**，至少有三样东西：

1. **入口**（nav）：侧栏一行 / 主面板 / 命令，点进去就是这个业务的首页；
2. **业务动作**（actions）：该场景最有用的几个动作，且动作之间**有先后关系**（是流程，不是清单）；
3. **能力说明**（capabilities）：给 Agent 读的一段话，说明在这里能替他做什么。

### 4.2 插件分级（对应 R1 与 §10）

| 级别 | 含义 | 本仓库例子 |
|---|---|---|
| `workbench` | 一个插件就是一个业务工作台 | `vyra-media-desk`、`vyra-wechat-local`、`vyra-xianyu-delivery`、`vyra-file-manager` |
| `domain` | 领域能力插件，有面板但不是完整业务闭环 | `dsh-ffmpeg`、`vyra-screen-recorder`、`dsh-remotion`、`music-panel`、`vyra-studymate`、`dsh-workflow-lite` |
| `tool` | 纯设置/管理/工具型（**待改造**） | `vyra-dsh-console`、`vyra-skill-mcp-manager`、`vyra-agent-manager`、`vyra-agent-cli-manager`、`tool-usage-stats` |

**与宿主 "Agent preset" 的区别**：preset 是"智能体人格 + 能力"；工作台是"插件组合 + 启用集 + 业务说明"。两者正交，不要混用名称。

---

## 5. 数据模型与生命周期

### 5.1 模板（Template）

#### 5.1.1 存放位置与形态

放进现有 `docs/index.json` 的**顶层新键 `workbenches[]`**（`plugins[]` 完全不变，官方 Discovery 不受影响）：

```jsonc
{
  "$comment": "顶层新增键；format-1 客户端只读已知顶层键，未知键原样保留，因此不影响任何现有市场客户端。",
  "workbenches": [
    {
      "schema": "vyra.workbench/1",
      "id": "creator",
      "title": { "zh": "自媒体创作", "en": "Creator" },
      "description": { "zh": "一句话记灵感，一键成稿、封面、分镜与排期。" },
      "icon": "workbenches/creator.svg",
      "audience": { "roles": ["creator"], "notes": "面向短视频与公众号作者" },
      "source": "vyra",                       // vyra = 我们维护；作者名 = 第三方作者套件
      "members": [
        { "name": "dsh-vyra-media-desk",   "title": { "zh": "自媒体工作台" }, "required": true,  "role": "workbench", "enabled": true },
        { "name": "dsh-vyra-file-manager", "title": { "zh": "文件管理" },     "required": false, "role": "domain",    "enabled": true },
        { "name": "dsh-ffmpeg",            "title": { "zh": "音视频处理" },   "required": false, "role": "domain",    "enabled": true },
        { "name": "dsh-remotion",          "title": { "zh": "Remotion 视频" },"required": false, "role": "domain",    "enabled": false,
          "when": { "platforms": ["win32", "darwin"] } }
      ],
      "nav":     [ { "id": "media-desk.home", "label": { "zh": "灵感" }, "workbench": "dsh-vyra-media-desk" } ],
      "actions": [ { "id": "capture-idea", "label": { "zh": "记一个灵感" }, "workbench": "dsh-vyra-media-desk" },
                   { "id": "make-cover",   "label": { "zh": "生成封面" },   "workbench": "dsh-vyra-media-desk" },
                   { "id": "export-clip",  "label": { "zh": "导出成片" },   "workbench": "dsh-ffmpeg" } ],
      "capabilities": { "zh": "在这个工作台里，我可以帮你：把一句话扩写成脚本、按你的风格出封面和分镜、把素材拼成成片、安排发布时间。",
                        "en": "In this workbench I can turn one line into a script, style-matching covers and storyboards, cut assets into a clip, and plan a posting schedule." },
      "updatedAt": "2026-12-01T00:00:00Z"
    }
  ]
}
```

> **本稿的关键简化**：模板**不再是"一个可安装的 npm 包"**，而**就是这段数据**。第一稿曾想给每个模板造一个"套装包"，调研后否定——模板只是货架上的数据，安装时克隆成用户工作台即可（§5.2），少一个包、少一次发布、少一处漂移。

#### 5.1.2 字段规则

| 字段 | 必填 | 规则 |
|---|---|---|
| `schema` | 是 | 固定 `vyra.workbench/1`；不认识降级为"纯插件列表" |
| `id` | 是 | `^[a-z0-9][a-z0-9-]{1,39}$`，索引内唯一 |
| `members[]` | 是（≥1） | `name` 必须出现在同一索引的 `plugins[]` 里（构建时校验，见 §12） |
| `members[].required` | 否，默认 `false` | `true` = 缺失即整套不可用；`false` = 可缺失，标"部分可用" |
| `members[].enabled` | 否，默认 `true` | 应用时是否进入 `dsh.profile.bundles` |
| `members[].when.platforms` | 否 | `win32/darwin/linux/wsl…`；不匹配则跳过并标注。**不支持 arch** |
| `members[].role` | 否 | `workbench / domain / tool`，仅用于展示与推荐 |
| `nav[]` / `actions[]` | 否 | 缺省从成员 `package.json` 的 `dsh.workbench` 派生（§5.1.3） |
| `capabilities` | 否 | 缺省从成员的 `dsh.workbench.capabilities` 拼接 |
| `source` | 否 | `vyra` 或作者名；用于"作者套件"（§5.1.4）与卡片署名 |

#### 5.1.3 插件侧声明：`dsh.workbench`

工作台化插件在 `package.json` 里声明自己提供什么，市场与服务据此**派生** nav / actions / capabilities（模板作者不写也能用）：

```jsonc
{
  "dsh": {
    "bundle": { "patch": "./cordis.patch.yml" },
    "workbench": {
      "schema": "vyra.workbench/1",
      "kind": "workbench",                        // workbench | domain | tool
      "scene": { "zh": "自媒体", "en": "Creator" },
      "nav": [ { "id": "media-desk.home", "label": { "zh": "灵感" } } ],
      "actions": [ { "id": "capture-idea", "label": { "zh": "记一个灵感" }, "command": "media-desk.capture" } ],
      "capabilities": { "zh": "把一句话扩写成脚本、出封面和分镜、安排发布时间。" }
    }
  }
}
```

- 宿主**忽略**这个键（白名单解析，§2），只有市场与工作台服务读它。
- `nav[].id` 必须是**真实存在的座位 id**（`sidebar.panellist` 行 id 或 `main` key），否则计划里标"入口可能失效"，不假装可用。
- `actions[].command` 指向已注册命令或该插件暴露的 Agent 工具；指不到则降级为"打开面板"。

#### 5.1.4 作者套件（对应调研 §2.3）

生态里 `zjukop3/dsh-vertical-kit`（30 个插件）、`liuhange789/data-asset-inspector`（29）、`ityyq777/dsh-workbench`（14）用"同仓多插件"表达套件。**同一份 `workbenches[]` 数据即可表达**：一套 = 该仓库里的若干插件，`source` 写作者名。

不需要新机制、不需要作者做任何改动——我们（或任何索引维护者）在他们的索引条目旁边加一段数据即可。

### 5.2 用户工作台（UserWorkbench）

```jsonc
// ~/.dsh/workbench-suites/workbenches/my-writer.json
{
  "schema": "vyra.workbench/1",
  "id": "my-writer",
  "title": { "zh": "我的写作台" },
  "origin": { "kind": "template", "templateId": "creator", "templateUpdatedAt": "2026-12-01T00:00:00Z" },
  "dirty": true,                                  // 用户/Agent 改过 → 模板不自动覆盖
  "members": [ /* 同模板，多了 addedAt / source */ ],
  "nav": [], "actions": [], "capabilities": { "zh": "…" },
  "createdAt": "2026-12-01T12:00:00Z",
  "updatedAt": "2026-12-01T13:05:00Z"
}
```

- 从模板**克隆**而来，或**空白新建**。
- 改动只写这里，**不直接写 `dsh.profile.bundles`**——启用集只在"应用 / 切换"时写，避免编辑时把机器搞成半开状态。
- 目录名沿用 `workbench-suites`（磁盘路径不作为产品名词，改名收益为零；**产品层与文档一律叫"工作台"**）。

### 5.3 运行状态（WorkbenchState）

```jsonc
// ~/.dsh/workbench-suites/state.json
{
  "version": 1,
  "active": "my-creator",
  "workbenches": {
    "my-creator": { "installedAt": "…", "recordBundle": "dsh-vyra-workbench-creator-local" }
  },
  "history": [ { "at": "…", "action": "apply", "actor": "agent", "before": "…", "after": "…" } ]
}
```

`history` 是 §6.3 撤销能力的来源：每次 `apply` / `switch` 前把 `<id>.json` 快照进 `~/.dsh/workbench-suites/history/`，保留最近 20 份。

### 5.4 记录包（Record bundle）

每个已安装工作台在本地生成并安装一个空 bundle，只携带身份与成员列表：

```jsonc
// ~/.dsh/workbench-suites/packages/dsh-vyra-workbench-creator-local/package.json
{
  "name": "dsh-vyra-workbench-creator-local",
  "version": "1.0.0",
  "private": true,
  "description": "工作台「自媒体创作」（由插件市场生成，勿手改）",
  "dsh": {
    "bundle": { "patch": "./cordis.patch.yml", "listedByDefault": false },
    "workbench": { "schema": "vyra.workbench/1", "id": "my-creator", "title": { "zh": "自媒体创作" },
                   "members": ["dsh-vyra-media-desk", "dsh-vyra-file-manager", "dsh-ffmpeg"] }
  }
}
// cordis.patch.yml 内容为空数组：不插入任何行，只占一个 bundle 位
[]
```

**为什么需要它**：① 让 `listBundles()` 里出现"这台机器上有哪些工作台"，Agent 用宿主工具就能发现；② `dsh.profile.bundles` 天然等于"当前启用哪几套"，不再维护第二份真相；③ `listedByDefault:false` 让它不出现在官方插件页默认列表。

**代价**：每套要一次 `installBundle`（HMR 下即时，无 HMR 需重启）；**路径必须传绝对路径**（宿主对相对路径按调用方 cwd 解析）。记录包是**派生物**，可从 `state.json` + `workbenches/*.json` 一键重建。

**取舍记录**：

| 方案 | 好处 | 代价 | 结论 |
|---|---|---|---|
| **A. 记录包** | 与宿主 bundle 列表天然一致；Agent 可发现；启用集即"当前工作台" | 多一次安装；多一个可被误删的目录 | **采用**（可零成本重建） |
| B. 纯 JSON 状态 | 零安装成本 | 宿主不知道工作台存在；两份真相易漂移 | 不采用 |
| C. 只有模板 | 最省 | 无法自定义（R4 不满足） | 不采用 |

### 5.5 生命周期

```
        市场模板（只读数据）
              │ 安装（克隆 + 装依赖 + 建记录包）
              ▼
   [未安装] ──────────▶ [已安装·未启用] ⇄ [已安装·启用中（active，至多一个）]
              ▲                  │
              └──── 卸载 ◀───────┘
```

---

## 6. 操作语义

### 6.1 安装（模板 → 我的工作台）

**计划阶段**（纯函数，无副作用，先给用户/Agent 看）：

1. **解析成员**：模板成员名 → 索引条目（跨源按 `buildBundleIndex()` 既有身份规则匹配：包名 / scope 短名 / 仓库+目录 / 别名）。
2. **分类成员**：`already-installed`(skip) / `needs-update` / `needs-install` / `not-in-market`（按 `required` 阻断或降级）/ `platform-skip`。
3. **依赖**：只认索引条目声明的 `dependencies` 或 `dsh.workbench.dependsOn`，缺省视为无依赖（宿主不提供包依赖图）。
4. **冲突**（精确规则）：
   - 同包名不同源 → 取**已安装**的那份；都未装取排序靠前者；版本不同取较高。标警告，不阻断。
   - 面包名冲突 → 记录包名由服务端按 `dsh-vyra-workbench-<id>-local` 生成，`id` 有白名单，天然不撞。
   - 座位 id 冲突（两个成员声明同一 `nav.id`）→ **阻断**，列出冲突双方，让用户移除其一（自动解冲突留到阶段 C）。
5. **订单**：`remove(旧名)` → `install/update` → `setEnabled(true)` → `install(记录包)` → `setEnabled(记录包)`，逐条进市场既有 `runner`。

**执行**：复用市场 `runner`（串行、可取消、进度、日志、toast）。完成后汇总："这套工作台还差 1 个插件：dsh-ffmpeg（网络失败）"。

### 6.2 卸载

顺序：`setEnabled(记录包, false)` → `removeBundle(记录包)` → 对每个候选成员做 **GC 判定**：

```
卸载成员 M 当且仅当：
  1. M 在本工作台里记录为 source = template|user（不是系统/官方 bundle）；
  2. 没有任何其它工作台的 members 包含 M（被停用的成员仍在 members 里，所以天然成立）；
  3. M 不是市场自身、不是受保护 bundle；
  4. 用户在确认对话框里勾选了它（默认全勾，可取消）。
```

失败（`stop-profile`、`not-removable`）如实报告"需要重启后重试"，不假装成功。

### 6.3 切换、信任与撤销

**切换定义**：让新工作台的 `enabled` 成员进入 `dsh.profile.bundles`，同时让旧工作台独有的成员退出启用。

| 策略 | 行为 | 适用 |
|---|---|---|
| (a) 纯增量 | 只启新的，旧的不管 | 进阶用户（不做设置项，靠 §11.3 观测） |
| **(b) 停用不卸载（默认）** | 旧独有成员 `setEnabled(false)`，文件保留，切回来无需下载 | 大多数用户 |
| (c) 卸载独有成员 | (b) + GC 卸载 | 磁盘紧张；需 HMR 或重启 |
| (d) 完全替换 | 卸载所有非新成员（含用户自己装的） | **禁止**，除非逐项勾选 |

实现细节：

- 共享成员**不动**，避免无意义重启；
- 受保护插件（`readOnlyReason === 'management-required'`）**跳过并标注**；
- 记录包随工作台一起切换，于是 `dsh.profile.bundles` 准确表达"当前工作台"；
- 无 HMR 的宿主：这组操作全部 `restart-required`，界面**聚合为一次**重启提示；
- 有 HMR：即时生效；激活面板只在**已注册**时调用 `ctx.layout.selectPanel()`，否则提示手动打开。

**信任与撤销（新增）**：

- 每个工作台卡片显示**来源**：来自哪个模板、谁改过（`user` / `agent` / `template-sync`）、最后改动时间。
- Agent 驱动的改动在 UI 上有**独立标记**，与用户手动改动可区分。
- **撤销**：`workbench_undo`（工具体）与卡片上的"退回上次"都只用 `history/` 里的快照，一条命令回滚到上一次状态（不卸载已装插件，只回滚工作台定义与启用集）。
- 任何一次批量操作前，界面汇总"将停用 N 个、启用 M 个、需要重启"，**默认不自动执行**（首次使用工作台服务时切换为"确认后执行"）。

---

## 7. 推荐（R2）

**不做黑盒推荐**，只做可解释规则（调研：`dsh-insight` 已有健康评分、`dsh-pick` 已有去噪指标，重复投入无收益）：

1. **冷启动**：按场景分组展示全部模板，置顶"入门"模板。
2. **上下文信号（只用本地、不上传）**：
   - 已装插件覆盖率 → "你已经有 4/6 个了"（≥ 60% 时显示）；
   - `process.platform` → 过滤 `when.platforms`；
   - 本地使用统计（若有）→ 排序加权。
3. **Agent 侧**：用户问"我该装什么"，Agent 用 `workbench_list` / `workbench_preview` 读模板与本地状态给建议，并**说出依据**。
4. 每条推荐**必须展示依据**，不出现无法解释的排序。

---

## 8. 架构与模块

```
┌──────────────── 插件市场（dsh-vyra-plugin-market，client.js，Web 侧）──────────────┐
│  segmented 从「市场 / 已安装」扩为「市场 / 工作台 / 已安装」                          │
│   ├─ TemplateShelf   模板货架（场景分组、依据、一键安装）                            │
│   ├─ MyWorkbenches   我的工作台（成员编辑、排序、启用开关、应用/切换/卸载/导出/撤销）    │
│   └─ workbench 纯函数层  plan / diff / gc / derive / validate                      │
│  复用：runner 队列、buildBundleIndex、planBulk/orders、toast、restartBridge          │
└──────────────────────────────────────────────────────────────────────────────────┘
        │ 读写工作台数据（HTTP，§8.2）        │ 安装/启停/卸载（既有 remote.pluginManager）
        ▼                                   ▼
┌──────── 工作台服务（Host 侧新包 dsh-vyra-workbench）─────────────────────────────┐
│ /vyra-workbench/api/*：state / workbenches / templates / apply / record / undo    │
│ 存储：~/.dsh/workbench-suites/{workbenches/*.json, state.json, history/, packages/}│
│ Agent：workbench_list/get/preview/apply/undo + 技能 workbench + 系统提示段          │
│ 安全：绑定地址 fence + 同源校验 + schema 校验 + 大小上限（§9）                       │
└──────────────────────────────────────────────────────────────────────────────────┘
```

**为什么不并进市场插件**：市场插件目前是**纯 Web 侧**（`index.js` 11 行）。塞进 Host 半会让"市场"从 1 个 bundle 变成"有端点的服务"，故障面完全不同；而工作台数据要被 Agent、未来的 CLI、桌面端共同消费，单独成包更干净。

**为什么不改宿主**：R2–R6 全部能用现有 API 实现（§2 对齐表）。批量原子 `applyBundleSet()` 只在成员 ≥ 8、重启代价显著时才向 DSH 提提案。

**市场客户端降级**：工作台服务未安装时，"工作台"页退化为**只读模板货架 + 一键装齐**（模板数据在索引里，不依赖服务），并在顶部给一行"装上工作台服务即可自定义与切换"。

### 8.2 HTTP 接口

| 方法 | 路径 | 作用 |
|---|---|---|
| `GET` | `/vyra-workbench/api/state` | `{ workbenches:[id…], active, history:[…] }` |
| `GET` | `/vyra-workbench/api/workbenches` | 全部摘要（`?full=1` 给全量） |
| `GET` | `/vyra-workbench/api/workbenches/<id>` | 单个 |
| `PUT` | `/vyra-workbench/api/workbenches/<id>` | 新建/替换（校验后原子写 + 快照） |
| `DELETE` | `/vyra-workbench/api/workbenches/<id>` | 删除定义（不卸载插件） |
| `POST` | `/vyra-workbench/api/workbenches/import` | 导入 JSON（schema 校验 + 冲突重命名） |
| `POST` | `/vyra-workbench/api/apply` | 写 `state.active`（启停由市场客户端执行） |
| `POST` | `/vyra-workbench/api/undo` | 回滚到上一次快照 |
| `GET` | `/vyra-workbench/api/templates` | 代理/缓存索引顶层 `workbenches` |
| `POST` | `/vyra-workbench/api/record` | 生成/重建记录包目录 |

### 8.3 入口与动作

- **入口**由成员插件自己注册（`sidebar.panellist` / `main`）；市场只做两件事：列出可打开的入口（`ctx.layout.selectPanel`，未注册则提示"面板没装或没启用"），以及通过成员**启用状态**间接决定侧栏有没有那一行。
- **动作**只支持两种落点：已注册命令，或 Agent 工具名；都没有时卡片显示"在面板里操作"并跳转。**不做凭空执行**。

---

## 9. 数据与安全（硬性条款）

| 项 | 要求 |
|---|---|
| 端点前缀 | 唯一前缀 `/vyra-workbench/api`（宿主重复路径直接抛错） |
| 访问控制 | 绑定地址 fence（照 `vyra-dsh-console/index.js:638` 的 bindHost 判断）+ 写操作 `Origin` 同源 + `content-type: application/json` |
| 输入上限 | 请求体 ≤ 256 KiB；数组长度上限；字符串长度上限 |
| 路径 | 只接受白名单 id（`^[a-z0-9][a-z0-9-]{1,39}$`），**拒绝绝对路径与 `..`** |
| 导入 | schema 校验；成员名限定在「市场已知条目 ∪ 已装 bundle」；未知字段丢弃而非报错 |
| 凭据 | **完全不存**任何凭据；工作台定义里不允许出现 token/密码字段（导入时剥离并警告） |
| Agent 写 | 必须 `confirm`；只写用户自己的工作台；每次写留快照 |
| 记录包 | 派生物，可重建；启动做一次一致性检查，提供"修复"按钮 |

---

## 10. 工作台化改造范围（R1）

### 10.1 阶段 A：框架（本 spec 的对象）

市场工作台页 + 工作台服务 + Agent 通道 + 一个模板。**不改任何现有插件的交互**。

### 10.2 阶段 B：工具型插件改造

判定标准（三条同时满足才算"工作台"）：① 有用户可点进的入口；② ≥ 3 个业务动作且**有先后关系**；③ 有面向 Agent 的 capabilities。

| 批次 | 插件 | 目标形态 | 验收 |
|---|---|---|---|
| B1 | `vyra-dsh-console` | 「运行状态」工作台：模型/插件/MCP 健康度 + 常用动作 | 首页 3 秒回答"现在哪里不对" |
| B1 | `vyra-skill-mcp-manager` | 「能力仓库」工作台：已装技能/MCP + 聚合市场 + 一键启用 | 从"缺能力"到"装好并用上"一条路径 |
| B2 | `vyra-agent-manager` + `vyra-agent-cli-manager` | 「我的智能体」工作台：建/改/测/换模型 | 一个界面造出一个能用的 agent |
| B2 | `tool-usage-stats` | 「体检」工作台：失败最多的工具 + 一键取证 | 从"老失败"到"拿到可粘贴的证据" |
| B3 | `vyra-file-manager` | 面板内加**会话动作**（引用成上下文/交付物），并声明 `dsh.workbench` | 从面板到会话不换页 |
| B3 | 其余 domain 插件 | 只补 `dsh.workbench`，不改交互 | 能被模板与 Agent 正确引用 |

### 10.3 阶段 B 落地模板（调研 §7 结论）

| 工作台 | 本仓库组成 | 竞品对标 |
|---|---|---|
| 自媒体创作 | `vyra-media-desk` + `vyra-file-manager` + `dsh-ffmpeg` + `vyra-screen-recorder` + `dsh-remotion` | `dsh-brewreel`、`dsh-photo-picker`（只做其中一段） |
| 电商客服 | `vyra-xianyu-delivery` + `vyra-wechat-local` + `dsh-im` + `vyra-file-manager` | 生态几乎无同类 |
| 开发 | `dsh-workflow-lite` + `vyra-agent-cli-manager` + `vyra-agent-manager` + `dsh-superpowers` + `vyra-ssh-terminal` + `dsh-agent-teams` | `dsh-pstack`、`dsh-codegraph` |
| 办公 / 写作 | `dsh-office-kit` 系 + `vyra-studymate` + `vyra-system-selection` + `@yuehancn/dsh-tool-ocr` | `dsh-office-tools`、`OpenWrite 小说工作台` |

---

## 11. 阶段规划与止损

### 11.1 阶段 A 范围

1. 索引顶层 `workbenches[]` + `scripts/market-manifest.ts` 增加模板定义与构建校验（成员必须存在、schema 合法、id 唯一）。
2. **首个模板 `starter`**（入门三件套）：`dsh-vyra-free-model`(必选) + `dsh-vyra-file-manager` + `dsh-vyra-plugin-market`(必选)。选它是因为成员全部已发布、`required` 只有两个、装不上文件管理也能"部分可用"。
3. 市场 `client.js`：新增"工作台"视图（模板货架、我的工作台、计划预览、应用/切换/卸载/导出/撤销），复用 `runner` 与匹配层。
4. 新包 `dsh-vyra-workbench`：数据服务 + 五个 Agent 工具 + 技能 + 系统提示段 + 记录包生成。
5. 测试：纯函数单测（plan/diff/gc/derive/schema）、渲染检查（新视图注册与降级模式）、端到端（桩 remote + 临时 home 验证订单顺序与撤销）。
6. README 与文档更新；`check:installable`、`pnpm run verify`、`test:market` 全绿。

### 11.2 不在阶段 A

- 宿主改造（只作为阶段 C 提案）；
- 通用推荐算法（只用 §7 的可解释规则）；
- 插件工作台化重写（阶段 B）；
- CLI `vyra-market workbench` 子命令（可顺带，不阻塞）；
- 自动解冲突（座位 id 冲突先阻断，阶段 C 再做自动方案）。

### 11.3 上线后的验证信号与止损（对应调研 §6.2）

| 信号 | 观察方式 | 不成立时的动作 |
|---|---|---|
| **V1** 30 秒内从"没装"到"看得到入口" | 首次安装路径的可完成率 | 减少成员数、把记录包安装延后到后台 |
| **V2** 用户改过一次后还会回来用 | `dirty=true` 的工作台占比与二次编辑率 | 弱化"可编辑"，主推"模板 + 一键装齐" |
| **V3** 用户会主动让 Agent 改工作台 | `workbench_apply` 的成功调用数 | Agent 通道降级为读取建议，不做写 |

V1/V2/V3 任一不成立 → **缩回最小形态**：只保留"模板货架 + 一键装齐"（≈ `dsh-need-finder` 的 recipe），撤掉工作台对象与切换。

### 11.4 明确不做

- **不做第 84 个插件市场**（`market` 类已有 83 个，红海）；我们只做市场里的"工作台"这一层。
- **不做通用推荐算法**（重复 `dsh-insight` / `dsh-pick`）。
- **不改宿主**（生态里已有大量"宿主缺陷兜底"插件，说明宿主仍在快速演进）。

---

## 12. 阶段 A 交付物清单

| 文件 | 动作 |
|---|---|
| `plugins/vyra-plugin-market/client.js` | 工作台视图 + 纯函数；segmented 增加一项 |
| `plugins/vyra-plugin-market/test.mjs`、`render-check.mjs` | 新用例（注册、计划、降级模式、撤销） |
| `plugins/dsh-vyra-workbench/`（新包） | `index.js`、`lib/store.js`、`lib/schema.js`、`lib/routes.js`、`lib/tools.js`、`cordis.patch.yml`、`skills/workbench/SKILL.md`、`package.json`、`README.md`、`test/` |
| `scripts/market-manifest.ts`、`docs/index.json`、`docs/index-github.json` | 模板定义 + 两个区域索引同步 |
| `docs/**` | 本文、（已有）市场调研、（评审后）实施计划 |

---

## 附录 A：需求 → 宿主能力对齐表

| 需求 | 宿主提供 | 本设计怎么用 |
|---|---|---|
| 装一组插件 | `installBundle(spec, {enabled, saveExact, registry, requestId})` | 市场 `runner` 逐条派发 |
| 判断已装/版本 | `listBundles()`（`installed/version/enabled/availability/readOnlyReason`） | `plan` 分类，不盲装 |
| 更新 | `updateBundle` 仅同目录另一 commit 有效 | 按 `alignUpdateSpec` 既有规则；其余走"卸载 + 按新 spec 装" |
| 一键切换 | `setBundleEnabled(name, bool)` | 启用集差集（§6.3） |
| 卸载 | `removeBundle(name)` | GC 判定后逐条（§6.2） |
| 取消长任务 | `cancelInstall(requestId)` | 复用 runner 的取消 |
| Agent 发现工作台 | `listBundles()` 里的记录包（`dsh.workbench`） | §5.4 |
| Agent 操作 | `ctx.tools.register()` | §3.2 |
| 注入"当前工作台" | `ctx.systemPrompt.section()` | §3.4 |

## 附录 B：术语

- **模板（Template）**：索引里的推荐组合，只读数据。
- **用户工作台（UserWorkbench）**：从模板克隆或空白新建、用户与 Agent 共同维护的那一份。
- **记录包（Record bundle）**：由用户工作台生成的本地空 bundle，只携带身份与成员列表。
- **启用集（Enabled set）**：`package.json` 的 `dsh.profile.bundles`。
- **切换**：让启用集从旧工作台变为新工作台，默认"停用不卸载"。
- **作者套件**：某作者在一个仓库里发布的一组插件，用同一份模板数据表达（§5.1.4）。
