# 内容决策（vyra-media-studio）轻量重构设计

> 日期：2026-12-18
> 状态：待用户评审
> 范围：`plugins/vyra-media-studio` 原地重构（方案 A）

## 1. 背景与问题

当前「内容决策」插件（v0.4.1）按 8 步闭环组织：账号画像 → 采集 → 拆解 → 研究 → 选题 → 工单 → 发布包 → 复盘。共 14 个页面、15 张表、14 个 Agent 工具，并且代码里写死了十多条门禁：定位句三格缺一不可、五层拆完才算完成、工单只能由选题派生、没有钩子不能派工等。

用户的反馈是：**复杂、不好理解、操作繁琐**。具体表现为：

- 打开插件第一步必须先建账号、写定位句，否则什么都做不了；
- 想把一个灵感写成稿，要先后经过发现、拆解、选题、工单、发布包五个页面；
- 「研究」需要手动搜索、手动拆解、手动填研究问题，没有自动化；
- 复盘要求填曝光、点击、完读、互动四个单调递增的数字，填不齐就进不去。

## 2. 目标

把插件改造成**每天愿意打开的轻量创作中枢**：

1. **随手记灵感**：一句话回车即可，零门槛；
2. **自动研究**：按灵感主题自动联网搜索同类型文章，关联历史灵感和复盘经验，产出参考文章、总结、写作思路（切入角度、大纲、标题、开头钩子）；
3. **辅助成稿**：AI 生成初稿，用一句话指令改写，每次 AI 改写都可以撤销；可以一键交给「自媒体工作台」继续做封面、分镜、排期；
4. **轻量复盘**：发布后填链接和随手可得的数据（全部可选），AI 帮忙总结，可以一键沉淀成「经验」；
5. **经验反哺**：经验自动带入后续的研究和写作。

### 非目标

- 不做封面、配图、分镜、排期日历，这些交给「自媒体工作台」；
- 不做定时采集、RSS、今日热点、扫码登录、ParseHub Cookie 管理；
- 不做多账号，只保留一个工作区，旧账号的数据按标签合并进来；
- 不直接写入「自媒体工作台」的状态文件（保持只读握手的约定）。

## 3. 已确认的产品决策

| 决策点 | 结论 |
|---|---|
| 定位 | 独立轻量中枢：在本插件内走完「记灵感 → 自动研究 → 写作思路/成稿 → 复盘」，可以一键同步到自媒体工作台 |
| 研究触发 | 默认只做极速记录；输入框旁有「立即研究」开关，打开后回车即开始后台研究 |
| 页面结构 | 4 页：灵感 · 作品 · 复盘 · 设置；没有任何强制门禁 |
| 信息来源 | 联网搜索（Agent Reach）+ 历史沉淀（相关灵感、已发作品的复盘、经验），支持手动贴链接 |
| 改造方式 | 原地重构 `vyra-media-studio`，包名、安装方式、侧栏入口保持不变 |

## 4. 核心对象

```
灵感 Inspiration ──(研究 / 开写)──► 作品 Work ──(发布后填写)──► 复盘 Review（作品的一部分）
       ▲                                                          │
       └────────────── 经验 Lesson（复盘时一键采纳）◄──────────────┘
                         └──► 带入下一次研究与写作的提示词
```

### 4.1 灵感 `inspirations`

| 字段 | 类型 | 说明 |
|---|---|---|
| `id` | string | UUID |
| `text` | 非空 string | 灵感原文，最多 2000 字 |
| `link` | string | 可选：顺手贴的链接 |
| `tags` | string[] | 可选：最多 8 个，自动去掉 `#` 并去重 |
| `workId` | string \| null | 已经转成作品时指向该作品 |
| `legacyRef` | string（可选） | 从旧版迁移来时记录来源，用来保证迁移幂等 |
| `createdAt` / `updatedAt` | ISO 时间 | |

### 4.2 作品 `works`

| 字段 | 类型 | 说明 |
|---|---|---|
| `id` | string | UUID |
| `inspirationId` | string \| null | 来源灵感 |
| `topic` | 非空 string | 研究主题（默认取灵感原文） |
| `title` | string | 标题 |
| `stage` | `idea` \| `researched` \| `drafting` \| `published` | 可以自由切换，没有逐级限制 |
| `research` | object | `status`（`idle`/`running`/`done`/`failed`/`interrupted`）、`step`、`error`、`notices[]`、`terms[]`、`summary`、`startedAt`、`finishedAt` |
| `references` | Reference[] | 参考库 |
| `plan` | object | `angles[]`、`outline[]`、`titles[]`、`hooks[]` |
| `body` | string | 正文 |
| `bodyBackup` | string | AI 覆盖正文之前的版本，用于「撤销」 |
| `deskTag` | string \| null | 交给自媒体工作台后的回链标签 `studio:<workId>` |
| `review` | Review \| null | 复盘 |
| `legacyRef` | string（可选） | 迁移来源 |
| `createdAt` / `updatedAt` | ISO 时间 | |

**Reference**：`id`、`origin`（`search`/`manual`/`history`）、`title`、`url`、`source`、`excerpt`、`takeaway`（核心观点）、`highlight`（值得借鉴的写法）。

**Review**：`url`、`platform`、`publishedAt`、`metrics`（`views`/`likes`/`saves`/`comments`/`shares`，全部可选的非负整数）、`notes`、`summary`（AI 复盘总结）。

### 4.3 经验 `lessons`

`id`、`text`（4 到 200 字）、`kind`（`keep` 有效 / `avoid` 避免）、`fromWorkId`、`legacyRef`（可选）、`createdAt`。

### 4.4 设置 `settings`（单行，`id = 'default'`）

- `profile`：`who`（我是谁）、`audience`（写给谁）、`style`（风格偏好）、`platforms[]`、`redLines[]`，**全部可选**；
- `research`：`autoDefault`（「立即研究」开关的默认值，默认 `false`）、`maxTerms`（1 到 3，默认 2）、`sources`（搜索源，默认 `['web']`，只能从 `SEARCHABLE` 中选）；
- `migratedAt`：旧数据迁移完成的时间。

## 5. 自动研究流程

研究在后台异步执行，路由立即返回 `{ ok: true, status: 'running' }`，前端每 2 秒轮询作品状态，并展示 `research.step`。

1. **拆搜索词**：调用现有的 `research.plan`，把主题拆成 1 到 `maxTerms` 个搜索词；失败时直接用主题原文搜索，并记录一条 notice；
2. **联网搜索**：对每个「搜索词 × 搜索源」组合调用 `reach.search`（并发执行），按 URL 去重；某个源失败时记录 notice，不影响其他源；
3. **AI 筛选**：调用现有的 `filterByQuery`，剔除不相关的结果，最多保留 8 条；筛选失败时保留全部结果并记录 notice；
4. **读手动链接**：用户手动添加、还没有摘要的参考链接，调用 `reach.read` 补全文摘要；
5. **翻历史**：用关键词重合度找出相关的历史灵感和已发作品，再加上最近 8 条经验；
6. **AI 写思路**：把主题、个人设定、参考摘要、历史与经验交给模型，要求它只输出 JSON：`summary`、每条参考的 `takeaway`/`highlight`、`angles`、`outline`、`titles`、`hooks`；
7. **落库**：保留手动参考，用本轮结果替换搜索参考和历史参考；写入 `plan`、`summary`、`terms`、`notices`；如果作品阶段是 `idea`，推进到 `researched`。

**降级原则**（沿用现有插件「诚实降级」的风格）：

- 没有安装 Agent Reach：跳过联网搜索，只基于历史和手动链接研究，并在 notice 里说明；
- 宿主没有模型或没有默认模型：研究状态记为 `failed`，`error` 写明原因，已经搜到的参考照常保存；
- 插件重启时还处于 `running` 的研究：启动时标为 `interrupted`，提示用户「重新研究」；
- 同一作品重复点击研究：返回 `already: true`，不会重复执行。

## 6. 写作与改写

- **生成初稿**：基于主题、`plan`、参考要点、个人设定和经验生成 Markdown 正文；
- **一句话改写**：例如「开头更直接」「压缩到 800 字」；
- 两者在写入前都会把旧正文存进 `bodyBackup`，「撤销」会交换 `body` 与 `bodyBackup`；
- 正文非空且阶段为 `idea`/`researched` 时，自动推进到 `drafting`；
- 右下角的 AI 助手浮窗保持不变（真实 DSH 会话），Agent 可以通过 `media_studio_work` 工具读写作品，实现「左聊右改」。

## 7. 与自媒体工作台的握手

保持现有约定：**只读对方的状态文件，从不直接写**。

- 「交给自媒体工作台」：生成写作包（主题、标题、大纲、钩子、正文、红线），复制到剪贴板，并把作品的 `deskTag` 设为 `studio:<workId>`；用户在工作台新建灵感卡时粘贴写作包并带上这个标签；
- 「从工作台取回」：按标签读取 `~/.dsh/media-desk/state.json` 中对应的条目，取回标题和正文（旧正文进入 `bodyBackup`）；
- 工作台没有安装或读取失败时，返回明确原因。

## 8. 页面设计

| 页面 | 内容 |
|---|---|
| **灵感** | 顶部是一行输入框，后面依次是可选链接、标签、「立即研究」开关和「记下」按钮；下面按时间倒序排列灵感卡片，支持搜索和标签筛选；每张卡片可以「研究」「开写」「打开作品」「删除」 |
| **作品** | 列表视图：按阶段筛选（全部/待研究/已研究/写作中/已发布）的卡片网格，展示研究状态。详情视图：顶部是主题、标题、阶段切换和「研究/重新研究」按钮；下面是四个页签：**参考**（研究进度、notices、参考卡片、手动添加链接）· **思路**（总结、角度、大纲、标题、钩子，可以一键把大纲插入正文）· **正文**（编辑器、生成初稿、一句话改写、撤销、复制、交给/取回工作台）· **复盘**（链接、平台、数据、笔记、AI 复盘、采纳为经验） |
| **复盘** | 统计卡片（已发布数、总阅读、平均点赞、平均收藏）、表现最好的 3 篇、已发作品列表（点击跳转到作品复盘页签）、经验库（新增/删除，分「有效」「避免」） |
| **设置** | 个人设定（全部可选）；研究设置（默认立即研究、搜索词数量、搜索源）；运行状态（Agent Reach 是否可用、自媒体工作台是否可用、默认模型提示） |

导航只保留 4 项，去掉「使用指引」里的 8 步说明，改为 4 步的简短说明。打开插件默认进入「灵感」页。

## 9. HTTP 接口（前缀 `/api/media-studio`）

| 方法 | 路径 | 作用 |
|---|---|---|
| GET | `/overview` | 导航计数 + 复盘页统计 |
| GET/POST | `/inspirations` | 列表（`q`、`tag`）/ 新增（`research: true` 时同时建作品并开始研究） |
| PATCH/DELETE | `/inspirations/:id` | 修改 / 删除 |
| GET | `/inspirations/:id/related` | 相关灵感 |
| POST | `/inspirations/:id/work` | 转成作品（`research: true` 时同时开始研究） |
| GET/POST | `/works` | 列表（`stage`、`q`）/ 直接新建 |
| GET/PATCH/DELETE | `/works/:id` | 读取 / 修改 / 删除 |
| POST | `/works/:id/research` | 开始研究 |
| POST/DELETE | `/works/:id/references`、`/works/:id/references/:refId` | 手动添加 / 删除参考 |
| POST | `/works/:id/draft`、`/works/:id/revise`、`/works/:id/undo-body` | 生成初稿 / 改写 / 撤销 |
| POST | `/works/:id/review`、`/works/:id/review/ai` | 保存复盘 / AI 复盘 |
| POST | `/works/:id/desk`、`/works/:id/desk/collect` | 写作包 / 取回 |
| GET/POST/DELETE | `/lessons`、`/lessons/:id` | 经验 |
| GET/PATCH | `/settings` | 设置 |
| GET | `/settings/status` | Agent Reach 与工作台状态 |
| * | `/chat/*` | 助手浮窗（保留，会话键改为固定值 `studio`） |

所有接口沿用现有的 `fence`、256 KiB 请求体上限和统一错误格式；业务失败统一返回 `200 { ok: false, errors: [...] }`。

## 10. Agent 工具

用 3 个工具替换原来的 14 个：

- `media_studio_inspiration`：`add` / `list`；
- `media_studio_work`：`list` / `get` / `update`（标题、正文、阶段、思路）/ `research` / `add_reference`；
- `media_studio_lesson`：`list` / `add`。

预置技能 `preset/skills/media-studio/SKILL.md` 同步重写；`media-studio-hook-craft` 保留。

## 11. 旧数据迁移

插件启动时，如果 `settings.migratedAt` 为空，执行一次幂等迁移（依靠 `legacyRef` 跳过已经迁移过的行）：

| 旧数据 | 新数据 |
|---|---|
| `ideas` | 灵感：`text = problem（+ 角度）`，标签为账号名和 `旧选题` |
| `drafts` | 作品：主题取自对应选题的 `problem`，正文取 `body`（为空时拼接大纲），阶段映射为 `idea/outline → idea`、`draft/ready → drafting`、`published → published` |
| `publishes` | 对应作品的复盘：`views = exposure`、`likes = interactions`，点击和完读写进 `notes` |
| `accounts.facts` | 经验（`keep`） |

旧表在第一阶段保留原 schema；第二阶段改成宽松 schema，只用于迁移读取，不再写入。数据库版本从 2 升到 3（旧版本插件无法打开 v3 数据库，回滚时需要恢复 `media_studio.db` 备份，README 中会说明）。

## 12. 代码结构

新增模块（每个文件只负责一件事）：

| 文件 | 职责 |
|---|---|
| `lib/outcome.js` | `fail()`：统一的失败返回格式 |
| `lib/keywords.js` | 中英文关键词提取与相关度排序（纯函数） |
| `lib/settings.js` | 设置读写与规整 |
| `lib/lessons.js` | 经验增删查 |
| `lib/inspirations.js` | 灵感增删改查与相关推荐 |
| `lib/works.js` | 作品增删改查、参考、复盘、研究结果落库 |
| `lib/history.js` | 为研究和写作收集相关历史 |
| `lib/prompts.js` | 提示词构造与模型输出解析（纯函数） |
| `lib/research-run.js` | 后台研究编排 |
| `lib/writer.js` | 初稿、改写、撤销、AI 复盘 |
| `lib/desk-sync.js` | 与自媒体工作台的写作包和取回 |
| `lib/studio.js` | 组装上述服务，并提供 `overview()` |
| `lib/migrate-v3.js` | 旧数据迁移 |
| `lib/studio-routes.js` | HTTP 路由 |
| `lib/studio-tools.js` | Agent 工具定义 |
| `client/pages/inspire.js`、`works.js`、`work-detail.js`、`retro.js`、`settings.js` | 4 个页面（作品页拆成列表和详情） |

复用：`lib/research.js`（`complete`、`extractJson`、`plan`、`SEARCHABLE`）、`lib/ai-filter.js`、`lib/bridge/agent-reach.js`、`lib/bridge/media-desk.js`、`lib/chat.js`、`client/panel/panel.js`、`client/ui/kit.js`。

第二阶段删除：账号/资产/发现/拆解/选题/工单/发布包/排产/归因/采集/热点/ParseHub/登录/回收站相关的模块、页面、测试和审计项。

## 13. 测试策略

- 后端：每个新模块都有 `node:test` 单元测试；存储使用内存 unit 桩；模型用 `ctx.get('llm')` 桩；搜索用 `reach` 桩；工作台使用临时 `DSH_HOME`；
- 路由：通过 `routeTable` + `matchRoute` + `createHandler` 端到端测试主要路径；
- 前端：沿用构建测试（`client-build.test.mjs`）、加载契约测试（`client-bundle.test.mjs`）、样式/按钮/文案审计脚本，重写 `audit-wiring.mjs` 以覆盖 4 页接线；
- 验收：在 DSH 中真实运行一次完整流程：记灵感 → 研究 → 生成初稿 → 改写 → 复盘 → 采纳经验 → 新灵感的研究带上经验。

## 14. 风险

| 风险 | 应对 |
|---|---|
| 数据库升级到 v3 后无法回滚 | README 提示升级前备份 `~/.dsh/storages/media_studio.db` |
| 没有安装 Agent Reach 时研究价值下降 | 明确的 notice + 设置页状态提示 + 支持手动贴链接 |
| 模型输出不是合法 JSON | `extractJson` 容错；解析失败时研究标为 `failed` 并保留参考 |
| 删除大量旧代码引入回归 | 分两阶段：第一阶段新旧并存、只切换前端；第二阶段在新功能验收通过后再删除 |
