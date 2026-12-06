# 工作台套装（Workbench Suites）设计 —— 已被取代

> **本文件已作废。** 根据 [`docs/research/2026-12-01-workbench-suite-market-research.md`](../research/2026-12-01-workbench-suite-market-research.md) 的市场调研，本设计做了三处修订：
>
> 1. 术语从"套装 / Suite"统一改为"**工作台 / Workbench**"（生态里 `dsh-suite-store`、`@dsh-suite/plugin-manager` 已占用 suite 一词）；
> 2. **Agent 通道**从第 8 章提到第 3 章，成为首要差异化；
> 3. 模板不再是可安装的 npm 包，而是索引里的数据；新增撤销/信任模型、作者套件、止损信号。
>
> **请阅读新稿：[`2026-12-01-workbench-design.md`](./2026-12-01-workbench-design.md)。**

---

# （以下为第一稿，仅作历史记录）

> 状态：待评审 ｜ 日期：2026-12-01 ｜ 作者：lead（与 lanxiake 对齐） ｜ 仓库：`dsh-vyra-plugins`
>
> 一句话：**插件市场的下一版不再只卖"插件"，而是卖"工作台"。** 每套工作台是一个业务场景（自媒体、开发、办公、电商客服……），市场里的套装是**模板**；用户装上模板后，它就变成**用户自己的、可改、可换、可删、可导出**的工作台，Agent 也能替用户改。
>
> 本文是架构设计。评审通过后再写实施计划（`docs/superpowers/plans/`），不会先动代码。

---

## 1. 要解决的问题（用户原话拆成需求）

| # | 需求 | 本文对应 |
|---|---|---|
| R1 | 插件都做成**工作台**形态：一个插件完成一个业务，不是一堆工具 | §3.1 工作台定义、§3.2 插件分级、§9 工作台化改造范围 |
| R2 | 市场提供**推荐套装模板**，不同用户/不同场景组合不同插件 | §4 模板（Template）与推荐规则 |
| R3 | 用户可以**一键安装 / 切换 / 卸载**套装 | §5 生命周期与状态机、§6.3 切换语义 |
| R4 | 用户可以**修改或自定义自己的套装** | §4.2 用户工作台（User Suite） |
| R5 | **市场预设只是模板**，不是绑死的组合 | §4.3 模板不覆盖用户改动（漂移规则） |
| R6 | **Agent 能帮用户配置/修改套装** | §8 Agent 通道：工具 + 技能 + 系统提示 |

成功标准（可验收，不靠主观）：

- S1 新用户打开市场，看到按场景分组的模板；任一模板**一键装上**，装完能在侧栏看到该工作台的入口。
- S2 已装的工作台可**切换启用**（不需要下载），切过去后侧栏只出现该工作台的入口；切回来恢复原样。
- S3 用户能**新建/改名/加减插件/排序**自己的工作台；刷新或重启后改动仍在，**市场模板更新不会覆盖用户改动**（只在用户主动"同步模板"时提示差异）。
- S4 在任意会话里对 Agent 说"帮我把工作台换成写作模式，加上录屏"，Agent 能**直接改**用户的套装并回报差异（有写入确认）。
- S5 卸载一个工作台，**只卸载这个套装装进来且不再被任何已启用套装或用户自己使用的插件**，其它插件不受影响。

---

## 2. 现状调研（只读实测，不是推测）

### 2.1 宿主（DeepSeek Harness）能提供什么

证据全部来自本机源码 `C:\myself\projects\my\open-source\dsh-Veyra\packages\`。

| 事实 | 出处 | 对设计的约束 |
|---|---|---|
| `pluginManager` 的写操作**逐个持 profile 文件锁**，pnpm 串行；单个插件安装实测 26–32 s（本轮会话日志） | `boot/plugin-manager/src/index.ts` `change()` | 一个 5 插件套装 ≈ 2.5 min → **必须队列化、可见、可取消** |
| 有 HMR 时 `installBundle` 对已装包直接 `already-installed`；无 HMR 时同版本重装会静默回滚 | 同上 `installBundle` | 应用套装前必须**读 `listBundles()` 再决定 install / update / skip** |
| `removeBundle` 在没有 HMR 且 bundle 正在运行时 `stop-profile` | 同上 `removeBundle` | 卸载只能即时于 HMR 宿主，否则提示重启后执行 |
| `setBundleEnabled(name, enabled)` 写 `dsh.profile.bundles`，**不动 dependencies / node_modules**；HMR 下即时生效，否则 `restart-required` | 同上 `selectBundle` / `setBundleEnabled` | **"切换工作台"最便宜且最安全的实现 = 批量启停** |
| `setBundleEnabled(false)` 对"提供插件管理行"的 bundle 会被拒（`management-required`） | 同上 `protectsManager` | 市场本身、DSH 控制台这类插件**不能被套装停用**，计划里要标出并跳过 |
| `dsh.bundle.platforms` 只接受 Node 平台名或 `wsl`，**没有 arch**；只在 `selectBundle` / 安装后的 `reconcile` 校验 | `boot/app-boot/src/bundle-platform.ts`、`operations.ts` | 套装可按平台过滤，**不能按架构**（声明里用到 arch 就是伪精度） |
| `dsh.bundle.listedByDefault: boolean` 被 `listBundles` 读进 `BundleInfo`，**宿主 UI 目前不使用** | `plugin-manager/src/index.ts:563-568`、`util/package-manifest/src/types.ts` | 套装记录包可设 `false`，不污染官方插件页 |
| 包清单是**白名单式**解析：未知的 `dsh.*` 键不会被拒绝 | `app-boot/src/profile.ts`、`plugin-manager/src/index.ts` 只读取已知键 | `package.json` 可安全携带 `dsh.suite`（§4.4） |
| `pluginMarket` **只接受 format-1 索引的已知字段**（`metadata` 只认 category/keywords/labels/sortKeys），但**未知的顶层键原样保留** | `util/plugin-market-index/src/index.ts` | 模板可以放进**同一个 Veyra 索引**（顶层 `suites`），官方 Discover 完全不受影响 |
| format-1 **没有** bundles / collection / extensionPack 语义 | 同上 | 模板是**本仓库的扩展**，不冒充官方语义 |
| 让 Agent 知道"自己在哪个工作台"：`ctx.systemPrompt.section()` 是通用机制 | `packages/core/system-prompt/src/index.ts`；参考 `plugins/dsh-superpowers/lib/bootstrap.js:59` | 用户当前套装可以注入一段"你这套工作台能做什么" |
| 插件可用 `webServer.register({kind:'exact', path, handler})` 开 HTTP 端点；**重复路径直接抛错**，必须自包鉴权 | `dsh-host-webserver`；参考 `plugins/vyra-agent-manager/index.js:77`、本会话提到"必须自包鉴权" | 套装数据服务用**一个带前缀的路由**，前缀唯一 |
| Client 侧：`sidebar.panellist`（侧栏行）/ `main`（主面板，`id` 必须与 `primary key` 一致）/ `settings.section` / `plugins.tab` / `shell.overlay` / `command` 候选 | `plugins/vyra-plugin-market/client.js:4850-4962`、`vyra-agent-manager/client.js:1438` | 工作台入口注册/撤销已有成熟写法（`slots.inject` + dispose），可直接复用 |
| `ctx.layout.selectPanel(id)` 只能选**已注册**的 main 面板，未注册会抛 | `client/ui-layout/src/client/service.ts:28-77` | "打开某个工作台"要么注册面板，要么给 action-fallback |
| Agent 侧工具注册：`ctx.tools.register(...)`（Host 平面） | `plugins/vyra-dsh-console/index.js`、`vyra-agent-manager/index.js` | Agent 改套装 = 一个 Host 工具 |

### 2.2 本仓库插件现状（27 个已发布）

- 真正**业务工作台**：`vyra-media-desk`（灵感→成稿→排期→复盘）、`vyra-wechat-local`、`vyra-xianyu-delivery`、`vyra-file-manager`（领域面板，但没有会话动作）。
- **工具型**（同一类设置/管理散成很多入口）：`vyra-dsh-console`、`vyra-skill-mcp-manager`、`vyra-agent-manager`、`vyra-agent-cli-manager`、`tool-usage-stats`。
- **领域型**：`dsh-ffmpeg`、`vyra-screen-recorder`、`dsh-remotion`、`music-panel`、`vyra-studymate`、`dsh-workflow-lite` 等。
- 全部是 1–40k 行的单文件 `client.js`（无构建步骤或独立构建产物），**不支持用代码复制的方式批量派生**——所以套装必须是**数据**，不是新代码。

### 2.3 市场插件现状（`plugins/vyra-plugin-market`，v0.7.7 ≈ 4966 行 client.js）

已具备且**可直接复用**的能力：多源浏览/跨源搜索、`planBulk()` 计划、`orders()` 派发、后台安装队列（`runner`，跨标签页存活、可取消、`cancelInstall`）、`buildBundleIndex()` 跨源/改名匹配、`alignUpdateSpec()` 镜像对齐、`shell.overlay` 完成 toast、重启桥探测。**套装都在这些既有能力上编排，不改它们的语义。**

---

## 3. 术语与工作台定义

### 3.1 工作台（Workbench）

用户视角：**一个业务场景的门面**。它至少有三样东西：

1. **入口**（nav）：侧栏一行 / 主面板 / 技能、工具命令，点进去就是这个业务的首页；
2. **业务动作**（actions）：把该场景最有用的几个动作放在一起（如"抓灵感""生成封面""导出成片"）；
3. **能做什么的说明**（capabilities）：给 Agent 看的一段结构化能力描述，让 Agent 知道在这里能替他做什么。

### 3.2 插件分级（用于 R1 和 §9 的范围）

| 级别 | 含义 | 例子 |
|---|---|---|
| `workbench` | 一个插件就是一个业务工作台 | `vyra-media-desk`、`vyra-wechat-local`、`vyra-xianyu-delivery`、`vyra-file-manager` |
| `domain` | 领域能力插件，本身有面板但不是完整业务闭环 | `dsh-ffmpeg`、`vyra-screen-recorder`、`dsh-remotion`、`music-panel`、`studymate`、`workflow-lite` |
| `tool` | 纯设置/管理/工具型 | `vyra-dsh-console`、`vyra-skill-mcp-manager`、`vyra-agent-manager`、`vyra-agent-cli-manager`、`tool-usage-stats` |

**术语校准（重要）**：宿主里的 "Agent preset"（`@deepseek-ai/dsh-agent-preset`、`vyra-agent-manager`）指的是**智能体人格 + 能力**，与"工作台"是两个维度。本文一律用 **Suite（套装 / 工作台组合）**，避免与 preset 混淆；文档和 UI 里"工作台"与"套装"同义，**套装 = 一组插件 + 布局启用集 + 说明**。

---

## 4. 数据模型

### 4.1 总览

```
市场索引（Veyra docs/index.json 顶层）        本地用户数据（~/.dsh/workbench-suites/）
  └ suites: [ Template… ]  ──①一键安装模板──▶    └ suites/<id>.json  (UserSuite：模板 + 用户改动)
                                                  └ state.json         (active suite / 已存在 / 来源记录)
```

三层对象：

| 对象 | 谁写 | 存在哪 | 作用 |
|---|---|---|---|
| **Template**（套装模板） | 索引发布者（我们） | `docs/index.json` 顶层 `suites[]` | 市场货架上的推荐组合，只读 |
| **UserSuite**（用户工作台） | 用户 / Agent / 安装时的模板克隆 | `~/.dsh/workbench-suites/suites/<id>.json` | 用户真正在用的那一份，可改可存 |
| **SuiteState**（运行状态） | 市场插件（Host 侧） | `~/.dsh/workbench-suites/state.json` | 当前启用哪套、每套的安装时间、来自哪个模板的哪个版本、用户是否改过 |

### 4.2 Template（市场模板）

JSON 形态（放进现有 `docs/index.json` 的顶层新键，`plugins[]` 不变）：

```jsonc
{
  "$comment": "顶层新增键，format-1 客户端忽略未知顶层键；每个条目也完全在 format-1 的合法范围内。",
  "suites": [
    {
      "$comment": "完全合法的 format-1 市场条目：这样官方市场也能搜到它、也能单独装。",
      "name": "dsh-vyra-suite-creator",
      "title": { "en": "Creator Suite", "zh": "自媒体创作工作台" },
      "description": { "en": "...", "zh": "一句话记灵感，一键成稿、封面、分镜与排期。" },
      "icon": "https://…/suite-creator.svg",
      "repository": { "url": "https://github.com/lanxiake/dsh-vyra-plugins", "directory": "plugins/vyra-suite-creator" },
      "engines": { "dsh": ">=0.2.2-rc.3 <0.3.0" },
      "versions": {
        "0.1.0": {
          "publishTimestamp": 1796600000,
          "source": { "type": "git", "url": "https://gitcode.com/…/dsh-vyra-plugins.git",
                      "commit": "<40-hex>", "path": "plugins/vyra-suite-creator" }
        }
      },

      "$comment": "以下三块是本仓库扩展；缺失时按 §4.2.2 派生，模板仍然可用。",
      "metadata": { "category": "suite", "keywords": ["工作台", "suite", "creator"] },
      "template": {
        "schema": "vyra.suite/1",
        "audience": { "roles": ["creator"], "tools": ["Windows", "macOS"], "notes": "面向短视频与公众号作者" },
        "members": [
          { "name": "dsh-vyra-media-desk",     "title": { "zh": "自媒体工作台" }, "required": true,  "role": "workbench", "enabled": true },
          { "name": "dsh-vyra-file-manager",   "title": { "zh": "文件管理" },     "required": false, "role": "domain",    "enabled": true },
          { "name": "dsh-ffmpeg",              "title": { "zh": "音视频处理" },   "required": false, "role": "domain",    "enabled": true },
          { "name": "dsh-remotion",            "title": { "zh": "Remotion 视频" },"required": false, "role": "domain",    "enabled": false,
            "when": { "platforms": ["win32", "darwin"] } }
        ],
        "nav": [
          { "id": "media-desk.home", "label": { "zh": "灵感", "en": "Ideas" }, "workbench": "media-desk" },
          { "id": "files.workspace", "label": { "zh": "素材", "en": "Assets" }, "workbench": "vyra-file-manager" }
        ],
        "actions": [
          { "id": "capture-idea", "label": { "zh": "记一个灵感" },  "workbench": "media-desk" },
          { "id": "make-cover",   "label": { "zh": "生成封面" },    "workbench": "media-desk" },
          { "id": "export-clip",  "label": { "zh": "导出成片" },    "workbench": "dsh-ffmpeg" }
        ],
        "capabilities": { "zh": "在这个工作台里，我可以帮你：把一句话扩写成脚本、按你的风格出封面和分镜、把素材拼成成片、安排更新时间。",
                          "en": "In this workbench I can turn one line into a script, style-matching covers and storyboards, cut assets into a clip, and plan a posting schedule." }
      }
    },

    { "$comment": "第二套：面向开发者", "name": "dsh-vyra-suite-developer", "…": "…" }
  ]
}
```

#### 4.2.1 字段规则

| 字段 | 必填 | 规则 |
|---|---|---|
| `template.schema` | 是 | 固定 `"vyra.suite/1"`；不认识就降级为"纯插件列表" |
| `template.members[]` | 是（至少 1 个） | 每个成员 `name` 必须是该索引 `plugins[]` 里存在的条目名（构建时校验） |
| `members[].required` | 否，默认 `false` | `true` = 该成员缺失/装不上时整套装**不可用**并说明；`false` = 可缺失，套装标记"部分可用" |
| `members[].enabled` | 否，默认 `true` | 应用套装时该成员是否被启用（进入 `dsh.profile.bundles`） |
| `members[].when.platforms` | 否 | 取值 `win32/darwin/linux/wsl…`；当前宿主不在其中则**跳过**并在计划里显示"此平台不可用"。**不支持 arch** |
| `members[].role` | 否 | `workbench / domain / tool`，只用于展示与推荐 |
| `nav[]` / `actions[]` | 否 | 模板级入口与动作；`workbench` 指向成员名，用来把动作归属到能执行它的插件 |
| `capabilities` | 否 | 给 Agent 读的一段说明（进入 §8 的套装提示） |
| `audience` | 否 | 推荐用（`roles` 与用户画像匹配，`tools` 提示使用场景） |

#### 4.2.2 缺省派生（模板作者不写也能用）

`template` 里没写 `nav/actions/capabilities` 时，市场客户端按 §7.3 的规则从成员插件的包清单 `dsh.suitability`（§4.4）里取默认值。这样**现有插件不改也能进模板**，`vyra-media-desk` 这类已经写好的工作台会自然贡献入口与能力。

### 4.3 UserSuite（用户工作台）与漂移规则

```jsonc
// ~/.dsh/workbench-suites/suites/my-writer.json
{
  "schema": "vyra.suite/1",
  "id": "my-writer",
  "title": { "zh": "我的写作台" },
  "description": { "zh": "在创作者模板上删掉剪辑，加了录屏。" },
  "origin": { "kind": "template", "name": "dsh-vyra-suite-creator", "templateVersion": "0.1.0" },
  "dirty": true,                       // 用户改过 → 模板更新不再自动套用
  "members": [ /* 同 template.members，多了 addedAt / source 字段 */ ],
  "nav": [], "actions": [], "capabilities": { "zh": "…" },
  "createdAt": "2026-12-01T12:00:00Z",
  "updatedAt": "2026-12-01T13:05:00Z"
}
```

**漂移规则（R5 的核心）**：

- 模板只做**克隆**：安装时把模板写成一份 UserSuite（`origin` 记下来源与模板版本，`dirty=false`）。
- 用户/Agent 任何改动把 `dirty` 置 `true`。
- 模板发布新版本时：
  - `dirty=false` 的套装，市场在**下次打开时提示**"该模板有新版本：新增 1 个、移除 0 个、启用变化 2 处"，由用户点"更新"才应用（**不静默覆盖**）；
  - `dirty=true` 的套装**永不自动更新**，只显示差异与"按模板重置"按钮（重置前二次确认）。
- 用户删掉自己的套装不影响模板；模板从索引里消失时，套装照常可用（`origin` 缺失只丢"更新"能力）。

### 4.4 插件侧元数据：`dsh.suitability`

给工作台化插件一个**可被发现**的声明，让市场/Agent 在组套装时知道"这个插件是什么、能提供哪些入口与动作"。放在 `package.json` 的 `dsh` 下新增键：

```jsonc
{
  "dsh": {
    "bundle": { "patch": "./cordis.patch.yml" },
    "suitability": {
      "schema": "vyra.workbench/1",
      "kind": "workbench",                       // workbench | domain | tool
      "scene": { "zh": "自媒体", "en": "Creator" },
      "nav": [ { "id": "media-desk.home", "label": { "zh": "灵感", "en": "Ideas" } } ],
      "actions": [ { "id": "capture-idea", "label": { "zh": "记一个灵感" }, "command": "media-desk.capture" } ],
      "capabilities": { "zh": "把一句话扩写成脚本、出封面和分镜、安排发布时间。" },
      "requires": { "services": ["webServer"], "settings": ["media-desk.imageKey"] }
    }
  }
}
```

- 宿主**忽略**这个键（白名单解析，见 §2.1）；只有市场与套装记录包读它。
- `nav[].id` 必须是**真实存在的 UI 座位 id**（`sidebar.panellist` 行 id 或 `main` key），否则市场在计划里标"入口可能失效"而不是假装能用。
- `actions[].command` 指向一个**已注册的 command** 或该插件暴露的 Agent 工具；指不到就降级为"打开面板"。

### 4.5 套装记录包：`dsh-vyra-suite-<id>`

每个套装在应用时生成（并安装）一个**记录包**，作用只有三件事：让宿主认识"这是一套工作台"、让官方插件页不显示它、让 Agent 能一眼看到套装成员。

```jsonc
// ~/.dsh/workbench-suites/packages/dsh-vyra-suite-creator-local/
// package.json
{
  "name": "dsh-vyra-suite-creator-local",
  "version": "1.0.0",
  "private": true,
  "description": "工作台套装「自媒体创作工作台」（由插件市场生成，勿手改）",
  "dsh": {
    "bundle": { "patch": "./cordis.patch.yml", "listedByDefault": false },
    "suite": {
      "schema": "vyra.suite/1",
      "id": "my-creator",
      "title": { "zh": "自媒体创作工作台" },
      "members": ["dsh-vyra-media-desk", "dsh-vyra-file-manager", "dsh-ffmpeg"],
      "updatedAt": "2026-12-01T12:00:00Z"
    }
  }
}
// cordis.patch.yml —— 空补丁：不插入任何行，只占一个 bundle 位
[]
```

为什么需要它（而不是只写 JSON）：

1. `listBundles()` 里出现一个**带名字、带 id、带成员列表**的 bundle，Agent 用宿主工具就能发现"这台机器上有哪些工作台"（不必知道我们的私有路径）。
2. 借 `dsh.profile.bundles` 保存"当前启用哪几套"（**与宿主天然一致，不用自己维护第二份状态**）。
3. `listedByDefault: false` 让它不出现在官方插件页的默认列表里。

**代价（必须在计划里处理）**：每套记录包都要走一次 `installBundle`，有 HMR 时安装立即生效、没有 HMR 时 `restart-required`。**路径必须传绝对路径**：宿主 `installBundle` 对相对路径按调用方进程的 cwd 解析（`plugin-manager/src/index.ts` 的 `@param spec` 注释原文如此），套装服务不能依赖"当前目录恰好是 profile 目录"。见 §5.4 的取舍。

---

## 5. 生命周期与状态机

### 5.1 状态

```
        ┌────────────── 市场模板（只读） ──────────────┐
        │                                            │
        ▼ 安装模板（克隆 + 依赖安装 + 记录包）            │ 自定义
   [未安装] ────────────────────────────▶ [已安装·未启用] ⇄ [已安装·启用中（当前工作台）]
        ▲                                     │    ▲                   │
        │ 卸载                                │切换│                   │切换
        └─────────────────────────────────────┘    └───────────────────┘
```

一个套装在任一时刻是：`not-installed` / `installed-off` / `active`（**同时最多一个 `active`**，见 §6.3）。

### 5.2 安装（模板 → 我的工作台）

计划阶段（纯函数，不产生副作用，先把计划给用户/Agent 看）：

1. **解析成员**：模板成员 → 索引条目（跨源按 `buildBundleIndex` 已有的身份规则匹配：包名/scope 短名/仓库+目录/别名）。
2. **分类每个成员**：`already-installed`(skip) / `installed-needs-update` / `needs-install` / `not-in-market`（模板引用了找不到的包 → 按 `required` 决定阻断或降级）/ `platform-skip`。
3. **依赖闭包**：成员之间的 `dependencies`（若声明）展开，避免"装了 A 却没装 A 依赖的 B"。宿主不提供包依赖列表 → **只认索引里声明的 `dependencies` 或 `dsh.suitability.dependsOn`**，缺省视为无依赖。
4. **冲突检测（精确规则）**：
   - **同包名不同源**：同一个 npm 包名被两个成员以不同记录源（镜像/不同 commit）声明 → 选**已安装的那一份**；未安装时选模板里排序靠前者，并把这一项标成警告；两者版本不同则按较高版本。
   - **面包名冲突**：套装生成的记录包一律 `dsh-vyra-suite-<id>`，`id` 由服务端生成（`^[a-z0-9][a-z0-9-]{1,39}$`），全库唯一，因此不会撞名；用户/Agent 不能指定记录包名。
   - **座位 id 冲突**：两个成员的 `dsh.suitability.nav` 声明了同一个座位 id（`sidebar.panellist` 行 id 或 `main` key）→ **阻断**，计划里列出冲突的两方，让用户移除其一（自动解冲突留到阶段 B）。
   - **平台**：成员 `when.platforms` 不含当前宿主 → 从安装订单中剔除，标 `platform-skip`（不算错误）。
5. **生成订单序列**：`remove(旧名)` → `install/update` → `setBundleEnabled(t)→true` → `install(记录包)` → `setBundleEnabled(记录包)→true`。每条订单进市场的既有 `runner` 队列。

执行阶段：**复用市场的 `runner`**（已有：串行、可取消、进度、日志、toast）。差异只在订单构造与完成态汇总（"这套工作台还差 1 个插件：dsh-ffmpeg（网络失败）"）。

### 5.3 卸载

按顺序：`setBundleEnabled(记录包, false)` → `removeBundle(记录包)` → 对每个候选成员执行 **GC 判定**：

```
卸载成员 M 的条件：
  1. M 是被"克隆来源模板"或用户手动加入的（UserSuite 里记 source）；
  2. 没有任何其它 UserSuite 的 members 包含 M；
  3. M 不是任何 DSH 内置/官方 bundle，不是市场自己，不是用户明确标记"保留"的插件；
  4. 用户确认对话框里逐项可见、可勾掉（默认全勾）。
```

补充规则：因 §6.3(b) 被停用的成员仍保留在任何 UserSuite 的 `members` 里，因此条件 2 天然成立——**被另一套工作台引用的插件不会被这套的卸载带走**。

逐条 `removeBundle`；失败的（`stop-profile`、`not-removable`）如实报告"需要重启后重试"。

### 5.4 取舍：记录包是否值得

| 方案 | 好处 | 代价 | 结论 |
|---|---|---|---|
| **A. 记录包（本文推荐）** | 与宿主 bundle 列表天然一致；Agent 可用宿主工具发现工作台；`dsh.profile.bundles` 直接就是"启用中的套装" | 每套装一次 `installBundle`（HMR 下即时、无 HMR 需重启）；多一个可被用户误删的包目录 | 采用；记录包**重建成本为零**（本地目录，失败可一键重建） |
| B. 纯 JSON 状态（`state.json`） | 零安装成本 | 宿主不知道工作台的存在；`dsh.profile.bundles` 与自建状态两份真相，易漂移（`vyra-agent-manager` 已踩过这个坑） | 不采用 |
| C. 只有模板、不落盘 | 最省 | 用户无法自定义（R4 不满足） | 不采用 |

记录包安装放在**队列末端**，失败不回滚已装的成员（只报告"成员已装好、工作台记录未建立，点"重建"重试"）——因为插件本身才是用户要的东西，记录包只是索引。

---

## 6. 推荐与"切换"语义

### 6.1 模板推荐（R2）

第一版**不做黑盒推荐**，做**可解释的规则推荐**：

1. **冷启动**：市场"工作台"页按场景分组展示全部模板，置顶"入门三件套"（免费模型 + 文件管理 + 市场）。
2. **上下文信号（只用本地、不上传）**：
   - 已装插件 → 模板覆盖率（已装比例 ≥ 60% 的模板显示"你已经有 4/6 个了"）；
   - 平台（`process.platform`）→ 过滤 `when.platforms`；
   - 最近使用过的面板/工作台（若已有使用统计）→ 排序加权。
3. **Agent 侧推荐**：用户问"我该装什么"，Agent 通过 `suite_list` / `suite_preview` 读取模板与本地状态后给建议（§8）。
4. 推荐结果**永远展示依据**（"因为你在 Windows 上、已经装了文件管理"），不做无法解释的排序。

### 6.2 自定义（R4）

用户在工作台页能：

- **从模板新建**（"克隆模板"）或**空白新建**；
- 加插件（从市场搜索添加）、减插件、改名/描述、排序、标记必选/可选、勾选"应用时启用"；
- 调整入口/动作（从成员插件声明的 `nav`/`actions` 里挑选）；
- **导出/导入 JSON**（一份可分享的套装文件，`schema` 校验后才接收）；
- **删除**（二次确认，并提示会触发 §5.3 的 GC）。

全部改的是 UserSuite 文件（`~/.dsh/workbench-suites/suites/<id>.json`），**不直接改 `dsh.profile.bundles`**——启用集只在"应用/切换"时写，避免用户编辑时把机器搞成半开状态。

### 6.3 "切换"到另一套工作台的语义（R3 的关键决策）

**定义**：切换 = 让"新套装的全部 `enabled` 成员进入 `dsh.profile.bundles`"，**同时**让"旧套装独有的成员退出启用"（并可选卸载）。

四种可选策略，默认 **(b)**：

| 策略 | 行为 | 适用 |
|---|---|---|
| (a) 纯增量 | 只启用新套装，旧的不停用 | 想要"全都要"的进阶用户 |
| **(b) 停用不卸载（默认）** | 旧套装独有成员 `setBundleEnabled(false)`，文件保留；再切回来不需下载 | 大多数用户，快且可逆 |
| (c) 卸载独有成员 | (b) + GC 卸载 | 磁盘紧张；需要 HMR 或重启 |
| (d) 完全替换 | 卸载所有非新套装成员（含用户自己装的） | **禁止**，除非用户逐项勾选 |

实现细节：

- 共享成员（两套都有的）**不动**，避免无意义的重启；
- 被保护插件（`readOnlyReason === 'management-required'`，如市场自己）**跳过并标注**"这个插件负责插件管理，不能停用"；
- 记录包也一起切（旧的记录包 `setBundleEnabled(false)`、新的 `true`），这样 `dsh.profile.bundles` 就准确表达"当前工作台"；
- 没有 HMR 的宿主：这组操作全部 `restart-required`，界面聚合为**一次**重启提示（不是 N 条）；
- 有 HMR 的宿主：即时生效，但激活新工作台的面板（`ctx.layout.selectPanel`）只在**面板已注册**时才调用，否则退回"请手动打开"。

### 6.4 与应用互斥的边界

- 市场插件自身**不可被套装停用**（宿主会拒），市场是"货架"，不属于任何工作台。
- `vyra-dsh-console` 同理（它的 `readOnlyReason` 由 `PROTECTED_PLUGINS` 决定），套装只能把它列为成员但**不能靠套装关掉它**。

---

## 7. 架构与模块

### 7.1 组件

```
┌──────────────────────────── 插件市场（dsh-vyra-plugin-market，client.js，Web 侧）───────────┐
│  新增 "工作台" 视图（segmented: 市场 / 工作台 / 已安装）                                       │
│   ├─ TemplateShelf      模板货架（场景分组、推荐依据、一键安装）                                │
│   ├─ SuiteWorkbench     我的工作台（成员编辑、排序、启用开关、应用/切换/卸载/导出）                │
│   └─ suite 纯函数层     planSuite / diffSuite / templateOf / gcCandidates / 校验 schema        │
│  复用：runner 队列、buildBundleIndex、planBulk/orders、toast、restartBridge                     │
└──────────────────────────────────────────────────────────────────────────────────────────────┘
        │ 读写用户套装数据（HTTP，见 §7.2）           │ 安装/启停/卸载（既有 remote.pluginManager）
        ▼                                          ▼
┌────────────── 套装数据服务（Host 侧，新的小插件，暂名 dsh-vyra-suite-store）───────────────┐
│  /vyra-suite/api/*：list / get / put / delete / import / export / state / templates（缓存）     │
│  存储：~/.dsh/workbench-suites/{suites/*.json, state.json, packages/<record>/…}                │
│  校验：schema、成员存在性、id 白名单、路径逃逸（禁绝对路径/..）、大小上限                        │
│  安全：loopback/绑定地址校验（照抄 console 的 fence 思路）+ 写操作要求 CSRF 式的同源校验         │
│  托管 Agent 工具 suite_list / suite_get / suite_preview / suite_apply + 技能 + 系统提示段        │
└──────────────────────────────────────────────────────────────────────────────────────────────┘
```

**为什么不把数据服务塞进市场插件**：市场插件目前是**纯 Web 侧**（`index.js` 只有 11 行，`cordis.patch.yml` 只一行），把 Host 半塞进去会让"市场"从 1 个 bundle 变成"有端点的服务"，故障面完全不同；而且套装数据要跨客户端消费（Agent、未来的 CLI、桌面端），单独成包更干净。

**为什么不动宿主**：三条需求（安装/切换/卸载/自定义/Agent 配置）**在现有 API 上全部可实现**（见 §5、§6）。改宿主（如批量原子 `applySuite`）只在**第二阶段可选**：当套装成员 ≥ 8 个、重启代价显著时，再向 DSH 提一个 `pluginManager.applyBundleSet()` 的补丁提案。

### 7.2 HTTP 接口（套装数据服务）

| 方法 | 路径 | 作用 |
|---|---|---|
| `GET` | `/vyra-suite/api/state` | 返回 `{ suites: [id…], active: id|null, templatesFetchedAt }` |
| `GET` | `/vyra-suite/api/suites` | 全部 UserSuite（不含成员的大 payload 时只给摘要，`?full=1` 给全量） |
| `GET` | `/vyra-suite/api/suites/<id>` | 单个 UserSuite |
| `PUT` | `/vyra-suite/api/suites/<id>` | 新建/替换单个 UserSuite（校验后原子写） |
| `DELETE` | `/vyra-suite/api/suites/<id>` | 删除单个 UserSuite（不卸载插件） |
| `POST` | `/vyra-suite/api/suites/import` | 导入 JSON（`schema` 校验 + 冲突重命名） |
| `POST` | `/vyra-suite/api/apply` | 写 `state.active`（真正的启停由市场客户端通过 `pluginManager` 执行） |
| `GET` | `/vyra-suite/api/templates` | 代理/缓存索引顶层 `suites`（区域线路与市场一致） |
| `POST` | `/vyra-suite/api/record` | 生成/重建记录包目录（内容来自 `state.json` 与 `suites/*.json`） |

约束：**单一前缀** `/vyra-suite/api`（宿主重复路径直接抛错）；请求体上限 256 KiB；路径参数走 `encodeURIComponent`；所有写操作要求 `content-type: application/json` + 同源 `Origin` 校验。

### 7.3 入口与动作的发现（工作台内部长什么样）

- **入口（nav）**：市场客户端不自己造侧栏行。它读每个成员的 `dsh.suitability.nav`，这些座位由**成员插件自己**注册（`sidebar.panellist` / `main`）。市场只做两件事：
  1. 在"工作台"页列出这些入口并支持"打开"（`ctx.layout.selectPanel(panelId)`，未注册则提示"这个插件的面板没装或没启用"）；
  2. 在应用套装时，通过成员插件的**启用状态**间接决定入口是否出现（未启用 → 插件不注册 → 侧栏没有那一行）。
- **动作（actions）**：超出"打开面板"的动作（如"记一个灵感"）必须有可调用的落点。第一版**只支持** `action.command` 为一个已注册命令，或 `action.tool` 为一个 Agent 工具名；两者都没有的，卡片显示"在面板里操作"并跳转到面板。**不做**凭空执行。

### 7.4 Client 插件与后端插件的关系

- 市场 `client.js` 通过 `fetch('/vyra-suite/api/…')` 读写套装数据；`remote.pluginManager` 只负责安装/启停/卸载（身份与现在一致）。
- 套装数据服务可能**尚未安装**（新用户的第一台机器上通常如此）。此时工作台视图进入**降级只读模式**：展示索引里的模板货架 + 每个模板的一键安装，隐藏"自定义 / 切换 / 导出"。安装任何插件后，工作台页顶部出现一句"装上「工作台套装服务」即可自定义与切换"，一键安装路径即本条。
- 套装数据服务**独立成包**，与市场同一仓库、同一安装源，各自可停用；它不依赖市场插件，市场插件也不依赖它。

---

## 8. Agent 通道（R6）

### 8.1 Agent 工具（Host 侧）

| 工具 | 输入 | 输出 | 权限 |
|---|---|---|---|
| `suite_list` | 无 | 模板列表（含"已装比例"）+ 本地套装列表（含 active） | 只读 |
| `suite_get` | `id` | 一个 UserSuite 全量 | 只读 |
| `suite_preview` | `{ template?, suite?, changes? }` | **变更计划**：新增成员/移除成员/启用变化/冲突/平台跳过/需重启 | 只读（纯函数） |
| `suite_apply` | `{ id, changes, confirm }` | 写入后的 UserSuite + 差异 + 需要用户确认的提示 | **写** |

`suite_apply` 的规则：

- 必须先 `suite_preview` 拿到 plan；`confirm != true` 时**只返回计划不写盘**（与 `plugin_manager` 需要批准的思路一致）；
- 只允许改**用户自己的工作台**（`origin` 或 `custom`），**不允许写索引模板**；
- 允许的变更：加/减成员、改启用标记、改名/描述、调整 nav/actions 的子集；
- **不允许**：删除用户没点名的工作台、关闭市场/记录包自身、写绝对路径、绕过 schema。

Agent 加插件的入口：先 `plugin_market`/`vyra-market search` 找包，再 `suite_preview` 里带上 `{op:"add", name, spec}`，用户批准后 `suite_apply`。

### 8.2 Agent 技能（随市场/服务发布）

新增技能 `workbench-suites`（放进索引与包内 `skills/`），内容：

1. 先 `suite_list`；用户说"换工作台/加/删/改"时用 `suite_preview` 出计划再写；
2. 组套装时优先选 `dsh.suitability.kind == "workbench"` 的插件，`tool` 类只作为补充；
3. 每次写操作都要把**差异**用一两句话讲清楚（增/减/启停/重启）；
4. 不知道选哪个插件时，先按场景关键字在 `plugin_market` 里搜，**不要凭印象编包名**。

### 8.3 当前工作台注入系统提示

记录包处于 active 时，套装数据服务用 `ctx.systemPrompt.section({ name: 'vyra-suite:active', order: …, text })` 注入一段（示例）：

```
【当前工作台：自媒体创作工作台】
成员：自媒体工作台（dsh-vyra-media-desk）、文件管理（dsh-vyra-file-manager）、音视频处理（dsh-ffmpeg）
可帮你做：把一句话扩写成脚本；按你的风格出封面和分镜；把素材拼成成片；安排发布时间。
用户提到"这个工作台能干什么"时，按上面回答；想做上面之外的事，先建议切换到合适的工作台或加装插件。
```

约束：段落**短**（≤ 400 字），只在 active 时存在，套装切换时通过 `ctx.effect` 重算；不注入成员的完整清单（用工具按需查）。

---

## 9. 工作台化改造范围（R1）

阶段 A 只做**框架**（市场套装 + 数据服务 + Agent 通道）。阶段 B 再按级改造插件，顺序如下（每批做完单独验收，再进下一批）：

| 批次 | 插件 | 目标形态 | 验收 |
|---|---|---|---|
| B1 | `vyra-dsh-console` | 「运行状态」工作台（模型/插件/MCP 健康度 + 常用动作），而不是一堆设置页 | 首页 3 秒内回答"现在哪里不对" |
| B1 | `vyra-skill-mcp-manager` | 「能力仓库」工作台（已装技能/MCP + 聚合市场 + 一键启用） | 从"缺能力"到"装好并用上"一条路径 |
| B2 | `vyra-agent-manager` + `vyra-agent-cli-manager` | 「我的智能体」工作台（建/改/测/换 CLI 模型） | 一个界面完成"造一个能用的 agent" |
| B2 | `tool-usage-stats` | 「体检」工作台（失败最多的工具 + 一键复制取证 + 建议） | 从"工具老失败"到"拿到可粘贴的证据" |
| B3 | `vyra-file-manager` | 在面板内加**会话动作**（把文件引用成上下文/交付物），并声明 `suitability` | 从面板到会话不换页 |
| B3 | 其余 domain 插件 | 只补 `dsh.suitability`（kind/scene/nav/actions/capabilities），不改交互 | 能被模板与 Agent 正确引用 |

**阶段 B 的判定标准**：一个插件"成为工作台"，必须同时满足 —— ① 有用户可点进的入口；② 有 ≥ 3 个业务动作，且动作之间有先后关系（是流程不是清单）；③ 有面向 Agent 的 capabilities 说明。

---

## 10. 数据与信任边界

| 风险 | 处置 |
|---|---|
| 模板是第三方内容（索引由发布者声明） | 与现有市场一致：模板只声明包名与 spec，装什么由用户确认；卡片显示来源索引 |
| Agent 写套装 | `suite_apply` 需要 `confirm`，且只能改用户自己的工作台；写前必须 `preview` |
| HTTP 端点被同机他应用调用 | 绑定地址校验（loopback / 实际 bind host）+ `Origin` 同源校验 + 写操作 JSON content-type；**不存任何凭据** |
| 导入被污染的 JSON | schema 校验、成员名限定在「市场已知条目 ∪ 已装 bundle」、字段长度上限、拒绝绝对路径与 `..` |
| 记录包被用户手改/删除 | 只信 `state.json` 与 `suites/*.json`，记录包是**派生物**，可一键重建；启动时做一次一致性检查并给出"修复"按钮 |
| 套装引用了幽灵包（索引里找不到） | `required` 成员阻断并说明；可选成员降级并显示"该成员未找到" |

---

## 11. 各阶段范围

### 阶段 A（本次计划的对象，仅框架）

1. 索引 `docs/index.json` 顶层 `suites[]` + `scripts/market-manifest.ts` 增加模板定义与构建校验（成员必须存在、schema 合法）。
2. **首个模板 + 记录包形态**：`vyra-suite-starter`（入门三件套，§11.2）；记录包只携带身份与成员列表（§4.5），由服务在应用套装时生成，索引里**不**单独发布一个记录包。
3. `plugins/vyra-plugin-market`：新增"工作台"视图（模板货架、我的工作台、计划预览、应用/切换/卸载/导出），复用既有 runner 与匹配层。
4. 新插件 `dsh-vyra-suite-store`（Host）：数据服务 + Agent 工具 + 技能 + 系统提示段 + 记录包生成。
5. 测试：纯函数单测（plan/diff/gc/schema）、渲染检查（新视图注册与交互）、端到端（用桩 remote + 临时 home 验证 install/skip/remove 订单顺序）。
6. README 与市场文档更新；`check:installable`、`verify` 全绿。

### 不在阶段 A

- 宿主改造（`pluginManager` 批量原子操作）—— 仅作为第二阶段提案；
- 真正的推荐算法（只用可解释规则）；
- 插件的"工作台化"重写（阶段 B）——本设计只定标准与顺序；
- CLI（`vyra-market` 加 `suite` 子命令）——可在阶段 A 末顺带，但不阻塞。

### 11.2 首个模板（`vyra.suite/1`，放进 `docs/index.json` 的 `suites[]`）

阶段 A **只上这一套**，用来把"模板 → 克隆 → 自定义 → 切换"整条链路跑通；开发 / 办公两套等阶段 A 验收后照同一形态追加（不改代码，只加数据）。

| 成员 | 角色 | 必选 | 应用时启用 | 备注 |
|---|---|---|---|---|
| `dsh-vyra-free-model` | tool（模型底座） | ✅ | ✅ | 没有可用模型时 DSH 无法对话，所以必选 |
| `dsh-vyra-file-manager` | domain | ❌ | ✅ | 右侧栏文件与素材浏览 |
| `dsh-vyra-plugin-market` | tool（货架） | ✅ | ✅ | 市场自身受保护，只能装不能靠套装停用 |

- `nav`：`files.workspace` → 文件面板（`main` key `vyra-file-manager` 对应的座位由该插件注册）。
- `actions`：`browse-market`（打开市场的工作台页）、`open-files`。
- `capabilities`：一段"这套是入门工作台：能对话、能找插件、能看工作区文件"的说明。
- **无障碍**：成员全部来自已发布插件，`required` 只有"免费模型 + 市场"两个，即便文件管理装不上，套装仍可用（标"部分可用"）。

### 11.3 阶段 A 需要新建/改动的文件（预估）

| 文件 | 动作 |
|---|---|
| `plugins/vyra-plugin-market/client.js` | 新增工作台视图与纯函数；现有 segmented 从 `市场 / 已安装` 扩为 `市场 / 工作台 / 已安装` |
| `plugins/vyra-plugin-market/test.mjs`、`render-check.mjs` | 新增用例（视图注册、计划纯函数、降级只读模式） |
| `plugins/dsh-vyra-suite-store/`（新包） | `index.js`、`lib/store.js`、`lib/schema.js`、`lib/routes.js`、`lib/tools.js`、`cordis.patch.yml`、`skills/workbench-suites/SKILL.md`、`package.json`、`README.md`、`test/` |
| `scripts/market-manifest.ts`、`docs/index.json`、`docs/index-github.json` | 模板定义与索引重建（双区域索引都要带 `suites`） |
| `docs/**` | 本文 +（评审后）实施计划 |

> `vyra-suite-starter` **不新建包**：模板是索引里的数据，记录包由服务在应用套装时生成（§4.5）。

---

## 12. 评审中仍然开放的事项

用户已在第二轮确认了 §12 原先列出的 5 个问题，结论如下（已写入正文，不再讨论）：

| 原问题 | 结论 | 落在哪一节 |
|---|---|---|
| 记录包是否安装 | **安装**（A 方案）；派生物，可一键重建 | §4.5、§5.4 |
| 切换默认策略 | **(b) 停用不卸载**；不做"纯增量"设置项 | §6.3 |
| 首套模板 | 阶段 A 只上"入门三件套"，开发/办公随后按数据追加 | §11.2 |
| 数据服务是否独立成包 | **独立包** `dsh-vyra-suite-store` | §7.1、§7.4 |
| 阶段 B 首批改造谁 | `vyra-dsh-console`、`vyra-skill-mcp-manager`，顺序见 §9 表 | §9 |

剩下这些是实现前需要你知道、但**不影响架构**的点，实施计划里会各出一条任务：

- 记录包安装后，`listBundles()` 会多出 `dsh-vyra-suite-*` 条目；市场"已安装"页需要给它们一个专属标签（否则用户会以为是普通插件）。
- `docs/index-github.json`（海外索引）由构建脚本生成，模板数据要同步进两个区域索引，`verify:index` 会校验两边一致。
- 系统提示段落由套装服务注入；若套装服务被用户停用，段落随之消失（这是**预期行为**，不是 bug）。

---

## 附录 A：与宿主能力的对齐表（评审用）

| 需求 | 宿主提供 | 本设计怎么用 |
|---|---|---|
| 安装一组插件 | `installBundle(spec, {enabled, saveExact, registry, requestId})` | 市场 `runner` 逐条派发（已有） |
| 判断是否已装 | `listBundles()`（`installed`/`version`/`enabled`/`availability`/`readOnlyReason`） | `planSuite` 分类，不盲装 |
| 更新 | `updateBundle` 仅对同目录另一 commit 的包有效 | 按 `alignUpdateSpec` 已有规则；其余走"卸载+按新 spec 装"（已有 `orders`） |
| 一键切换 | `setBundleEnabled(name, bool)` | 切换 = 对启用集做差集（§6.3） |
| 卸载 | `removeBundle(name)` | GC 判定后逐条（§5.3） |
| 取消长任务 | `cancelInstall(requestId)` + `waitForInstall` | 复用市场 runner 的取消 |
| Agent 发现工作台 | `listBundles()` 里的记录包（`dsh.bundle.suite`） | §4.5 |
| Agent 操作 | `pluginManager` 写操作需 `danger-full-access`/批准 | `suite_apply` 的 `confirm` 与之一致 |
| 注入"当前工作台" | `ctx.systemPrompt.section` | §8.3 |

## 附录 B：术语

- **模板（Template）**：索引里的推荐组合，只读；市场货架。
- **用户工作台（UserSuite）**：从模板克隆或空白新建、由用户和 Agent 共同维护的那一份。
- **记录包（Record bundle）**：由用户工作台生成的本地 bundle 目录，只携带身份与成员列表。
- **启用集（Enabled set）**：`package.json` 中 `dsh.profile.bundles` 的列表，宿主用它决定哪些 bundle 层生效。
- **切换**：让启用集从旧套装变为新套装，默认"停用不卸载"。
