# 自媒体生产工作台 · 调研结论与复用清单

> 状态：调研记录 · 2026-12-06
> 本文回答一个问题：**哪些我们自己写，哪些直接用现成的。**

---

## 1. DSH 自带的数据库能力（已实测核实）

### 1.1 结论

DSH 有存储服务，但不是"给插件一个 SQLite 连接"，而是一套**类型化 KV 领域**：

| 层 | 包 | 作用 |
|---|---|---|
| 枢纽 | `@deepseek-ai/dsh-storage` | 注册表：后端名 → 后端，数据形式名 → 设施 |
| 数据形式 | `@deepseek-ai/dsh-storage-domain` | `defineDomain` 声明领域，`ctx.storageDomain.open(spec)` 打开 |
| 后端 | `@deepseek-ai/dsh-storage-json` | 落盘到 `~/.dsh/storages/<领域名>.json` |

### 1.2 语义（读自 `dsh-storage-domain/src/spec.ts` 与其 README）

- 每个领域 = 若干**表** + 可选**全局单例**
- 每条记录在**写之前**用 zod schema 校验；打开时校验全部已存记录
- **写入在 resolve 前已持久**；读取同步取自内存
- 每次写入按序发 `domain/changed` 事件
- `layout: 'per-record'` = 每条记录独立成文档（适合记录多、单条大）
- 名称规则：领域名与表名都必须匹配 `^[a-z][a-z0-9_]*$`
- 明确**不是** SQL：没有 JOIN、没有聚合查询

### 1.3 实测到的落盘形态

`~/.dsh/storages/workspace.json`（DSH 自己的工作区领域，`version: 2`）：

```json
{
  "unit": { "name": "workspace", "version": 2 },
  "global": { "initialized": true, "defaultWorkspaceId": "...", "workspaceIds": ["..."] },
  "tables": { "workspaces": { "<uuid>": { "path": "...", "title": "...", "sessionIds": ["..."] } } }
}
```

### 1.4 对我们的取舍

**v1 用 `ctx.storageDomain`，不引入 SQLite。** 理由：

1. 它已经满足"有数据库、类型化、可持久、跨重启"的全部硬要求
2. 数据形态就是 JSON，便于 git / 手工修 / 导出迁移
3. 与 DSH 升级路径一致，不用我们自己维护数据库依赖

**什么时候需要真 SQL：** 当出现跨表 join、全文检索或几万条以上的聚合统计时。DSH 的后端约定允许新增一个 `StorageBackend`；那是一条**独立可选包**的路线，不进 v1。

---

## 2. 可复用清单

### 2.1 直接复用（已在仓库内）

| 来源 | 复用内容 | 方式 |
|---|---|---|
| `plugins/vyra-media-desk/src/harvest.js` | 私网阻断、重定向上限、1.5MB 上限、8s 超时、og 标签解析 | 抄防护逻辑（不 re-export，两个包互不依赖） |
| `plugins/vyra-media-desk/src/intents.js` | 中文日期解析、二元组模糊匹配、意图消歧（`排期` vs `把…排到`） | 抄算法思路，不抄词表 |
| `plugins/vyra-media-desk/src/store.js` | 单文档状态 + 撤销快照的做法 | 已被 `storageDomain` 取代，仅参考结构 |
| `plugins/dsh-vyra-workbench/lib/routes.mjs` | 精确路由、同源围栏、256KiB 体上限、`{error:{code,message}}` 信封 | 抄约定 |
| `plugins/vyra-plugin-market/workbench/*` | 工作台模板机制（`workbenches[]`、`nav`、`actions`） | 新增一个模板条目 |

### 2.2 方法论复用

`C:\Users\75791\StudyMate\.learning\subjects\self-media-product-launch\` ——这**不是**依赖，是内容源：

- 五层拆解框架（人群/钩子/结构/动作/分发）→ 拆解表的字段与校验规则
- 选题三要素（人群/问题/切入角度）→ 选题池的七列表头
- 四问句取材 → 取材表单项
- 六步发布清单 + 两轮读数 → 发布记录与漏斗归因
- 内容产线 → 排产页

> 产品不读这门课的目录结构；课程内容只在**设计期**作为需求来源。

### 2.3 市场调研结果（可选的"现成能力"）

| 类型 | 条目 | 结论 |
|---|---|---|
| DSH 插件（同仓库） | `dsh-vyra-media-desk` 2.7.3 | **保留**，做生成侧；我们做决策与数据侧 |
| DSH 插件（同仓库） | `dsh-vyra-file-manager`、`dsh-ffmpeg`、`dsh-vyra-screen-recorder`、`dsh-remotion` | 作为工作台成员，不是依赖 |
| MCP（小红书） | `io.github.shanyang-me/xiaohongshu-mcp`、`com.goaimoat/xiaohongshu-products`、Apify 系抓取 | **不直接依赖**：`xiaohongshu-mcp` 无可用启动方式（registry 已标 installable=false）；Apify 系需付费 token；GoAI 只搜商品 |
| MCP（抖音） | `agentapigate/douyin-xiaohongshu-rednote-social-scraper-mcp` | 远程付费服务，v1 不接 |
| Skill | `douyin-dashi`（抖音公开数据）、`jina-reader`（网页转 Markdown）、`blogwatcher`（RSS 监控） | 可作为**可选增强**，由用户自行安装；不作为硬依赖 |
| 本机已有 | `~/.xhs_system`（XHS_AI_Publisher，含 creator 发布页选择器） | 只作**参考**，不内嵌：登录态由真实浏览器持有，发布不可撤销 |

### 2.4 关键判断：为什么抓取不放进主链路

1. 小红书/抖音要登录态才能看正文，公开 HTML 抓回的是空壳（StudyMate 的 `MEMORY.yaml` 已实测记录过这件事）
2. 用 Playwright 开浏览器抓需要维持登录态，慢、易触发风控
3. 因此 v1 的采集只做**「粘贴正文 → 自动切段」**，抓取作为可选开关单独交付，且失败必须明确报错

---

## 3. 与现有 `creator` 工作台的关系

| | `creator`（已存在） | `media-studio`（本次） |
|---|---|---|
| 定位 | 创作工具台：灵感 → 脚本/封面/分镜/成片 | 生产系统：选题池 / 拆解库 / 工单 / 发布记录 / 复盘 |
| 数据 | `~/.dsh/media-desk/` 单文档 | `media_studio` 领域（多表） |
| 强项 | 生成 | 决策与追溯 |
| 关系 | 并存 | 并存，不替换 |

建议用户在两个工作台之间切换：**想清楚要写什么**用 `media-studio`，**动手产出**用 `creator`。后续可以考虑做一条"从 media-studio 的选题 → 推到 media-desk 成稿"的桥，但那属于 v2。

---

## 4. 待你确认的开放问题

1. **插件名**：`dsh-vyra-media-studio`（工作台模板 id `media-studio`）可以吗？
2. **多账号**：v1 是否就支持多账号？还是先单账号、留字段？
3. **采集**：先只做「粘贴解析」、抓取放 v2，可以吗？
4. **数据落点**：用 `ctx.storageDomain`（`~/.dsh/storages/media_studio.json`）而不是独立 SQLite，接受吗？
5. **原型**：`docs/media-studio/prototype/index.html` 的五个页面，信息密度和层级要调吗？