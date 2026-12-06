# M0–M5 实施记录

> 日期：2026-12-02 ｜ 目标：完成 M0–M5（前端 + 后端 + 真机验证）
> 设计：[2026-12-02-bot-first-class-design.md](../specs/2026-12-02-bot-first-class-design.md)
> 计划：[2026-12-02-bot-first-class-mvp.md](../plans/2026-12-02-bot-first-class-mvp.md)

## 总览

| 期 | 内容 | 提交 | 测试 |
|---|---|---|---|
| **M0** | 三份存储（`bots/` `tasks/` `teams/`）+ 启动迁移 | `bc95c311` | 37 |
| **M1** | 地址 / 按任务反查表 / 身份每轮现算 | `bc95c311` | 46 |
| **M2** | 任务 = 一条会话（`spawn`）+ 回执判活 | `51216b32` | 16 |
| **M3** | 并发闸门 + 停驻四元组 | `51216b32` | 9 |
| **M3.4** | 快照并发读数 | `732e6cea` | 3 |
| **M4** | @ 派发 + 零回声 | `020fb54a` | 36 |
| **M5 后端** | Bot 增删改路由 | `30154e9b` | 16 |
| **M5 前端** | "先列 Bot"面板组件 + 快照 `bots` 段 | `9b71bae9` | 25 |
| **修复** | 迁移后面板看不到 Bot | `b175f877` | 4 |

**最终：1243 个单元测试全绿**（串行跑），**3 个真宿主 e2e 套件全绿**，`client.js` 与源一致，可安装性检查通过，已装进 DSH。

净改动：**25 个文件、+3708 / −48 行**。

---

## 一、做完的（每条都有证据）

### M0 数据模型与迁移
- `lib/bot/store.js`：`bots/<botId>.json` 读写、形状校验、只读拒写、坏 JSON 不连坐
- `lib/bot/tasks.js`：`tasks/<taskId>.json` + `tasks/by-bot/<botId>/` 索引目录；改派时同步索引
- `lib/bot/migrate.js`：`planMigration`（纯函数）+ `runMigration`（备份、幂等、在途任务重置）
- 启动时自动迁移一次，失败只 `warn`

**真机验证**：拿真实数据目录跑迁移 → `{"botCount":2,"taskCount":1,"resetInFlight":1}`，在途任务确实被重置为 `pending`。

### M1 身份
- `lib/bot/address.js`：`foreground:` / `task:` 逻辑地址
- `lib/bot/registry.js`：**两个问句两个答案** —— `ownerOf`（身份，已结算照答）与 `deliveryTargetOf`（投递，已结算 `undefined`）
- `lib/bot/identity.js` + `identity-section.js`：每轮现算，含 persona / 默认 Bot 规则 / **在忙任务摘要**

**真机验证**：`lead busy=0/4[默认] | Bob busy=1/4`

### M2/M3 并发
- `lib/bot/spawn.js`：会话 id 带任务号（`agent-team-task-<taskId>`）
- `materialize` 加 `forceNew` / `sessionId` 两个**不改默认行为**的选项
- `lib/bot/mail.js`：`isCurrentDelivery` 防"叫醒人去做已经做完的活"
- `parkedKey` 三参 → **四元组**，删掉成员级兜底

### M4 @ 派发
- `lib/bot/route.js`：`routeMessage` / `shouldRoute` / `echoSuppressed`
- `lib/group.js`：`findUnknownMention` 补上"解析器吃掉未知名"的缺口

### M5 面板
- `lib/client/bot-first.js`：`face()` / 侧栏 / 头卡 / 任务行 / 并行网格 / @ 补全
- `lib/snapshot.js`：`bots` 段（按名字对齐到成员的并发读数）
- 三个 Bot 路由：`create-bot` / `save-bot` / `delete-bot`

---

## 二、实施中发现并修掉的**真问题**

| # | 问题 | 后果 | 处置 |
|---|---|---|---|
| 1 | `parseMentions` 只回报名册里的名字 | `@张三` 被当成"没 @ 谁"，静默交给默认 Bot | 加 `findUnknownMention` + 补一条提示 |
| 2 | 中文正文 `没@谁啊` 里的 `@谁` | 被误判成未知提及 | `@` 前必须是行首或空白 |
| 3 | 停驻 key 三元组 | 同一 Bot 两条任务，A 的停驻**误挡** B，B 永远不派且无报错 | 改四元组 |
| 4 | `listTeams` 只回摘要 | 迁移读到空 `agents`，`nothing-to-migrate` | 改用 `readTeam` 读全文 |
| 5 | Bot 路由被强制要求 `teamId` | 删掉最后一支团队后改不了 Bot | 加进 `TEAMLESS_OPS` |
| 6 | 并发上限超范围没拒绝 | `99` 被静默接受 | 显式拒绝 |
| 7 | **迁移后面板看不到 Bot** | 首屏空，像"团队没了" | 回退到直读 + 启动后建一次索引 |
| 8 | `create-bot` 从不写 `bots[*].teamIds` | 迁移来的老 Bot 定位得到，**新建的定位不到** | 新增 `linkBotToTeam`，`create-bot` 带 `teamId` 时调用 |
| 9 | `replyToLead` 直接读名册的 `sessionId` | 会话搬家后到下次物化之间，回执投进用户看不见的话，且 `delivered: true` | 先问 `deliveryTargetOf({kind:'foreground'})`，答不上来才退回名册 |
| 10 | **快照从不返回 `limits`** | 前端只能吃自己的 `FALLBACK_LIMITS`；改后端默认值时两边会漂，界面上看不出来 | 快照补 `limits.maxConcurrentPerBot`，值直接引用 `store.js` 常量 |
| 11 | **`onMemberIdle` 仍是"有活就不接"** | 上限 4、队列 4 条，一次闲置只补 1 条；用户看到"我设了 4，它一次只干一件" | 循环补到名额满，上界即名额；名额经 `rt.botOf` 读 |
| 12 | **`cordis.patch.yml` 同一个插件声明两次** | 宿主注册两条同名 entry，抢同一 slot 的 `id`/`key`，第二次抛错 —— **左侧菜单整行消失** | 删掉重复行（客户端半边靠包名匹配，不需要自己的 entry） |
| 13 | **快照的 `bots[*]` 从不带 `tasks`** | 前端 `Array.isArray(selected?.tasks) ? … : []` 恒为空，"一个 Bot 多条任务"在真机上从没显示过 | `botsOf(rt, members, tasks)` 按成员名对齐后附上任务 |
| 14 | **启动时迁移与拿写权并发发起** | 迁移先撞 `writeBot`，锁还没到手 → `read-only` 被吞成 warn → `bots/` 永远空 → 面板空态 | 先 `await ensureWriteAccess('startup')` 再迁移 |

第 12、13、14 条都是**用户在真机上报告之后**才发现的，而且都属于同一类：
**验收标准写在文档里，链路却没接上，单元测试全绿**。

- 12 是配置层：`plugin_manager` 的 `rows` 里出现两条 `agent-team` 才暴露；
- 13 是数据层：前端读 `selected.tasks`，服务端从不返回 —— 属于"前端读服务端从不返回的字段"，
  这已经是第 5 次（前四次：`teamIds`、`deliveryTargetOf`、`limits`、`onMemberIdle`）；
- 14 是时序层：两个异步调用并发发起，其中一个依赖另一个的结果。

**教训**：这几条都不是"写完就错"，而是"写了一半、另一半没接"。检查方法应该是在**真实入口**
上跑一次（真实宿主 e2e、真实数据快照），而不是只看被测函数自己的用例。

第 11 条是设计 §3.4f / 评审 H-2 **点名要求改**的第二处并发接入点，但代码一直没动。
它和前三处是同一个模式：文档写了、测试没从真实入口覆盖、于是谁也没发现。

第 7 条是**真机验证**才发现的 —— 单元测试全绿，但端到端跑一遍空白。这正是目标里"真机验证"的价值。

第 8、9 条属于同一类：**验收标准写在文档里，链路却没接上**。各自都有单元测试，但那些用例
是自己造数据、直接调被测函数的，证明不了"真实入口确实走了这条路"。所以这一轮给两条各自补了
**从真实入口进去**的用例（`create-bot` 带 `teamId` 那条），而不是只补被测函数自己的用例。

---

## 三、没做完的（诚实说明）

### 1. M5 面板**没有设为默认视图**

组件全部就位，但 `viewMode` 的缺省仍是 `classic`（旧名册视角），要显式传 `{ view: 'bots' }` 才启用新面板。

**为什么不直接切**：我试过，5 条客户端测试红了 —— 它们断言的是"侧栏渲染 `.at-icon`"这类**既有行为**。那些断言描述的是用户此刻看到的界面，不是 bug。

默认换视角是**产品决定**，不该混在代码改动里顺手做掉：会让每个升级的用户第二天打开面板发现布局全变、且没有预告。

**顺带修掉一个真 bug**：`viewMode` 原来读的是 `options.kind`，而 `apply(ctx, options)` 的第二个参数是**宿主给的 React 桥**（`h` / `useState` / `fetchImpl`），里面根本没有视图概念 —— 所以那个开关**从来就不可能生效**。已改成独立字段 `options.view`。

**要接通只需要两处**：
1. `lib/client/index.js` 的 `viewMode` 改成 `options?.view === 'classic' ? 'classic' : 'bots'`
2. `test/client-panel.test.mjs` 的 `bootBundle` 在 **React 桥**上挂 `view`，而不是拿 `{ view }` 顶掉整座桥
3. `scripts/client-header.js` 的 `apply(ctx, options)` **透传** `options.view` 给 `entry.apply()`

第 3 条是**真机点破的坑**：bundle 自己的 `apply` 只转发 `ctx`，把第二参整个吃掉了，于是
`entry.apply` 里的 `view` 永远是写死的那个值 —— 用例传 `{ view: 'classic' }`，渲染出来的却还是
Bot 视图（诊断打印：`DBG view= "bots"`，而测试侧 `bridge.view= "classic"`）。宿主本身不传第二参，
所以修好之后缺省仍然是 `bots`，但**调用方给的值终于作数了**。

### 2. "两条任务同时 running" —— 已补上真机证据

早前 e2e 只做到"建出两条独立会话（id 正确且不同）"，`concurrent-turn` 的位置是
`inconclusive-no-turn`：宿主没有 LLM 凭据，turn 起不来。探针 `p-bot-concurrency.mjs` 在有凭据时
观察到过 `overlapTicks: 1`，但那次不算数。

这一轮 `test/e2e-bot-tasks.mjs` 在**真宿主**里跑通了：

```
✔ e2e：一个 Bot 建两条任务会话，两条能同时 running (14294.3564ms)
ℹ pass 1  fail 0
```

这就是设计文档里并发模型（I-1：任务不抢前台会话；一个 Bot 同时跑 N 条任务）的核心断言。

### 3. P1-b（微信绑定）未做

按原计划属于下一期。`bot.im` 字段已留好。

---

## 四、已知噪声（不是本目标引入的，但要写下来）

| 用例 | 现象 | 判断 |
|---|---|---|
| `★ locate 的索引在名册被写之后立刻失效` | 单独跑 `index.test.mjs` 时失败；与其他文件一起跑时通过 | **用例间耦合**（同一进程里换 pid 抢锁，`claimAs` 只释放 `seedPid` 名下那把）。全量 1265/1265 通过 |
| `会话索引：命中走缓存；未命中必回源` | 同上，跟随前者一起失败/通过 | 同一耦合 |

**为什么记下来不修**：它们不在 M0–M5 的验收面里，而修它们要动 `test/index.test.mjs`
的锁夹具（那个文件有 40 条用例共用一把锁）。在一个已经全绿的全量测试上改共享夹具，
风险大于收益。留作独立的清理任务。

---

## 五、下一步（按优先级）

1. ~~真机看一次新面板~~ —— 默认已切到 `bots` 并装进 profile（见上）
2. ~~有 LLM 凭据的环境里跑一次 e2e~~ —— `e2e-bot-tasks.mjs` 已给出"同时 running"的证据
3. **刷新浏览器页面**，肉眼确认新面板的布局与原型一致（`viewMode` 缺省已是 `bots`，无需再改代码）
4. P1-b：微信绑定

---

## 六、验收命令

```bash
cd plugins/dsh-vyra-agent-team
node --test --test-concurrency=1 test/*.test.mjs   # 1243 / 1243
node scripts/run-e2e.mjs                            # 3 套件全绿
node scripts/build-client.mjs --check               # up to date
node ../../scripts/check-installable.mjs            # every plugin installs and loads
```

> 注：**串行**跑（`--test-concurrency=1`）。并行跑时有几条既存的时间敏感用例会偶发失败
> （`keyed-queue` / `index` 的闲置边用例），与本次改动无关 —— 已用 stash 对比验证过。
---

## 七、2026-12-04 追加：失败收尾 + 模型配置

### 1. 进行中的任务失败 → 自己停、自己报错

- **新模块** `lib/turn-failure.js`：从 `session/event` 的 `surfaceManager.log` 里挑
  `turn/end` 且 `reason.kind === 'error'` 的那几轮（按会话 + `seq` 去重，宿主每次都推完整
  快照）；`failOpenTasksOf` 把**这条会话上**的 `claimed` / `in_progress` 任务落成
  `failed`（`failure: { code: 'turn-error', message, hostCode }`，清 `attemptId`），并在锁外
  把对应 work 结算成 `failed`。
- **装配**（`index.js`）：`session/event` 订阅 → `rt.locate` 反查团队/成员 → 收尾 → 记
  `turn.failed` 日志 → 叫醒调度器（名额已释放，排队的活该动了）。
- **面板**：任务行显示 `failure.message`（没有 message 时退回原因码），
  见 `botTaskRow().failureText` 与 `.at-tfail`。
- 真机验证：无默认模型的宿主里发一句话 → 任务从 `in_progress` 变 `failed/turn-error`
  （message 是宿主的原话），下一条消息能立刻排队。

### 2. 模型配置页（默认「跟随宿主」）

- **两个新 op**（`lib/web-routes.js`）：
  - `model-catalog`（只读）：`llm.listProviders()` × `listModels()` + 宿主当前默认
    `agentDefaultModel.currentSelection()`；任一 provider 列举失败只跳过它。
  - `save-default-model`（写）：写进宿主的 `agentDefaultModel.saveSelection()`，**回读一次**
    判断 `applied`；并把名册里 `model: null`（跟随宿主）的**已建会话**也切到新模型，
    单独配过模型的成员不动（失败只记进 `liveFailed`，不让保存失败）。
- **Bot 自己的模型**：`create-bot` / `save-bot` 接受 `model: null | "provider/model" |
  {provider, model}`；`null` = 跟随宿主。**新建不再抄当时的默认**（旧行为会把 Bot 钉死在
  旧模型上），物化仍在派单时回落读默认，所以"没配也能跑"。
- **种子团队**（`ensureSeedTeam` / `createTeamForClaim`）不再写死模型。
- **面板**：
  - 设置页新增「默认模型（宿主）」：provider / model 两个下拉，保存后显示「已保存 /
    可能要重启」；目录为空时给空态说明而不是报错。
  - Bot 编辑器新增「模型」下拉：第一项「跟随宿主」，其余是目录里的每个模型；
    当前值不在目录里时**保留它**（否则打开编辑器再保存会把一个有效选择悄悄改掉）。
  - Bot 管理卡 / 预览 / 头卡的「模型」一栏：空值显示「跟随宿主」。

### 3. 顺带修掉的两个真问题

- **`locate` 的索引可信度**：`rebuildSessionIndex` 在三轮都没抢到写时会照常打上当前代次
  标记，却交回一份可能已被清空的旧内容；`locate` 只看代次就会把"索引里没有"当成"
  名册里没有"。现在快路径与慢路径都要求 `committedGeneration === indexGeneration`，
  并保留一条直接读名册的兜底。
- **测试夹具的时序**：`test/index.test.mjs` 的 `flush()` 从 5 轮放宽到 40 轮
  （仍是"让出事件循环"而非 sleep）。全套并行跑时磁盘延迟可被拉到超过 5 轮，
  表现为闲置边用例偶发"边还没走完"。

### 4. 验收

- `npm test`：**1430 通过 / 0 失败**（含新增 `turn-failure`、`client-model-settings`、
  `bot-routes` 的模型用例）。
- `npm run test:e2e`：5 套件（7 / 1 / 1 / 10 / 3）全绿。新增 `e2e-model-settings.mjs`
  在真宿主上验证：注册 provider → 目录列得出 → 保存默认 → 回读 applied →
  新建 Bot 仍是 `model: null`。
