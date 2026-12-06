# 自媒体生产工作台 · 技术设计

> 配套：[01-requirements.md](01-requirements.md) · 状态：设计稿 v1 · 2026-12-06
> 适用 DSH 版本：随包发布的 `@deepseek-ai/dsh-storage-domain`（本机 0.2.x）

---

## 1. 包结构

```
plugins/vyra-media-studio/
├── package.json          # dsh.bundle.patch + dsh.client（Web 半片）
├── cordis.patch.yml      # 插入一行 media-studio
├── index.js              # Host 入口：apply(ctx, config)
├── icon.svg
├── locale/{zh,en}.json   # meta.title / meta.description / UI 文案
├── docs/DETAIL.md        # 插件详情页
├── lib/
│   ├── domain.js         # defineDomain：领域声明（唯一真源）
│   ├── store.js          # 领域句柄封装：只做读写与派生，不直接碰后端
│   ├── rules.js          # 纯函数：三格校验、状态机、漏斗归因、编号
│   ├── tools.js          # Agent 工具定义
│   ├── routes.js         # /api/media-studio/* 路由
│   ├── capture.js        # 可选：公开页抓取 + 粘贴解析
│   └── prompt.js         # 系统提示段
├── client/               # 浏览器半片（React，无外部依赖）
│   ├── index.jsx         # 注入到槽位
│   ├── pages/*.jsx       # 概览 / 选题 / 拆解 / 工单 / 复盘
│   └── ui/*.jsx          # 自有基础控件（token 化样式）
├── preset/skills/media-studio/SKILL.md
└── test/                 # node --test，纯逻辑单测
```

## 2. 领域声明（数据层）

`lib/domain.js`：

```js
import { defineDomain, domainTable } from '@deepseek-ai/dsh-storage-domain'
import { z } from 'zod'

export const mediaStudio = defineDomain({
  name: 'media_studio',
  version: 1,
  layout: 'per-record',           // 记录多、单条较大、单条可独立废弃
  tables: {
    accounts:   domainTable(z.object({ id: z.string(), name: z.string(), platforms: z.array(z.string()).default([]), positioning: z.object({ who: z.string(), situation: z.string(), step: z.string() }), pillars: z.array(z.object({ name: z.string(), audience: z.string() })), createdAt: z.string() })),
    ideas:      domainTable(z.object({ id: z.string(), no: z.number().int(), accountId: z.string(), audience: z.string(), problem: z.string(), angleType: z.enum(['scene','compare','demo']), angle: z.string(), source: z.object({ kind: z.enum(['teardown','material','manual']), ref: z.string().optional() }), status: z.enum(['todo','writing','published']), notes: z.string().default(''), addedAt: z.string() })),
    materials:  domainTable(z.object({ id: z.string(), accountId: z.string(), tookMinutes: z.number().nullable(), whoElse: z.string(), worst: z.string(), showcasedStep: z.string(), createdAt: z.string() })),
    teardowns:  domainTable(z.object({ id: z.string(), accountId: z.string(), platform: z.string(), sourceUrl: z.string().optional(), layers: z.object({ audience: z.object({ sentence: z.string(), rawWords: z.string() }), hook: z.object({ cover: z.string(), title: z.string(), firstLine: z.string(), gapSize: z.enum(['small','right','wide']), real: z.boolean(), reasoning: z.string() }), structure: z.object({ rows: z.array(z.object({ from: z.string(), to: z.string() })), sentence: z.string() }), action: z.object({ takeaway: z.string(), nextStep: z.string(), credibility: z.enum(['reciprocity','authority','social','other']), sentence: z.string() }), distribution: z.object({ contentTag: z.string(), accountTag: z.string(), signal: z.enum(['click','completion','engagement']), evidence: z.string(), sentence: z.string() }) }), createdAt: z.string() })),
    contents:   domainTable(z.object({ id: z.string(), accountId: z.string(), ideaId: z.string().nullable(), structureRef: z.string().nullable(), hooks: z.array(z.object({ text: z.string(), attention: z.enum(['situation','gap','verdict']), supports: z.string() })), title: z.string().default(''), body: z.string().default(''), status: z.enum(['idea','outline','draft','ready','published']), versions: z.array(z.object({ field: z.string(), no: z.number().int(), at: z.string(), note: z.string().default('') })).default([]), updatedAt: z.string() })),
    publishes:  domainTable(z.object({ id: z.string(), contentId: z.string(), accountId: z.string(), stepTable: z.array(z.object({ step: z.enum(['title','cover','body','tags','timing','after']), did: z.string(), effect: z.enum(['pool','click','completion','boost']) })), tags: z.object({ topic: z.string(), problem: z.string(), audience: z.string() }).nullable(), firstHour: z.object({ exposure: z.number(), clicks: z.number(), completions: z.number(), interactions: z.number() }).nullable(), day24: z.object({ exposure: z.number(), clicks: z.number(), completions: z.number(), interactions: z.number() }).nullable(), variable: z.enum(['hook','structure','offer','timing','tags','cover']).nullable(), verdict: z.string().default(''), publishedAt: z.string() }))
  },
})
```

要点：
- **表名与字段名全部过 zod**，写坏数据会在 `put` 前被拒，不会污染领域
- `id` 用 `crypto.randomUUID()`；选题另有 `no` 做人类可读编号
- 时间一律 ISO 8601 字符串
- 每张表只存"当前事实"，历史版本放 `contents.versions` 与 UI 的变更日志，不另开表

## 3. 读写层

`lib/store.js` 只暴露语义化方法，页面与工具都走它：

```js
openStore(ctx, config) → {
  accounts: { list, get, create, update, remove },
  ideas:    { list, nextNo, create, update, setStatus, remove },
  materials:{ list, create },
  teardowns:{ list, get, create },
  contents: { list, get, create, update, changeStatus },
  publishes:{ list, upsert, patchData },
  changed:  (listener) => dispose   // 包一层领域 layer 的 domain/changed
}
```

- 写入一律 `await table.put(id, value)`，然后等 `domain/changed` 让 UI 刷
- 读取是同步的（内存），列表页不需要异步骨架屏
- 所有派生逻辑在 `rules.js`，store 不写规则

## 4. 规则（纯函数，可单测）

`lib/rules.js`：

| 函数 | 职责 |
|---|---|
| `validatePositioning(pos)` | 三格齐全；返回缺哪格 |
| `validatePillar(pillars)` | 每条柱必须有人群；数量 1–5 |
| `validateIdea({audience, problem, angleType, angle})` | 拒绝"所有人/职场人/效率低"类空壳 |
| `validateTeardown(layers)` | 五层落点句非空；原话非空；钩子判据；结构层右栏连续两空报警 |
| `nextIdeaNo(ideas)` | 取最大编号 +1，不复用 |
| `canTransition(from, to)` | 状态机：`idea→outline→draft→ready→published`，只允许 +1 或回退一步 |
| `huntFunnel(firstHour, day24)` | 算三个比率 + 定位掉得最狠的一跳 + 生成建议文案 |
| `detectOpinion(text)` | 观后感词表命中 |

`huntFunnel` 的口径（与课程一致）：

```
点击率  = clicks / exposure
完读率  = completions / clicks
互动率  = interactions / completions
```

- 两轮数据都在时，**用 24 小时数据**算"这条最终落在哪"，用头 1 小时算"第一关过不过"
- "掉得最狠"= 三个比率里相对缺失最大的那个（与自身历史的同层均值比，没有历史就用业界经验下界）
- 输出固定句式：`这条卡在<层>：<比率> 比同账号平均低 <x>%。下一轮只改<一处>。`

## 5. Agent 工具

| 工具 | 入参 | 作用 |
|---|---|---|
| `media_account` | `{ action, ... }` | 读/建/改账号与定位 |
| `media_idea` | `{ action, accountId, ... }` | 选题增删改查、校验、排期 |
| `media_teardown` | `{ action, ... }` | 记录/读取五层拆解、检查完整性 |
| `media_material` | `{ action, ... }` | 四问句取材 |
| `media_content` | `{ action, ... }` | 工单新建/推进/加钩子 |
| `media_publish` | `{ action, ... }` | 发布清单、两轮数据、复盘结论 |
| `media_diagnose` | `{ publishId? , accountId? }` | 漏斗归因 + 下一轮建议 |

工具都返回结构化 JSON（带 `ok`、`errors`），失败不抛异常——输入来自模型，抛错会污染回合。

## 6. HTTP 面

前缀 `/api/media-studio/*`，逐条精确注册（不用前缀兜底，避免盖过 `/api`）：

| 方法 路径 | 作用 |
|---|---|
| `GET /api/media-studio/state` | 账号列表 + 当前账号 + 计数摘要 |
| `GET /api/media-studio/ideas?accountId=` | 选题池 |
| `POST /api/media-studio/ideas` | 新建（走 `rules.validateIdea`） |
| `PATCH /api/media-studio/ideas/:id` | 改状态/内容 |
| `GET/POST /api/media-studio/teardowns` | 拆解列表 / 新建 |
| `GET/POST /api/media-studio/contents` | 工单 |
| `POST /api/media-studio/publishes` | 发布记录 |
| `GET /api/media-studio/diagnose/:publishId` | 漏斗归因 |
| `POST /api/media-studio/capture` | 可选：抓取/解析（见 §7） |

约束（沿用 media-desk 与 workbench 的两个成熟做法）：
- 请求体上限 256 KiB，超限在读取时截断拒绝
- 同源校验在读取 body 之前完成
- 错误响应固定 `{ error: { code, message } }`，不返回栈

## 7. 采集层（默认关闭）

`lib/capture.js` 复用 `vyra-media-desk/src/harvest.js` 的防护：
- 只允许 http/https
- DNS 解析后拒绝私网/回环/链路本地
- 手动跟随重定向，最多 4 跳
- 1.5 MB 上限、8 秒超时

抓取结果**只做预填**，不落库：
1. 抓 og:title / og:description / og:image
2. 正文按 `<p>` 切段，给结构层预填空行
3. 抓不到（空壳/登录墙/403）→ 明确返回 `{ ok:false, reason:'blocked' }`，提示用户手动粘贴
4. 粘贴文本解析：按空行切段 + 首行识别为"正文第一行"

> 风险：平台 Cookie 与风控。**不登录、不绕过**，只用匿名公开页。

## 8. 界面（工作台槽位）

沿用 media-desk 的组织方式：侧栏一个入口，进去五个页签。

| 页面 | 主要内容 |
|---|---|
| 概览 | 今日待办、待写选题数、最近一条的漏斗结论、断更预警 |
| 选题 | 七列表格 + 三格校验状态点 + 新建/取材入口 |
| 拆解 | 卡片墙 + 五层表单（左层导航、右表单）+ 结构模型导出 |
| 工单 | 看板（灵感/大纲/草稿/待发/已发）+ 编辑器 + 钩子库 |
| 复盘 | 发布记录列表 + 漏斗图 + 归因卡 + 结论回写 |

UI 规则：
- 只用 `--dsw-alias-*` 主题令牌，不写死颜色
- 不 `require` 宿主 UI 包；基础控件自写，类名带 `ms-` 前缀
- 所有资源在 `apply` 里用 `ctx.effect`/`ctx.on` 注册并返回清理

## 9. 与现有工作台的关系

- 不修改 `creator` 模板
- 新增模板 `media-studio`：成员 = `dsh-vyra-media-studio`（required）+ `dsh-vyra-file-manager`
- 可与 `creator` 并存：`creator` 负责生成，`media-studio` 负责决策与数据

## 10. 分阶段

| 阶段 | 交付 | 可独立验收 |
|---|---|---|
| P1 | 领域声明 + store + rules + 单测 | `node --test` 全绿 |
| P2 | 工具集 + 系统提示段 + 技能 | 让 Agent 建一条选题并走完状态机 |
| P3 | 路由 + 五个页面 | 在 GUI 里完整跑一条流水线 |
| P4 | 采集 + 粘贴解析 + 产线表 + 看板 | 用真实链接预填一次拆解 |
