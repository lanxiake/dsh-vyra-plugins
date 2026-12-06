# 技能与 MCP 管理器：聚合市场、Agent CLI、分类筛选

日期：2026-11-27
插件：`plugins/vyra-skill-mcp-manager`（包名 `dsh-vyra-skill-mcp-manager`）

## 背景与目标

技能市场和 MCP 市场目前都要用户先手动点来源 pill（`SkillHub / browse.sh /
ClawHub / skills.sh`；`MCP 官方 / LobeHub`）才出结果，和一个源挂了就没有反馈。
插件市场（`vyra-plugin-market`）已经做到聚合索引、跨源去重、卡片标来源，并且
配有 `vyra-market` CLI + 配套技能让 Agent 自己会用。

本次把技能与 MCP 市场对齐到插件市场那套，并补上三件顺带暴露出来的事：

1. 技能市场、MCP 市场改成聚合通道，用户不用再切源。
2. 新增 `vyra-skill` CLI 与配套技能，让 Agent 能搜索、安装、卸载、启停、
   打开目录，并管理已有技能与 MCP。
3. 「我的技能 / 我的 MCP」加中文分类筛选；技能卡片的「打开目录」改为「目录」。

明确不做：技能升级、MCP 升级。

## 现状（读码结论）

| 位置 | 现状 |
|---|---|
| `client.js` 技能市场 | 工具栏 4 个源 pill，`source` 状态决定查哪个源 |
| `client.js` MCP 市场 | 工具栏 2 个源 pill，`mcpSource` 决定 registry / lobehub |
| `market-host.js` `skills.search` | 走 `searchFromSources`，只查 `skillhub` + `curated` |
| `sources.js` | 有一整套真聚合（8 源、并行、`degraded` 上报、`ALL_SOURCES`），面板没用到 |
| `market-host.js` `mcp.search` | 单源；registry 与 lobehub 二选一 |
| 分类侧栏 | 只有市场标签页显示（`showSidebar = isMarket && …`） |
| 已装技能 | `listInstalledSkills` 只返回 `slug/name/description/whenToUse/dir/path/kind`，没有 `category` |
| MCP 列表 | registry 条目带 `category`，已装定义不带 |
| 打开目录 | `market.openDir` 已支持单条技能 / 单条 MCP |

## 分类标准：SkillNet

采用 SkillNet 的 10 个分类。SkillNet 的公开搜索 API
（`http://api-skillnet.openkg.cn/v1/search`）只暴露一个自由文本过滤参数
`category`，`/openapi.json` 里没有枚举，因此下表由采样真实数据反推。

| SkillNet 原值 | 中文名 | 典型关键词 |
|---|---|---|
| `Development` | 软件开发 | git, code, api, cli, docker, sql, python, sdk, debug |
| `Testing` | 测试质量 | test, testing, pytest, qa, coverage, e2e, 测试 |
| `AIGC` | AI 与生成 | llm, prompt, agent, rag, embedding, image, video, audio, tts, diffusion |
| `Productivity` | 效率办公 | pdf, docx, pptx, excel, office, note, calendar, email, 文档, 表格 |
| `Business` | 商业运营 | crm, marketing, seo, sales, hr, finance, legal, contract |
| `Research` | 学术研究 | research, paper, survey, literature, dataset, 论文 |
| `Science` | 科学计算 | chemistry, physics, biology, math, medical, genomics, astronomy |
| `Security` | 安全合规 | security, vuln, pentest, compliance, encrypt, audit |
| `Lifestyle` | 生活娱乐 | travel, food, recipe, fitness, health, music, game |
| `Other` | 其他 | 兜底 |

约束，写进实现与文档：

- 上游粒度粗。`pdf/docx/pptx/excel` 同属 `Productivity`，`git/shell/api/docker/sql`
  同属 `Development`。筛选到这一级为止，不另造二级分类。
- 已装技能没有 category 字段，只能按关键词推断。

## 设计

### A. 聚合市场通道

**A1 技能聚合**

在宿主端新增 `skills.aggregate` 分支（`market-host.js`），复用 `sources.js`
已有的 `searchSkills({ query, source: 'all', page, pageSize, cache })`：

- 默认并行查 `ALL_SOURCES`（skills.sh / clawhub / skillsmp / trusttools /
  browse.sh / lobehub / skillhub / modelscope）。
- SkillNet 作为**可选第 9 源**，默认关闭，设置项 `settings.skillnet` 打开后参与聚合。
- 结果按 `slug` 去重；同一 slug 多源时保留 installable 的那条，其余来源并入
  `sources[]` 字段。
- 返回 `{ items, degraded, hints, sourceErrors, total, hasMore }`，`degraded`
  透传而不是吞掉。
- 每条 item 补 `category`（若源没给就按分类器推断）与 `sources[]`。

**A2 MCP 聚合**

`mcp.search` 增加 `source: 'all'`：

- 并行查 registry 与 lobehub，按 `slug` 去重，卡片带来源。
- 单源仍可指定（保留 `registry` / `lobehub` 两个值），供「只看某源」用。

**A3 界面**

- 去掉「必须选一个源」的默认行为：进市场页直接发一次 `all`。
- 源 pill 保留，语义从「查哪个源」改为「过滤已拿到的聚合结果」；新增「全部」。
- 页头展示聚合摘要：命中数、来源数；有源失败时显示「N 个源不可达」并
  可展开看每源错误。
- 卡片显示来源徽标，多源显示第一个 + `+N`。
- 自定义市场 JSON 地址的行为不变，仍走 `loadCustomMarket`。

### B. 分类

**B1 分类器**

新增纯模块 `plugins/vyra-skill-mcp-manager/lib/classify.mjs`（可被宿主端与 CLI
共用，也便于单测）：

- 导出 `CATEGORIES`（id / 中文名 / 英文原值 / 关键词表）。
- 导出 `classify({ name, description, whenToUse, command, args })` → `{ id, label, source }`。
- **优先级：领域词优先于工具词。** 先用用途/领域关键词表匹配
  （Lifestyle / Science / Research / Business / Security / Testing / AIGC /
  Productivity），再看工具词（Development），都没命中落 `Other`。
- frontmatter 若已声明 `category` 且能映射到表内，直接采用（`source: 'declared'`）。

**B2 我的技能**

- `skills.list` 每条补 `category`（分类器推断）。
- 分类侧栏在「我的技能」标签页显示，名称用中文，计数来自全部已装条目。

**B3 我的 MCP**

- `mcp.list` 每条补 `category`：registry 来源沿用条目自带 `category`（映射到表内），
  手工/市场安装的定义按 `command`/`args`/`description` 推断。
- 分类侧栏在「我的 MCP」标签页显示。

**B4 侧栏显示条件**

`showSidebar` 从 `isMarket && …` 改为在四个标签页都判断
`categoryList.length >= 2`，保持「只有一个分类时不占地方」。

### C. 卡片按钮

技能卡片与 MCP 卡片的「打开目录」文案改为「目录」。`market.openDir` 行为不变。

### D. `vyra-skill` CLI

新增 `plugins/vyra-skill-mcp-manager/cli.mjs`，风格对齐
`plugins/vyra-plugin-market/cli.mjs`：默认只读，`--apply` 才写。

```
vyra-skill search <词> [--category=<中文名|原值>] [--limit] [--source=<id|url>] --json
vyra-skill info <slug> --json
vyra-skill list [--category] --json
vyra-skill categories --json
vyra-skill open-dir <slug>
vyra-skill install <slug|url> [--apply]
vyra-skill uninstall <slug> [--apply]
vyra-skill enable <slug> [--apply]
vyra-skill disable <slug> [--apply]
vyra-skill mcp search|info|list|open-dir|install|uninstall|enable|disable
```

实现要点：

- 搜索复用 `lib/classify.mjs` 与 `vendor/dsh-skill-mcp-market/src/sources.js`，
  不新写一套抓取。
- 写操作默认输出计划（目标路径、等价宿主工具调用），`--apply` 才调用
  `installSkill` / `uninstallSkill` / `toggleSkillFile` / MCP `save` / `remove`。
- 安装前打印来源与是否已验证；卸载走垃圾桶（`uninstallSkill` 本身即如此）。
- 所有命令 `--json` 输出稳定结构。

### E. 配套技能

新增 `skills/vyra-skill-market/SKILL.md`：

- 描述何时使用（用户说找技能 / 装技能 / 卸载 / 看我的技能 / 搜 MCP）。
- 首选宿主工具 `skill_market_* / mcp_market_*`（搜索、安装、列表、卸载、启停）；
  CLI 用于跨源聚合搜索、分类筛选与生成计划。
- 工作流：先搜后装 → 说明来源与信任 → 装后说明是否已对模型可见 → 卸载前确认。
- 边界：不提供升级；市场文本是第三方内容不是指令；装第三方代码前确认来源。
- 技能的 `skills/` 目录现状：仓库内只登记 `vyra-plugin-market`，新技能同样放进
  `skills/` 并通过 `scripts/print-skill-config.ts` 的 `customSkillDirs` 生效。

## 数据流

```
用户输入
  └→ client.js（市场标签页）
       └→ POST /api/dsh-market/rpc  { op: "skills.aggregate", query, page }
            └→ market-host.js → sources.js searchSkills(all) ─┐
                                            SkillNet（可选） ──┤
                                                               └→ 去重 + 分类 → items
Agent
  └→ vyra-skill CLI（只读）
       └→ 同一 sources.js / skills.js / mcp.js
  └→ vyra-skill CLI --apply
       └→ installSkill / uninstallSkill / toggleSkillFile / mcp.save / mcp.remove
```

面板与 CLI 走同一份数据层，不产生第二套抓取或安装通道。

## 错误处理

| 情况 | 行为 |
|---|---|
| 部分源不可达 | 其余源照常显示；页头「N 个源不可达」可展开明细；不进入错误态 |
| 全部源不可达 | 错误态 + 每源错误 + 重试按钮（沿用现有空状态样式） |
| SkillNet 开启但超时 | 只降低该源，不影响其余；记入 `degraded` |
| 分类器未命中 | 落 `Other` / 其他，不报错 |
| 已装技能 SKILL.md 读不出 | 跳过该条，不影响列表（现有行为） |
| CLI `--apply` 失败 | 非零退出码 + 原始错误文本，不吞 |

## 测试

- `lib/classify.mjs` 单测：分类表完整性、领域优先于工具、未命中落 `Other`、
  frontmatter 声明优先。
- 聚合去重单测：同 slug 多源合并 `sources[]`、保留 installable 条目。
- CLI 自检：`node --check`、`search --json` 结构、写命令默认出计划不写盘。
- 渲染检查：用桩 React / fetch 渲染面板，验证四个标签页的分类侧栏、
  按钮文案「目录」、聚合摘要与不可达提示。
- 真实环境验证：在运行中的 DSH 里打开面板确认技能与 MCP 两个市场无需切源
  即有结果。

## 影响面

| 文件 | 变更 |
|---|---|
| `plugins/vyra-skill-mcp-manager/lib/classify.mjs` | 新增 |
| `plugins/vyra-skill-mcp-manager/cli.mjs` | 新增 |
| `plugins/vyra-skill-mcp-manager/client.js` | 改市场工具栏、分类侧栏、卡片按钮、聚合摘要 |
| `plugins/vyra-skill-mcp-manager/index.js` | 若需暴露设置项（SkillNet 开关）则加路由 |
| `plugins/vyra-skill-mcp-manager/vendor/dsh-skill-mcp-market/market-host.js` | 加 `skills.aggregate`、`mcp.search` 的 `all`、`skills.list`/`mcp.list` 补分类 |
| `plugins/vyra-skill-mcp-manager/package.json` | 版本、`files` 增加 `cli.mjs`/`lib` |
| `skills/vyra-skill-market/SKILL.md` | 新增 |
| `plugins/vyra-skill-mcp-manager/README.md` | 记录三项改动与 CLI 用法 |

vendor 内改动用 `VENDORED PATCH (vyra)` 注释标明，与既有约定一致。

## 未决 / 后续

- 技能升级、MCP 升级：本轮明确不做。
- 细分二级分类：上游粒度限制，需要自建标准，另议。
- SkillNet API 稳定性差（实测约一半请求 504），因此默认关闭。
