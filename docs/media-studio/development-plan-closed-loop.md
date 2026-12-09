# 内容决策插件 · 闭环开发计划 v2

> 对应设计：`design-closed-loop.md`（v2，按流程写）。
> 上一版计划是"体检报告"，查缺口。这一版是**施工单**：按顺序、按文件、按验收判据。
>
> 顺序按用户指定：**前端 → 后端 → 测试与代码审核 → 真机全流程**。
> 为了让"前端先做"真的可行，§1 先把接口契约定死。契约不定，前端就是在猜。

---

## 0. 起点盘点（跑出来的，不是猜的）

| 维度 | 现状 | 怎么确认 |
|---|---|---|
| 测试 | 278 通过 / 0 失败 | `npm test` |
| 审计 | 8 个全绿 | 同上 |
| 数据表 | 17 张，`DOMAIN_VERSION=2` | 读 `lib/domain.js` |
| 工具 | 12 个已注册 | 读 `lib/tool-defs.js` |
| 新路由 | 6 组（providers / sources / research / packages / outline / drafts-outline） | 读 `lib/api.js` |
| 闭环页 | **不存在** | 读 `client/app.js` 的 `NAV` |
| 铺大纲 | 路由在（`lib/api.js:261`），**client 从不调用** | 全库搜 `outline` |
| 定时设置 | `everyMinutes` 字段在，界面没有 | 读 `client/pages/sources.js` |
| 发布动作 | `packages.publish` 服务在，**工具 action 缺** | 读 `lib/tools.js:259` |

**结论：不缺零件，缺三样**——一张能看懂全局的页面、两个用户入口（定时、铺大纲）、一条证明整环通的用例。

---

## 1. 接口契约（先冻结，前端照这个写）

前端先做，所以契约必须先定。以下四条是本次唯一新增/变更的接口，**写死在这里，前后端都照它**。

### 1.1 统一设置 = 批量写间隔

```
POST /api/media-studio/sources/bulk-interval
body: { "everyMinutes": 30 }
res:  { "ok": true, "updated": 3, "everyMinutes": 30 }
```

`everyMinutes = 0` 表示全部改为仅手动。`updated` 是实际改动的源数。

**不新增设置表**：批量写就是把值写到每个源上，保持"每个源的 `everyMinutes` 是唯一真相"。
否则会出现"全局说 30 分钟、源上写 60 分钟，不知道听谁的"。

### 1.2 生成定时任务参数

```
GET /api/media-studio/schedule-task?everyMinutes=1440&at=09:00
res: {
  "ok": true,
  "task": {
    "title": "每天跑一次内容采集源",
    "rrule": "DTSTART;TZID=Asia/Shanghai:20261210T090000\nRRULE:FREQ=DAILY;BYHOUR=9;BYMINUTE=0",
    "prompt": "调 media_studio_collect，action 用 runAll。跑完把每个源的 found / added / error 报给我，有 error 的说清是哪个源。",
    "target": "new_once"
  },
  "why": "插件不自建调度器；这条任务交给宿主的自动化任务去跑"
}
```

纯生成，**不落库、不建任务**。`everyMinutes` 缺省 1440，`at` 缺省 `09:00`。

### 1.3 采集工具补两个 action

| action | 参数 | 返回 |
|---|---|---|
| `scheduleTask` | `everyMinutes`, `at` | 与 1.2 同一份 `task` |
| `bulkInterval` | `everyMinutes` | 与 1.1 同一份结果 |

### 1.4 发布包工具补 `publish`

```
media_studio_package({ action: 'publish', packageId })
→ service.packages.publish(id)   // 过检查 → publishes.schedule → publishes.publish → 回写 publishId
```

### 1.5 闭环页要的数据：不加接口

闭环页只用已有的 `GET /state`：

| 步骤 | 判据字段 |
|---|---|
| ① 画像 | `account` 是否为空 |
| ② 采集 | `counts.discoveries` |
| ③ 拆解 | `counts.teardowns` |
| ④ 研究 | `counts.research` |
| ⑤ 选题 | `counts.ideas` |
| ⑥ 加工 | `counts.drafts` |
| ⑦ 发布包 | `counts.packages` |
| ⑧ 复盘 | `counts.publishes` |

**所以闭环页是纯前端功能，不需要等后端。** 这就是"前端先做"能成立的原因。

---

## 2. 阶段 P0 · 前端

> 目标：打开面板就能回答"我在第几步、下一步点什么、这一步能叫 Agent 干什么"。

### F1 · 新页面「闭环」（三 tab）

**新文件** `client/pages/loop.js`；**改** `client/app.js`（NAV + TITLES + 路由）。

| tab | 内容 | 数据来源 |
|---|---|---|
| 八步 | 八张卡：序号、名字、输入→输出、做什么、Agent 能替、卡住时。点卡片跳那一步的页面 | `/state` 的 counts |
| 使用顺序 | 第一次用（8 行）、之后每天（7 行）、什么时候能省掉哪一步 | 静态 |
| Agent 怎么用 | 三种分工、工具清单（按环节）、不交给它的四件事、一个具体例子 | 静态 |

八步卡要能看出**现在卡在哪**：前面有产物、自己为 0 → 标"待做"；有产物 → 标"有 N 条"。

NAV：`现在` 组头部加 `{ id: 'loop', label: '闭环', glyph: '◍' }`。

**验收**：三个 tab 都能切；无账号时 ① 显示"待做"，建完变"已就绪"；八张卡点一下都能跳到对应页（①→account、②→discover、③→teardown、④→research、⑤→ideas、⑥→drafts、⑦→packages、⑧→review）。

### F2 · 采集源卡：两种触发 + 频率 + 交给定时任务

**改** `client/pages/sources.js`。

1. 每个源显示触发方式：`仅手动` / `每 N 分钟`，就地可改（下拉：仅手动 / 15 / 30 / 60 / 180 / 每天）；
2. 顶部一行统一设置：「全部源」+ 间隔选择 + 「应用」→ 调 1.1；
3. 底部「交给 DSH 定时任务…」→ 调 1.2 → 对话框展示 `title / rrule / prompt / target`，带复制和一句"建不建由你决定"；
4. 每个源显示 `lastResult`：`上次 09:12 找到 12 条，新增 3 条` 或 `失败：HTTP 403`。

**验收**：改某源为"每 30 分钟"→ 刷新 → 还在；统一设置"全部仅手动"→ 所有源变仅手动、`updated` 数对；点定时任务 → 弹窗四个字段齐、rrule 含 `FREQ=DAILY`。

### F3 · 铺大纲的真实调用

**改** `client/pages/drafts.js`。

现状只有 `{ id: 'outline', label: '大纲' }` 一个 tab 标签，`buildOutline` 从未被调用。
要做：大纲 tab 里「照结构铺大纲」→ `POST /drafts/:id/outline`；每节一个文本框，改完「保存大纲」→ `PATCH`。

**验收**：选一张有 `structureRef` 的工单 → 点铺大纲 → 出现 ≥3 个带 hint 的节 → 填一节保存 → 刷新还在。

### F4 · 三种失败各自的出口

| 失败 | 文件 | 加什么 |
|---|---|---|
| 采集 0 条 / 失败 | `client/pages/sources.js` | 0 条：灰字"这次没有新内容"；失败：红框 + 原因 + 「再跑一次」 |
| 研究样本不足 | `client/pages/research.js` | "现在 N 条，要到 3 条" + 按钮跳拆解 |
| 打包检查不过 | `client/pages/packages.js` | 逐项列出不过的检查 + 「回去改工单」跳 drafts |

**验收**：人为造三种失败，每种界面上都有一个能点的按钮，点了真跳。

### F5 · 导航与文案一致

**改** `client/app.js` + `client/ui/guide.js`。使用指引补一条"从头到尾怎么走"，与闭环页说法一致（不能一处说六步、一处说八步）。

**验收**：`audit-copy` / `audit-wiring` 绿；全库搜"六步"为零或已统一。

### P0 完成判据

```
node scripts/build-client.mjs
Copy-Item dist/client.js client.js -Force
npm test        → 278+ 全绿
```

刷新页面：菜单有「闭环」，三 tab 可切，采集源有频率下拉与定时任务按钮，工单能真铺大纲。

---

## 3. 阶段 P1 · 后端

> 前端已经把契约用掉了，后端现在让它真的响应。

| 步 | 文件 | 做什么 | 验收 |
|---|---|---|---|
| **B1** | `lib/pipeline.js` `lib/api.js` | `sources.bulkInterval(n)` + `POST /sources/bulk-interval` | 两源调一次 30 → `updated: 2`，再查两源都是 30 |
| **B2** | **新** `lib/schedule.js` + `lib/api.js` | 纯函数 `buildScheduleTask({ everyMinutes, at, tz })` + `GET /schedule-task` | 见下表的分支全覆盖 |
| **B3** | `lib/tools.js` `lib/tool-defs.js` | `media_studio_collect` 补 `scheduleTask` / `bulkInterval`；`media_studio_package` 补 `publish` | 工具单测逐个 action 通；`publish` 走完整门禁 |
| **B4** | `lib/service.js` `lib/pipeline.js` | `state()` 补 `loop` 摘要：八个 `{ id, count, ready }` | `media_studio_state` 返回里有 `loop.steps.length === 8` |
| **B5** | `lib/collector.js` | `runAll({ onlyScheduled: true })` 只跑 `everyMinutes > 0` 的源；手动「全部跑一遍」跑全部 | 单测：三源两零一 30，只碰那一个 |

### B2 的坑（先写下来，不写会生成宿主直接拒收的 rrule）

宿主 `schedule_create` 只接受 `DAILY / WEEKLY / MONTHLY / YEARLY` 配 `BYHOUR / BYMINUTE`；
`MINUTELY` 和 `HOURLY` **不接受 BY 部分**。所以：

| everyMinutes | 生成 | 说明 |
|---|---|---|
| 0 | 不生成，返回 `ok:false` | "全部源都是手动，没有可定时的" |
| 1440 | `FREQ=DAILY;BYHOUR=9;BYMINUTE=0` | |
| 10080 | `FREQ=WEEKLY;BYDAY=MO;BYHOUR=9;BYMINUTE=0` | |
| 其他 | 退到 DAILY，并在 `why` 写清"宿主只支持按天起的周期，你的 N 分钟按每天跑" | |

**这条不写清楚，后端会生成一个建不出来的任务。**

---

## 4. 阶段 P2 · 测试与代码审核

### 4.1 新增测试

| 文件 | 覆盖 | 条数 |
|---|---|---|
| `test/schedule.test.mjs` | `buildScheduleTask` 五种输入（0 / 1440 / 10080 / 60 / 非法 at） | ~7 |
| `test/closed-loop.e2e.test.mjs` | 八步走完 + 两条"跳步被拒" | 3 |
| `test/pipeline.test.mjs`（补） | `bulkInterval`、`runAll({onlyScheduled})` | +4 |
| `test/tools.test.mjs`（补） | `package.publish`、`collect.scheduleTask` | +3 |

### 4.2 闭环 e2e 要断言什么

```
accountId → sourceId → discoveryId → teardownId → ideaId → draftId → packageId → publishId
```

八个 id 首尾相接，任一环失败下一步拒绝执行，最后 `attributions.ofPublish(publishId)` 拿得到数据。
**这是"闭环成立"的唯一硬证据。**

### 4.3 回归

| 项 | 判据 |
|---|---|
| 全量测试 | ≥ 292 通过 / 0 失败 |
| 8 个审计脚本 | 全绿（样式/结构/接线/主题/token/按钮/文案/死 token） |
| 文案审计 | 新增文案没有破折号堆、没有"系统"当主语、没有标签串 |

### 4.4 代码审核

派真实角色审，**审线索不审结论**（上一轮教训：团队给的线索准，结论要自己核）：

| 审的人 | 看什么 |
|---|---|
| 架构师 | `lib/schedule.js` 的 rrule 是否覆盖宿主真实约束；批量写是否破坏"单一真相" |
| 需求官 | 闭环页八步说法与设计 §2 是否逐字对得上；三个出口是否真的是"能点的下一件事" |
| 边界 | 有没有偷偷建任务、偷偷发布、读平台登录态 |

**每条都要回代码核实**，核实不成立的直接丢掉。

---

## 4.5 审核结论与修复（已完成）

派了两个独立审核者（架构 / 需求）读代码，**不喂结论**。回来 19 条，逐条自己复现：

| 采纳结果的条数 | 说明 |
|---|---|
| **核实成立并已修** | 8 条 |
| **核实成立、记录但不修** | 3 条（见下） |
| **误判** | 1 条（见下） |

### 成立的（已修）

| # | 问题 | 怎么发现的 | 修法 |
|---|---|---|---|
| 1 | 第二个平台的发布**覆盖**了第一个平台的记录 | 复现：两个平台拿到同一个 `publishId`，url 被改写 | `publishes.schedule` 只在复用「未发布」的行；新建 `test/multi-platform.test.mjs` 钉住 |
| 2 | 三级标签的 `topic` 恒等于 `audience` | 复现：`topic` 和 `audience` 完全相同 | `pkg.tags` 的实际顺序是 `[人群, 角度, 钩子]`，按位置取必然错位；改成按字段取，`topic` 用 persona 名 |
| 3 | `fail()` 把 `{fields}` 塞进 `errors` 数组，界面会显示 `[object Object]` | 读代码 | `fail` 只收消息，字段映射单独作为 `fields` 键 |
| 4 | `bulkInterval` 会把并发删除的源写回来 | 读代码 | 写入前重读，行没了就跳过 |
| 5 | `package.publish` 工具的 `url`/`tags` 是死参数 | 读代码 | 工具转发 `payload`，并在 tool-defs 里声明 |
| 6 | `scheduleTask` 不传间隔时默认 1440，全手动账号也会生成「每天跑」 | 读代码 | 缺省改为读现有源里最大的间隔；全是 0 就拒绝 |
| 7 | ≥1 周的间隔一律变成「每周一」且不说明 | 读代码 | 超过一周时给 `fallback` 说明降级 |
| 8 | 界面给了「每 15 / 30 分钟」，宿主做不到 | 需求审核 | 下拉只留「仅手动 / 跟着定时任务跑」，任务对话框只留「每天 / 每周一」。**五个月份级的选项不如两个诚实的** |

### 记录的（成立但不改）

- **WEEKLY 带 `BYHOUR/BYMINUTE` 在宿主里显示成「自定义」**。不会被拒收（宿主 `checkCombination` 明确接受这个组合），只是表单会展开高级项。改它要动宿主的频率识别，超出本次范围。
- **`timeZone` 非法时抛 `RangeError`**。已修成返回 `{ok:false}`；但当前没有任何调用方传时区，属于预防性修复。
- **同一草稿重新 `build` 会重置 `scheduledAt` 和 `publishId`**。这条属实，但它不属于本次改动，且修它要动 `packages.build` 的合并语义，风险大于收益，记在 §7。

### 误判的（不修）

- **「`bulk-interval` 路由漏传 `everyMinutes`，选什么都变回只手动」**。
  用真实 service 打路由实测：`{"ok":true,"updated":2,"everyMinutes":30}`，两个源都改成了 30。
  审核者大概是只读了路由签名没跑。**这条印证了上一轮的教训：线索可信，结论必须自己跑。**

---

## 5. 阶段 P3 · 真机全流程

不是"测试通过"就算完，装进真实 profile 跑一遍。

| 步 | 做什么 | 判据 |
|---|---|---|
| 1 | 构建 client，拷 `client.js` | `dist/client.js` 与根 `client.js` 同大小 |
| 2 | 装进 profile（`plugin_manager`） | 插件列表里 enabled |
| 3 | **重启 DSH**（宿主改了 `lib/*.js`） | 新路由可用，不 404 |
| 4 | 刷新页面 | 菜单出现「闭环」，三 tab 能切 |
| 5 | 真网络采集一次 | 阮一峰 Atom 或 HNRSS，`found > 0` 且去重键正确 |
| 6 | 走完八步 | 每个 id 都拿到，发布包状态到 `published` |
| 7 | 归因写回 | `attributions.ofPublish` 有数，写回后选题页看得到变化 |
| 8 | 截图存档 | 闭环页 / 采集源 / 发布包三张 |

**第 3 步最容易漏**：client 改完刷新就见效，`lib/*.js` 改完不重启就是旧代码。新路由 404 八成是没重启。

---

## 6. 顺序与依赖

```
契约(§1)
  ├─→ F1 闭环页 ────────────────┐（只读 /state，不等后端）
  ├─→ F2 采集源 ─┬─→ B1 批量 ──┤
  │              └─→ B2 定时参数┤
  ├─→ F3 铺大纲 ──────────────→┤（路由已有，只需接）
  ├─→ F4 出口 ────────────────→┤
  └─→ F5 文案 ────────────────→┴─→ 测试 ─→ 审核 ─→ 真机
```

**关键路径**：契约 → F2 → B2 → 测试 → 真机。

**为什么 F1 完全不等后端**：它只读 `/state`，而八个数字现在就有。这也说明一件事——闭环页一直做不出来，从来不是后端的问题。

---

## 7. 不做什么

| 不做 | 为什么 |
|---|---|
| **自建调度器** | 宿主已有自动化任务，两个定时源必然打架。插件只出"跑一次"和参数 |
| **替用户建定时任务** | 不该在用户不知情时往自动化列表里加东西。生成参数 → 用户确认 |
| **改现有 11 个模块的分工** | 一动就跟设计文档 §8 脱节 |
| **重写 `client.js` 结构** | 手写 CSS-in-JS 那套被 8 个审计脚本盯着，换框架等于把审计全推翻 |
| **为主流程加合并提交** | 新页面必须与 NAV 同一批改，否则 `audit-wiring` 报死代码 |

---

## 8. 每一步"怎么知道做完了"

判据要能执行，不是形容词。

| 步 | 判据 |
|---|---|
| F1 | 第四张卡点进去是「研究」页；无账号时 ① 显示"待做" |
| F2 | 改一个源间隔 → 刷新 → 值还在；点定时任务 → 弹窗 rrule 含 `FREQ=DAILY` |
| F3 | 点铺大纲 → 出现 ≥3 个带 hint 的节，填一节保存后刷新还在 |
| F4 | 三种失败各造一次，每次都有一个能点的按钮，点了真跳 |
| B1 | `updated` 数 == source 数 |
| B2 | `10080` → rrule 含 `FREQ=WEEKLY`；`60` → 退到 DAILY 且 `why` 有说明 |
| B3 | 13 个工具 action 全通；`publish` 之后包状态是 `published` |
| B5 | 三源两零一 30，`runAll({onlyScheduled:true})` 只碰一个 |
| e2e | 八个 id 首尾相接，跳步被拒 |
| 真机 | 新路由不 404，八步走完，`ofPublish` 有数 |

---

## 9. 风险与预案

| 风险 | 后果 | 预案 |
|---|---|---|
| 新页面接不进 NAV | `audit-wiring` 报死代码 | F1 落地时同时改 `app.js`，不分开提交 |
| 用了 `kit.js` 没有的 token | `audit-tokens` / `check-tokens` 红 | 只用已存在的 `--gh-*`，不新增 |
| rrule 被宿主拒收 | 真机建不出任务 | B2 生成后先拿 `schedule_create` 试一条；失败就把频率降到天级 |
| 批量写覆盖用户手改 | 某个源的特殊间隔被冲掉 | 返回 `updated` 数，界面提示"将改写 N 个源" |
| 重启 DSH 打断会话 | 上下文丢 | 真机放最后，且先跑完全部测试 |

---

## 10. 工时估计

以改代码 + 跑验收计，不含等待：

| 阶段 | 估计 |
|---|---|
| P0 前端 | 最大块。F1 新建页约 200 行，F2 采集源约 120 行，F3/F4/F5 各约 50 行 |
| P1 后端 | 小。B2 是唯一有算法的地方 |
| P2 测试 | 中。e2e 那条最长 |
| P3 真机 | 中。成本主要在重启与排查 |

**顺序不能换**：后端先做会做出一个界面上放不下 `why` 字段的结构；测试先做没有东西可测。
