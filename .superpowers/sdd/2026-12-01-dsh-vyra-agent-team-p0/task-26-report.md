# Task 26 — 收掉三处欠账 + 本地安装/真机测试

> 实现子代理 `t26-impl`。分支 `feat/dsh-vyra-agent-team`，起点 HEAD `de8eda4`，基线 **981 pass / 0 fail**。
> 本文所有数字都是**本机跑出来的**；没跑到的项在 §3 里逐项写"未做 + 原因"。

## 0. 结论（先看这里）

| 项 | 状态 |
|---|---|
| **A-1** 三个零调用导出 | ✅ 已收：`installReport` **补真实入口 + 同源保证**；`__guardFor`、`MaterializeError` **删除**（判据写进代码） |
| **A-2** `team_ask` 的钥匙断言 | ✅ 已补 2 条用例（真实 `team_ask`，三条来源互不代劳） |
| **A-3** e2e 临时 profile 泄漏 | ⚠️ **部分完成**：泄漏的**根因**（宿主不跑 disposer → 账本句柄一直开着）已修，`rt.dispose()` + `process.exit` 兜底已加，单测钉住；但 **Windows 上 e2e 的目录仍删不掉**，`%TEMP%` 计数**仍然每次 +1**。详细的"已确证 / 未确证"在 §3.3。**我没有做到这条的验收标准。** |
| 单测 | **986 pass / 0 fail**（基线 981，新增 5 条） |
| 变异 | **5/5 全部被抓**（见 §4） |
| `check-installable` / `build-client --check` | 清 |
| e2e | **6/7**（`t06` 红 —— 见 §3.3；其余 6 条绿） |
| 任务 B（本地安装 + 真机） | **未开始**（A 未提交、A-3 未达标；按"先 A 提交，再 B"的顺序） |

---

## 1. 任务 A 逐条处理

### A-1 三个零调用的导出

**处理方式与判据**（判据都写进了代码注释，不只是报告里）：

| 导出 | 二选一 | 判据（写在哪里） |
|---|---|---|
| `installReport(agentCtx)` | **补真实入口** | 它是"这个会话**最终**是什么工具面"的唯一只读出口（`installToolsFor` 的返回只覆盖**一次调用**）。补的同时把它从"第二条真相"改造成**报告本身的投影**：三个读者（返回值 / `runtimeSetup.tools` / `installReport`）共用一个 `toolInstallationReport(report)` 与一张 `REPORT_KEYS` 键表（`lib/tools/index.js:352-397`） |
| `__guardFor(rt)` | **删掉** | `makeGuard(rt)` 已经**只有**一个消费者：`ctx.effect` 里 `tools.guard(makeGuard(rt))`。测试要调守卫时经 `installToolsFor` 真实装出来的 `tools.guard` 调用即可（`tools-scope.test.mjs` 早就这么做）。`__guardFor` 是"为了测试再开一个后门"，而它与生产唯一的差别就是**没装**——正好是"替身比宿主松" |
| `MaterializeError(code, message)` | **删掉** | `materialize` 的出口是判别式结果对象（模块注释明写"永远不抛"），调度器拿到的失败是 `{ ok:false, reason }`，**全仓零调用**。保留它 = 留一个"看起来能用"的假接口。私有 `codedError` 保留（内部还有一处真用），并在注释里写明"曾经导出、为什么不再导出"（`lib/members/materialize.js:232-243`） |

**顺带修掉的两个真实问题**（都是"同一个函数"这条路上的必然产物，不是顺手改的）：

1. **`runtimeSetup.tools` 早先是手抄的一份**（照报告字段逐字抄）。报告改了名字/多了桶，名册那一格就开始说谎，且**没有用例会红**。现在它走 `toolInstallationReport(outcome.teamTools)`（`materialize.js:1274-1290`）。
2. **`installToolsFor` 的两条返回路径不同键**：fail-closed 分支少了 `denyApplied`，下游读到 `undefined`。已补齐（`lib/tools/index.js:200-215`）。
3. **`denyApplied` 的语义修正**：早先只在"这一次送了 deny"时才有值，于是**任何一次幂等重装**都会让面板（审查 M-6 的"第二层到底遮住了什么"）读到空。现在它记的是这个 scope 此刻的事实；`options.denyAppliedKnown === false` 是显式退出开关（`lib/tools/index.js:225-236`）。

**新增用例**（`test/tools-scope.test.mjs`，全部 `{ timeout: 5000 }`）：

- `★ 三处报告逐键相等：installReport(agentCtx) ≡ 运行时报告 ≡ 名册里的那一格` —— 从**真实的 `installToolsFor` 返回值**取期望，逐键比 `installReport` 与**磁盘上的名册**；并断言名册**不**存"这一次调用"的字段（`registered`/`skipped`/`warnings`/`alreadyInstalled`）。
- `★ installReport 不是第二条真相：它读的就是 installToolsFor 记下的那一份` —— 同一 ctx 先 member 再 lead：`role` 报最后一次、`names` 是并集（7 个）、`deny*` 三个桶逐键相等。

### A-2 `team_ask` 的钥匙断言

新增 2 条用例（`test/tools-member.test.mjs`，`{ timeout: 5000 }`）：

- `★ 问完之后：任务上的钥匙存在、账本能查到、from 是提问者、to 是被问者`
  1. **前置**：问之前名册里任务数为 0、账本 work 行数为 0 —— 所以后面的 `outgoing` **只可能是产品写的**；
  2. 真 `team_ask`（Alice→Bob）→ 读**名册**取 `task.outgoing.workId`；
  3. `db.getWork(workId)` → `from === ALICE`、`to === BOB`、`teamId` 对、`status` 非终态；
  4. **第三个来源独立点名同一条**：事件账本里的 `ask` 记录 `work === workId`、`from`/`to` 同、正文原样；
  5. 返回值里的 `workId` / `workRef` 只是同一把钥匙的回声。
- `★ 目标忙、只排队：任务有钥匙之前没有 work，事件里也如实说 work 为 null（不编一个）` —— 分开断言"没有"，否则"写了钥匙但指向一条不占它的 work"会被掩盖。

### A-3 e2e 临时 profile 泄漏 —— **部分完成，清楚说明哪一半**

#### 3.1 已确证的事实（探针实测，不是推理）

| # | 事实 | 怎么测到的 |
|---|---|---|
| 1 | **`host.dispose()` 不跑插件的 `ctx.effect` disposer** | `test/probes/_tooling/t26-dispose-path.mjs`（已删）：真宿主 `host.dispose()` 之后 `rt.db()` 仍非 null、`rmSync` EPERM |
| 2 | 账本句柄开着 → 目录删不掉 | 同上；且手动 `close()` 之后同一目录立刻 `rm` ok |
| 3 | e2e 的 5 个挂载点里**只有 `t04` 的重启实例**留下一个没关的句柄；t02/t03 的 `rt.db()` 也被打开并缓存 | 用 `--expose-internals` 换掉 `internalBinding('sqlite').DatabaseSync` 计数：teardown 后 `OPEN_SQLITE = 1`，位置 `<sandbox>/t04/work.sqlite`，且**不在**插件的台账里（插件的 `trackOpenLedger` 只收 `apply` 自己那次 `openDb`） |
| 4 | 修复后**同一进程里**把剩下那个 `close()` 掉，目录**立刻** `rmSync` ok | 同上实验（`{"attempt":1,"removed":true,"exists":false}`） |

#### 3.2 已做的修改

- **`index.js`**：
  - `trackOpenLedger()` + 进程级台账 `OPEN_LEDGERS`：每个 `apply` 打开的账本登记在册；**`process.on('exit')` 统一关**（与宿主是否调 disposer 无关）。`close` 幂等。
  - 卸载本体从 `ctx.effect` 回调里**提出来**成 `releaseHostEntry()`，并暴露 **`rt.dispose()`**（**同一个**函数，不是第二套卸载顺序）。宿主没调 disposer 时，装配层/测试/运维脚本可以自己把它卸载干净。
  - 新增只读诊断 `export function __openLedgers()`。
- **`test/e2e-p0.mjs`**：
  - t04 的 `restartedRt` 收尾时 `closeQuietly`；
  - t02/t03 自己开的连接登记到 `frame.extraDbs`，t06 统一关；
  - **t06 从"尽力而为"改成真断言**：`stillOpen` 必须为空、`gone` 必须为真 —— 所以 **e2e 现在 6/7（t06 红）**，不假装绿。
- **`test/index.test.mjs`** 新增 `★ A-3 rt.dispose()` 一条：宿主不调 disposer 时 `rt.dispose()` 关账本、幂等、与 disposer 一致。

#### 3.3 未做到的部分（**验收没达标**）

验收要求：连跑 3 次 e2e，`%TEMP%` 下**不再新增** `dsh-e2e-p0-*`。实测（修复后）：

```
TEMP e2e dirs before=28
run=1 pass=6 fail=1 dirs=29
run=2 pass=6 fail=1 dirs=30
run=3 pass=6 fail=1 dirs=31
[t06-cleanup] {"ok":false,"filesBeforeDelete":37,"released":5,"closedLedgers":2,"stillOpen":[],"removed":false,"gone":false}
```

**仍然每次 +1。** 已经排除/确认的：

- 插件的台账里**没有**任何还开着的账本（`stillOpen: []`）；
- 剩下的文件是 `t04/work.sqlite(-shm,-wal)` + `t05/*`（`events`、`teams`、`state.lock`、`work.sqlite`）；
- **进程退出后**另一个进程可以随便删/改这些文件（`unlink` ok、`sqlite3` 打开 ok、目录可删）——所以不是"有人仍持有句柄"那么简单的状态；
- 一个在退出钩子里删目录的子进程方案**已在纯 node 下验证可行**（见 §5 的备选）。

**没能确证的**：为什么 t06（测试进程内、`host.dispose()` 之后）删不掉、而进程退出后立刻可以。我试过：并在/退出钩子里重试、`gc` 后重试、关掉所有 `node:sqlite` 连接后重试 —— 都不会让 t06 变成绿。**下一个接手的人从这里开始**，不要从"再加重试次数"开始（已经试过）。

**明确未做**：把清理交给独立子进程 / 改成固定复用同一个临时目录（两种都可做，但前者会让 t06 的断言"真的删掉了"变成"交给别人删掉了"，后者会引入"上一次跑留下的脏数据"这个新问题；**没有和用户/lead 确认方向之前我不擅自选**）。

---

## 2. 改动的文件（全部在 `plugins/dsh-vyra-agent-team/` 内）

```
index.js                        | A-3：台账 + exit 钩子 + rt.dispose() + __openLedgers()（卸载顺序不变）
lib/tools/index.js              | A-1：REPORT_KEYS + toolInstallationReport；installReport 改造；删 __guardFor；补 denyApplied
lib/members/materialize.js      | A-1：runtimeSetup.tools 走 toolInstallationReport；删 MaterializeError 导出
test/e2e-p0.mjs                 | A-3：t04/t02/t03 的连接收尾 + t06 真断言
test/index.test.mjs             | A-3：rt.dispose() 用例
test/tools-scope.test.mjs       | A-1：2 条同源用例
test/tools-member.test.mjs      | A-2：2 条 team_ask 钥匙用例
```

**没有**动 `lib/tools/member.js`（`team_ask` 的产品行为本身是对的，缺的是断言）。

## 3. 数字

| 项 | 基线 | 现在 |
|---|---|---|
| 单测 | 981 pass / 0 fail | **986 pass / 0 fail**（+5：A-1 ×2、A-2 ×2、A-3 ×1） |
| `check-installable` | 清 | 清（`every plugin installs and loads`） |
| `build-client --check` | 清 | 清（`client.js is up to date`） |
| e2e | 7/7 | **6/7**（t06 红，原因 §3.3） |

## 4. 变异表（每条：单点变异 → 跑哪些用例 → 结果；全部用**快照拷贝**还原）

| # | 变异 | 目标 | 结果 | 抓到的用例 |
|---|---|---|---|---|
| M1 | `runtimeSetup.tools` 手抄回报告的一部分 | `materialize.js` | **CAUGHT** | `★ 三处报告逐键相等` |
| M2 | `REPORT_KEYS` 丢掉 `denyApplied` | `lib/tools/index.js` | **CAUGHT** | `★ 三处报告逐键相等` + `★ installReport 不是第二条真相` |
| M3 | `installReport` 自己拼一份（第二条真相） | `lib/tools/index.js` | **CAUGHT** | 同上两条 |
| M4 | `team_ask` 不再写 `outgoing.workId` | `lib/tools/member.js` | **CAUGHT** | `★ 问完之后：…` + 既有的 `★ Alice 问 Bob…` |
| M5 | 卸载时不再关账本 | `index.js` | **CAUGHT** | `★ A-3 rt.dispose()` + 既有 `账本是我们打开的` |

还原方式：每条变异前从**已验证**的快照目录 `%TEMP%\t26-ok\` 取原件，跑完 `copyFileSync` 回去；每条都核对过哈希。

**过程中的一次事故（如实记录）**：第一次跑 M5 时，我的还原脚本把 `index.js` 写成了 `lib/tools/index.js` 的内容（快照命名混淆），随后又把正确的 `lib/tools/index.js` 覆盖了一遍，造成**两个文件都错**。发现后：
1. 从 `git cat-file blob HEAD:…` 取回干净的 `index.js`（**没用** `git checkout --`）；
2. 重新施加 A-3 的四处修改（同样的四处，逐字）；
3. 全量单测回到 986/0、installable/client 干净之后**才**继续 M1–M5。

从 `de8eda4` 起**没有**用过 `git checkout --` / `git reset --hard` / `Out-File` / `Set-Content` / `git commit --amend`。唯一一次 `Set-Content` 发生在 M3 的第一次尝试上，它把 `materialize.js` 的 UTF-8 写坏，**当场**用 `Copy-Item` 从快照还原（校验哈希相同），之后不再用。

## 5. 任务 B —— 未开始

原因：任务书要求"A 提交之后开始"，而 A-3 未达验收；把它标绿或跳过都不是我应该替你做的决定。等你/用户对 §3.3 拍板（两个方向：**继续查到底**，或**接受"固定复用同一个临时目录 + 退出钩子兜底"**），我把 B 做完（B-0 先搞清本仓库的安装约定，B-1 备份→安装→按 README 人工清单逐项跑，B-2 回滚步骤）。
