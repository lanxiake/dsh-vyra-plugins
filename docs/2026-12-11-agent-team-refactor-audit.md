# `dsh-vyra-agent-team` 重构评估报告

**日期**：2026-12-11
**范围**：`plugins/dsh-vyra-agent-team`——lib 生产代码 **34,329 行 / 73 文件**，测试 **39,136 行**，scripts **2,105 行**
**口径**：只看过度设计与复杂度。正确性、安全、性能不在本报告内。

---

## 一、为什么改

三个数字先摆出来：

| 项 | 数值 |
|---|---|
| lib 生产代码 | 34,329 行 |
| test 测试代码 | 39,136 行（**是生产代码的 114%**） |
| 6 个超千行文件 | `web-routes` 3176 · `client/index` 2846 · `group` 1883 · `tools/lead` 1542 · `tools/member` 1526 · `scheduler` 1497 |
| 注释占大文件比例 | 21% – 40% |

但行数本身不是理由。真正的理由是这几天我自己踩到的三件事：

| 踩的坑 | 症状 | 要同步几处 |
|---|---|---|
| `tool-loop` 熔断自愈 | 「排队任务永不消化」，用户等 24000 秒没回应 | `group.js` + `web-routes.js`，判据必须逐字一致 |
| `attempt_id` 必填 | 成员连发三次同样参数直到熔断 | schema / 派活文案 / 报错文案三处 |
| `duty` 字段 | 名册里恒为 `null`，心跳永远扫不到 | `newAgent` / `AGENT_KEYS` / `agentFieldsOf` / `opSaveBot` **四张表** |

**共同点：一个改动要在 3–4 个地方同步，漏一处就静默失效，没有报错。**

这才是要删的东西。风险不是"删错了会崩"（有 1986 条测试兜底），是**"不敢删"**——
34k 行里我已经要靠 grep 才能找到某个能力实现在哪。

---

## 二、改什么

### 第 1 批：一次性排查脚本（零风险）

**删 23 个文件，1,401 行。** 判据是「package.json / README / test 里一处引用都没有」：

```
tmp-chatalign  tmp-db  tmp-proto  team-review-http  team-review-read
verify-create-task  verify-live-fixes  dispatch-media-gap  probe-ui-wiring
audit-arch  read-session  session-user-turns  dump-session-raw  read-session-toolcalls
clear-block-once  inject-block  set-duty  sync-duty-to-roster
md-usage-report  md-corpus-check  probe-ops  append-schema-tests  find-unused
```

**保留 8 个**——它们不是残留，是**产品的一部分**：

| 脚本 | 为什么留 |
|---|---|
| `build-client.mjs` / `check-profiles.mjs` / `run-e2e.mjs` | 在 `npm test` 链路里 |
| `inspect-ledger.mjs` / `peek-session.mjs` / `post-task-utf8.mjs` / `team-review-deadlock.mjs` | **README 里明确写着怎么用**，是给用户的排障工具 |
| `probe-host-tokens.mjs` | 被测试引用（验证 CSS 令牌真实存在） |

> 判断标准不是"我看着像没用"，而是"文档/测试/构建是否引用"。README 里那 4 个是真的有人会照着敲。

### 第 2 批：死 import 与重复分支（低风险）

| 项 | 位置 | 动作 |
|---|---|---|
| `renderBotHome`、`taskGroups` 是**死 import** | `client/index.js:96,98` | 删 import（函数留给测试） |
| `dueMembers` 兼容 `Record` 形态的 `lastBeat` | `lib/duty.js` | **不改**——测试就用 Record 传，删了会让"刚跑过"被当成没跑过（试过，红了） |

**净减 2 行。** 汇报里原本列的另外三项（`shouldWake` 分支归并、`parseInline` 包装、`//host` 分支合并）我**没有做**——理由见第四节。

### 第 3 批：合并四张字段表（最该做）

这是唯一真正咬到我的东西：

| 表 | 位置 | `duty` 漏在哪 |
|---|---|---|
| `newAgent` 硬编码字段 | `lib/state/team.js:489` | ✅ 名册里 `duty: null` |
| `AGENT_KEYS` 必需清单 | `lib/state/team.js:331` | 加错过（6 条用例红） |
| `agentFieldsOf` 桥接表 | `lib/bot/team-sync.js:72` | ✅ 漏过 |
| `opSaveBot` / `opCreateBot` 分支 | `lib/web-routes.js` | ✅ 都漏过 |

**改法**：一个 `AGENT_FIELDS` 常量声明「哪些字段从 Bot 流进名册、各自的默认值是什么」，
`newAgent` / `agentFieldsOf` / `fillMissingAgentFields` 三处全部由它派生。

**收益不是省行数，是消灭一整类 bug**：`duty` 这一轮返工（三个 commit `d84`→`50d`→`783`）
全部是在补这四张表漏掉的地方。合并后加一个新字段只需要加一行。

---

## 三、影响范围

### 这三批都不碰的东西

| 面 | 说明 |
|---|---|
| **运行时行为** | 零变化。第 1 批删没人引用的文件；第 2 批删一个 import；第 3 批是内部结构，判断逻辑一字不改 |
| **数据格式** | 名册 / 任务 / bot JSON 结构不变 |
| **API** | 20 个 op 请求与响应不变 |
| **UI** | 七个视图、Markdown 渲染、任务抽屉都不变 |
| **依赖** | 零 dependencies，本来就没有可减的 |
| **测试** | 1986 条全绿是验收线，每一批都必须过 |

### 唯一有感知影响的地方

删掉那 23 个脚本后，**如果**你之前靠其中某个手工排障，它会不见。这就是要你确认的那件事（见第五节）。

---

## 四、我放弃的三项（原报告列过，实测后撤掉）

写报告时列了、动手时发现不划算，如实撤掉：

| 原计划 | 为什么撤 |
|---|---|
| `shouldWake` 里 `removed` 分支归并进 `status !== 'idle'` | 省 1 行，但要先确证「`removed` 状态不可能与 `idle` 并存」。查不到确证就是拿行为赌 1 行，不干 |
| `parseInline` 是 `inlineSpans` 的纯转发包装，删掉 | 它只被**测试**调用，而测试正靠它验证行内解析。删了要把 9 处测试改成 `inlineSpans`，净收益 -6 行，不值 |
| `//host/x` 协议相对分支合并 | 与主分支逻辑其实不同：主分支走 `new URL(href)`，这条要先补 `https:` 前缀再走。合并会让两种输入走同一条路，省 9 行但增加一处"为什么这里要先补协议"的困惑 |

**结果：第 1+2 批实际 -1,403 行，比报告预估的 -1,742 少 339 行**——
少的那部分全在上面这三项里。保守是故意的。

---

## 五、需要你确认的一件事

**那 23 个待删脚本里，有你平时手工在用的吗？**

我按「文档/测试/构建零引用」筛的，但你可能记得某个具体的：

- `read-session-toolcalls.mjs` / `dump-session-raw.mjs`——解 zstd 会话日志、看模型到底发了什么参数。**这两个是真的有用**，我就是靠它们找到 `attempt_id` 那个根因的。
- `clear-block-once.mjs`——手工清 `tool-loop` 锁。现在有 HTTP op `clear-member-block`，且 0.3.0 已能自愈。
- `set-duty.mjs` / `sync-duty-to-roster.mjs`——手工设岗位。现在 `create-bot` / `save-bot` 都认 `duty`。

**我的建议**：留 `read-session-toolcalls.mjs` 一个（写进 README），其余删。
它解决的是「模型实际发出了什么参数」这个每次排查都会问的问题，而 `peek-session.mjs` 只能看日志最后几行、看不到 tool/call 的参数。

---

## 六、执行顺序

1. 删 23 个脚本 → 跑 1986 条 → 提交
2. 删 2 个死 import → 重建 client.js → 跑 1986 条 → 提交
3. 合并四张字段表 → 跑 1986 条 → 提交

每步独立提交，出问题时能精确回退。
