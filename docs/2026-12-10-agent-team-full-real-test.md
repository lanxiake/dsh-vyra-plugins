# Agent 团队插件：全面真机操作测试报告

**日期**：2026-12-10
**被测版本**：`dsh-vyra-agent-team 0.2.5`（宿主 pid 41336，端口 49819）
**测试方式**：真实客户端 + 真实宿主进程，不是单元测试替身

---

## 一、结论

七个视图全部可用，后端 20 个 op 的边界行为正确，并发派发与长跑稳定。
过程中**发现并修复了三个真实缺陷**，都是「任务的活干完了，但状态收不了尾」这一类，
在界面上表现为用户最熟悉的那个症状：**任务永远不消化**。

三个缺陷是**同一条链上的三层**，前一个掩住后一个，只有真机逐层往下挖才看得见：

| 层 | 缺陷 | 后果 |
|---|---|---|
| 派活侧 | 面板派活不解 `tool-loop` 熔断 | 成员一旦熔断，此后派给它的活永远卡 `pending` |
| 理解侧 | 缺 `attempt_id` 的报错说成 `stale`，正文也不给可照抄的参数 | 模型以为"过期了等下回"，原样重发到熔断 |
| 输出侧 | `attempt_id` 不在 `required` 里 | 约束解码根本不生成这个字段 —— **文案再清楚也没用** |

| 类别 | 结果 |
|---|---|
| UI 七视图 | 7/7 通过 |
| 后端 op 边界 | 8/8 符合预期 |
| 并发派发 | 3 条并行全部完成，0 卡 queued |
| 长跑稳定性 | 连续多轮无泄漏、无状态漂移 |
| 新发现缺陷 | 3 个，均已修复并有测试钉住 |
| 回归 | 1944 + 367 + 34 条测试，0 失败 |

---

## 二、UI 七视图

| 视图 | 验证内容 | 结果 |
|---|---|---|
| 概览 | 5 张成员卡、每卡任务数（Lead 3 / 架构师 9 / 开发 6 / 需求官 5 / 审核 8）、折叠展开 | 通过 |
| Bot 管理 | 5 张 Bot 卡，每卡「编辑 / 单聊 / 删除」+ 「新建 Bot」 | 通过 |
| 关系图 | 视角切换（进行中 / 在跑 / 待办 / 需处理 / 全部 / 只看成员）、成员层折叠、5 节点布局 | 通过 |
| 群聊 | 成员列表、消息定位器「我的消息 13」、「回到最新」、输入框空态时发送按钮 disabled | 通过 |
| 设置 | 默认模型双下拉（ydy-ds / deepseek-v4.1-flash-1017）、并发上限 4 | 通过 |
| 诊断 | 刷新按钮 + 日志行渲染（数据走 `log-tail`、只读、切页才拉） | 通过 |
| 历史 | 「历史团队」标题，无归档时列表为空 | 通过 |

**任务详情抽屉**：点任务行 → 右侧抽屉弹出，含「状态与结果 / 谁在做 / 时间」三区与关闭按钮。

### 三个曾被我怀疑、核实后确认「设计如此」的现象

写下来是为了下次别再查一遍：

1. **关系图只画 1 个节点** —— `graphCollapsed` 默认 `{ member: true, task: true }`
   （`lib/client/index.js:1614`），成员层默认折叠，只剩作为锚点的 Lead。
   点「▸成员」后 5 个节点全部出现。默认视角 `live` 只留有未完成任务的成员，
   当时其余 4 人空闲，所以也确实该折叠。
2. **诊断页无障碍树里只有「刷新」按钮** —— 日志行是纯 `div`，没有 role，
   不进无障碍树。数据侧用 `log-tail` op 验证过（`rows` / `path` 都在），渲染层由
   `client-panel-render.test.mjs` 覆盖。
3. **`group.post` 的 `pass: false`** —— `pass` 是 `isPass(text)` 的判定结果，
   意思是「这句话不是 pass 信号」（一条正常发言），不是「失败」。

---

## 三、后端 op 边界

| 输入 | 期望 | 实际 |
|---|---|---|
| 缺 `teamId` | 400 invalid | ✅ `缺少 teamId（团队 id，形如 t_1a2b3c4d）` |
| 不存在的团队 | 404 team-not-found | ✅ `团队不存在："t_ffffffff"` |
| 不存在的 assignee | 400 invalid | ✅ `assignee 指向的成员 a_00000000 不在名册里` |
| 纯空格 subject | 400 invalid | ✅ `subject 不能为空` |
| 不存在的 task | 404 not-found | ✅ |
| `log-tail` 带 `lines: 3` | 恰好 3 行 | ✅（注：参数名是 `body.lines`，不是 `args.lines`） |
| `list-teams` | `writable: true` + 6 项能力 | ✅ files / shell / jobs / web / skills / todo |
| `team-workspace` | 20 个文件 | ✅ |

---

## 四、并发与长跑

**并发派发**（同一成员连派两条 + 另一成员一条）：

```
k_0e6ac9eb → 审核  materialize → delivered(232ms) → acked → completed
k_6d45411b → 审核  materialize → delivered(200ms) → acked → completed
k_d25bba51 → 架构师 materialize → delivered(171ms) → acked → completed
```

三条全部完成，审核 `busyCount: 3 / queuedCount: 0` —— **没有一条卡在 queued**。

**长跑**：连续多轮派发，`list-teams` 最终 `openTaskCount: 0`，
日志持续正常写入（822KB），无泄漏、无状态漂移。

---

## 五、三个真实缺陷（已修复）

### 缺陷 1：面板派活路径不解 `tool-loop` 熔断

**症状**：审核并发跑完三条任务后被标 `blocked`，此后 `create-task` 派给它的活
任务建出来了、work 也建了，但永远停在 `pending`。日志只有：

```
dispatch.refused agent=a_e35117ea reason="blocked" wake="blocked"
```

**根因**：`group.js` 的自愈只覆盖 `send-user-message`。面板派活走的是
`opCreateTask → attachWork → 调度器 kick`，**完全绕开它**。于是自锁成立：

```
blocked → claimTicket 拒绝 → 不派活 → 跑不了一轮 → shouldClearBlock 永不满足 → 永久 blocked
```

**修法**：搭在 `attachWork` 已有的那次 `mutateOf` 闭包里，判据与 `group.js` 一致
（只解 `by === 'tool-loop-breaker'`），新增事件名 `block.cleared-by-task`。

**为什么这次不会再死锁**：早期两次修同一问题都因在外层再包一层 `mutateTeam` 而死锁。
这次自愈写在已存在的事务闭包内，不增加锁边界 —— 测试用
`assert.equal(mutateOf 出现次数, 1)` 钉死了这一条。

**真机对照证据**：修复前派给 blocked 的审核，日志确认 `reason=blocked` 且任务卡 pending。

### 缺陷 2：漏带 `attempt_id` 时，报错把模型引向"等待"而不是"补字段"

**症状**：审核连发三次**逐字相同**的参数直到熔断：

```json
{"status":"in_progress","task_id":"k_4a066982"}
```

令牌字段整个没有。任务其实最终是 `completed`，但模型认为自己没成功。

**两个根因**：

1. 派活正文只写「令牌：att_xxx」。中文"令牌"与工具参数名 `attempt_id` 之间那一步
   对应，对弱模型不是自动的 —— 它读不出"必须由我把它填进参数"。
2. 缺字段的报错沿用了 `stale` 这个词。`stale` 的语义是"你拿的是旧令牌，别重试、
   等下一次派活" —— 而真实情况是"你少了一个必填字段，现在补上就行"。
   用错词把模型引向等待。

**修法**：
- 派活正文增加一行可直接改一个字就用的完整参数样例（含本单 `task_id` 与 `attempt_id`）。
  「任务：」「令牌：」两行原样保留，解析它们的用例与 README 不受影响。
- 缺字段分支文案改成「缺参数」，点明是少字段不是过期，写出令牌值，给出可照抄 JSON，
  保留"连续两次相同就改用 `team_post` 收尾"的退路。code 仍归 `STALE`，只有文案变了。

### 缺陷 3：`attempt_id` 不在 `required` 里，模型根本生成不出这个字段

上面那条文案修复是**第二道保险**，它让模型看懂了自己缺什么 —— 但看懂了也填不出来。

重启后回归测试抓到开发成员在 summary 里写：

> 连续两次 team_update 都提示缺 attempt_id，
> 但**我的工具参数里没有 attempt_id 这个字段可填**

这和当年 `status` 那个坑是**同一个机制**：约束解码收敛到"满足 schema 的最短输出"，
**只有 `required` 里的字段才不会被省掉**。`status` 修好之后，模型稳定生成的是

```json
{"task_id":"k_...","status":"completed"}
```

`attempt_id` 整个没有。所以文案再清楚也没用 —— 那是**输出层**的问题，不是理解层的问题。

**修法**：

1. `required` 加 `attempt_id`，空串是合法值。
2. 纯追加证据（只 `note`、不改状态）**且令牌为空** → 放行。终态结算后令牌被清空，
   那条会话拿不出任何令牌；方向安全（不改状态）。这也正是模块注释承诺过的
   "终态任务补得进去" —— 在此之前它其实**不可达**（2026-12-02 评审点过这个自相矛盾）。
3. 纯追加 + **错误令牌** → 仍然拒绝。空是"我没有"，错是"我主张了一个不属于这一代的
   凭据"，可能是别的任务/别人那一代，放行等于让 stale 调用污染工作记录。
4. 锁内重判的判据与锁外**逐字同源**，否则会出现"它说成功了但没生效"。

**验证**：三条并发任务（架构师/审核/需求官）全部 `completed`，日志里
**没有一条**「缺 attempt_id」「熔断」「相同参数」记录，全是 `team_update 成功`。

---

## 六、侧栏会话排序：一个不需要改代码的"bug"

用户报「智能团队下面的会话也需要时间倒排」。实际顺序是 `3天 → 2天 → 1天 → 6小时 → 刚刚`
（正序），但这不是排序坏了，而是侧栏用的是**「手动排序」**。

宿主自带开关：**视图选项 → 最近更新**。切换后立刻变成
`刚刚 → 39分钟 → 1小时 → 1天 → 2天`，且对所有工作区分组一致生效（插件开发区也一并理顺）。

这条记下来是因为**下次别再往代码里找**：会话列表是宿主侧栏（`dsh-client-ui-sidebar`）的职责，
本插件只在 `sidebar.panellist` 注册了自己那一行图标，不参与会话列表与排序。

---

## 七、修复过程中的方法论收获

### 会话日志才是"模型到底发了什么"的唯一来源

文件日志只记 `team_update 第 3 次连续相同参数`，**不记参数内容**。要看清模型发了什么，
必须解 zstd 多帧会话日志：

```
~/.dsh/sessions/--<encoded-cwd>--/<sessionId>/session.v4.jsonl.zstd
```

每帧以 `28 B5 2F FD` 开头，逐帧解压再拼。行结构是 `{type, seq, time, data}`，
其中 `type` 为 `tool/call` 时 `data.arguments` 是**字符串形式的 JSON**（不是对象）——
这是第一次解析失败的原因。

### 提示语里用错术语，比不给提示更糟

`stale` 在协议里是"凭据过期"的意思。把这个词用在"你漏了一个字段"上，
模型会去等下一次派活，而正确动作是立刻补字段重发。**错误术语会稳定地把模型
引向错误动作**，然后表现为"它反复做同一件没用的事"。

---

## 八、测试基线

| 插件 | 结果 |
|---|---|
| `dsh-vyra-agent-team` | 1944 / 1944 |
| `vyra-media-studio` | 367 / 367 |
| `dsh-expert-orchestrator` | 34 / 34 |

新增测试：
- `block-self-heal.test.mjs` +3 条（派活路径也要解熔断、判据一致、只能有一把锁）
- `scheduler.test.mjs` +1 条（派活正文必须含可照抄的 `attempt_id`）
- `member-tool-schema.test.mjs` +2 条（`attempt_id` 必须进 required；空放行/错拒绝要分开）
- `tools-member.test.mjs` 改写 1 条（缺字段报错必须点明缺字段 + 写出令牌值 + 给样例 + 写明退路）

---

## 九、遗留

- `include:tool-agent-team` 仍是 `fiberPhase: pending`（与本插件无直接关系，未深查）。

## 十、开发提示

**profile 里的插件目录是软链接指向仓库源码**：

```
~/.dsh/profiles/desktop/node_modules/dsh-vyra-agent-team/
    lib/  ->  <repo>/plugins/dsh-vyra-agent-team/lib/
```

所以改源码即改 profile，**不需要 `plugin install` 重装**。但宿主内存里的 ESM
模块要重启才重新加载 —— 这一条省掉的是一次重装，不是一次重启。
