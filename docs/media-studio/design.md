# 内容决策 · 技术设计

> **面板名：内容决策**（`dsh-vyra-media-desk` 是「自媒体工作台」，负责生成；本插件负责决策）

> 插件 `dsh-vyra-media-studio` · 配套 [requirements.md](requirements.md) · 可交互原型 [prototype/index.html](prototype/index.html)
> 2026-12-06 · 所有宿主能力均已在本机安装版上核实

---

## 1. 为什么这样选型（承接调研）

| 参照物 | 它最强的地方 | 我们吸收什么 |
|---|---|---|
| **Easel** | 五段工作流 + 画像驱动 + 归因沉淀 | 主线结构、归因回写画像 |
| **xiaohongshu-ops-skill** | 知识库按用途分目录 + Source Brief 三行 | 资产库分四类、拆解产出三行摘要 |
| **AIWriteX** | 把爆款形态做成可选的「场景资产」 | 角度 Angle 资产化 |
| **media-desk** | 人物库 `people` + 角度库 `angles` + 成稿流水线 | 派工回收、资产语义对齐 |
| **Agent Reach** | 14 个渠道的读写能力，零 API 费 | 发现层直接接入，不自研 |

**我们只占一层**：策划与归因（决策层）。发现靠 Agent Reach、生成靠 media-desk、发布靠用户。

---

## 2. 包结构

```
plugins/vyra-media-studio/
├── package.json            dsh.bundle.patch + dsh.client
├── cordis.patch.yml
├── index.js                apply(ctx, config)
├── icon.svg
├── locale/{zh,en}.json
├── docs/DETAIL.md
├── lib/
│   ├── domain.js           defineDomain（11 表）
│   ├── store.js            领域句柄：语义化读写 + 引用收集
│   ├── rules/              纯函数（界面与工具共用）
│   │   ├── account.js      定位句、支柱、事实
│   │   ├── idea.js         三格校验、编号、悬空引用
│   │   ├── teardown.js     五层校验、结构模型推导
│   │   ├── draft.js        状态机、钩子校验
│   │   ├── publish.js      六步、标签、发布前检查
│   │   ├── attribution.js  漏斗诊断、基线、回写计划
│   │   └── assets.js       受众/角度/钩子/系列校验与引用清理
│   ├── bridge/
│   │   ├── agent-reach.js  spawn CLI 适配器
│   │   └── media-desk.js   派工 / 回收
│   ├── tools.js            Agent 工具
│   ├── routes.js           /api/media-studio/*
│   └── prompt.js           系统提示段
├── client/                 React 半片（页面与自写控件）
├── preset/skills/media-studio/SKILL.md
└── test/*.test.mjs
```

---

## 3. 数据层

### 3.1 用 SQLite，但走「后端可插拔」而不是直连

用户要求用 SQLite。DSH 的存储层本身就是**后端可插拔**的：

```js
StorageBackend.kv.open(descriptor) → KvUnit
  KvUnit: loadAll / putRecord / deleteRecord / deleteRecords / setGlobal / close
```

所以我们**不自建一套存储抽象**，而是实现一个 `sqlite` 后端：

```
领域代码（12 张表）
   │ ctx.storageDomain.open(spec)
   ▼
我们的 sqlite 后端（lib/backend/sqlite.js）
   │ node:sqlite（Electron 44 内置，零依赖）
   ▼
~/.dsh/storages/media_studio.db（WAL）
```

**已实测**：`node:sqlite` 的 `DatabaseSync` 在 DSH 运行时（Node 24.21 / Electron 44.7）可用，不需要 `better-sqlite3`，不需要编译。

好处：
- 业务代码不感知存储，想换回 JSON 后端不用改一行
- 数据真在 `.db` 里，可用任何 SQLite 工具查看
- 不动 DSH 原生与第三方插件的存储

表结构（后端内部）：

```sql
CREATE TABLE _unit    (key TEXT PRIMARY KEY, value TEXT NOT NULL);   -- version / global
CREATE TABLE records  (tbl TEXT NOT NULL, key TEXT NOT NULL, body TEXT NOT NULL,
                       PRIMARY KEY (tbl, key));
CREATE INDEX idx_records_tbl ON records(tbl);
```

必须遵守的契约：`loadAll` 返回每个声明表（可为空）、同名单元重复 open 拒绝、删除幂等、`deleteRecords` 单事务、关闭后调用报 `closed`、版本不符报 `version-mismatch`。实现见 [development-plan.md §1.3](development-plan.md)。

### 3.2 领域声明

```js
export const mediaStudio = defineDomain({
  name: 'media_studio',
  version: 1,
  layout: 'per-record',
  tables: {
    accounts:     domainTable(AccountSchema),
    personas:     domainTable(PersonaSchema),
    angles:       domainTable(AngleSchema),
    hooks:        domainTable(HookSchema),
    series:       domainTable(SeriesSchema),
    discoveries:  domainTable(DiscoverySchema),
    teardowns:    domainTable(TeardownSchema),
    materials:    domainTable(MaterialSchema),
    ideas:        domainTable(IdeaSchema),
    drafts:       domainTable(DraftSchema),
    publishes:    domainTable(PublishSchema),
    attributions: domainTable(AttributionSchema),
  },
})
```

> `trash` 也作为一张表（`trash: domainTable(TrashSchema)`），避免回收站逻辑散落。

### 3.3 核心 schema（节选）

```js
Account = {
  id, name, platforms[], positioning:{ who, situation, step },
  pillars:[{ id, name, personaIds:string[] }],
  tone, redLines:string[],
  facts:[{ id, text, origin:'manual'|'attribution', attributionId?, times, lastSeenAt }],
  createdAt, updatedAt
}

Persona = { id, accountId, name, role, situation, words:string[], pains:string[], tone, createdAt }
Angle   = { id, accountId, name, type:'scene'|'compare'|'demo', hook, fits:string[], uses }
Hook    = { id, accountId, text, attention:'situation'|'gap'|'verdict', supports, uses, best?:{ ctr } }
Series  = { id, accountId, name, goal }

Discovery = { id, accountId, channel, platform, url, title, author, excerpt, body,
              stats?, capturedAt, lastSeenAt, status:'new'|'torn'|'used'|'ignored', blockedReason? }

Teardown  = { id, accountId, discoveryId?, title, layers:{…五层…}, structureModel?, brief?, completedAt }
Material  = { id, accountId, personaId?, took, whoElse, worst, step, createdAt }
Idea      = { id, accountId, no, personaId, audience, problem, angleId?, angle,
              source:{ kind, ref? }, structureRef?, status, priority, seriesId?, notes, addedAt }
Draft     = { id, accountId, ideaId, title, hookIds:string[], body, coverRef?, deskId?,
              status, versions[], ab:[{ id, name, which }], updatedAt }
Publish   = { id, accountId, draftId, url, abId?, scheduledAt, steps[], tags?,
              firstHour?, day24?, variable?, comments:[{ text, kind }], publishedAt? }
Attribution = { id, accountId, publishId, rates, baseline:{…,source}, verdict,
                conclusion, archived?, writeBacks:[{ target, targetId, before, after, at }] }
Trash     = { id, kind, item, at }
```

### 3.4 读写层

```js
openStore(ctx) → {
  account, persona, angle, hook, series,
  discovery, teardown, material, idea, draft, publish, attrib, trash,
  collectReferences(kind, id),   // 删前：列出谁在引用
  cascade(kind, id),             // 级联进回收站
  changed(fn),
}
```

**关键**：`collectReferences` 是纯读，`cascade` 只做「移进回收站」，不做静默清理。

---

## 4. 规则层（纯函数，界面与工具共用）

| 模块 | 要点 |
|---|---|
| `idea.js` | `validateIdea` 三格；`nextNo` 不复用；`isDangling(idea, state)` 判断悬空引用 |
| `teardown.js` | `missingLayers` 返回缺失清单；`buildStructureModel` 由五层推导骨架 |
| `draft.js` | `canTransition(from,to)` 只允许 +1；`validateHook` ≤25 字 |
| `publish.js` | `checkSensitive(title+body)` 命中即拒；`validateTags` 三档各一条 |
| `attribution.js` | `huntFunnel`、`planWriteBack`（返回要写哪几处）、`undoWriteBack` |
| `assets.js` | 删除时清理引用：受众→选题/支柱；角度→选题；钩子→工单；系列→选题 |

**原则**：Agent 工具与 UI 都调这些函数，不存在「界面拦住了但 Agent 绕过」。

---

## 5. 发现适配器（Agent Reach）

Agent Reach 是 **CLI + Skill**，不是库。所以接入方式是 **spawn 子进程 + 解析输出**。

```js
// lib/bridge/agent-reach.js
probe()                      → { installed, version?, channels:[{name,tier,ready}] }
search(channel, query, opts) → [{ url, title, excerpt, author?, stats? }]
read(url)                    → { url, title, body, author?, stats? } | { blocked }
```

| 情况 | 处理 |
|---|---|
| 未安装 | `installed:false` + 安装指引；UI 显示「去装 Agent Reach」，不崩 |
| 需登录渠道 | 透传 CLI 提示；**不代登录、不存密码** |
| 抓不到 | 返回 `{ blocked }`，写入 `Discovery.blockedReason`，UI 明确显示原因 |
| CLI 变更 | 适配器隔离所有 CLI 细节；失败只影响发现功能 |

首期渠道：`xiaohongshu`（需登录）、`bilibili`、`web`；其余由 `probe()` 动态发现。

---

## 6. media-desk 握手

### 6.1 分工

- **我们**：决策（该写什么、为什么、写完之后学到什么）
- **media-desk**：生成（标题、正文、封面、配图、分镜、风格卡）

不自建编辑器的理由：成稿里的封面/配图/分镜是内容成品核心，自建约 15 人天且质量不保；握手约 3 人天。

### 6.2 握手协议

**派工**（写进 media-desk 的灵感墙，走它的 `applyOps`）：

```
{ op:'add_item', kind:'note', title, body: 写作包, tags:[account,'studio'],
  meta:{ studioDraftId, personaId?, angleId? } }
```

- `body` 是渲染好的**写作包**：三格 + 结构模型 + 钩子候选 + 红线
- `meta` 带回链，同时把受众/角度同步成 media-desk 的 `personaIds` / `angleId`

**回收**（读 media-desk 的 `state.items`）：

按 `meta.studioDraftId` 匹配 → 取回 `title / body / production.*` → 写进 `Draft`，
状态推进到 `draft` 或 `ready`。**幂等**：重复回收只覆盖不新建。

### 6.3 约束与降级

- **只读** media-desk 状态文件，**只通过它的 ops 通道写**，不直接改它的 JSON
- 单测守护：media-desk 的 `items` 结构变了，回收函数返回明确错误而非静默失败
- media-desk 不可用（卸载/改名）→ 派工跳过，`Draft` 走本机轻量编辑（只有标题与正文）

---

## 7. 归因与回写

### 7.1 计算

```
ctr = clicks/exposure;  completion = completions/clicks;  engagement = interactions/completions
```

基线取该账号历史同层均值；无历史用经验下界并标 `source:'heuristic'`。
「掉得最狠」= 相对基线缺失最大的一跳。

### 7.2 三条路径分开

```js
planWriteBack(attribution, { evidence, priority }) → WriteBack[]
```

| 目标 | 写到 | 影响范围 | 可观察处 |
|---|---|---|---|
| `evidence` | `Account.facts[]` | 未来所有选题的评分 | 画像页「学到的」列表 |
| `priority` | `Idea.priority` | 眼前排产 | 选题池排序（撤销后自动重排） |
| 都不选 | 只写 `Attribution` | 无 | 归因历史 |

**逐条撤销**：`writeBacks[]` 每条带 `before/after`，撤销精确反向，互不影响。

### 7.3 事实从哪来

1. 用户手写（最准）
2. 系统给建议，用户点「采纳」
3. **绝不自动写入**——画像必须可信

---

## 8. Agent 工具

| 工具 | 覆盖 |
|---|---|
| `media_account` | 读/改账号、加删事实 |
| `media_asset` | 受众/角度/钩子/系列的增删改查 |
| `media_discover` | 搜索/读链接/手动粘贴 |
| `media_teardown` | 读写五层、完成、生成结构模型与 Brief |
| `media_material` | 四问句取材 |
| `media_idea` | 增删改查、校验、优先级、批量 |
| `media_draft` | 派生、推进、加钩子、派工、回收 |
| `media_publish` | 发布前检查、登记、两轮数据 |
| `media_attribute` | 诊断 + 回写 + 撤销 |
| `media_trash` | 列出 / 恢复 / 清空 |

统一返回 `{ ok, data?, errors? }`，不抛异常。

---

## 9. HTTP 面

前缀 `/api/media-studio/*`，逐条精确注册：

```
GET  /state                      账号 + 计数 + 今日待办
CRUD /accounts /personas /angles /hooks /series
GET/POST /discoveries            含 { source:'paste' } 降级
POST /discoveries/probe          探测 Agent Reach
CRUD /teardowns  POST /teardowns/:id/complete
POST /teardowns/:id/split        按受众生成多条选题
CRUD /materials  CRUD /ideas  POST /ideas/bulk
CRUD /drafts     POST /drafts/:id/dispatch  POST /drafts/:id/collect
CRUD /publishes  POST /publishes/:id/check
CRUD /attributions  POST /attributions/:id/writeback  DELETE /attributions/:id/writeback/:wid
GET/POST /trash  POST /trash/:id/restore  DELETE /trash/:id
GET  /export     POST /import
```

约束：同源围栏先于读 body；body ≤ 256 KiB；错误 `{ error:{ code, message } }`；不返回栈。

---

## 10. 界面

| 页面 | 内容 |
|---|---|
| 今日 | 六段流程计数、今天该写/该发/该抄数、最近学到的事实、链路完整性 |
| 排产 | 周视图 + 待排队列 + 挑日期排期 |
| 发现 | 搜索/粘贴、线索表（抓取失败可见）、开拆解、直接变选题 |
| 拆解 | 左五层导航（带完成态）+ 右表单 + 结构模型与批量生成选题 |
| 选题 | 搜索/筛选/批量、七列表、校验、转工单 |
| 工单 | 五列看板 + 工单抽屉（钩子库/正文/系列/派工回收） |
| 复盘 | 漏斗、两轮数据、评论洞察、三条回写与逐条撤销 |
| 资产库 | 受众/角度/钩子/系列四个标签，各自 CRUD 与使用统计 |
| 画像 | 定位句、支柱、事实 |
| 回收站 | 恢复 / 彻底删除 |

UI 规则：只用 `--dsw-alias-*` 主题令牌；自写控件 `ms-` 前缀；资源全部 `ctx.effect`；不 require 宿主 UI 包。

---

## 11. 依赖与降级

| 依赖 | 必需 | 不可用时 |
|---|---|---|
| `ctx.storageDomain` | **是** | 插件不激活，明确提示 |
| `node:sqlite` | **是** | Electron/Node 内置；缺失时退到 JSON 后端（同一 `KvUnit` 接口） |
| Agent Reach | 否 | 只能手动粘贴，发现页显示安装指引 |
| media-desk | 否 | 派工跳过，走本机轻量编辑 |
| `ctx.llm` | 否 | AI 建议不阻塞任何流程 |
| 敏感词表 | 否 | 用内置简表；可接 `chinese-sensitive-words-mcp` |

---

## 12. 测试与验收

- **规则单测**：三格校验、状态机、漏斗归因、回写撤销、引用清理、发布前检查
- **存储测试**：写入持久、重启可读、坏数据被拒
- **桥接测试**：Agent Reach 未安装的降级；media-desk 结构变化的错误返回
- **端到端**：隔离 `DSH_HOME` 下跑完整一条：线索 → 拆解 → 选题 → 工单 → 发布 → 归因 → 回写 → 撤销

---

## 13. 工作量

| 阶段 | 内容 | 人天 |
|---|---|---|
| P0 | 领域 + 账号 + 四类资产 + 路由 + 画像页 | 4 |
| P1 | 发现 + 拆解 + 取材 + 选题池 | 7 |
| P2 | 工单 + 握手 + 发布 + 排产 | 7 |
| P3 | 归因 + 回写 + 评论洞察 | 5 |
| P4 | 回收站 + 导入导出 + A/B + 打磨 | 5 |
| **合计** | | **≈28** |

其中 media-desk 握手 3 人天，换来约 15 人天的生成能力。