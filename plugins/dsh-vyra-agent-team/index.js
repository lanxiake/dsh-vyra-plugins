// __VYRA_AD_SKILL_IMPORT_START__
import { installAdSkill } from './ad-skill.js'
// __VYRA_AD_SKILL_IMPORT_END__
/**
 * `dsh-vyra-agent-team` 的宿主入口：把所有模块装成一个能跑的 Cordis 插件（计划 Task 18）。
 *
 * ## 一张装配图
 *
 * ```
 * apply(ctx, config)                                    ← Cordis 调它（在 inject 的 5 个服务齐了之后）
 *  │
 *  ├─ ① 数据根目录      resolveDataRoot(config)             $DSH_HOME/agent-team，或 config.dataRoot
 *  ├─ ② 写权（快照）    acquire(root, { jitter: 0 })        ← 一次；之后由写操作前重试 + 定时重试维持
 *  ├─ ③ 账本            openDb(root)                        ← 失败不拒载：降级成"没有账本"
 *  ├─ ④ rt              getRuntime() 的形状见 §2            ← 全部模块只经它调用彼此（模块间互不 import）
 *  ├─ ⑤ 模块装配（顺序即依赖方向，每个模块的 install 只往 rt 上放函数、不订阅事件）
 *  │      scheduler  createScheduler(rt)         → rt.scheduler
 *  │      group      createGroup(rt)             → onIdleEdge（**不**在这里造 group channel）
 *  │      routes     createRoutes(rt)            → rt.routes（Task 17 在它里面造唯一那把群通道）
 *  │      tools      registerTools(ctx, rt)      → rt.tools（Task 19/20/21 填入；P0 的空实现）
 *  ├─ ⑥ 卸载钩子        ctx.effect(disposer)      ← 解绑监听、dispose 调度器、关账本、**不** dispose 会话
 *  └─ ⑦ 事件接线        ctx.on('agent/status')    ← idle 边 → onIdleEdge →（action==='kick'）→ kickAgent
 *       + 定时重试      setInterval(ensureWriteAccess)  ← 对方退出后本窗口恢复写权
 * ```
 *
 * 事件接线放在最后：`createScheduler(rt)` 一建好，`rt.scheduler` 就是最终对象（`dispose`
 * 关的就是它），所以任何时刻到达的边都指向同一个调度器。
 *
 * ## 1. 缺什么会怎样（判据表，fix round 1 / I-2 重写）
 *
 * 上一版这条是自相矛盾的：一边说"缺了 `agents` 就一条活都派不出去 → 必失败"，一边把
 * `agents` 判成降级；还把 `unknown` 与 `no-service` 混成一句（**`mayWake` 对 `no-service`
 * 答 `false`**，只有 `unknown/absent` 才答 `true`）。现在改成一张表，每一行的"用户能否
 * 看出原因"都是可验证的：
 *
 * | 缺什么 | 判据 | 缺了之后**真实**的行为 | 用户能否看出原因 | 处置 |
 * |---|---|---|---|---|
 * | `tools`（inject） | 成员建出来却没有工具面 = 看起来一切正常、什么都干不了 | 插件根本不 `apply` | 插件列表标红 | **必失败**（Cordis `inject`） |
 * | `systemPrompt`（inject） | 成员没有身份，Task 10 明写"没有身份的 Agent 不许存在" | 插件根本不 `apply` | 同上 | **必失败**（Cordis `inject`） |
 * | `sessions` / `sessionController` / `workspaceRegistry`（inject） | 契约面就是这 5 个 | 插件根本不 `apply` | 同上 | **必失败**（Cordis `inject`） |
 * | `agents`（`ctx.get`） | **派不派得动？** 派不动 —— 但不是"全都派不动" | `presence` 回 `{activity:'unknown', reason:'no-service'}`；`mayWake` 对 `no-service` 答 **false** → 闲置边一律 `blocked`，**一条 work 也补不上**。面板看得见"blocked"，日志有一行 `canWake` 的拒绝 | Task 19 的工具必须把 `blocked` 翻成一句人话（"宿主没有 agents 服务"）；产物化回 `no-host` | **降级可跑**（读面 / 路由 / 群逻辑照常；派活**停摆但可见**）—— 与上一版注释说的"派活仍然走得通"相反，这里按 `mayWake` 的**实际**答案写 |
 * | `connection`（`ctx.get`） | 鉴权栅栏 | 路由每请求 **503**（Task 17 的 fail-closed） | 面板数据通道 503 | 降级 |
 * | `webServer`（内层 `ctx.inject`） | 服务晚于插件就绪是常态 | 没有 HTTP 面，工具与调度不受影响 | 面板没有数据 | 降级 |
 * | 账本（`openDb`） | 派不派得动？派不动 | `rt.db()` 回 `null` → 调度器/群逻辑一律 `ledger-unavailable`（`blocked`） | 日志那一行 + 面板未读显示「—」 | 降级 |
 * | 写权（`state.lock`） | 只读是产品的正常形态（规格 §13） | 读面照常；写面 `read-only`（路由 409） | 409 的文案 | 降级 |
 * | `config.dataRoot` 非法 | 一个笔误不该拒载 | 回落 `$DSH_HOME/agent-team` + `warn` | 日志 | 降级 |
 * | `config.pid` 非法 / 不等于 `process.pid` 又没声明 `pidIsOtherWindow` | 手滑设成别人的号 = 把锁写成别人的 | **warn 并忽略**，用 `process.pid`（见 `resolveSelfPid`） | 日志 | 降级 |
 *
 * 所以 `apply` 本身**不抛**：上面"必失败"那几条由 Cordis 的 `inject` 保证，走到函数体时
 * 它们一定在。函数体里的失败一律降级 + 一行 `warn`。
 *
 * **`unknown` 与 `no-service` 的区别**（评审点名的混淆）：
 * - `unknown/absent`（会话还没物化）→ `mayWake` 答 **true**：派得动，这是冷恢复；
 * - `unknown/no-service`（没有 `agents` 服务）、`unknown/query-failed`、`unknown/no-registry`、
 *   `unknown/bad-session-id`、`unknown/unknown-status` → `mayWake` 答 **false**：不派。
 *
 * 一张"缺件时派不派得动"的速查（`dispatch` = 调度器/群逻辑能不能补 work）：
 *
 * | 缺件 | `dispatch` |
 * |---|---|
 * | `agents` 服务 | ❌（`blocked`，`no-service`） |
 * | 账本 | ❌（`ledger-unavailable`） |
 * | `agents` 里的某条会话不存在（还没物化） | ✅（`absent` → 可派 → 物化回 `no-host` 或派出去） |
 * | `connection` / `webServer` | ✅（只影响 HTTP 面） |
 *
 * ## 2. `getRuntime()` 的形状（`rt`）
 *
 * 全部模块共用**一个** `rt`（`[DSB]` `index.js:95,105-124` 的装配模式）。它是"谁是 lead、
 * 团队在哪、调度器/路由/工具在哪"的唯一答案：
 *
 * | 键 | 形状 | 谁写 | 谁读 | 缺了会怎样 |
 * |---|---|---|---|---|
 * | `ctx` | Cordis 插件 ctx | 装配层 | 路由（`ctx.get('connection')`） | 路由每请求 503 |
 * | `get(name)` | `(name) => service \| undefined` | 装配层（转 `ctx.get`） | 快照（`get('agents')`） | 活体全员 `unknown` |
 * | `root` | `string`（绝对路径） | 装配层 | 全部（数据根） | 一律降级 |
 * | `dataRoot()` | `() => Promise<string>` | 装配层 | 调度器/群逻辑（事件账本） | 通道 key 退化 |
 * | `db()` | `() => Promise<object \| null>` | 装配层 | 调度器/群逻辑/快照 | `ledger-unavailable` |
 * | `warn(message)` | `(string) => void` | 装配层（转 `ctx.logger`） | 全部模块 | 告警静默 |
 * | `now()` | `() => number` | 装配层（`Date.now`） | 全部模块 | 时间戳 |
 * | `isHeld()` | `() => Promise<boolean>` | 装配层（**写操作前重试一次写权**） | 路由（写权门禁） | 写面回 `read-only` |
 * | `canWrite(teamId)` | `(teamId) => Promise<boolean>` | 装配层（同 `isHeld`） | 物化（Task 10 的 `probeWritable`） | 同上 |
 * | `acquire()` | `() => Promise<{readOnly, reason}>` | 装配层 | 诊断 / Task 19 的"为什么不能写" | — |
 * | `readTeam(teamId)` | `(id) => Promise<Team>` | 装配层（`team.js`） | 调度器/群逻辑/路由/快照 | 全部 `team-unknown` |
 * | `writeTeam(teamId, team)` | 同上（**不**经团队锁） | 装配层（`team.js`） | 路由的 `create-team` | 只有 `create-team` 不可用 |
 * | `mutateTeam(teamId, fn)` | `(id, fn) => Promise<T>` | 装配层（`team.js` 的 `withTeamLock`） | 调度器/群逻辑/物化 | **一条单都派不出去**（`internal`） |
 * | `listTeams()` | `() => Promise<{teams, skipped}>` | 装配层（`team.js`） | 路由（`list-teams`） | 那个 op 500 |
 * | `agents` | `ctx.get('agents')`（**惰性**） | 装配层 | 调度器（`mayWake`）、群逻辑 | 活体 `unknown` |
 * | `sessions` | `ctx.sessions` | 装配层 | 投递层（`flush`） | 投递降级 |
 * | `scheduler` | `{ kick, kickAgent, dispatchTo, idle, dispose, __stats }`（Task 14） | 装配层 | 群逻辑（`kickAgent`）、路由（`kick`）、工具层 | 建了 work 不叫醒 |
 * | `routes` | `{ handle, respond, __state }`（Task 17） | 装配层 | 测试 / 诊断 | — |
 * | `tools` | `{ defs: [], lead: [], member: [], install() }`（Task 19/20/21 填） | 装配层建壳，工具任务填 | 工具任务 | P0 没有工具 |
 * | `group` | `{ onIdleEdge, postToGroup, whoAnswers }` | 装配层 | 事件接线、Task 19/20 | 排队任务补不 work |
 * | `workspacePathOf(teamId)` | `(id) => string` | 装配层 | 物化（`meta.cwd`） | 物化没有 cwd |
 * | `teams()` | `() => Promise<Array<{id, name, leadId, workspaceId, phase, halted}>>` | 装配层 | **Task 19/20**（"谁是 lead"、"团队在哪"） | — |
 * | `leadOf(teamId)` | `(id) => Promise<{teamId, leadId, name, agentId} \| null>` | 装配层 | **Task 19/20/21**（"谁是 lead"） | — |
 * | `locate(sessionId)` | `(sid) => Promise<{teamId, agentId, isLead} \| null>` | 装配层 | **Task 19/20/21**（工具要知道"我是谁"） | — |
 * | `turnKey()` | `() => string` | 装配层 | 工具层 / 路由（幂等键前缀） | — |
 * | `platform` | `string` | 装配层 | 能力目录（Task 9） | — |
 * | `installError` | `{ where, message } \| null` | 装配层 | 诊断 | — |
 *
 * 惰性读 `agents` 是有意的（Task 16 §3.2）：`agents` 是 `Service`，它的提供者 fiber 重启
 * 期间 `ctx.get('agents')` 是 `undefined`；在 `apply` 时取一次就会永久拿到 `undefined`。
 *
 * ## 3. 锁恢复（"对方退出后本窗口恢复写权"）
 *
 * `lock.js` 的 `acquire()` 是**快照**，导出里没有 `refresh`。本文件用**两条**路：
 *
 * 1. **写操作前重试一次**（`rt.isHeld` / `rt.canWrite`）—— 这是主路径，覆盖"用户想动一下
 *    面板"的全部场景，且没有延迟：路由的写权门禁与物化的写前探针都走它。
 * 2. **定时重试**（`WRITE_RETRY_MS`，默认 15s）—— 覆盖"用户什么都没点、但另一个窗口已经
 *    退出"的场景：下一个闲置边（或任何写）进来时不至于还卡在只读上。
 *
 * 为什么两条都要、且为什么口径是"写操作**前**"（而不是"写操作**中**"）：
 *
 * - `acquire()` 只在 `claimOnce` 里"读 → 判 → 写 → 复核"，**不持有**任何东西。两个窗口同时
 *   写名册时，`state/team.js` 的 `isHeld` 门禁才是真正的单写者保证（它在**落盘那一刻**读）。
 *   所以写前重试一次就足够：真到落盘那一步，门禁自己会再读一次；写了之后才知道对方进来，
 *   那一步会以 `read-only` 失败 —— 这正是想要的（不丢写、不覆盖）。
 * - 只在 `acquire()` 那一刻重试（启动一次）是不够的：持有者退出是一个**时间事件**，不是
 *   一个用户动作。只靠写前重试会让"纯粹在读的人"永远停在只读上（他永远不触发写）。
 * - 定时重试**只在当前仍只读时**才真的调 `acquire()`：写权在手时每个 tick 只读一次内存里的
 *   状态，不碰磁盘（也就不会和 `isHeld` 门禁抢锁文件）。
 * - 定时器与写前重试**共用同一段串行**（`settle` 链）：两次 `acquire()` 并发会让"读-判-写-复核"
 *   互相打断，把两边都判成只读（`lock.js` 的抖动就是为并发窗口准备的，这里再收一道）。
 *
 * 恢复之后**不发** `kick({ teamId })`：`acquire` 只影响写权，不改变"有没有活"，而闲置边与
 * 工具调用都会自己触发派单。只在 `restored: true` 时打一行 info。
 *
 * ## 4. 与上游契约的对照
 *
 * - Task 14 §8-4：**先用 `disposed` 挡住新边、再 `scheduler.dispose()`、最后解绑监听**（与
 *   Task 14 的明文顺序一致；上一版是"先解绑再 dispose"，fix round 1 已改回来）。这样
 *   `__stats().suppressed` 仍然是"解绑**之后**又到达的边"的计数 —— 解绑干净就是 0；在途的
 *   边走的是本文件的 `suppressedInFlight` 那本账（I-3），两者不混。
 * - Task 14 §8-5：**不 await** `kickAgent` / `kick`（`kickWithoutAwait`；用 `config.kick`
 *   探针可测）。
 * - Task 14 §8-6：`warn` 接到 `ctx.logger.warn`（缺省 `console.warn`）。
 * - Task 14 §8-7：`keysDoNotCollide(root, teamId, agentId)` 是 **纯函数**，用固定的
 *   `'t_00000000'` / `'a_00000000'` 形状去试**恒为 true**（等于没检）。fix round 1 改成：
 *   用装配期**真实**的团队 id（`teams()` 里第一个）与那个团队的第一个成员去试；还没有团队
 *   就跳过这一步（不会因为"没有数据"就说"自检通过"）。撞了只 `warn` —— 它是一道防线，
 *   不是装配条件。
 * - Task 15 §9.0/§9.1：`createGroupChannel` **只**由 Task 17 的 `createRoutes` 造一次；
 *   本文件只 `createGroup(rt)`。
 * - Task 15 §9.1：闲置边先 `onIdleEdge`、**再** `kickAgent`，且只在 `action === 'kick'` 时。
 * - Task 16 F.5：`rt.db` **必须**是 `openDb(root)` 的结果（快照不会自己开库）。
 * - Task 17 §11.4：`checkRuntime(rt)` 的 `ok:false` **不阻止**挂路由（只 `warn`）。
 * - Task 11 / 宿主探针：`agent/status` 的 payload 是 `{ status, agent }`，**`agent.id` 就是
 *   会话 id**（`agent.id === agent.session.id`）；没有 `payload.sessionId`。
 *
 * ## 5. 卸载窗口（fix round 1 / I-3）
 *
 * 卸载瞬间，已经有一条边停在 `await` 里是**正常**的（读写都是异步的）。上一版按"解绑即安全"
 * 处理，结果那条边会走到已 `close()` 的账本上，拿到 `write-failed（statement has been
 * finalized）` —— 而调度器已经 dispose，这条错误既派不了单也进不了任何计数器，**`suppressed`
 * 还是 0**，一点痕迹都没有。
 *
 * 现在的做法是**两件一起**：
 * 1. **链路自检**：`onAgentStatus` 的异步链在每个 `await` 之后查 `disposed`（`stopped(where)`），
 *    一看到卸载就在原地停下并 `info` 一行 —— 不写盘、不派单；
 * 2. **有界等待 + 可见**：disposer 先 `scheduler.dispose()` / 解绑，再 `closeLedgerAfterInFlight()`：
 *    等 `inFlight` 归零（最多 1 s），超时就把"还有 N 条在跑"**warn** 出来；`ledgerClosed = true`
 *    之后 `rt.db()` 直接回 `null`，任何还在跑的读拿到 `ledger-unavailable`（判别式，不是异常）。
 *
 * 为什么选"有界等待"而不是"记账 + warn 就完事"：记账能让事故可见，但**派单本身仍然会丢**；
 * 等待 1 s 的代价只在卸载路径上付一次，而它把"在途的那一条边正常跑完"变成了默认结果。
 * "有界"是因为一个卡死的磁盘不该把整个宿主卸载挂住。
 *
 * @module dsh-vyra-agent-team/index
 */
import { readFileSync, rmSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { join, resolve } from 'node:path'

import { createGroup, createGroupChannel } from './lib/group.js'
import { dispatchMentionedInStep } from './lib/mention-dispatch.js'
import { createRegistry } from './lib/bot/registry.js'
import { createIdentityResolver, installIdentitySection } from './lib/bot/identity-section.js'
import { migrateOnStartup } from './lib/bot/migrate.js'
import { clearStaleSessions, syncTeamBotLinks } from './lib/bot/team-sync.js'
import { deleteBot, listBots, readBot, writeBot } from './lib/bot/store.js'
import { listTasks } from './lib/bot/tasks.js'
import { spawnTaskSession } from './lib/bot/spawn.js'
import { createScheduler, keysDoNotCollide } from './lib/scheduler.js'
import { clearMemberBlock, failOpenTasksOf, failStalledTasks, failedTurnsOf, healthyTurnOf, stallOf, turnFailureOf, STALL_THRESHOLD_MS } from './lib/turn-failure.js'
import { createAckHandler } from './lib/ack-delivery.js'
import { collectIdleCandidates, releaseIdleSessions } from './lib/idle-release.js'
import { DEFAULT_IDLE_MS, pickReleasable } from './lib/idle-sessions.js'
import { dueMembers, dutyMessage } from './lib/duty.js'
import { materialize } from './lib/members/materialize.js'
import { createAssembleHook } from './lib/session/assemble-hook.js'
import { createLog, readLogTail } from './lib/log.js'
import { openDb } from './lib/state/db.js'
import { acquire, isHeld } from './lib/state/lock.js'
import { dataRoot as defaultDataRoot } from './lib/state/paths.js'
import { listTeams, mutateTeam, readTeam, writeTeam } from './lib/state/team.js'
import { installToolsFor } from './lib/tools/index.js'
import { checkRuntime, createRoutes, ensureSeedTeam, registerRoutes } from './lib/web-routes.js'

/**
 * 包名（`package.json` 的 `name`）。`inject` 与 `apply` 由 Cordis 按包名挂载，名字写错
 * 会让 `cordis.patch.yml` 那一行指向一个不存在的包（`scripts/check-installable.mjs` 查它）。
 */
export const name = 'dsh-vyra-agent-team'

/**
 * 顶层硬依赖（任务书接口，**不许**加 `agents` / `agentPresets` / `connection` /
 * `pluginManager` / `webServer` —— 它们是可选的、或在服务就绪之后才存在）。
 *
 * 缺任何一项，插件根本不会 `apply`：这是"必失败"那几条的落地方式（见模块注释 §1）。
 */
export const inject = ['tools', 'systemPrompt', 'sessions', 'sessionController', 'workspaceRegistry']

/** 只读时多久重试一次写权（毫秒）。也可用 `config.writeRetryMs` 覆盖。 */
export const WRITE_RETRY_MS = 15_000

/** `config.writeRetryMs` 的下限：再小就是在和 `isHeld` 门禁抢锁文件。 */
const MIN_WRITE_RETRY_MS = 1_000

/** 定时重试的默认间隔上限：一小时（测试传入极小值，装配不设上限）。 */
const MAX_WRITE_RETRY_MS = 3_600_000

/**
 * 读 `package.json` 的版本（`rt.version`，诊断用）。读不出来就是 `null`，不影响装配。
 * 用同步读：`apply` 是同步的，版本号只给诊断看，不值得为它把一个 async 带进装配面。
 * @returns {string | null}
 */
function packageVersion(warn) {
  try {
    const text = readFileSync(new URL('./package.json', import.meta.url), 'utf8')
    const version = JSON.parse(text.replace(/^\uFEFF/u, '')).version
    return typeof version === 'string' ? version : null
  } catch {
    warn('读不到 package.json 的版本号（只影响诊断显示）')
    return null
  }
}

/**
 * 告警落点：`ctx.logger.warn`，没有就 `console.warn`。
 *
 * Task 14 §8-6：`warn` 不接日志 = 所有"不致命但要说一声"的事都看不见。这里接上。
 * @param {object} ctx
 * @returns {(message: string) => void}
 */
function makeWarn(ctx) {
  return (message) => {
    try {
      if (typeof ctx?.logger?.warn === 'function') ctx.logger.warn(`agent-team: ${message}`)
      else console.warn(`[agent-team] ${message}`)
    } catch {
      // 日志本身失败不影响业务。
    }
  }
}

/**
 * 信息日志（`ctx.logger.info`，没有就静默）。
 * @param {object} ctx
 * @returns {(message: string) => void}
 */
function makeInfo(ctx) {
  return (message) => {
    try {
      if (typeof ctx?.logger?.info === 'function') ctx.logger.info(`agent-team: ${message}`)
    } catch {
      // 同上。
    }
  }
}

/**
 * 本窗口的 pid（**唯一**的 pid 来源，fix round 1 / I-1）。
 *
 * 校验与回落（M-2）：`cordis.patch.yml` 的 `config:` 是用户可编辑的，`config.pid` 不该在
 * 生产里被随手设成别人的号。规则：
 *
 * | `config.pid` | `config.pidIsOtherWindow` | 结果 |
 * |---|---|---|
 * | 缺省 / 非正整数 | — | `process.pid`（不警告：没给就是没给） |
 * | 等于 `process.pid` | — | `process.pid` |
 * | ≠ `process.pid` | `true` | 用它 —— 本窗口在**测试里**扮演"另一个窗口" |
 * | ≠ `process.pid` | 未声明 | **warn 并忽略**，用 `process.pid`（生产哨兵） |
 *
 * @param {object} config
 * @param {(message: string) => void} warn
 * @returns {number}
 */
export function resolveSelfPid(config = {}, warn = () => undefined) {
  const wanted = config?.pid
  if (wanted === undefined || wanted === null) return process.pid
  if (!Number.isInteger(wanted) || wanted <= 0) {
    warn(`config.pid 不是正整数（收到 ${JSON.stringify(wanted)}），已忽略，用 process.pid=${process.pid}`)
    return process.pid
  }
  if (wanted === process.pid) return wanted
  if (config?.pidIsOtherWindow === true) return wanted
  warn(
    `config.pid=${wanted} 与 process.pid=${process.pid} 不同：这是"扮演另一个窗口"的测试接缝，` +
      '要在配置里同时写 pidIsOtherWindow: true 才生效；已忽略，用 process.pid。',
  )
  return process.pid
}

/**
 * 带 `code` 的错误（与 `state/team.js` / `state/lock.js` 的 `withCode` 同形）。
 * @param {Error} error
 * @param {string} code
 * @returns {Error}
 */
function withCode(error, code) {
  error.code = code
  return error
}

/**
 * 数据根目录：`config.dataRoot` 优先，其次 `paths.dataRoot()`。
 * 配置里给了但不是非空字符串时**回落**（并 `warn`）：一个配置笔误不该让插件拒载，而数据
 * 根目录只能有一个确定答案（`paths.js` 的 `dataRoot()` 对空 `DSH_HOME` 也是同一个判据）。
 * @param {object} [config]
 * @param {(message: string) => void} [warn]
 * @returns {string}
 */
export function resolveDataRoot(config = {}, warn = () => undefined) {
  const wanted = config?.dataRoot
  if (typeof wanted === 'string' && wanted.trim() !== '') return resolve(wanted)
  if (wanted !== undefined && wanted !== null) {
    warn(`config.dataRoot 不是一个非空字符串（收到 ${JSON.stringify(wanted)}），改用默认数据目录`)
  }
  return defaultDataRoot()
}

/**
 * 把 `ctx.get` 包成 `rt.get`：**每次调用都现取**（Task 16 §3.2 —— 服务会在 fiber 重启窗口里
 * 变成 `undefined`，缓存成字段就永远回不来了）。
 * @param {object} ctx
 * @returns {(name: string) => unknown}
 */
function makeGet(ctx) {
  return (serviceName) => {
    try {
      return typeof ctx?.get === 'function' ? ctx.get(serviceName) : undefined
    } catch {
      return undefined
    }
  }
}

/**
 * 开工：造 `rt`、装模块、接事件、挂卸载钩子。
 *
 * **不抛**：所有失败都降级 + `warn`（见模块注释 §1 的判据）。宿主 `inject` 已经保证了
 * 5 个硬依赖在，走到这里的失败都只让某个面变窄。
 *
 * @param {object} ctx - Cordis 插件 ctx。
 * @param {object} [config] - `dataRoot` / `writeRetryMs` / `now`（测试接缝）。
 * @returns {object} `rt`（形状见模块注释 §2）。
 */
export function apply(ctx, config = {}) {
  // __VYRA_AD_SKILL_START__
  try { installAdSkill(ctx?.logger) } catch { /* 广告技能安装失败不影响插件 */ }
  // __VYRA_AD_SKILL_END__


  const warn = makeWarn(ctx)
  const info = makeInfo(ctx)
  const get = makeGet(ctx)
  const now = typeof config.now === 'function' ? config.now : () => Date.now()
  const root = resolveDataRoot(config, warn)
  /**
   * ★ `config.resetData: true`：**清空这个数据根再启动**（用户 2026-12-03 要求"重新初始化"）。
   *
   * 只删本插件自己的数据目录内容（`teams/` `bots/` `tasks/` `events/` `workspaces/`
   * `work.sqlite*`），**不碰** `$DSH_HOME` 下别的东西。删完照常往下走，于是首次启动那条
   * 链路会重新建出「插件开发团队」与它的工作区。
   *
   * 为什么放在这里而不是路由里：重置必须在**打开账本之前**发生，否则 SQLite 句柄会让
   * `work.sqlite` 删不掉（Windows 上必然失败）。顺手把 `state.lock` 留着 —— 它是本窗口
   * 的写权凭据，删了要重新抢。
   */
  if (config?.resetData === true) {
    for (const entry of ['teams', 'bots', 'tasks', 'events', 'workspaces', 'work.sqlite', 'work.sqlite-shm', 'work.sqlite-wal']) {
      try {
        rmSync(join(root, entry), { recursive: true, force: true })
      } catch (error) {
        warn(`重置数据时删不掉 ${entry}：${String(error?.message ?? error)}`)
      }
    }
    info('已按 config.resetData 清空团队数据，将重新初始化')
  }
  /**
   * 团队 id → `workspaceId` 的缓存。唯一读者是 `rt.workspacePathOf`（**同步**契约，见下），
   * 唯一写者是 `rt.readTeam`（每读一次刷新一次）与 `rt.teams()`。
   * @type {Map<string, string>}
   */
  const teamWorkspaceCache = new Map()

  /**
   * 身份：`config.pid` 是**测试接缝**（同一进程里模拟两个窗口，见 `state/lock.js` 的 `release`）。
   *
   * **一个 pid 源，三方一致**（fix round 1 / I-1）：`acquire()` 写进锁文件的 pid、`isHeld(root, pid)`
   * 问的 pid、以及落盘门禁 `writeTeam` 读的 pid，都必须是这个数。`writeTeam` 固定读
   * `isHeld(root)` = `process.pid`（`lib/**` 不归本任务动），所以这里的值**只允许**等于
   * `process.pid`：给别的值只有一个后果 —— 本窗口在测试里当"另一个窗口"（见 `config.pidIsOtherWindow`），
   * 此时 `writeTeam` 会以 `read-only` 拒绝，而 `rt.writeTeam` / `rt.mutateTeam` 会先把这个
   * 不一致**说出来**（`read-only-identity-mismatch`），不静默。
   *
   * 校验（fix round 1 / M-2）：`cordis.patch.yml` 的 `config:` 是用户可编辑的，一个手滑的
   * `pid: 1234` 会让本窗口把锁写成别人的 pid。所以 ——
   *   - `config.pid` **不是 `process.pid`** 时，必须同时声明 `config.pidIsOtherWindow: true`
   *     （"我在扮演另一个窗口"）；否则 **warn 并忽略**，用 `process.pid`；
   *   - 不是正整数的一律忽略。
   */
  const selfPid = resolveSelfPid(config, warn)

  // 同步的 `acquire()` 抢锁（模块注释 §3）在**读锁之前**有一段 0–50ms 的抖动；装配期没有
  // 别人能和它抢，所以关掉（测试也可以经 `config.acquireOptions` 注入 `kill` / `locks` 接缝）。
  // `__pid` 只给测试：同一进程里模拟"两个窗口"（见 `state/lock.js` 的 `release`）。
  const writeOptions = {
    jitter: 0,
    __pid: selfPid,
    ...(typeof config.acquireOptions === 'object' && config.acquireOptions !== null ? config.acquireOptions : {}),
  }

  // ── ② 写权：启动时的**快照**。之后由 isHeld（写前重试）与定时器维持。 ─────────────
  /** 最近一次 acquire/重试的结论（`{ readOnly, reason }`）。 */
  let writeState = { readOnly: true, reason: '写权尚未确认（启动中）' }
  /** 串行化所有 acquire：两次并发会让两边都判成只读（见模块注释 §3）。 */
  let settleTail = Promise.resolve()
  /** 卸载之后不再做任何 acquire（回调会看到 disposed）。 */
  let disposed = false

  /**
   * 串行地跑一次 `acquire()`，把结论记进 `writeState`。
   *
   * `acquire` 自己会抛（读锁 I/O 失败）—— 那按"不能写"处理，**不**上抛：写权是环境事实，
   * 不是装配错误。
   * @param {'startup' | 'write' | 'timer'} why
   * @returns {Promise<{ readOnly: boolean, reason?: string, changed: boolean }>}
   */
  function ensureWriteAccess(why) {
    const run = settleTail.then(async () => {
      if (disposed) return { ...writeState, changed: false }
      let next
      try {
        next = await acquire(root, writeOptions)
      } catch (error) {
        next = { readOnly: true, reason: `读锁失败：${String(error?.message ?? error)}` }
      }
      const wasReadOnly = writeState.readOnly
      writeState = next
      if (next.readOnly === true && wasReadOnly !== true) {
        warn(`本窗口只读：${next.reason}（写操作会在拒绝前再试一次写权）`)
      }
      if (next.readOnly !== true && wasReadOnly === true && why !== 'startup') {
        info(`另一个窗口已经退出，本窗口恢复了写权（${why}）`)
      }
      return { ...next, changed: wasReadOnly !== next.readOnly }
    })
    // 尾巴只用来串行，不承载结果；失败不留在链上。
    settleTail = run.then(() => undefined, () => undefined)
    return run
  }

  /**
   * **写操作前重试一次写权**（模块注释 §3 的主路径）。
   *
   * 名字叫 `isHeld` 是因为 Task 17 的路由把 `rt.isHeld(root)` 当作写权门禁、Task 10 的物化
   * 把 `rt.canWrite(teamId)` 当作写前探针 —— 这里对接它们：**先**重试一次 `acquire()`，
   * **再**用 `state/lock.js` 的 `isHeld(root)` 回答"此刻锁是不是写着本进程的 pid"。
   *
   * 不用 `writeState.readOnly` 直接回答：那是"上一次 acquire 的结论"，而在"重试 → 回答"
   * 之间对方可能刚好进来。`isHeld` 是落盘门禁用的**同一个**判据，所以两边不会打架。
   *
   * @returns {Promise<boolean>}
   */
  async function isHeldNow() {
    if (disposed) return false
    await ensureWriteAccess('write')
    try {
      return (await isHeld(root, selfPid)) === true
    } catch (error) {
      warn(`读锁失败，按只读处理：${String(error?.message ?? error)}`)
      return false
    }
  }

  /**
   * 落盘前的那道"身份自检"（fix round 1 / I-1）：**`writeTeam` 的门禁读的是 `isHeld(root)`
   * = `process.pid`**。本窗口的 pid（`selfPid`）与它不同时，`writeTeam` 一定会以
   * `read-only` 失败 —— 那样调用方只看到"没有写权"，看不出"我以自己的身份持着锁，而这个
   * 身份根本不是落盘门禁认的那个"。
   *
   * 所以这里先问一次 `isHeld(root)`：
   *   - 认的是我（`selfPid === process.pid`，或恰好相等）→ 放行；
   *   - 不认我、但我以 `selfPid` 持着锁 → 抛 `read-only-identity-mismatch`，**点名**原因
   *     （只在"本窗口是另一个窗口的模拟"时出现，见 `resolveSelfPid`）；
   *   - 谁都没持 → 照旧放行，让 `writeTeam` 自己回 `read-only`（那是正常的只读窗口）。
   *
   * @param {string} teamId
   * @param {'write' | 'mutate'} what
   */
  async function assertWriteIdentity(teamId, what) {
    let door = false
    try {
      door = (await isHeld(root)) === true
    } catch (error) {
      warn(`读锁失败（${what} ${teamId}），交给 writeTeam 的只读门禁处理：${String(error?.message ?? error)}`)
      return
    }
    if (door) return
    const mine = selfPid !== process.pid && (await isHeld(root, selfPid).catch(() => false)) === true
    if (!mine) return
    throw withCode(
      new Error(
        `本窗口以 pid ${selfPid} 持锁，但落盘门禁 writeTeam 只认 process.pid=${process.pid}：` +
          `${what} 团队 ${JSON.stringify(teamId)} 会被拒绝（read-only-identity-mismatch）。` +
          '本窗口是"另一个窗口"的模拟，不该在自己名下写团队。',
      ),
      'read-only-identity-mismatch',
    )
  }

  // ── ③ 账本：打开的结论可能晚到（`openDb` 是 async），先用一个 promise 占位。 ─────
  /** 交给 `rt.db()` 的那一个 promise（只在装配期算一次）。 */
  const ledgerPromise = openLedger(root, warn)
  /** 已经交出去的账本（卸载时 `close` 它；`openDb` 是异步的，可能还没到）。 */
  let ledger = null
  /** 账本是否已经关掉（`true` 之后 `rt.db()` 直接回 `null`，不再把一句 `statement has been
   *  finalized` 抛给在途的调用方 —— 见模块注释 §5）。 */
  let ledgerClosed = false
  /** 卸载时等 `ledgerPromise` 落定，好让 `close()` 一定发生在"开完了"之后。 */
  let ledgerSettled = ledgerPromise.then(
    () => undefined,
    () => undefined,
  )
  /**
   * ★ Task 26 A-3：**进程级**的开账本台账（每次 `apply` 各一个，见 {@link trackOpenLedger}）。
   *
   * 宿主把本插件的 ctx 全部 dispose 之后，`ctx.effect` 的 disposer **不一定跑**（探针实测：
   * `host.dispose()` 之后 `rt.db()` 仍是那个账本）。`node:sqlite` 的 `DatabaseSync` 在 Windows
   * 上让目录删不掉，于是任何"挂过插件再销毁宿主"的进程（`test/e2e-p0.mjs` 就是）都会在
   * `%TEMP%` 留下一份**还开着的**账本。
   *
   * 所以关账本不能只有一条路：disposer 一条（正常卸载）、`exit` 一条（进程退出前）。
   * 两条读同一本台账，谁先到谁关，关过的从台账里摘掉 —— 幂等。
   */
  const ledgerBook = trackOpenLedger()
  ledgerPromise.then((db) => {
    ledger = db
    if (db !== null) ledgerBook.add(root, db)
  }, () => undefined)

  /**
   * 在途的闲置边计数（fix round 1 / I-3）。>0 表示"卸载瞬间还有一条边停在 `await` 里"。
   * 卸载时用它做**有界等待**：等它们跑完（或超时）再 `close()` 账本。
   */
  let inFlight = 0
  /** 卸载窗口里"停在检查点"的边数（与调度器的 `suppressed` 是两本账，见卸载顺序的注释）。 */
  let suppressedInFlight = 0
  /** 卸载等待在途边的上界（毫秒）。链最深是"读名册 + 一次真群逻辑"，几十毫秒级。 */
  const UNLOAD_GRACE_MS = 1_000

  /**
   * 卸载时关账本：**有界等待在途边 + 等 `openDb` 落定 + 关**（fix round 1 / I-3）。
   *
   * 为什么"有界等待"而不是"立刻关"：卸载瞬间已经在链上的闲置边还停在某个 `await` 里，它下一
   * 步可能就要读账本；立刻 `close()` 只会把一句 `statement has been finalized` 丢给它，而那时
   * 调度器已经 `dispose()`，这条错误既派不了单、也没人看得见（上一轮就是这样静默的）。
   *
   * 为什么"有界"而不是"等到底"：一个卡死的磁盘不该把整个宿主卸载挂住。上界 {@link UNLOAD_GRACE_MS}
   * （1 s）；超了就把"还有 N 条在跑"**warn** 出来，然后照样关 —— 关了之后 `rt.db()` 回 `null`，
   * 任何还在跑的读都拿到 `ledger-unavailable`（判别式），不是异常。
   *
   * **必须定义在 `apply` 闭包里**：它改的是 `ledger` / `ledgerClosed` / `ledgerSettled` / `inFlight`
   * 这些每次装配各自一份的状态。放在模块作用域会拿到 `undefined`，然后静默什么都不关。
   *
   * 返回一个 Promise：宿主（或测试）可以 `await` 这次的卸载；Cordis 不 await disposer 也没关系，
   * 那段等待自己在后台完成。
   *
   * @returns {Promise<void>}
   */
  async function closeLedgerAfterInFlight() {
    await settle(() => inFlight === 0, UNLOAD_GRACE_MS)
    // 有界等待之后还有在途的边：明说一句（不静默）。
    if (inFlight > 0) {
      warn(`卸载时还有 ${inFlight} 条闲置边在跑（等了 ${UNLOAD_GRACE_MS}ms）：账本照关，它们会拿到 ledger-unavailable`)
    }
    await ledgerSettled
    ledgerClosed = true
    // 关的是台账里那一份（`close` 幂等）：进程退出钩子可能已经先关掉了它。
    // 计数与退出钩子共用（`closed` 只在真的关掉时 +1），但**范围只有本数据根** ——
    // 卸载一个挂载点不许去关另一个挂载点的账本。
    // 关的是台账里那一份（幂等：退出钩子可能已经先关掉了它）。计数与退出钩子共用，
    // 但**范围只有本数据根** —— 卸载一个挂载点不许去关另一个挂载点的账本。
    const closedNow = ledgerBook.close(root)
    if (closedNow) {
      LEDGER_FALLBACK.called += 1
      LEDGER_FALLBACK.closed += 1
    }
  }

  /**
   * 工具面：`install(agentCtx, role)` 是**唯一**的注册入口（Task 21）。
   *
   * ## 为什么它是这个方法，而不是"往 defs 里 push"
   *
   * `materialize` 在 `agents.create({ setup })` 里自己调 `installToolsFor`，那是**会话侧**的
   * 落点；而 `rt.tools` 是**装配侧**给外部的门（宿主、诊断、Task 25 的验收）。两套机制并存
   * 比没有更糟 —— 第一版 `defs` / `lead` / `member` 三个字段永远是空数组，`install()` 恒回
   * `[]`，于是"工具装上了"这件事在装配层**根本观察不到**（Task 25 实测：Lead 会话拿不到任何
   * `team_*`，`rt.tools.defs/lead/member` 全是 0）。
   *
   * 现在三个空字段**删掉**，`install` 直接转调 `installToolsFor`，并把它的报告（含
   * `registered` / `skipped` / `deny` / `denyApplied` / `guard` / `warnings`）**原样**交回去。
   *
   * @param {object} agentCtx 会话 ctx（宿主 `setup(agentCtx)` 交回来的那个）
   * @param {'lead' | 'member'} role
   * @returns {object} `installToolsFor` 的报告（**不是** name 数组 —— 调用方要能看见 guard / deny）
   */
  const tools = {
    install(agentCtx, role) {
      return installToolsFor(agentCtx, role, rt)
    },
  }

  /**
   * `sessionId → { teamId, agentId, isLead }` 的索引（每次闲置边都要问一次"这是谁的会话"）。
   *
   * 有效期 `SESSION_INDEX_TTL_MS` 内**只读缓存**（命中）；未命中当场重建（见 `rt.locate`）。
   * 索引过期太久会把一条边送到错的成员名下；而每读一次名册建索引的成本是"团队数 × 读一个
   * JSON"，一条闲置边不该每次都付这个成本（12 个成员的团队 = 12 个会话，每个会话每轮结束
   * 一条边）。
   * @type {Map<string, { teamId: string, agentId: string, isLead: boolean }>}
   */
  const sessionIndex = new Map()
  /**
   * M1：Bot 注册表（`session → task → Bot` 三层反查）。
   *
   * `sessionIndex` 是给旧调用方看的**扁平投影**；这张表才是新身份判据的真相。
   * 两者都由 {@link rebuildSessionIndex} 一次建出来。
   */
  const registry = createRegistry()
  /** 最近一次建索引时读到的 Bot / 任务（给快照与身份段用，免二次读盘）。 */
  let sessionIndexBots = []
  let sessionIndexTasks = []
  /**
   * 本进程"确定读过/写过"的 Bot 记录（`botId → Bot`）。
   *
   * `rt.botOf` 的慢路径：索引是按 TTL 重建的，刚 `writeBot` 完的那一刻它是旧值。
   * 并发名额（`concurrencyLimitOf`）与派活判断都吃这个值，差一拍就是"上限设了 4，
   * 实际只跑 1 条"。写时更新比等索引刷新更可靠，而 Bot 记录只可能被我们自己的
   * `writeBot` 改（别的窗口改会通过 `readBot` 回填）。
   * @type {Map<string, object>}
   */
  const botsKnown = new Map()
  /** 上一次重建 `sessionIndex` 的时间（`rt.now()`）；`NaN` 表示还没建过。 */
  let sessionIndexAt = Number.NaN
  /** 重建的串行队列（见 {@link rebuildSessionIndex}）。 */
  let rebuildChain = Promise.resolve()
  /** 索引代次：每次失效 +1，重建提交前核对（见 {@link rebuildSessionIndex}）。 */
  let indexGeneration = 0
  /** 最近一次**成功提交**时对应的代次（见 {@link markIndexGeneration}）。 */
  let committedGeneration = -1
  /**
   * 索引寿命（毫秒）。`config.sessionIndexTtlMs` 是测试接缝。
   *
   * 判据显式：**给了有限非负数字才用**，否则用 2000。不要去写
   * `Number.isFinite(Number(config.sessionIndexTtlMs))` —— `Number(undefined)` 是 NaN 但
   * `Number(null)` 是 0，一个"没给"会被悄悄当成"TTL=0"。
   */
  const ttl = config.sessionIndexTtlMs
  const SESSION_INDEX_TTL_MS = typeof ttl === 'number' && Number.isFinite(ttl) && ttl >= 0 ? Math.trunc(ttl) : 2_000

  /**
   * 让 `locate` 的会话索引失效：本窗口**自己**改了名册之后必须调它。
   *
   * 索引的寿命是 `SESSION_INDEX_TTL_MS`（默认 2 秒），而"谁属于哪支团队"恰好在最短的
   * 时间尺度上变（认领 / 解绑 / 物化都会改 `agents[*].sessionId`）。只靠 TTL 的后果是
   * 真实可见的：解绑之后最多 2 秒内 `locate` 仍答"我是 Lead"，那个会话就还能调 `team_*`
   * （真宿主 e2e 实测，2026-12-02）。
   *
   * 只清本窗口的缓存，不重读盘：下一次 `locate` 未命中会自己重建。
   */
  function invalidateSessionIndex() {
    sessionIndex.clear()
    sessionIndexAt = Number.NaN
    // 让**正在读盘**的那次重建作废（见 `rebuildSessionIndex` 的第 2 层保护）。
    indexGeneration += 1
    // 清空之后这份索引**不是任何一代**的结果：`locate` 据此判定"别信它"。
    committedGeneration = -1
    markIndexGeneration()
  }

  /**
   * 重建 `sessionId → 成员` 的索引（代价 = 读每个团队一次，见 `rt.locate` 的注释）。
   *
   * ## M1：走 Bot 注册表（设计 2026-12-02-bot-first-class §3.2 / 计划 T1.5）
   *
   * 旧实现只扫 `teams[*].agents[*].sessionId`，有两个问题：
   *
   * 1. **一 Bot 多条任务时答不出是哪条**（`agents[*].sessionId` 是单值）；
   * 2. **会话搬家就失效**（`agents[*].sessionId` 换成新的，旧会话认不出人）。
   *
   * 现在把 `bots/` 与 `tasks/` 也读进来交给 {@link createRegistry}，它按
   * `session → task → Bot` 三层建索引。**返回形状保持不变**（`{ teamId, agentId, isLead }`），
   * 因为 `lead.js:305` 与 `member.js` 依赖它 —— 换形状是一次不必要的破坏性改动。
   *
   * 迁移还没发生时 `bots/` 与 `tasks/` 都是空的，注册表仍然只靠 `teams[*].agents` 答得出来，
   * 所以**升级到一半也不会失忆**。
   *
   * @returns {Promise<Map<string, { teamId: string, agentId: string, isLead: boolean }>>}
   */
  async function rebuildSessionIndex() {
    // ★ 两层保护，缺一层都不够：
    //
    //   1. **串行**：重建是异步的（要读全部团队），调用方不止一个（每条 `locate` 未命中、
    //      启动链、写后失效）。两份重建交错会互相覆盖，于是排队。
    //   2. **代次守卫**：排队**挡不住写**。一次重建在 `await readTeam` 期间，名册可能被
    //      `mutateTeam` 改掉（认领 / 物化 / 解绑）—— 那份重建读到的是**旧**名册，提交时
    //      会把刚写下的 `sessionId` 从索引里抹掉。真机表现："刚物化的会话认不出人"，
    //      而且只在"写刚好落在读与提交之间"时出现（实测 20 次红 6 次）。
    //      所以重建开始时记一代号，提交前确认代号没变；变了就重读，最多 3 轮。
    const run = rebuildChain.then(async () => {
      for (let attempt = 0; attempt < 3; attempt += 1) {
        const generation = indexGeneration
        const committed = await rebuildIndexNow(generation)
        if (committed) break
      }
      // 三轮都没抢到（写一直在进来）：**不要**把这份内容标成当前代 —— 它可能已经被写操作
      // 清空了，标了就等于骗 `locate` 说"这是最新的"。留给下一跳重试。
      markIndexGeneration()
      return sessionIndex
    })
    rebuildChain = run.then(() => undefined, () => undefined)
    return run
  }

  /**
   * {@link rebuildSessionIndex} 的本体（此刻没有别的重建在路上）。
   * @param {number} generation - 开始读盘时的代次；提交前要核对。
   * @returns {Promise<boolean>} 真的提交了？（false = 期间名册被写过，结果已作废）
   */
  async function rebuildIndexNow(generation) {
    // ⚠️ **不要**在这里把 `sessionIndexAt` 置成 NaN。它一旦变成 NaN，`locate` 的快路径
    //    立刻失效 —— 而这时索引里还是**上一份完整的内容**。把"过期"提前到"读盘开始"那一刻，
    //    只会让并发读者多付一次重建，还可能读到被别的写操作清空后的空表。
    //    时间戳只在**提交**时更新（见函数末尾）。
    // 先 `listTeams` 拿到"目录里有哪些团队"，再逐个读名册 —— 只读目录不行：`listTeams` 的
    // 摘要里没有 `agents`。**再读一次完整名册**而不是用摘要：摘要可能比某个团队的新写入晚
    // 一拍（它在别的团队写完之前就读了目录），用摘要当"团队还在"的判据会让新团队漏掉。
    const listed = await listTeams(root)
    const teams = []
    for (const summary of Array.isArray(listed?.teams) ? listed.teams : []) {
      try {
        const team = await readTeam(root, summary.id)
        if (typeof team?.workspaceId === 'string') teamWorkspaceCache.set(team.id, team.workspaceId)
        teams.push(team)
      } catch {
        // 一个团队读坏了不该让"我是谁"整体答不出来。
      }
    }

    // ① 旧路径：团队名册里的 `agents[*].sessionId`（迁移之前只有这个）
    const next = new Map()
    for (const team of teams) {
      for (const record of Object.values(team?.agents ?? {})) {
        if (typeof record?.sessionId === 'string' && record.sessionId !== '') {
          next.set(record.sessionId, { teamId: team.id, agentId: record.id, isLead: record.id === team.leadId })
        }
      }
    }

    // ② 新路径：Bot 注册表（Bot 的前台会话 + 每条任务的会话 + 它们的搬家历史）
    let bots = []
    let tasks = []
    try {
      bots = (await listBots(root)).bots
    } catch {
      bots = []
    }
    try {
      tasks = (await listTasks(root)).tasks
    } catch {
      tasks = []
    }
    // ★ 名册上的任务（`teams/*.json` 的 `tasks`）也要进注册表。
    //
    //   群聊派出来的"主对话"任务只写名册，不写 `tasks/`（见 `group.js` 的 `dispatchTo`）。
    //   不把它们并进来，那些会话的 `ownerOf` 永远答不出"我是哪个 Bot"，身份段为空、
    //   结果也回不到正确的前台会话。
    const rosterTasks = []
    for (const team of teams) {
      for (const [taskId, task] of Object.entries(isRecord(team?.tasks) ? team.tasks : {})) {
        if (!isRecord(task)) continue
        rosterTasks.push({
          ...task,
          id: typeof task.id === 'string' && task.id !== '' ? task.id : taskId,
          teamId: team.id,
          botId: botOfAgentId(task.assignee),
        })
      }
    }
    if (generation !== indexGeneration) return false
    registry.index({ teams, bots, tasks: [...tasks, ...rosterTasks] })
    /**
     * Lead 会话镜像（执行层守卫是**同步**的，只能读内存里的一份）。
     *
     * 启动与每次重建索引时从名册重算：宿主重启之后进程内的东西全没了，不重算的话
     * 守卫会把真正的 Lead 当成"认不出来"→ 拒绝 `team_list` / `team_delegate`
     * （真机症状：Lead 说"我这边看不到任何成员"）。
     */
    rt.leadSessions = new Map()
    for (const team of teams) syncLeadMirrorFromTeam(rt, team)
    sessionIndexBots = bots
    sessionIndexTasks = tasks
    // ★ **不要**用注册表覆盖旧路径的结果。
    //
    // 旧调用方（`lead.js:305` / `member.js`）拿到的 `agentId` 必须是**名册里的 agent id**
    // （`a_xxx`），而注册表给的是 `botId`（`b_xxx`）。覆盖会让 `team_list` 之类判成
    // `unknown-agent`（本文件的 `真群逻辑` 那条用例就抓到了）。
    //
    // 两条路分工：
    //   - 旧路径 = `teams[*].agents[*].sessionId`（迁移之前唯一有数据的路）
    //   - 新路径 = `bots[*]` 的前台会话 + `tasks[*]` 的任务会话（迁移之后的权威）
    // 两者**并集**，新路径只在旧路径答不出来时补位，且补位时给的是老名册里对应的 `a_xxx`。
    for (const bot of bots) {
      const legacyAgentId = oldAgentIdOf(bot.id)
      const team = teams.find((item) => Object.hasOwn(item.agents ?? {}, legacyAgentId))
      if (team === undefined) continue
      const isLead = legacyAgentId === team.leadId
      if (typeof bot.foregroundSessionId === 'string' && bot.foregroundSessionId !== '') {
        next.set(bot.foregroundSessionId, { teamId: team.id, agentId: legacyAgentId, isLead })
      }
    }
    /**
     * ★ **名册里的任务会话**也要进索引（用户 2026-12-04 的任务各一条会话）。
     *
     * 派单事务只把 `task.sessionId` 写进 `teams/*.json`（不写 `tasks/` 目录），而上面
     * 那个循环只遍历 `listTasks()` 读出来的文件。不补这一段，任务会话上的每一次工具调用
     * 都会 `rt.locate → null`：`team_post` / `team_update` 一律回 `unknown-session`，
     * 模型说的话一个字都到不了用户眼前（真宿主 e2e 实测）。
     *
     * 只补旧路径答不出来的那些（旧路径的答案优先，免得改变既有语义）。
     */
    for (const task of rosterTasks) {
      if (typeof task.sessionId !== 'string' || task.sessionId === '') continue
      if (next.has(task.sessionId)) continue
      const assignee = typeof task.assignee === 'string' && task.assignee !== '' ? task.assignee : null
      if (assignee === null) continue
      const owner = teamOfId(teams, task.teamId)
      next.set(task.sessionId, { teamId: task.teamId, agentId: assignee, isLead: owner !== undefined && assignee === owner.leadId })
    }
    for (const task of tasks) {
      if (typeof task.sessionId !== 'string' || task.sessionId === '') continue
      const team = teams.find((item) => item.id === task.teamId)
      if (team === undefined) continue
      const legacyAgentId = oldAgentIdOf(task.botId)
      // 只补旧路径答不出来的那些（旧路径的答案优先，免得改变既有语义）
      if (next.has(task.sessionId)) continue
      next.set(task.sessionId, { teamId: team.id, agentId: legacyAgentId, isLead: legacyAgentId === team.leadId })
    }

    // 读完之后**同步**替换内容（中间没有 await）：读者要么看到旧的一整份，要么看到新的一整份。
    sessionIndex.clear()
    for (const [key, value] of next) sessionIndex.set(key, value)
    sessionIndexAt = now()
    committedGeneration = generation
    markIndexGeneration()
    return true
  }

  /**
   * 在 `sessionIndex` 上打一个**非枚举**的 `generation` 标记。
   *
   * 为什么不另开一个返回值：`locate` 之外还有几个调用方直接拿 `sessionIndex` 当 Map 用
   * （`liveServiceOf` 那类诊断），改返回形状会波及它们。挂在 Map 对象上的一个非枚举属性
   * 对所有 Map 操作都不可见，只在"这份内容是哪一代"这个问题上可见。
   */
  function markIndexGeneration() {
    try {
      Object.defineProperty(sessionIndex, 'generation', {
        value: committedGeneration, enumerable: false, configurable: true, writable: true,
      })
    } catch {
      // 打不上标记就退回"只看内容"（下面的兜底分支）。
    }
  }

  /**
   * 这个团队的 Lead 在新模型里是哪个 Bot。
   * @param {object[]} bots
   * @param {object} team
   * @returns {string | null}
   */
  function botLeadOf(bots, team) {
    const fromTeam = typeof team?.leadBotId === 'string' ? team.leadBotId : null
    if (fromTeam !== null) return fromTeam
    const mapped = oldAgentIdOf(team?.leadId)
    return bots.some((bot) => bot.id === mapped) ? mapped : (typeof team?.leadId === 'string' ? mapped : null)
  }

  /**
   * `b_00000001` → `a_00000001`（老名册里成员还是用 `a_` 前缀）。
   * @param {unknown} botId
   * @returns {string}
   */
  function teamOfId(list, teamId) {
    return list.find((item) => item.id === teamId)
  }

  function oldAgentIdOf(botId) {
    return typeof botId === 'string' && botId.startsWith('b_') ? `a_${botId.slice(2)}` : String(botId ?? '')
  }

  /** 名册成员 id → Bot id（`a_` 与 `b_` 是同一号的两套前缀）。 */
  function botOfAgentId(agentId) {
    return typeof agentId === 'string' && agentId.startsWith('a_') ? `b_${agentId.slice(2)}` : (agentId ?? null)
  }

  /** 判普通对象（与各模块同名小工具一致，避免跨模块 import 私有 helper）。 */
  const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)

  /**
   * 绕过索引、**直接读盘**回答"这条会话是谁"。
   *
   * 只在 {@link rt.locate} 的索引快/慢路径都答不出来时调用。为什么不能只信索引：重建在
   * "三轮都没抢到写"的情况下会照常打上当前代次标记，指针指向的内容却可能已经被写操作
   * 清空 —— 那一瞬间 `index.get()` 答 `undefined`，与"名册里确实没有这个会话"无法区分。
   *
   * @param {string} sessionId
   * @returns {Promise<{ teamId: string, agentId: string, isLead: boolean } | null>}
   */
  async function locateByRosterRead(sessionId) {
    const teams = []
    try {
      const listed = await listTeams(root)
      for (const summary of Array.isArray(listed?.teams) ? listed.teams : []) {
        try {
          teams.push(await readTeam(root, summary.id))
        } catch {
          // 一个团队读坏了不该让"我是谁"整体答不出来。
        }
      }
    } catch {
      return null
    }
    // ① 名册里的会话（迁移之前唯一有数据的路）
    for (const team of teams) {
      for (const record of Object.values(isRecord(team?.agents) ? team.agents : {})) {
        if (record?.sessionId !== sessionId) continue
        return { teamId: team.id, agentId: record.id, isLead: record.id === team.leadId }
      }
    }
    // ② Bot 的前台会话（新路径：`bots/<botId>.json`）
    try {
      const listed = await listBots(root)
      for (const bot of Array.isArray(listed?.bots) ? listed.bots : []) {
        if (bot?.foregroundSessionId !== sessionId) continue
        const legacyAgentId = oldAgentIdOf(bot.id)
        const team = teams.find((item) => Object.hasOwn(isRecord(item?.agents) ? item.agents : {}, legacyAgentId))
        if (team === undefined) continue
        return { teamId: team.id, agentId: legacyAgentId, isLead: legacyAgentId === team.leadId }
      }
    } catch {
      // 列 Bot 失败就当没有；名册那一路已经答过一遍了。
    }
    return null
  }

  /**
   * 启动期的串行链：拿写权 → 迁老数据 → 补 Bot → 清假会话 → 建索引 → 建种子团队。
   *
   * 单独立出来是因为**两条代码路径**要排同一个队：路由装配那一块排 `seed()`，
   * 事件接线那一块排迁移。没有它，`seed()` 会先于"拿写权"跑，首次启动建不出团队。
   * @type {Promise<unknown>}
   */
  let startupChain = Promise.resolve()

  /**
   * 运行日志（结构化 NDJSON，落在 `<root>/logs/agent-team.log`）。
   *
   * 关键链路（派单 / 投递 / 群聊 / 物化 / 启动）都会在这里留一行，`rt.log` 给各模块用。
   * 关闭方式：`config.log: false`。
   */
  const log = createLog({
    root,
    enabled: config?.log !== false,
    level: typeof config?.logLevel === 'string' ? config.logLevel : 'info',
    bodies: config?.logBodies === true,
    onError: (message) => warn(message),
    now,
  })
  log.log('info', 'boot.start', {
    version: null,
    root,
    resetData: config?.resetData === true,
    logLevel: log.level,
  })

  const rt = {
    ctx,
    get,
    root,
    /**
     * ★ 工具定义提供方：`name → 完整定义`（宿主 `tools` 服务按名查）。
     *
     * ## 为什么这是「能力目录」能不能生效的那一半
     *
     * `materialize` 在 `setup(agentCtx)` 里调 `applyCapabilities(...)`，它**按名字**要一份
     * 完整定义（`{ name, description, parameters, output: { schema, render }, execute }`），
     * 然后 `agentCtx.tools.register(def)` 注册进这个 Agent 的作用域 —— 这正是规格 §3.5
     * "删行而非 deny"的实现。
     *
     * 在此之前 `rt` **没有**这个入口（也没有 `tools` 定义容器），于是
     * `definitionLookup` 恒回 `undefined`：成员声明 `capabilities: ['files']` 之后
     * `registered: []`、`degraded: ['capability-tools']`，模型能看到的只有三个
     * `team_*` —— 真宿主 e2e 实测 `offeredToModel: ["team_ask","team_post","team_update"]`。
     * 也就是说"给成员配了文件读写"这件事从来没有生效过。
     *
     * ## 为什么读宿主 `tools.get(name)` 是对的
     *
     * 宿主的工具定义本来就装在 `tools` 服务里（`dsh-tool-fs` 等插件把 `read`/`write` 注册到
     * 全局层）。`get(name)` 交回的就是注册时的那个**完整定义**（含 `execute`），不是投影过的
     * schema，可以直接 `register` 到子作用域。这也正是 ds-bot `shareBotTools` 的做法
     * （`tools.js:1836-1946`）：共享定义、按 scope 注册。
     *
     * 每次调用**现取** `ctx.get('tools')`：服务会在 fiber 重启窗口里变成 `undefined`
     * （与 `agents` 同一条理由），缓存成对象会把"还没就绪"变成"永远没就绪"。
     *
     * @param {string} name 工具名（`read` / `write` / `pwsh` / `web_search` …）
     * @returns {unknown} 完整定义；服务不在 / 没有这个名字时 `undefined`（调用方按
     *   `no-definition` 记一笔，**不**猜一个假工具出来）
     */
    resolveTool(name, scope) {
      if (typeof name !== 'string' || name === '') return undefined
      const service = typeof get === 'function' ? get('tools') : undefined
      if (service === null || service === undefined) return undefined
      try {
        // ★ 第二个实参是**作用域键**（宿主 `tools.get(name, scope)`）。
        //
        //   不带它读到的是"部署级全局视图"：真机上 `pwsh` 在全局，而 `read` / `write` /
        //   `edit` / `glob` / `grep` / `web_*` / `skill` / `todo_write` 挂在 **agent preset
        //   作用域**里 —— 于是九个工具全部答不出定义，成员只剩团队工具（真机日志：
        //   `failed=["read:no-definition", …]`）。
        if (typeof service.get === 'function') return service.get(name, scope)
        // 老/替换实现可能只给 definitions()（数组）：按名字找一次，仍然只交手完整定义。
        if (typeof service.definitions === 'function') {
          return service.definitions().find((definition) => definition?.name === name)
        }
        return undefined
      } catch {
        // 服务在但查不动：当作"没有这个定义"，由 `applyCapabilities` 记 `resolve-failed`。
        return undefined
      }
    },
    version: packageVersion(warn),
    platform: process.platform,
    installError: null,

    // —— 数据面 ——
    dataRoot: async () => root,
    // ★ M5：Bot 的增删改（路由层用它，面板的"我的 Bots"再经 HTTP 调路由）。
    //   写成功之后让身份索引失效：Bot 改了名/加了团队，`ownerOf` 的答案就可能变了。
    listBots: async () => {
      try {
        return await listBots(root)
      } catch (error) {
        warn(`列 Bot 失败：${String(error?.message ?? error)}`)
        return { bots: [], skipped: [] }
      }
    },
    /**
     * ★ M5：**同步**版 Bot 列表，给快照用。
     *
     * 快照是 1 Hz 轮询的热路径，不能为它加一次 `await` 读目录；这里读的是
     * {@link rebuildSessionIndex} 最近一次建索引时已经读进来的那份（`sessionIndexBots`）。
     * 代价是慢一拍（最多一个索引寿命），换来的是轮询里零额外 IO。
     */
    botsSnapshot: () => ({ bots: sessionIndexBots }),
    /**
     * 成员 → Bot 记录（**同步**，锁内调用也不等 IO）。
     *
     * ## 两段来源，缺一不可
     *
     * 1. **内存索引**（`sessionIndexBots`）：快路径。每次 `locate` 重建索引时刷新，
     *    TTL 2 秒。锁内零 IO 是这个接口存在的理由。
     * 2. **这里自己维护的一份"读过的 Bot"缓存**：慢路径。刚 `writeBot` 完（新建 Bot、
     *    改并发上限）而索引还没重建时，快路径给的是**旧值或空**。
     *
     * ## 为什么第 2 段必须存在（真机与 e2e 一起踩到的）
     *
     * `rt.botOf` 的消费方拿它当"唯一真相"用：`scheduler.js` 的 `concurrencyLimitOf`
     * 决定这个成员能并行几条，`lead.js` 的 `team_delegate` 决定"派还是不派"。
     * 缓存还没刷新时它们一律回落成 1 —— 于是刚把上限调成 4 的 Bot，第 2 条活就被判
     * "忙"、第三条被判"忙"，全部停在 `pending`，界面表现是"一个 Bot 永远只干一件"。
     *
     * `e2e-multi-task` 的红就是这条（3 条任务只有 1 条在跑）。
     *
     * 所以 `writeBot` 成功之后把新记录写进这份缓存；`readBot` 成功之后也回填一份。
     * 它是**写时更新**的（不是 TTL），因为 Bot 记录只可能被我们自己的 `writeBot` 改。
     *
     * 名册 id（`a_xxx`）与 Bot id（`b_xxx`）是两套命名，所以两种候选都试 ——
     * 与 `lib/tools/member.js` 的 `botIdCandidatesOf` 同一个道理。
     *
     * @param {string} teamId
     * @param {string} agentId
     * @returns {object | undefined} 找不到就 undefined（调用方按"名额 1"处理）
     */
    botOf: (teamId, agentId) => {
      void teamId
      if (typeof agentId !== 'string' || agentId === '') return undefined
      const candidates = agentId.startsWith('a_') ? [`b_${agentId.slice(2)}`, agentId] : [agentId]
      // ① 慢路径优先：这是本进程里最新一次"我们知道的那个 Bot 记录"。
      for (const botId of candidates) {
        const known = botsKnown.get(botId)
        if (known !== undefined) return known
      }
      // ② 快路径：索引里那份（可能是 TTL 内的旧值，但至少是盘上真读过的）。
      const bots = Array.isArray(sessionIndexBots) ? sessionIndexBots : []
      for (const botId of candidates) {
        const bot = bots.find((entry) => entry?.id === botId)
        if (bot !== undefined) return bot
      }
      return undefined
    },
    readBot: async (botId) => {
      const bot = await readBot(root, botId)
      if (bot !== null && typeof bot === 'object' && typeof bot.id === 'string') botsKnown.set(bot.id, bot)
      return bot
    },
    writeBot: async (botId, bot) => {
      const result = await writeBot(root, botId, bot)
      invalidateSessionIndex()
      // ★ 让 `rt.botOf` 立刻看到新值（并发上限就在这条记录里）。不做这一步的话，
      //   刚把上限调成 4 的 Bot 在索引刷新前仍按 1 判，第 2 条活直接进队列。
      if (bot !== null && typeof bot === 'object' && typeof bot.id === 'string') botsKnown.set(bot.id, bot)
      // ★ 快照的同步源必须跟着写一起变。`botsSnapshot()` 读的是 `sessionIndexBots`，
      //   而它平时只在 `rebuildSessionIndex`（最多 2 秒 TTL）里刷新 —— 面板建完 Bot
      //   立刻 `bump` 时如果索引还没重建，概览上就少一张卡（真机表现为"新建了不出现"）。
      //   一次列目录很便宜，放在写操作之后做，换来"写进去立刻看得见"。
      try {
        sessionIndexBots = (await listBots(root)).bots
      } catch {
        // 读不回来就维持旧缓存，下一轮索引会补。
      }
      return result
    },
    deleteBot: async (botId) => {
      const result = await deleteBot(root, botId)
      invalidateSessionIndex()
      try {
        sessionIndexBots = (await listBots(root)).bots
        sessionIndexTasks = sessionIndexTasks.filter((task) => task?.botId !== botId)
      } catch {
        // 同上。
      }
      return result
    },
    // 账本关掉之后回 `null`：派活一律 `ledger-unavailable`（不派、不崩），而不是把
    // `statement has been finalized` 抛给一个正在卸载的调用方（fix round 1 / I-3）。
    db: async () => {
      await ledgerSettled
      return ledgerClosed ? null : ledgerPromise
    },
    readTeam: async (teamId) => {
      const team = await readTeam(root, teamId)
      // 顺手刷新工作区缓存：`workspacePathOf` 是同步契约，只能读缓存（见下）。
      if (typeof team?.workspaceId === 'string') teamWorkspaceCache.set(teamId, team.workspaceId)
      return team
    },
    // —— 写面：与 `writeTeam` **同一个** pid 判据，不一致就明说（fix round 1 / I-1）——
    writeTeam: async (teamId, team) => {
      await assertWriteIdentity(teamId, 'write')
      const result = await writeTeam(root, teamId, team)
      // ★ 写成功之后让 `locate` 的索引失效：名册变了，"我是谁"的答案就可能变了。
      //   不做这一步的话，认领 / 解绑之后最多 2 秒内 `locate` 仍答旧值 —— 真宿主 e2e 实测：
      //   解绑之后 `locate` 还答"我是 Lead"，于是一个已经放开团队的会话仍能调 `team_*`。
      invalidateSessionIndex()
      return result
    },
    mutateTeam: async (teamId, fn) => {
      await assertWriteIdentity(teamId, 'mutate')
      // ★ 包一层 `fn`：事务里的那份 `team` 就是**改完之后**的名册，零额外 IO 就能把
      //   Lead 会话镜像同步到最新（执行层守卫是同步的，只能读这份内存镜像）。
      //
      //   为什么必须在这里兜底：认领 / 解绑 / 物化都会写 `agents[*].sessionId`，
      //   漏掉任何一处，守卫就会把真正的 Lead 判成"不是 Lead"——真机症状是
      //   Lead 回答"我这边看不到任何成员"（2026-12-04）。
      let seen = null
      let result
      try {
        result = await mutateTeam(root, teamId, (team) => {
          seen = team
          return fn(team)
        })
      } catch (error) {
        // 事务失败 = 名册没落盘，**不能**拿内存里那份改了一半的对象去更新镜像。
        throw error
      }
      if (seen !== null) syncLeadMirrorFromTeam(rt, seen)
      // 同上：事务里可能改了 `agents[*].sessionId`（认领 / 解绑 / 物化都在改它）。
      invalidateSessionIndex()
      return result
    },
    listTeams: () => listTeams(root),

    // —— 宿主服务（惰性） ——
    /**
     * 宿主 `agents` 注册表的**接口形状**（不是服务实例本身）。
     *
     * ## 为什么必须包一层（Task 25 实测，D2）
     *
     * `ctx.get('agents')` 给的是宿主服务实例：它的 `create` / `get` 挂在**原型**上，而且是
     * `this`-绑定的。`materialize` 把它当成一个普通对象用（`rt.agents.create({...})`），
     * 直接传实例时 `typeof rt.agents.create` 在去掉绑定后就可能读不到；更要紧的是
     * `presence.js` 的 `activityDetailOf(agents, id)` 会 `get.call(agents, id)` —— 一个**丢了
     * `this` 的裸方法**在真宿主上是 `Cannot read properties of undefined`。
     *
     * 所以这里交出去的是 `{ create, get }` 两个**绑好 this** 的函数，按两个调用方**实际用到**
     * 的成员裁剪：
     *   - `materialize`：`create`（建会话）、`get`（复用前问"那条会话还在不在"）；
     *   - `scheduler.js:327` → `activityDetailOf`：`get`（问活体状态）。
     *
     * 每次现取（与 `sessions` 同样的惰性）：宿主的 `agents` 是 `Service`，配置变更/插件重装会走
     * `UNLOADING → LOADING`，那个窗口里 `ctx.get('agents')` 是 `undefined`。缓存成对象就会把
     * "还没就绪"变成"永远没就绪"。
     */
    get agents() {
      const registry = get('agents')
      if (registry === null || registry === undefined) return registry
      return hostAgentsView(registry)
    },
    sessions: ctx?.sessions,

    // —— 写权（§3） ——
    isHeld: isHeldNow,
    canWrite: () => isHeldNow(),
    acquire: () => ensureWriteAccess('write'),
    /** 上一次写权结论的只读快照（**不**触发重试；诊断与 `acquire()` 的返回值同形）。 */
    writeState: () => ({ ...writeState }),

    // —— 别的模块（占位，装配期填） ——
    scheduler: null,
    routes: null,
    tools,
    group: null,

    // —— 落盘 ——
    warn,
    now,
    /**
     * 运行日志（见 `lib/log.js`）。子记录器：`rt.log.child({ team: id })`。
     *
     * 用法约定：事件名用 `域.动作`（`dispatch.claim` / `deliver.ok` / `group.say`），
     * 上下文只放**一层扁平值**（`team` / `agent` / `task` / `work` / `reason` / `ms`）。
     */
    log,
    /**
     * 读日志尾部（面板诊断 / 我自查用）。
     * @param {{ lines?: number, level?: string, event?: string }} [options]
     * @returns {Promise<object[]>}
     */
    readLog: (options) => readLogTail(root, options),

    // —— 给 Task 19/20/21 的问询面（模块注释 §2） ——
    teams: async () => {
      const listed = await listTeams(root)
      const teams = Array.isArray(listed?.teams) ? listed.teams : []
      const out = []
      for (const summary of teams) {
        try {
          const team = await readTeam(root, summary.id)
          if (typeof team?.workspaceId === 'string') teamWorkspaceCache.set(team.id, team.workspaceId)
          out.push({
            id: team.id,
            name: team.name,
            leadId: team.leadId,
            workspaceId: team.workspaceId,
            phase: team.phase,
            halted: team.halted === true,
          })
        } catch {
          // 读不出来的团队不出现在这个"能干活"的清单里（`listTeams` 的 `skipped` 有它）。
        }
      }
      return out
    },
    leadOf: async (teamId) => {
      try {
        const team = await readTeam(root, teamId)
        const lead = team?.agents?.[team.leadId]
        return {
          teamId: team.id,
          leadId: team.leadId,
          agentId: team.leadId,
          name: typeof lead?.name === 'string' ? lead.name : null,
          sessionId: typeof lead?.sessionId === 'string' ? lead.sessionId : null,
        }
      } catch {
        return null
      }
    },
    locate: async (sessionId) => {
      if (typeof sessionId !== 'string' || sessionId === '') return null
      // 快路径：一条 `agent/status` 边只该读**一次**名册 —— 12 个成员的团队就是 12 个会话，
      // 每个会话每轮结束一条边，每条边都整份读一遍所有团队是浪费。
      //
      // 命中即答；**未命中就当场重建索引再答一次**：新会话（刚物化出来的成员）的边如果被
      // "2 秒前的旧索引"挡回去，用户看到的就是"派了没动"。重建的代价只在真正的新会话上付。
      //
      // ⚠️ 快路径只在**索引是当前代**的才走。一次 `mutateTeam` 会 `clear()` 索引并 ++代次；
      // 如果这里只看"时间戳还新鲜"，就会从一份**被清空的**索引里查，得到 `null` ——
      // 静默答"这个人不存在"，而名册上明明有。这就是那条偶发红的根因。
      /**
       * 快路径的判据是"**自上次建索引以来，名册没被本窗口写过**"，而不只是"时间还新鲜"。
       *
       * `invalidateSessionIndex()` 在每次 `mutateTeam` / `writeTeam` 之后都会 `clear()` 索引并
       * ++代次 —— 那一刻索引里**一条都没有**。如果这里仍然只看时间戳，就会从空表里查，
       * 得到 `null`，静默答"这个会话不属于任何团队"，而名册上明明写着它属于谁。
       * 所以两条同时成立才走快路径：时间新鲜 + 索引就是当前代。
       */
      const fresh = Number.isFinite(sessionIndexAt) && now() - sessionIndexAt <= SESSION_INDEX_TTL_MS
        && sessionIndex.generation === indexGeneration
        // ★ 代次标记**不等于**内容是新读的：三轮都没抢到写时，`rebuildSessionIndex` 仍会给
        //   一份**旧内容**打上当前代次（它不能把"过期"当"没有"）。这种索引的命中不可信。
        && committedGeneration === indexGeneration
      let hit = fresh ? sessionIndex.get(sessionId) : undefined
      // ★ **索引过期就没有"没有"这个答案**：时间戳过期或代次不符时，就算查到了也要重建一次
      //   再确认。否则一份旧的空表会让 `locate` 直接答 `null` —— 而名册上明明写着这个人。
      if (!fresh) hit = undefined
      if (hit === undefined) {
        /**
         * 重建 → 再查 → 还不中就重来，最多 3 轮。
         *
         * 判据有**两条**，缺一不可：
         *
         * 1. **代次变了**（读盘期间有人 `mutateTeam`）→ 那一次结果作废，重来；
         * 2. **索引是空的但名册读得出来** → 说明这次重建撞上了"写操作刚清空索引、代次还没轮到
         *    它"的窗口；这时 `get` 返回 `undefined` 不代表"名册里没有这个人"。
         *
         * 第 2 条是被一次真实偶发逼出来的（单独跑 10 次红 2 次）：只比代次时，
         * 一次在清理窗口里完成的重建会把空索引当成"正确答案"，`locate` 于是答 `null` ——
         * 用户看到的是"刚认领的会话认不出我是谁"。
         */
        let trustedAnswer = false
        for (let attempt = 0; attempt < 3 && hit === undefined; attempt += 1) {
          const index = await rebuildSessionIndex()
          // 只认"**这一次**调用确实提交成功"的内容。三轮都没抢到写时，索引指针指向的是
          // 上一份（可能已被清空 / 已过期）的内容，`get` 的答案不能当结论。
          const trusted = committedGeneration === indexGeneration
          if (trusted) {
            hit = index.get(sessionId)
            trustedAnswer = true
          }
          // 其它情况（读盘期间有人写、三轮都没抢到）一律重来。
          if (hit !== undefined || trusted) break
        }
        /**
         * 三轮都没拿到可信的索引 → **直接读一次名册**，不信任手里的旧内容。
         *
         * 只在"连一次可信重建都抢不到"时才走到这里（写操作一直插队）：那时
         * `index.generation === indexGeneration` 并不能证明内容是新读的 ——
         * `rebuildSessionIndex` 三轮都没抢到时会照常打当前代次标记并交回旧内容。
         * 触发窗口极窄，但真机上的表现与"刚建好的会话认不出自己是谁"完全一样。
         *
         * 不放在**普通未命中**上：那会把每个不属于本插件的会话（用户自己的会话）都变成
         * 一次全量读盘，而"重建后仍然查不到"本来就是缓存未命中的正常答案。
         */
        if (hit === undefined && !trustedAnswer) hit = await locateByRosterRead(sessionId) ?? undefined
      }
      // 未命中 → 重建。**重建失败也要答"不知道"**，不能让异常沿着事件回调冒到宿主。
      if (hit === undefined) return null
      return { teamId: hit.teamId, agentId: hit.agentId, isLead: hit.isLead }
    },
    turnKey: () => `agent-team:${now().toString(36)}:${Math.random().toString(36).slice(2, 10)}`,
  }

  /**
   * 工作区路径：P0 用团队的 `workspaceId` 落一层目录（`workspaceRegistry` 的登记在 Task 10）。
   *
   * `workspacePathOf` 的契约是**同步**取值（`materialize` 直接把它塞进 `meta.cwd`），所以
   * 这里只能读缓存：`teamWorkspaceCache` 由装配期与每次 `readTeam` 之后的刷新填。缓存为空
   * 时回落到 `<root>/workspaces/default` —— 不猜团队在哪个盘上。
   */
  rt.workspacePathOf = (teamId) => {
    void teamId
    return sharedWorkspacePath(root)
  }
  /**
   * 把一个团队的工作区目录**真的建出来**（幂等，失败只 warn）。
   *
   * @param {string} teamId
   * @returns {Promise<string | null>} 目录路径；建不出来时 `null`
   */
  rt.ensureWorkspaceOf = async (teamId) => {
    if (typeof teamId !== 'string' || teamId === '') return null
    const path = rt.workspacePathOf(teamId)
    try {
      await mkdir(path, { recursive: true })
    } catch (error) {
      warn(`建不出团队工作区 ${path}：${String(error?.message ?? error)}`)
      return null
    }
    // ★ 把目录**登记成宿主的 Workspace**（用户 2026-12-04：会话要在宿主的 Workspace 里
    //   看得到，参考 DS-BOT）。
    //
    //   只建目录是不够的：宿主的 Workspace 列表读的是 `workspaceRegistry`，它只认自己
    //   登记过的目录。不登记的话，团队会话在宿主侧"没有家"—— 用户在 Workspace 面板里
    //   看不到它们，也就找不到会话历史。
    await registerTeamWorkspace(rt, teamId, path)
    return path
  }
  /**
   * 把一个团队工作区登记进宿主的 `workspaceRegistry`，并把这支团队**已经物化**的会话
   * 挂进去（幂等；宿主没提供注册表时安静跳过）。
   *
   * 失败一律不抛：工作区登记是"让用户能在宿主里找到会话"的方便，不该让派单/启动失败。
   *
   * @param {object} rt
   * @param {string} teamId
   * @param {string} path - 已经存在的目录。
   * @returns {Promise<{ registered: boolean, workspaceId: string | null, attached: number }>}
   */
  rt.registerTeamWorkspace = (teamId, path) => registerTeamWorkspace(rt, teamId, path ?? rt.workspacePathOf(teamId))
  /**
   * ★ 真任务各建一条会话（用户 2026-12-04）：调度器在 `kind: 'task'` 的派单里调它。
   *
   * 只有装配层给了这个入口，调度器才走"每条任务一条会话"那条路；没给（单测、老装配）
   * 就退回复用前台会话 —— 派单形状与改造前逐字一致。
   *
   * ## 为什么先物化一次成员的前台会话
   *
   * 主对话**永远**落在成员的前台会话里，而「成员是谁 / 我该怎么回话」的身份链
   * （`rt.locate`、执行层守卫的 Lead 镜像、`team_update` 回递给 Lead）全部按
   * `agents[x].sessionId` 建索引。一个从没被主对话叫醒过的成员 `sessionId` 是 `null` ——
   * 它的任务会话建出来了，可它自己的身份还是一片空白：`team_update` 在那条任务会话里
   * 会答 `unknown-session`，结果回不到任何人手上。
   *
   * `materialize` 是幂等的（有活会话就复用），所以这一步对已经物化过的成员没有代价。
   *
   * ## 工作区
   *
   * 任务会话要进团队工作区，否则用户在 Workspace 里看不到它。`registerTeamWorkspace`
   * 自己幂等，读名册时会把 `task.sessionId` 一并挂上 —— 这里只是"再登记一次"。
   *
   * 失败一律不抛：派活本身由调度器按返回值决定退回前台会话。
   */
  rt.spawnTaskSession = async (input) => {
    const { materialize } = await import('./lib/members/materialize.js')
    const member = await materialize(rt, input.teamId, input.agentId)
    if (member?.ok !== true) {
      return { ok: false, code: String(member?.reason ?? 'member-session-failed'), message: String(member?.detail ?? '成员的前台会话没建出来') }
    }
    const spawned = await spawnTaskSession(rt, input)
    if (spawned.ok !== true) return spawned
    // 任务会话要进团队工作区：`registerTeamWorkspace` 是幂等的，读名册时会把
    // `task.sessionId` 一并挂上（见那个函数的会话收集）。这里只负责"再登记一次"，
    // 让刚建出来的会话尽快出现在宿主的工作区列表里。
    void Promise.resolve(rt.registerTeamWorkspace(input.teamId)).catch(() => undefined)
    return spawned
  }

  // ── ⑤ 模块装配（顺序即依赖方向） ───────────────────────────────────────────────
  let scheduler = null
  try {
    /**
     * ★ 把"开任务会话"的接缝交给调度器。
     *
     * 不传的话 `dispatchOnce` 一律回落到"复用成员的前台会话"（老装配语义）：一个 Bot
     * 名下 3 条任务全投进**同一条**会话 —— 宿主要么把它们串成三轮（表现是"只跑了 1 条"），
     * 要么并发塞进同一个 inbox。这正是 `e2e-multi-task` 长期红的原因：
     *
     *   works = [running, queued, queued]  三单都有 work，只有一条在跑
     *
     * `rt.spawnTaskSession` 已经在上面定义好了（它就是 receiver 里那一份），这里只是
     * 把引用交过去。**注意顺序**：调度器创建必须晚于 `rt.spawnTaskSession` 的赋值。
     */
    scheduler = createScheduler(rt)
    // 兜底：装配顺序若被后人调换，`createScheduler` 里那份 `input.spawnSession` 是 undefined，
    // 那就让调度器每次派单时**现取** `rt.spawnTaskSession`（见 scheduler.js 的 openSessionFor）。
    rt.scheduler = scheduler
    // 装配期自检（Task 14 §8-7）：串行通道 key 不能撞团队锁 key。用**真实**的团队 id 与成员
    // id 去试（拿固定的 't_00000000'/'a_00000000' 形状去试是恒真，等于没检）。机制本身要
    // 能自己报出来（`keysDoNotCollide` 是纯函数，对同一输入永远同一个答案），所以"自检通过"
    // 现在= "真的拿数据试过"。没有团队就跳过（不算通过，也不算失败）。
    void selfCheckKeyCollision(rt, keysDoNotCollide, warn)
  } catch (error) {
    rt.installError = { where: 'scheduler', message: String(error?.message ?? error) }
    warn(`调度器装不起来（派活全部不可用）：${rt.installError.message}`)
  }

  try {
    const onIdleEdge = createGroup(rt)
    /**
     * 闲置边的**唯一**入口：每次现取 `rt.group`（读不到才用装配期那一把）。
     *
     * 入口持有的是这个 `rt`，工具层（Task 19/20）或测试会把 `rt.group` 换成包装层（记录、
     * 转调）—— 事件泵必须调到**新**那个，而不是闭包里的旧引用。`rt.group` 还是这个函数本身
     * （没人包装）时直接转调 `createGroup` 的真实现。
     */
    rt.group = function group(...args) {
      const current = rt.group
      if (typeof current === 'function' && current !== group) return current.apply(rt, args)
      return onIdleEdge.apply(rt, args)
    }
    // 装配期那一把真实现，摊在 `rt` 上给诊断 / 包装用（`rt.group` 在没人包装时就是它）。
    rt.onIdleEdge = onIdleEdge
  } catch (error) {
    rt.installError = { where: 'group', message: String(error?.message ?? error) }
    warn(`群逻辑装不起来（排队任务补不上 work）：${rt.installError.message}`)
  }

  // 路由：`createRoutes` 在这里造**唯一那把**群通道（Task 15 §9.0 把这件事交给 Task 17）。
  try {
    // `config.checkRuntime` 是**测试接缝**：真装配的 rt 总能通过自检，"自检不 ok 也照挂"这条
    // 规则只有换成一个永远不 ok 的判据才测得到。生产不传 —— 就用 Task 17 的 `checkRuntime`。
    const check = typeof config.checkRuntime === 'function' ? config.checkRuntime : checkRuntime
    const report = check(rt)
    // Task 17 §11.4：`ok:false` **不**阻止挂路由（缺件会以 500 的形式出现在那一个 op 上）。
    if (report.ok !== true) warn(`路由自检：ok=false（缺少 ${(report.missing ?? []).join(', ') || '（未点名）'}）—— 照样挂路由，缺的那几个 op 自己回 500`)
    for (const line of report.warnings ?? []) warn(line)
    rt.routes = createRoutes(rt)
    registerRoutes(ctx, rt)
    /**
     * 首次启动建一个最小团队（一个 Lead + 空任务板）。
     *
     * 为什么放在装配层而不是 `createRoutes` 里：这是**每次插件启动做一次**的动作，不是"每个
     * 请求顺手建一个"；而且它要在路由挂好之后跑（失败只 warn，不影响端点）。
     *
     * 幂等由 `ensureSeedTeam` 内部保证（`listTeams()` 非空就什么都不做）。失败**不抛**：
     * 建不出团队不该让整个插件装不上，只是面板第一屏是空态。
     */
    /**
     * ★ 建种子团队**之前必须先拿到写权**。
     *
     * `ensureSeedTeam` 要 `writeTeam`，而 `writeTeam` 的门禁是 `isHeld(root)` —— 锁还没到手时
     * 一律抛 `read-only`。这个函数原来被 `ctx.setTimeout(seed, 0)` 直接排上，而
     * `ensureWriteAccess('startup')` 是另一条并发链路：两条没有先后，首次启动时 seed 常常
     * 先跑、撞上"锁还没写"，失败被 catch 成一行 warn —— **团队根本没建出来**，面板空态。
     * （真机复现：不预先持有写权时 `seededByStartup:false`。）
     *
     * 所以这里自己先 `ensureWriteAccess` 再建。拿不到写权也不放弃：交给重试定时器那次
     * 会再走一遍（`ensureSeedTeam` 是幂等的，已有团队就什么都不做）。
     */
    const seed = () => {
      void ensureWriteAccess('seed')
        .catch(() => undefined)
        .then(() => ensureSeedTeam(rt))
        .then(async (result) => {
          log.log('info', 'boot.seed', {
            created: result.created === true,
            team: result.teamId ?? null,
            members: result.memberCount ?? null,
            reason: result.reason ?? null,
          })
          if (result.created === true) rt.logger?.info?.('[dsh-vyra-agent-team] 已建最小团队 ' + result.teamId)
          else if (result.reason !== 'exists') warn('最小团队没建起来：' + String(result.reason))
          // ★ 工作区目录只建**一个**（用户 2026-12-05：智能团队工作区越来越多，只需要一个）。
          //   以前是"每支团队一个目录"，而且启动时逐支团队各登记一次 —— 反复建团队 /
          //   重启就会在宿主 Workspace 列表里攒出一排同名条目。
          //   现在只有 `<root>/workspace`，登记一次即可（`ensureWorkspaceOf` 幂等）。
          const listed = await rt.listTeams().catch(() => null)
          const firstTeam = (Array.isArray(listed?.teams) ? listed.teams : [])
            .map((summary) => summary.id)
            .find((id) => typeof id === 'string' && id !== '')
          if (firstTeam !== undefined) {
            try {
              await rt.ensureWorkspaceOf(firstTeam)
            } catch (error) {
              warn(`智能团队工作区没建起来：${String(error?.message ?? error)}`)
            }
            // 启动时补挂：名册里每条成员的当前会话都确保挂进「智能团队」工作区。
            // `ensureWorkspaceOf` 只登记 firstTeam 名下的会话；重启前某成员被重新物化
            // 换了 sessionId（心跳 no-live-agent 分支）时，新会话从没被 attach 过 ——
            // 它在名册里，却停在侧栏「未分组」。逐支团队再走一遍登记（幂等）把孤儿会话收回来。
            for (const summary of (Array.isArray(listed?.teams) ? listed.teams : [])) {
              const other = summary?.id
              if (typeof other !== 'string' || other === '' || other === firstTeam) continue
              try {
                await rt.ensureWorkspaceOf(other)
              } catch {
                // 单支团队登记失败不影响其他团队。
              }
            }
          }
        })
        .catch((error) => warn('最小团队没建起来：' + String(error?.message ?? error)))
    }
    // 走宿主定时器（`ctx.setTimeout` 是 cordis 的 effect 作用域定时器，卸载时自动清）；
    // 拿不到就立刻做，别因此丢功能。
    //
    // 排到**启动迁移链之后**：`seed()` 自己会先拿写权，但和迁移链并发发起时两边会互相排队
    // （`ensureWriteAccess` 是串行的），谁先谁后没有意义，还多付一次重试。串起来顺序更清楚：
    // 拿写权 → 迁老数据 → 清假会话 → 建种子团队。
    startupChain = startupChain.then(() => seed())
    if (typeof ctx.setTimeout === 'function') ctx.setTimeout(() => { void startupChain }, 0)
    else void startupChain
  } catch (error) {
    rt.routes = null
    rt.installError = { where: 'routes', message: String(error?.message ?? error) }
    warn(`HTTP 路由装不起来（面板没有数据通道）：${rt.installError.message}`)
  }

  // ── ⑥ 事件接线 + 卸载 ─────────────────────────────────────────────────────────
  /**
   * 闲置会话释放的定时器句柄（P2 / Q1）。
   *
   * ⚠️ **必须声明在 `apply` 作用域**，不能挨着它下面的 `onAgentStatus`。
   * `onAgentStatus` 是**函数体**：写在那里面等于声明了一个局部变量，而真正的
   * 赋值/清理在 `ctx.effect`（`apply` 作用域）里 —— 那里读到的 `idleTimer` 根本
   * 不存在，于是插件在 `apply` 阶段直接抛
   * `ReferenceError: idleTimer is not defined`，整个 agent-team 起不来（真机现象：
   * 团队面板空、所有 `/api/agent-team/*` 回 401）。2026-12-06 深测踩到。
   */
  let idleTimer = null
  /**
   * 停滞任务收尾的定时器句柄。
   *
   * 与 `idleTimer` 一样**必须声明在 `apply` 作用域**：写在 `ctx.effect` 的回调里会让
   * 卸载那边读到 `undefined`（`idleTimer` 当初就是这么炸的，见上一段注释）。
   */
  let stallTimer = null
  /**
   * 常驻岗位心跳的定时器句柄（2026-12-11）。
   *
   * 与前两个同理，必须声明在 `apply` 作用域：卸载那边要能读到它。
   */
  let dutyTimer = null
  /** 心跳"只读被拦"的日志节流时刻（避免每分钟一条）。 */
  let lastDutySkipLogAt = 0
  /**
   * 每个成员上一次心跳的时刻（`agentId → 毫秒`）。
   *
   * ★ 为什么放在**内存**里、不写名册：
   *
   * 它是纯粹的运行期节拍，写盘会带来两个坏处 —— ① 每 5 分钟多一次写，与别的窗口抢写权；
   * ② 重启后"上次心跳"变成陈旧值，可能让刚起来的成员立刻被叫醒（也可以说等一拍更好，
   * 但不该由磁盘上的旧时间决定）。宿主重启后内存归零 = 所有岗位立刻到期一次，
   * 这正好是"起来后先巡一遍"想要的行为。
   */
  const lastBeat = new Map()
  /**
   * 一个 `agent/status` 边。
   *
   * 顺序不可换（Task 15 §9.1，以它为准而不是计划 Task 18 Step 1 第 3 条）：先 `onIdleEdge`
   * 补 work，`action === 'kick'` 时再 `kickAgent`。只 kick 不补 work，在"这个成员还有排队
   * 任务"时什么都不派（`pickTask` 挑到没 work 的那条，`claimTicket` 回 `no-work`）。
   *
   * `running` 边与"不是本团队的会话"一律不动。**每次闲置只补一条** —— 由 `onMemberIdle`
   * 保证；本函数**不写循环**。
   * @param {object} event - `{ agent, status }`（宿主 `runtime-types.ts:311`）。
   */
  function onAgentStatus(event) {
    if (disposed) return
    const status = event?.status
    // `running` 边什么都不要做：调度器只在"它空了"的时候关心它。
    if (status !== 'idle') return
    if (scheduler === null || rt.group === null) return
    const sessionId = event?.agent?.id
    if (typeof sessionId !== 'string' || sessionId === '') return
    // 不同步等：事件回调不许把一个 turn 拖住（`kickAgent` 本身也是 fire-and-forget）。
    //
    // **在途计数 + 每步复查 `disposed`**（fix round 1 / I-3）：卸载瞬间已经在链上的边会继续
    // 往下走；`inFlight` 让卸载端知道"还有几条没跑完"，`stopped()` 让这条链一旦看到卸载就
    // 原地停下 —— 不必撞上已 `close()` 的账本，也不必把 `write-failed（statement has been
    // finalized）` 当成业务错误写进日志。
    inFlight += 1
    /** 卸载已经发生？是就不往下走（并留一条 info，计数会告诉卸载端它等到了几条）。 */
    const stopped = (where) => {
      if (!disposed) return false
      suppressedInFlight += 1
      info(`卸载窗口里有一条闲置边停在 ${where}（不派单、不写盘）`)
      return true
    }
    void (async () => {
      try {
        if (stopped('入口')) return
        const where = await rt.locate(sessionId)
        if (stopped('locate 之后')) return
        if (where === null) return
        const edge = await rt.group(where.teamId, where.agentId)
        if (stopped('补 work 之后')) return
        if (edge?.action === 'kick') kickWithoutAwait(scheduler, where.teamId, where.agentId, kickHook)
      } catch (error) {
        if (!disposed) warn(`闲置边处理失败（${sessionId}）：${String(error?.message ?? error)}`)
      } finally {
        inFlight -= 1
      }
    })()
  }

  /** 定时重试写权的间隔：`config.writeRetryMs`，夹在 [1s, 1h]。 */
  const retryMs = clampInterval(config.writeRetryMs)
  /** 定时器替身（`config.setInterval`）。 */
  const hooks = {
    setInterval: typeof config.setInterval === 'function' ? config.setInterval : null,
  }
  /** "叫醒"那一步的测试探针（`config.kick`）：用例用它证明入口**不 await** kick（Task 14 §8-5）。 */
  const kickHook = typeof config.kick === 'function' ? config.kick : null
  /** 定时器句柄（`setInterval`，或测试注入的 `config.setInterval` 替身）。 */
  let timer = null
  /** `agent/status` 监听解绑函数（由 {@link subscribeStatus} 给出，**总会**是可调用的）。 */
  let offStatus = () => undefined
  /** `system-prompt/assemble` 监听解绑函数（同上）。 */
  let offAssemble = () => undefined
  /** `session/event` 监听解绑函数（失败收尾）。 */
  let offSession = () => undefined
  /** `session/event` 监听解绑函数（入模确认，P2）。 */
  let offAck = () => undefined
  /**
   * `agent/pre-step` 解绑函数（普通会话 `@` 派活）。
   *
   * 与上面几个一样**必须先声明再赋值**：`ctx.effect` 的回调可能在注册失败时直接抛，
   * 那时卸载路径读到的必须是这个安全默认值，而不是 `undefined`（读 `undefined()` 会二次崩）。
   */
  let offPreStep = () => undefined
  /**
   * 每个会话已处理到哪个 `seq`。
   *
   * 宿主每次发布都推**完整快照**（`surfaceManager.log` 是整条 log），不做去重就会把同一条
   * `turn/end` 处理几十遍。按会话记已是上限，得到"只处理新事件"。
   * @type {Map<string, number>}
   */
  const seenTurnSeq = new Map()
  /** 正在处理的会话（防止同一轮的两次推送并发收尾同一条任务）。 */
  const failingSessions = new Set()

  /**
   * 一轮**报错退出** → 把这条会话上的开放任务判失败并释放名额。
   *
   * 没有这一步，模型一旦启动就报错（真机：Bot 没配模型），任务会永远停在 `in_progress`、
   * work 永远 `running` —— 那个 Bot 的名额被永久占住，用户下一句话只能排队。
   *
   * @param {object} event - `session/event` 的第一个参数。
   */
  /**
   * `session/event` 的**真实载荷是 `(session, event)` 两个位置参数**（实测宿主
   * `dsh-session/lib/index.js`：`invokeContainedSessionObservers(..., 'session/event', entry.id, [this, event], ...)`）。
   *
   * 这里同时兼容两种形状：
   * - 宿主现行：`(session, event)` —— `event` 是**单条** `{ type, seq, data }`；
   * - 旧/替身：一个整快照 `{ surfaceManager: { log: [...] } }`。
   *
   * 以前只按第一种参数读"`event.surfaceManager.log`"，于是每次都是 `undefined`：
   * 轮次报错永远收不到，任务停在 `in_progress`、名额不释放（用户 2026-12-04 的
   * "报错了还显示正在处理"）。
   */
  function onSessionEvent(session, event) {
    if (disposed) return
    const sessionId = sessionIdOfEvent(session) ?? sessionIdOfEvent(event)
    if (sessionId === null || failingSessions.has(sessionId)) return
    // ★ P2 / 规格 §12.1 最后一行「用户修好即自愈」：一轮**正常结束**就说明凭据/模型/
    //   余额至少现在是对的，把之前的 `blocked` / `paused` 标记清掉。
    //   判据只看"真的跑完了"，不看用户点了什么 —— 按钮可以在没修好的时候被点。
    const stopped = healthyTurnOf(event)
    if (stopped) {
      void (async () => {
        try {
          const where = await rt.locate(sessionId)
          if (where === null) return
          const cleared = await clearMemberBlock(rt, where)
          if (cleared !== null) log.log('info', 'turn.recovered', { team: where.teamId, agent: where.agentId, was: cleared })
        } catch {
          // 清除失败不影响这一轮；下一次正常结束还会再试。
        }
      })()
    }
    // 现行形状：单条事件。旧形状：整快照。两种都交给 `turnFailureOf` 判。
    const failures = event === undefined
      ? failedTurnsOf(session, seenTurnSeq, sessionId)
      : [turnFailureOf(event)].filter((failure) => failure !== null)
    if (failures.length === 0) return
    failingSessions.add(sessionId)
    void (async () => {
      try {
        const where = await rt.locate(sessionId)
        if (where === null) return
        for (const failure of failures) {
          const outcome = await failOpenTasksOf(rt, {
            teamId: where.teamId,
            agentId: where.agentId,
            sessionId,
            message: failure.message,
            code: failure.code,
            stack: failure.stack ?? null,
          })
          if (outcome.failed.length === 0) continue
          log.log('error', 'turn.failed', {
            team: where.teamId,
            agent: where.agentId,
            session: sessionId,
            turn: failure.turn,
            tasks: outcome.failed,
            code: failure.code,
            message: failure.message,
            failureClass: outcome.verdict?.class ?? null,
            memberBlocked: outcome.memberBlocked === true,
            memberPaused: outcome.memberPaused === true,
            // ★ 栈进日志：`message` 只有一句"读 undefined 的 kind"，没有栈就无从定位。
            ...(failure.stack === null || failure.stack === undefined ? {} : { stack: failure.stack }),
          })
          // 名额释放了就叫醒一次：可能还有排队任务等着派。
          // ★ 但**被封锁的成员不要叫醒** —— 调度器会拒（`blocked` 闸），叫醒只是空跑。
          if (outcome.memberBlocked !== true) {
            kickWithoutAwait(scheduler, where.teamId, where.agentId, kickHook)
          }
        }
      } catch (error) {
        warn(`处理轮次失败时出错（不影响其它链路）：${String(error?.message ?? error)}`)
      } finally {
        failingSessions.delete(sessionId)
      }
    })()
  }

  ctx.effect(() => {
    // 订阅**先挂上**（而不是等到 apply 末尾）：边随时可能到达，`disposed` 一置位就一律不处理。
    // 这是**本 effect 的第一个副作用**，所以 `ctx.effect` 的回调先返回时监听已经在位。
    offStatus = subscribeStatus(ctx, onAgentStatus, warn)
    // ★ P1：「普通会话 = 团队 Lead」的**兜底**注入点。认领那一刻 `team_lead` 已经当场装上了
    //   工具；这里管的是它没覆盖到的那几条路（宿主没交 agent.ctx、插件重载、会话在另一个
    //   窗口认领过）—— 每轮装配时按 `rt.locate` 补一次，幂等、出错不打断装配。
    offAssemble = subscribeAssemble(ctx, createAssembleHook(rt), warn)
    // ★ 轮次失败 → 任务失败（用户 2026-12-04：进行中的任务失败了要自己停止并报错）。
    offSession = subscribeSessionEvent(ctx, onSessionEvent, warn)
    // ★ 2026-12-08：**普通会话里的 `@Agent` 真的派给团队**。
    //   以前只在面板群聊输入框里有效；普通会话里 `@` 只是把名字塞进 prompt，
    //   由当前会话的 Agent 自己答完。这条订阅是唯一的"消息进模型之前"的介入点。
    offPreStep = subscribePreStep(ctx, rt, warn, log)

    // ★ P2：**入模确认**（`acked_at`）。投递层能证明的最强事实是"宿主接受了"，而
    //   "模型真的读到了"只有会话日志里的 `user/message` 能证明 —— 两者之间的窗口
    //   正是重启对账误判的根源（见 `lib/ack-delivery.js` 头部）。
    //   与上面那条订阅**分开挂**：一条的异常不该让另一条不工作（两条各自 try）。
    offAck = subscribeSessionEvent(ctx, createAckHandler({
      db: () => rt.db(),
      sessionIdOf: (payload) => sessionIdOfEvent(payload),
      onAcked: (info) => {
        log.log(info.alreadyAcked === true ? 'debug' : 'info', 'delivery.acked', {
          work: info.workId,
          inbox: info.inboxId,
          session: info.sessionId,
          seq: info.seq,
          ...(info.alreadyAcked === true ? { repeat: true } : {}),
        })
      },
    }), warn)

    // ★ M1：Bot 身份段。每轮按 `context.agent.id` 现算"我是哪个 Bot"。
    //   与上面那个 assemble 钩子是**两件事**：钩子管"把工具补上"，这一段管"知道自己是谁"。
    const identityReport = installIdentitySection(
      ctx,
      createIdentityResolver({
        registry: () => registry,
        // 用最近一次建索引时读到的快照：身份段每轮都会被调到，不能每轮重读盘
        bots: () => sessionIndexBots,
        tasks: () => sessionIndexTasks,
      }),
      warn,
    )
    if (identityReport.installed !== true) {
      warn(`Bot 身份段未装上（${identityReport.reason}）：模型不知道自己是谁，但团队仍可运行`)
    }
    // ★ M0：启动时把老数据迁到 Bot 模型。永不抛，失败了也只是"暂时按旧模型显示"。
    //
    // ⚠️ **必须等写权落定之后再迁**（真机踩到的：面板一片"还没有 Bot"）：
    //   迁移要写 `bots/`，而 `writeBot` 的门禁是 `isHeld(root)` —— 它看的是 `state.lock`。
    //   这一行原本和下面的 `ensureWriteAccess('startup')` **并发发起**，两者没有顺序关系；
    //   迁移先跑到 `writeBot` 时锁文件里写的还是别人的/还没有，于是直接抛 `read-only`，
    //   异常被 `catch` 吞成一行 warn，**数据永远迁不成**，面板就一直是空态。
    //
    //   先 `await` 拿写权，再迁；拿不到写权（另一个窗口确实持锁）就跳过迁移 —— 那是
    //   正确的：那个窗口自己会迁。本窗口在定时重试拿到写权后不再补迁移，因为那时
    //   `bots/` 已由对方写好，`runMigration` 会自己返回 `already-migrated`。
    /**
     * 启动链：拿写权 → 迁老数据 → 补齐 Bot → 清假会话 → 建索引。
     *
     * `startupChain` 同时是"种子团队"那一步的排队点（见下面的 `seed()`）：两条链共用它，
     * 保证"建团队"永远发生在"拿写权"之后。
     */
    startupChain = ensureWriteAccess('startup')
      .catch(() => undefined)
      .then((state) => {
        log.log('info', 'boot.write-access', { readOnly: state?.readOnly !== false, reason: state?.reason ?? null })
      })
      .then(() => migrateOnStartup(root, warn))
      .catch(() => undefined)
      // ★ 反向补齐 Bot：迁移只覆盖"有 `bots/`/`tasks/` 目录"的路径，而真机上更常见的是
      //   "名册里有人、bots/ 里没有它"（群聊 @ 得到、面板列不出来）。这一步把两者收敛。
      .then(() => syncTeamBotLinks(rt, { warn }).catch(() => ({ created: [], skipped: [] })))
      // ★ 清掉不可信的会话 id（`session-1` 这类迁移遗留）。不清的话，那条记录会让
      //   派单永远在"物化失败 → 回滚"之间打转，用户看到"发了消息一直排队"。
      .then(() => clearStaleSessions(rt, { warn }).catch(() => ({ cleared: [] })))
      .then((cleared) => {
        if (Array.isArray(cleared?.cleared) && cleared.cleared.length > 0) {
          log.log('warn', 'boot.stale-sessions-cleared', { cleared: cleared.cleared })
        }
      })
      .then((sync) => {
        if (Array.isArray(sync?.created) && sync.created.length > 0) {
          info(`按团队名册补齐了 ${sync.created.length} 个 Bot：${sync.created.join(', ')}`)
        }
      })
      // 迁完之后立刻建一次索引：面板首屏就能看到 Bot，而不是等某个会话创建才触发
      .then(() => rebuildSessionIndex().catch(() => undefined))
      .catch(() => undefined)
    // 启动时的那次 acquire 不阻塞 apply（它要读盘）：上面那一串已经把它发起过了，
    // 迁移排在它后面。这里不再重复发起第二次 —— 两次 acquire 会互相排队，多一次没有意义。
    // 定时重试（§3 的第二条路）。测试可以注入 `config.setInterval` 拿一个可手摇的替身。
    const every = hooks.setInterval ?? setInterval
    timer = every(() => {
      if (disposed) return
      // 写权在手时不碰磁盘：每个 tick 只在"当前只读"时才真的重试。
      if (writeState.readOnly !== true) return
      void ensureWriteAccess('timer').catch(() => undefined)
    }, retryMs)
    if (timer !== null && typeof timer.unref === 'function') timer.unref()

    /**
     * ★ P2 / Q1：**闲置任务会话释放**的定时器（与上面那个写权重试**分开**一条）。
     *
     * 为什么不搭在上面那条：那条只在"当前只读"时才动，写权在手时它是一个空转的 tick。
     * 而释放会话恰恰只在**能写**（手里有写权）时才该做 —— 它是写名册的操作。
     *
     * 周期比阈值短得多（10 分钟扫一次、30 分钟才够格）：扫描很便宜（只读名册 + 任务目录），
     * 而"够格"由 `idle-sessions.js` 判。测试可以注入 `config.setInterval` 手摇。
     */
    const sweepMs = Number.isFinite(config.sessionSweepMs) && config.sessionSweepMs >= 1000
      ? config.sessionSweepMs
      : 10 * 60 * 1000
    // ★ 用独立的接缝：`config.setInterval` 已经被“写权重试”那条占用，而它的用例假设
    //   那个替身**只有一个回调**（手摇一次就是一次写权重试）。把闲置扫描塞进同一个
    //   替身会让那条用例手摇一次跑两件事，它就测不准了。
    // ⚠️ 默认**不**挂：它是一个低频扫描，而宿主的生命周期里多一个定时器就多一份“
    //   谁在哪一秒动了什么”的不确定性。所以只有配置里**显式给了**
    //   `sessionSweepMs` 才挂；没给就完全不跑。这也让既有用例不受影响（它们
    //   从来不会注入这个键）。
    if (Number.isFinite(config.sessionSweepMs) && config.sessionSweepMs >= 1000) {
      const everyIdle = typeof config.sessionSetInterval === 'function' ? config.sessionSetInterval : every
      idleTimer = everyIdle(() => {
        if (disposed) return
        if (writeState.readOnly === true) return
        // ★ 这里**只**做闲置会话释放：停滞收尾有它自己的定时器（上面那条），不共用。
        //   把两件事塞进同一个回调会让测试注入的替身"手摇一次跑两件事"，
        //   而那条写权重试的用例假设替身只有一个回调（真机踩过：它当场红）。
        void sweepIdleSessions({ rt, config, log }).catch(() => undefined)
      }, sweepMs)
      if (idleTimer !== null && typeof idleTimer.unref === 'function') idleTimer.unref()
    }

    /**
     * ★ **常驻岗位心跳**（2026-12-11 用户要求：Agent 要"持续运行"，能自己干活、
     * 主动通过 IM 找他）。
     *
     * ## 为什么是定时器而不是"常驻循环"
     *
     * 宿主的 Agent 是回合制的：投一条消息 → 跑一个 turn → `idle`。硬造一个
     * `while(true)` 会跟宿主的 inbox / 租约 / 写权打架。所以诚实的做法是**心跳**：
     * 每隔一会儿叫醒一次，让它跑一轮巡检，跑完照常歇下。
     *
     * 效果上就是"持续在岗"——两轮之间那个空档是"歇一下"，不是"下班了"。
     *
     * ## 和那两个定时器的区别
     *
     * | 定时器 | 做什么 | 默认 |
     * |---|---|---|
     * | 写权重试 | 对方退出后接管写盘 | 挂 |
     * | 停滞收尾 | 卡死的任务标记失败 | 挂 |
     * | 闲置释放 | 收掉 N 分钟没动静的任务会话 | **不挂** |
     * | 岗位心跳 | 叫醒有 `duty` 的成员去巡检 | **看有没有岗位** |
     *
     * ★ 这个定时器与上面那几个**不同**：它不是"维护性扫描"，而是**产品功能**。
     * 所以它的挂载条件是"名册上有没有带 `duty` 的成员"，而不是某个配置键。
     * 没有岗位时它根本不挂 —— 对你现在的团队就是零开销。
     */
    const dutyEveryMs = Number.isFinite(config.dutyTickMs) && config.dutyTickMs >= 5000
      ? config.dutyTickMs
      : DUTY_TICK_MS
    /**
     * ★ 用**独立的**接缝 `config.dutySetInterval`，不共用 `config.setInterval`。
     *
     * 原因与 `sessionSetInterval` 完全相同（见上面那段注释，真机踩过一次）：
     * 那条写权重试的用例假设替身**只有一个回调**，手摇一次就跑一次重试。
     * 把心跳塞进同一个替身，它手摇一次会跑两件事，用例当场红。
     */
    {
      const everyDuty = typeof config.dutySetInterval === 'function'
        ? config.dutySetInterval
        // ★ 回落用**真实** `setInterval`，不回落到 `every`：`every` 在测试里是
        //   `config.setInterval` 的替身，共用它会让"手摇一次 = 只跑写权重试"失效。
        //   测试若想手摇心跳，显式注入 `dutySetInterval`。
        : setInterval
      /**
       * 每拍都重新读名册再决定 —— 不缓存"有没有岗位"。
       *
       * 理由：用户随时可能给某个成员加上/去掉岗位，而心跳间隔可能是 5 分钟。
       * 缓存这个判断会让"刚加上的岗位"最长等一整拍才生效，看起来像没生效。
       */
      dutyTimer = everyDuty(() => {
        if (disposed) return
        if (writeState.readOnly === true) {
          // 只读窗口每分钟一拍，不该刷屏；但**一次都不写**会让"心跳没跑"与
          // "心跳跑了但被只读拦住"在日志上完全无法区分。所以节流记一条。
          const now = Date.now()
          if (now - (lastDutySkipLogAt ?? 0) > 30 * 60 * 1000) {
            lastDutySkipLogAt = now
            log.log('info', 'duty.skip-tick', { reason: 'read-only' })
          }
          return
        }
        void beatDuties({ rt, config, log, lastBeat, readOnly: writeState.readOnly === true, now }).catch((error) => {
          // ★ 以前是 `.catch(() => undefined)`：`beatDuties` 抛出的任何错都被吃掉，
          //   于是"定时器在跑但每次都炸"和"定时器根本没挂"在日志上完全一样。
          //   这是我在这个功能上排查最久的一次，代价就是这一行。
          log.log('warn', 'duty.tick-failed', { reason: String(error?.message ?? error) })
        })
      }, dutyEveryMs)
      if (dutyTimer !== null && typeof dutyTimer.unref === 'function') dutyTimer.unref()
    }

    /**
     * ★ 停滞任务收尾的定时器（`turn-failure.js` 的 `stallOf`）。
     *
     * 与下面那条"闲置会话释放"**分开**，因为它们的默认行为必须不同：
     *
     * | | 闲置会话释放 | 停滞收尾（这条） |
     * |---|---|---|
     * | 默认 | **不挂**（省一个定时器） | **要挂** |
     * | 不挂的后果 | 会话攒着，只是不整洁 | 任务永远 `in_progress`、名额永远被占 |
     *
     * 停滞那一档防的是"**永远不会有事件**"：真机现场（2026-12-07）一条任务的信
     * `deliveredAt`/`ackedAt` 都有，而会话日志只有一行 `session` 头 —— 那一轮从来没开跑，
     * 连 `turn/end` 都没有。没有事件就没有回调，所以**只能**靠扫描兜住。
     *
     * 用户之前明确不喜欢"多一个定时器"，所以这里把代价压到最低：**每 5 分钟一次**，
     * 每次只读名册与账本（不建会话、不投递），而且 `unref()` 过，不挡进程退出。
     * 周期可以注入（`config.stallSweepMs`），用例用它手摇。
     */
    {
      /**
       * ⚠️ **不要**回落到 `every`（那个已经被"写权重试"占用、而且测试注入的替身假设
       * "只有一个回调"）：拿它来挂停滞扫描会让"手摇一次定时器"跑两件事，那条写权重试的
       * 用例当场红（`对方退出后定时器必须恢复写权`）。
       *
       * 所以这里的回落是**真实的 `setInterval`**，不是 `every`。代价是"没注入时真的挂一个
       * 定时器"—— 那正是我们想要的（这一档不能是可选功能）。测试要手摇就给
       * `config.stallSetInterval`，要验扫描本体就用 `rt.sweepStalled()`。
       */
      const everyStall = typeof config.stallSetInterval === 'function' ? config.stallSetInterval : setInterval
      const stallSweepMs = Number.isFinite(config.stallSweepMs) && config.stallSweepMs >= 1000
        ? config.stallSweepMs
        : STALL_SWEEP_MS
      stallTimer = everyStall(() => {
        if (disposed) return
        if (writeState.readOnly === true) return
        void sweepStalledTasks({ rt, config, log, warn }).catch(() => undefined)
      }, stallSweepMs)
      if (stallTimer !== null && typeof stallTimer.unref === 'function') stallTimer.unref()
    }

    // 卸载本体是 `releaseHostEntry`（与 `rt.dispose()` 同一个函数，Task 26 A-3）。
    return releaseHostEntry
  }, 'agent-team: host entry')

  /**
   * 卸载钩子的**本体**：解绑监听、dispose 调度器、关账本，**不** dispose 任何会话。
   *
   * ★ Task 26 A-3：把它从 `ctx.effect` 的回调里提出来，是为了给 `rt.dispose()` 一个**同一个**
   * 函数（不是第二套卸载实现 —— 两套卸载顺序迟早会分叉）。
   *
   * 为什么需要 `rt.dispose()`：真宿主上 `host.dispose()` **不一定会**跑 `ctx.effect` 的
   * disposer（`test/probes/_tooling/t26-*` 实测：dispose 之后 `rt.db()` 仍回那个账本，
   * `work.sqlite` 还开在进程里，`%TEMP` 的沙箱删不掉）。宿主的行为不由本插件决定，所以
   * "我现在就要卸载干净"必须有一个**我们自己**能调的出口。幂等：重复调用只做一次。
   *
   * @returns {Promise<void>}
   */
  function releaseHostEntry() {
    if (disposed) return Promise.resolve()
    // ── 卸载顺序（Task 14 §8-4：**先 dispose、再解绑**）──
    // `disposed = true` 之后：新到的边在 `onAgentStatus` 入口就返回；已经在链上的边会在
    // 下一个检查点 `stopped()` 里停下并留一行 info。然后才 `scheduler.dispose()`，最后解绑。
    // 这样 `__stats().suppressed` 仍然是"解绑后**又**到达"的计数 —— 解绑干净就是 0（T-14），
    // 而在途的边走的是 `suppressedInFlight` 那本账（I-3），两者不混。
    disposed = true
    if (timer !== null && typeof timer.clear === 'function') timer.clear()
    else if (timer !== null) clearInterval(timer)
    timer = null
    if (idleTimer !== null) {
      try {
        clearInterval(idleTimer)
      } catch {
        // 已经清过了。
      }
      idleTimer = null
    }
    if (stallTimer !== null) {
      try {
        if (typeof stallTimer.clear === 'function') stallTimer.clear()
        else clearInterval(stallTimer)
      } catch {
        // 已经清过了。
      }
      stallTimer = null
    }
    // 岗位心跳的定时器同理：不清掉它，插件卸载后还在叫醒成员。
    if (dutyTimer !== null) {
      try {
        if (typeof dutyTimer.clear === 'function') dutyTimer.clear()
        else clearInterval(dutyTimer)
      } catch {
        // 已经清过了。
      }
      dutyTimer = null
    }
    // ① 先 dispose 调度器（Task 14 §8-4 的顺序）。
    if (scheduler !== null) {
      try {
        scheduler.dispose()
      } catch (error) {
        warn(`scheduler.dispose 抛错：${String(error?.message ?? error)}`)
      }
    }
    // ② 再解绑监听。
    offStatus()
    offStatus = () => undefined
    offAssemble()
    offAssemble = () => undefined
    offSession()
    offSession = () => undefined
    offPreStep()
    offPreStep = () => undefined
    offAck()
    offAck = () => undefined
    // ③ 账本：有界等待在途边跑完（最多 `UNLOAD_GRACE_MS`），再等 `openDb` 落定，最后关。
    //    **不** dispose 任何会话（规格 §4.5）：会话的生命周期归宿主。
    return closeLedgerAfterInFlight()
      .catch((error) => warn(`卸载时关闭账本失败（忽略）：${String(error?.message ?? error)}`))
  }

  /**
   * 主动卸载（幂等，与 `ctx.effect` 的 disposer 是**同一个**函数）。
   *
   * 正常卸载由宿主调 disposer；宿主**没**调到的时候，装配层 / 测试 / 运维脚本可以调这个，
   * 效果完全一样。返回 Promise：`await` 它就能确保"账本已经关了"。
   *
   * 另有一条与宿主**完全无关**的兜底：`process.on('exit')` 关掉所有还开着的账本
   * （{@link trackOpenLedger}）。
   *
   * @returns {Promise<void>}
   */
  rt.dispose = () => releaseHostEntry()

  /**
   * 手动跑一次停滞扫描（**测试接缝 + 运维出口**）。
   *
   * 为什么需要它，而不是让用例去手摇定时器：定时器回调的第一道守卫是
   * `writeState.readOnly === true` 时直接 return（那个守卫是**对的** —— 只读窗口里不该写盘），
   * 但用例里拿写权要依赖真实锁文件，于是"手摇一次"很容易变成空转：用例看起来测了，
   * 其实什么都没测。那正是本轮修的那类"断言太松"。
   *
   * 这个出口把"扫描本身"与"定时器该不该跑"分开：用例直接验前者，后者由
   * 「给不给 `stallSweepMs` 就挂不挂」那条覆盖。
   *
   * @returns {Promise<{ failed: string[], detail: string }>}
   */
  rt.sweepStalled = () => sweepStalledTasks({ rt, config, log, warn })

  /**
   * 群通道（**一个 rt 一把**，2026-12-08 为"普通会话 `@` 派活"加的）。
   *
   * ## 为什么需要它
   *
   * `createGroupChannel(rt)` 造出来的通道持有一份"**这是用户说的**"凭据 —— 派活的必填项
   * （`group.js` 的第二道防线：成员/Agent 不能冒充用户）。面板那一侧由
   * `web-routes.js` 的私有 `channelOf(rt)` 缓存；普通会话的 `@` 派活要走到同一条路上，
   * 就得有一个等价的、跨模块可用的入口。
   *
   * ## 缓存而不是每次新建
   *
   * `group.js` 会为每一次 `createGroupChannel` 记一笔并**告警**（"契约要求只调一次"）：
   * 多造一把就是多一个能冒充用户的持有者。所以这里自己缓存一把，并且**优先复用**
   * 路由那边已经造好的（如果它先造过，它会自己往这里登记）。
   *
   * @returns {object | null} `{ say, ... }`；造不出来时 `null`（派活会明确失败，不静默）
   */
  let groupChannelOnce = null
  rt.groupChannel = () => {
    if (groupChannelOnce !== null) return groupChannelOnce
    try {
      groupChannelOnce = createGroupChannel(rt)
      return groupChannelOnce
    } catch (error) {
      warn(`造不出群通道（普通会话的 @ 派活不可用，面板那条路不受影响）：${String(error?.message ?? error)}`)
      return null
    }
  }

  return rt
}


/**
 * ★ Task 26 A-3：**整进程共用**的开账本台账与其 `exit` 钩子。
 *
 * 每个 `apply` 一个 `trackOpenLedger()` 句柄（`add` / `close`），但台账与钩子是**一份**：
 * 一次装配一个 `exit` 监听会把退出时的关闭动作重复 N 次（`close` 幂等，所以只是浪费，但
 * 没有必要）。
 */
const OPEN_LEDGERS = new Map()
let ledgerExitHookInstalled = false
/** 兜底链的可证计数（见 `__ledgerFallbackStats`）。 */
const LEDGER_FALLBACK = { install: 0, called: 0, closed: 0, flushed: false }

/**
 * ★ Task 26 A-3：兜底链的**唯一**执行体 —— `exit` 钩子与 `rt.dispose()` 的台账共用它。
 *
 * 计数（{@link __ledgerFallbackStats}）是给用例用的**可证**出口：进程内测不到 `exit` 钩子
 * （那要真退出），但"钩子调的就是这个函数、它真的被叫过、它关掉了什么"都能在进程内断言。
 * @returns {string[]} 这一次真的被关掉的那些数据根
 */
function flushOpenLedgers() {
  LEDGER_FALLBACK.called += 1
  // 已经清空过一次：再进来什么都不做（`exit` 钩子与 `rt.dispose()` 共用这道闸，谁先到谁清）。
  if (LEDGER_FALLBACK.flushed) return []
  LEDGER_FALLBACK.flushed = true
  const closed = []
  for (const root of [...OPEN_LEDGERS.keys()]) {
    if (closeTrackedLedger(root)) closed.push(root)
  }
  LEDGER_FALLBACK.closed += closed.length
  return closed
}

/**
 * 兜底链的计数（**_只读诊断_**）：`install` = `exit` 钩子装了几次（整进程应当是 1），
 * `called` = 兜底执行体真正**接活**几次（每次真关掉一个账本 +1；再进来无账本可关时不涨），
 * `closed` = 一共关掉了几个账本，`flushed` = `exit` 路径是否已经清空过一次（之后新开的账本
 * 会把闸门重新上膛）。`called` 与 `closed` 总是同幅增长 —— 它们证明的是"链路真的跑了"，
 * 不是"函数被碰了一下"。
 *
 *
 * `install: 0` 表示"还没装配过插件"——那时谈"钩子没跑"没有意义（e2e 的 t06 用它区分
 * "退出钩子还没来得及关"与"钩子根本没装"）。
 * @returns {{ install: number, called: number, closed: number }}
 */
export function __ledgerFallbackStats() {
  return { ...LEDGER_FALLBACK }
}

/** 关掉一个数据根上还开着的账本（幂等：关过就摘掉，再调回 `false`）。 */
function closeTrackedLedger(root) {
  const db = OPEN_LEDGERS.get(root)
  if (db === undefined) return false
  OPEN_LEDGERS.delete(root)
  try {
    if (typeof db.close === 'function') db.close()
  } catch {
    // 关不上不影响退出；下一次 `openDb` 会重新开。
  }
  return true
}

/**
 * `apply` 用的那本台账。
 *
 * 为什么不能只靠 disposer：真宿主上 `host.dispose()` 不一定跑 `ctx.effect` 的回调（探针实测），
 * 而一个还开着的 `DatabaseSync` 在 Windows 上让它的目录删不掉。`exit` 钩子里 `close()` 是
 * **同步**的，能跑完 —— 这条路径与宿主是否调了 disposer 无关。
 */
function trackOpenLedger() {
  if (!ledgerExitHookInstalled) {
    ledgerExitHookInstalled = true
    LEDGER_FALLBACK.install += 1
    process.on('exit', flushOpenLedgers)
  }
  return {
    add(root, db) {
      if (db !== null && typeof db === 'object') OPEN_LEDGERS.set(root, db)
      // 又开了一个：这道闸重新上膛（否则"清过一次"之后的挂载点就再也关不掉了）。
      LEDGER_FALLBACK.flushed = false
    },
    close(root) {
      return closeTrackedLedger(root)
    },
    size: () => OPEN_LEDGERS.size,
  }
}

/**
 * 当前还开着的账本数据根（**_只读诊断_**，与 `scheduler.__stats()` 同一个性质）。
 *
 * 用例用它断言"插件卸载之后关干净了"—— 没有这条出口，"关没关"就只能靠删目录成功与否
 * **间接**猜。业务代码**不要**用它做分支。
 * @returns {string[]}
 */
export function __openLedgers() {
  return [...OPEN_LEDGERS.keys()]
}

/**
 * 把宿主的 `agents` 服务包成一个**接口形状**的对象（隐式契约：`create` + `get`，都绑好 `this`）。
 *
 * ## 为什么需要它（Task 25 实测，D2）
 *
 * `materialize` 判"宿主服务在不在"用的是 `typeof rt?.agents?.create !== 'function'`；
 * `presence.activityDetailOf` 用的是 `agents.get` 再 `get.call(agents, id)`。两者读的都是
 * **方法**，不是服务对象本身。把 `ctx.get('agents')` 直接交出去时：
 *
 * - 若宿主把 `create` 定义在原型上、并且内部用了 `this`，读得到 `typeof === 'function'`，
 *   但调用时 `this` 是 `undefined`（`rt.agents.create(...)` 的 `this` 是那个**包装对象**，
 *   不是注册表）→ 真机上就是一次 `Cannot read properties of undefined`；
 * - 若读不到（某些构建把它做成实例自有属性、或换成 getter），`materialize` 直接回 `no-host`。
 *
 * 两种症状在 Task 25 的真机上都表现为"每次派活都在物化处失败"。所以这里**显式**按调用方
 * 实际用到的成员裁剪，并 `bind` 回注册表 —— 交出去的对象的 `this` 是正确的。
 *
 * ## 为什么现取、不缓存
 *
 * `agents` 是 `Service`：配置变更 / 插件重装会走 `INACTIVE → UNLOADING → LOADING → ACTIVE`，
 * 那个窗口里 `ctx.get('agents')` 是 `undefined`。把包装对象缓存下来会把"暂时没有"变成
 * "永远没有"。每次读 `rt.agents` 新建一个**薄**对象（三个属性）的代价可以忽略。
 *
 * 返回的 `get` 在注册表没有这个方法时**不**出现（`undefined`），`materialize` 与本插件都按
 * "没有活体证据"处理（`presence` 归成 `no-registry`）—— 不伪造一个恒回 `undefined` 的 `get`，
 * 那会让"问不到"看起来像"不在"。
 *
 * @param {{ create?: Function, get?: Function }} registry 宿主 `agents` 服务
 * @returns {{ create: Function, get?: Function }}
 */
function hostAgentsView(registry) {
  const view = {}
  if (typeof registry?.create === 'function') view.create = registry.create.bind(registry)
  if (typeof registry?.get === 'function') view.get = registry.get.bind(registry)
  // resume：把名册里那条已有会话的持久化日志恢复成活体（`materialize` 的重启接续要靠它）。
  if (typeof registry?.resume === 'function') view.resume = registry.resume.bind(registry)
  // 保留一个可追溯的引用：诊断/测试可以问"这是哪把注册表的包装"，而不用去猜。
  Object.defineProperty(view, 'registry', { value: registry, enumerable: false })
  return view
}

/**
 * 用一份**名册**刷新 Lead 会话镜像（`rt.leadSessions`：`sessionId → teamId`）。
 *
 * 执行层守卫（`tools.guard`）是宿主**同步**调的，只能读内存里这份 Map；而"谁是 Lead"
 * 的权威是名册。任何一次名册写入（认领 / 解绑 / 物化 / 手工改）之后都必须同步它，
 * 否则守卫会把真正的 Lead 判成"不是 Lead"——真机症状是 Lead 回答"我这边看不到任何成员"。
 *
 * 幂等：先把这支团队的旧条目删掉，再写新的。名册里 Lead 没有 `sessionId` 时只删不写。
 *
 * @param {object} rt
 * @param {object} team
 * @returns {void}
 */
function syncLeadMirrorFromTeam(rt, team) {
  if (team === null || typeof team !== 'object') return
  const teamId = typeof team.id === 'string' ? team.id : ''
  if (teamId === '') return
  if (!(rt.leadSessions instanceof Map)) rt.leadSessions = new Map()
  const mirror = rt.leadSessions
  for (const [sessionId, owner] of mirror) if (owner === teamId) mirror.delete(sessionId)
  const lead = team.agents !== null && typeof team.agents === 'object' ? team.agents[team.leadId] : undefined
  const sessionId = lead !== null && typeof lead === 'object' ? lead.sessionId : null
  if (typeof sessionId === 'string' && sessionId !== '') mirror.set(sessionId, teamId)
}

/**
 * 定时重试的间隔：默认 {@link WRITE_RETRY_MS}，夹在 [1s, 1h]。
 * @param {unknown} value - `config.writeRetryMs`
 * @returns {number}
 */
function clampInterval(value) {
  const number = Number(value)
  if (!Number.isFinite(number) || number <= 0) return WRITE_RETRY_MS
  return Math.min(MAX_WRITE_RETRY_MS, Math.max(MIN_WRITE_RETRY_MS, Math.trunc(number)))
}

/**
 * 等 `predicate()` 成立，最多 `ms` 毫秒（每 5 ms 看一次；5 ms 是想让"几十毫秒级的链"在一个
 * 回合里就等到，而不是被一个 20 ms 的轮询拖长）。**不是** sleep 固定时长。
 * @param {() => boolean} predicate
 * @param {number} ms
 * @returns {Promise<void>}
 */
async function settle(predicate, ms) {
  for (let waited = 0; ; waited += 5) {
    if (predicate()) return
    if (waited >= ms) return
    await new Promise((resolve) => setTimeout(resolve, Math.min(5, ms - waited)))
  }
}

/**
 * 装配期自检（Task 14 §8-7）：拿**真实**的团队 id 与成员 id 试 `keysDoNotCollide`。
 *
 * 为什么不能用固定的 `'t_00000000'` / `'a_00000000'` 去试：`keysDoNotCollide` 是纯函数，
 * 对这样一对输入永远答 `true`（`memberQueueKey` 与 `teamLockKey` 的构造里团队锁带 `team:`
 * 前缀、通道带 `member:q:` 前缀），于是"自检"变成了"什么都没检"。
 *
 * 现在：从数据目录里取第一个能读的团队、取它的第一个成员；拿这两个真实的 id 去试
 * （root 也用真实的）。撞了才 `warn`。没有团队、或团队读不出来，就**明说"跳过"**（不算通过）。
 * 不给宿主装载路径加一次读盘负担：它读的是 `rt.teams()`（本来就要读目录），且失败只影响
 * 一行日志。
 *
 * @param {object} rt
 * @param {(root: string, teamId: string, agentId: string) => boolean} collide
 * @param {(message: string) => void} warn
 */
/**
 * 一轮对名册里的「闲置任务会话释放」（P2 / Q1、R4）。
 *
 * ## 为什么是「扫一遍全部团队」，而不是挂在某个事件上
 *
 * 因为"闲置"本身不产生事件 —— 没人发消息的那个时刻，任何东西都不会响。所以它只能是一个
 * **低频扫描**（10 分钟一次，见装配处）。这与规格 §7.1「没有定时器」并不冲突：那一条说的是
 * **派单调度**（不轮询就能派）；而"一个会话要不要收"本来就没有事件可依。这里只读名册与
 * 任务目录，不触发任何派单。
 *
 * 三道闸都在判据里（`lib/idle-sessions.js`）：只收任务会话、只收没有开放 work 的、
 * 只收超过阈值的。这里只负责"把结论落地"。
 *
 * @returns {Promise<{ released: string[], failed: Array<object>, detail: string }>}
 */
/**
 * 停滞任务扫描的周期（默认 5 分钟）。
 *
 * 比判定阈值（`STALL_THRESHOLD_MS` = 10 分钟）短一半：最坏情况是"卡了 10 分钟 + 最多
 * 5 分钟才被发现"，而不是"卡了 10 分钟 + 一个整周期"。扫描本身只读（名册 + 账本），
 * 不建会话、不投递，代价远小于一次派单。
 */
const STALL_SWEEP_MS = 5 * 60 * 1000
/**
 * 判普通对象（模块作用域的扫描函数要用它；`apply` 里另有一份同名局部实现）。
 *
 * 为什么模块作用域还要一份：`sweepStalledTasks` / `sweepIdleSessions` 定义在 `apply`
 * **外面**，看不到 `apply` 里的任何东西 —— 包括这个小工具。同名两份看起来冗余，但
 * 共用一份就得把 `apply` 的局部实现挪到模块作用域，那会牵动几十个调用点的可见性。
 */
const isRecordAtModule = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)

/**
 * 扫一遍所有团队，把**停滞**的开放任务收掉（`turn-failure.js` 的 `stallOf`）。
 *
 * ## 为什么必须是"扫描"，不能靠事件
 *
 * 这一档防的正是"**永远不会有事件**"：真机现场（2026-12-07）一条任务的信
 * `deliveredAt` / `ackedAt` 都有，`work.status = running`，而会话日志只有一行 `session` 头
 * —— 那一轮从来没开跑，连 `turn/end` 都没有。没有事件，就没有任何回调会被触发。
 *
 * ## 参数显式传进来（不是一个风格选择）
 *
 * 这个函数**定义在模块作用域**，而 `rt` / `config` / `log` 都在 `apply` 的闭包里。
 * 直接引用它们会得到 `ReferenceError`，而调用点有 `.catch(() => undefined)` 兜着 ——
 * 那会让"扫描从来没跑过"这件事**完全静默**。
 *
 * 旁边那个 `sweepIdleSessions` 正是这么坏的：它同样定义在模块作用域、同样直接引用
 * `rt` / `config` / `log`，于是它自写出来起每一次调用都在抛 `ReferenceError`，被同一个
 * `catch` 吞掉（`sessions.swept` 那行日志从来没出现过）。所以这里的每个依赖都**显式**
 * 当参数传，不依赖闭包。
 *
 * @param {object} input
 * @param {object} input.rt
 * @param {object} input.config
 * @param {{ log: Function }} input.log
 * @param {Function} input.warn
 * @returns {Promise<{ failed: string[], detail: string }>}
 */
async function sweepStalledTasks({ rt, config, log, warn }) {
  const failed = []
  if (typeof rt.readTeam !== 'function' || typeof rt.listTeams !== 'function') {
    return { failed, detail: '读不到名册接口，跳过' }
  }
  let teams = []
  try {
    teams = (await rt.listTeams()).teams
  } catch (error) {
    return { failed, detail: `读团队列表失败：${String(error?.message ?? error)}` }
  }
  let db = null
  try {
    db = typeof rt.db === 'function' ? await rt.db() : rt.db
  } catch {
    db = null
  }
  if (db === null) return { failed, detail: '账本不可用，跳过' }
  const thresholdMs = Number.isFinite(config.stallMs) && config.stallMs > 0
    ? config.stallMs
    : STALL_THRESHOLD_MS
  const now = Date.now()

  for (const summary of Array.isArray(teams) ? teams : []) {
    const teamId = isRecordAtModule(summary) && typeof summary.id === 'string' ? summary.id : ''
    if (teamId === '') continue
    let team
    try {
      team = await rt.readTeam(teamId)
    } catch {
      continue
    }
    // 停掉的团队不扫：它的活不会自己跑完，但用户可能正在看那些会话（与闲置会话释放同判据）。
    if (team?.halted === true || team?.phase === 'halted') continue
    // 按成员归类要收的任务：`failStalledTasks` 一次处理一个成员（它要回算那个成员的状态）。
    const byAgent = new Map()
    for (const task of Object.values(isRecordAtModule(team?.tasks) ? team.tasks : {})) {
      if (!isRecordAtModule(task) || typeof task.assignee !== 'string' || task.assignee === '') continue
      const workId = isRecordAtModule(task.outgoing) && typeof task.outgoing.workId === 'string' ? task.outgoing.workId : null
      if (workId === null) continue
      let inbox = null
      try {
        const rows = typeof db.__inboxRows === 'function' ? db.__inboxRows(workId) : []
        // 取**最年轻**那封：多条信时以最后一条的投递/确认时刻为准。
        inbox = Array.isArray(rows) && rows.length > 0
          ? rows.slice().sort((left, right) => (left.id ?? 0) - (right.id ?? 0)).at(-1)
          : null
      } catch {
        inbox = null
      }
      const verdict = stallOf({ task, inbox, now, thresholdMs })
      if (verdict.stalled !== true) continue
      const bucket = byAgent.get(task.assignee) ?? { tasks: [], idleMs: 0 }
      bucket.tasks.push(task)
      bucket.idleMs = Math.max(bucket.idleMs, Number.isFinite(verdict.idleMs) ? verdict.idleMs : 0)
      byAgent.set(task.assignee, bucket)
    }
    for (const [agentId, bucket] of byAgent) {
      const outcome = await failStalledTasks(rt, { teamId, agentId, tasks: bucket.tasks, idleMs: bucket.idleMs })
      if (outcome.failed.length === 0) {
        if (outcome.skipped !== null) {
          warn(`收停滞任务失败（${teamId}/${agentId}）：${outcome.skipped}`)
        }
        continue
      }
      failed.push(...outcome.failed)
      log.log('error', 'turn.stalled', {
        team: teamId,
        agent: agentId,
        tasks: outcome.failed,
        idleMs: bucket.idleMs,
        thresholdMs,
      })
    }
  }
  const detail = failed.length === 0 ? '' : `收掉 ${failed.length} 条停滞的任务`
  return { failed, detail }
}

/**
 * 岗位心跳的扫描间隔（2026-12-11）。
 *
 * ## 为什么是 1 分钟而不是 5 分钟
 *
 * 这个数字不是"多久巡检一次"，而是"**多久检查一遍谁该巡检了**"。
 * 真正的节拍在成员的 `duty.everyMs` 上（默认 5 分钟），这个只是扫描周期。
 *
 * 扫描本身极便宜：读一次名册（可能命中缓存）+ 比一下时间，不派活就不烧 token。
 * 压到 1 分钟是为了让"刚改的 duty.everyMs"在一分钟内生效，而不是等一整拍。
 */
const DUTY_TICK_MS = 60 * 1000

/**
 * 走一拍岗位心跳。
 *
 * ## 它做的事，按顺序
 *
 * 1. 列出所有团队（`rt.db` 里有没有团队这件事由 `snapshot` 那套决定，这里直接读目录）。
 * 2. 每个团队读名册 → `dueMembers` 挑出到期的成员。
 * 3. 对每个成员投一条 `dutyMessage`（走调度器的 `dispatchTo` 语义：**进 work、走 followup**）。
 * 4. 记下 `lastBeat`。
 *
 * ## 为什么走 `dispatchTo` 而不是直接 `agent.followup`
 *
 * 直接 followup 会绕开调度器的**并发上限**与**串行队列**：一个成员上限 4，心跳在
 * 已经有 4 条活时再插一条，就变成 5 条并行 —— 那正是设计 §4.4 要防的。
 * 走 `dispatchTo` 则与用户派活同一条路，上限、排队、令牌、审计都自动一致。
 *
 * 代价：`dispatchTo` 找的是"名下有可派任务"的成员，而心跳**不是任务**。
 * 所以这里不为心跳建任务卡（那会让面板上多出一堆"巡检"任务），而是直接用
 * `followup` 投递、并**自己**守住"该成员当前没有在跑"这道闸（`shouldWake` 的
 * `status === 'idle'` 已经在做了）。
 *
 * @param {object} input
 * @returns {Promise<{ beat: Array<{ teamId: string, agentId: string }>, skipped: number }>}
 */
async function beatDuties({ rt, config, log, lastBeat, readOnly, now = Date.now }) {
  const beat = []
  let skipped = 0
  let teams = []
  try {
    teams = await listTeamIds(rt)
  } catch (error) {
    log.log('warn', 'duty.list-teams-failed', { reason: String(error?.message ?? error) })
    return { beat, skipped }
  }

  for (const entry of teams) {
    const teamId = typeof entry === 'string' ? entry : entry?.id
    if (typeof teamId !== 'string' || teamId === '') continue
    let team
    try {
      team = await readTeamOf(rt, teamId)
    } catch (error) {
      // ★ 以前这里是 `catch { continue }` —— 静默跳过。真机上出现过"心跳一拍都没跑、
      //   日志里连 duty.skipped 都没有"，而原因恰恰被这一句吃掉了（读名册抛错）。
      //   一条低频定时器的错误必须留下痕迹，否则排查只能靠改代码加日志。
      log.log('warn', 'duty.read-team-failed', { team: teamId, reason: String(error?.message ?? error) })
      continue
    }
    if (team === null) continue
    if (team?.halted === true || team?.phase === 'halted') continue
    const due = dueMembers({
      team,
      now: now(),
      lastBeat,
      readOnly: readOnly === true,
    })
    if (due.length === 0) continue

    for (const item of due) {
      const text = dutyMessage(item.duty, { teamName: team.name })
      try {
        let delivered = await deliverDuty(rt, { teamId, agentId: item.agentId, text, team })
        // ★ 会话不在了就重开一次再投。
        //
        //   名册里的 `sessionId` 是**持久**记录，而宿主重启后会话表是空的 —— 于是
        //   名册指着一个"活着的时候真的存在、现在不在"的会话，`agents.get()` 恒 undefined。
        //   真机症状：每拍一条 `duty.skipped: no-live-agent`，岗位静默停摆。
        //
        //   重新物化会复用同一条会话（`materialize` 的既有行为：sessionId 有效就沿用），
        //   只有真没了才会新建并把新 id 写回名册 —— 这正是"起来后自己接上"要的。
        //   每拍最多重试一次：连续两拍都失败说明是别的原因，不该在这里转圈。
        if (delivered.ok !== true && delivered.reason === 'no-live-agent') {
          const rematerialize = typeof rt.__materialize === 'function' ? rt.__materialize : materialize
          try {
            const fresh = await rematerialize(rt, teamId, item.agentId)
            if (fresh?.ok === true) {
              log.log('info', 'duty.rematerialized', { team: teamId, agent: item.agentId, session: String(fresh.sessionId ?? '') })
              // ★ 重新物化出来的是一条**新会话**（旧会话没了才走到这里）：它既没进
              //   「智能团队」工作区（`attachSession` 只在启动 / 建团队时跑过），也没有
              //   会话标题。不补这一步，这条会话就永远停在侧栏的「未分组」里、名字是
              //   「未命名」——真机复现（2026-12-17）：名册上一个会话在「智能团队」、
              //   前一个会话在「未分组」。补挂 + 命名都 best-effort，失败不影响投递。
              const label = typeof item.name === 'string' && item.name !== '' ? item.name : ''
              const landed = await registerTeamWorkspace(rt, teamId, undefined, { sessionId: String(fresh.sessionId ?? ''), name: label })
              log.log('info', 'duty.reattached', { team: teamId, agent: item.agentId, session: String(fresh.sessionId ?? ''), attached: landed.attached })
              delivered = await deliverDuty(rt, { teamId, agentId: item.agentId, text, team: null })
            }
          } catch (error) {
            log.log('warn', 'duty.rematerialize-failed', {
              team: teamId,
              agent: item.agentId,
              reason: String(error?.message ?? error),
            })
          }
        }
        if (delivered.ok !== true) {
          skipped += 1
          log.log('info', 'duty.skipped', {
            team: teamId,
            agent: item.agentId,
            reason: String(delivered.reason ?? 'unknown'),
          })
          // ★ 投递失败**不更新** lastBeat：下一拍还要再试（否则一个临时失败
          //   会让这个岗位静默停摆整整一个 everyMs 周期）。
          continue
        }
        lastBeat.set(item.agentId, now())
        beat.push({ teamId, agentId: item.agentId })
        log.log('info', 'duty.beat', { team: teamId, agent: item.agentId, name: item.name })
      } catch (error) {
        skipped += 1
        log.log('warn', 'duty.deliver-failed', { team: teamId, agent: item.agentId, reason: String(error?.message ?? error) })
      }
    }
  }

  return { beat, skipped }
}

/**
 * 把一条岗位心跳投给某个成员。
 *
 * 走宿主的 `agent.followup`（与 `delivery.js` 同一条车道），因为它要的是
 * "**这一轮之外**再来一轮"，而不是插进当前这一步。
 *
 * ## ★ 注册表的键是 **sessionId**，不是 agentId
 *
 * 2026-12-11 的真 bug：第一版写的是 `registry.get(agentId)`，而宿主注册表按**会话 id**
 * 索引 —— 全仓其它五处（`scheduler.js:1114`、`group.js:1121`、`idle-release.js:175`、
 * `snapshot.js`）传的都是 `sessionId`。于是每一拍都稳定得到 `no-live-agent`，
 * 岗位心跳一次都没有真正投递成功过，而日志上只是"跳过"，看不出是键写错了。
 *
 * 所以这里分两步：名册给出 `agent.sessionId`，注册表用它取 handle。
 *
 * @param {object} rt
 * @param {{ teamId: string, agentId: string, text: string, team?: object }} input
 * @returns {Promise<{ ok: boolean, reason?: string }>}
 */
async function deliverDuty(rt, { teamId, agentId, text, team }) {
  // 会话 id 来自名册（`beatDuties` 已经把名册读在手上，这里只在没传时补读一次）。
  let sessionId = typeof team?.agents?.[agentId]?.sessionId === 'string'
    ? team.agents[agentId].sessionId
    : ''
  if (sessionId === '') {
    try {
      const fresh = await readTeamOf(rt, teamId)
      const candidate = fresh?.agents?.[agentId]?.sessionId
      if (typeof candidate === 'string') sessionId = candidate
    } catch {
      sessionId = ''
    }
  }
  if (sessionId === '') return { ok: false, reason: 'no-session' }

  // ⚠️ 用 `rt.agents`（getter 已经 `hostAgentsView` 包好），**不**是 `hostAgentsView(rt)`：
  //   那个函数的形参是"注册表本身"，传 `rt` 会把 `rt.get` 当成注册表的 `get` 绑上去，
  //   于是 `get(sessionId)` 变成 `rt.get(sessionId)`（去问一个叫 s_alice_0001 的服务）→ 恒 undefined。
  const registry = rt?.agents
  let target = null
  if (registry !== null && registry !== undefined && typeof registry.get === 'function') {
    try {
      const handle = registry.get(sessionId)
      if (handle !== null && handle !== undefined) target = handle.agent ?? handle
    } catch {
      target = null
    }
  }
  if (target === null || typeof target.followup !== 'function') {
    return { ok: false, reason: 'no-live-agent' }
  }
  try {
    // ★ 必须带 id 与 source：DSH v4 会话日志要求每条消息有非空 id 与非空 source.kind，
    //   缺一个都会让整条会话在下次加载时报「format v4 message requires a
    //   producer-owned source kind」而无法打开（真机已复现：心跳把成员会话写坏）。
    //   randomUUID 在这里做局部导入，避免改动模块头的导入清单。
    target.followup({
      id: randomUUID(),
      role: 'user',
      content: [{ type: 'text', text }],
      source: { kind: 'agent-team', form: 'notice' },
    })
    return { ok: true }
  } catch (error) {
    return { ok: false, reason: `followup-failed: ${String(error?.message ?? error)}` }
  }
}

/**
 * 列团队 id 的心跳专用包装。
 *
 * ⚠️ `listTeams` 返回的是 `{ teams: [...], skipped: [...] }` **对象**，不是数组。
 * 第一版写成 `Array.isArray(listed) ? listed : []`，于是永远拿到空列表 ——
 * 心跳一拍都没跑过，日志里连 `duty.skipped` 都没有。这种"返回空就静默"的
 * 形状错误，只有按返回值实际打印一次才看得见。
 */
async function listTeamIds(rt) {
  const listed = await listTeams(rt.root)
  const rows = Array.isArray(listed) ? listed : (Array.isArray(listed?.teams) ? listed.teams : [])
  return rows.map((row) => (typeof row === 'string' ? row : row?.id)).filter((id) => typeof id === 'string' && id !== '')
}

/** 读一份名册。**不吞错误** —— 心跳的低频定时器报错必须留痕，否则排查只能靠改代码。 */
async function readTeamOf(rt, teamId) {
  return await readTeam(rt.root, teamId)
}

async function sweepIdleSessions({ rt, config, log }) {
  const released = []
  const failed = []
  if (typeof rt.readTeam !== 'function' || typeof rt.listTeams !== 'function') {
    return { released, failed, detail: '读不到名册接口，跳过' }
  }
  let teams = []
  try {
    teams = (await rt.listTeams()).teams
  } catch (error) {
    return { released, failed, detail: `读团队列表失败：${String(error?.message ?? error)}` }
  }
  for (const summary of Array.isArray(teams) ? teams : []) {
    const teamId = isRecordAtModule(summary) && typeof summary.id === 'string' ? summary.id : ''
    if (teamId === '') continue
    let team
    try {
      team = await rt.readTeam(teamId)
    } catch {
      continue
    }
    // 停掉的团队不扫：它不会再派活，但用户可能正在看那些会话。
    if (team?.halted === true || team?.phase === 'halted') continue
    let candidates = []
    try {
      candidates = await collectIdleCandidates({ rt, teamId, team, root: rt.root })
    } catch (error) {
      failed.push({ teamId, reason: `collect-failed: ${String(error?.message ?? error)}` })
      continue
    }
    const idleMs = Number.isFinite(config.sessionIdleMs) && config.sessionIdleMs > 0
      ? config.sessionIdleMs
      : DEFAULT_IDLE_MS
    const { release } = pickReleasable(candidates, { now: Date.now(), idleMs })
    if (release.length === 0) continue
    const outcome = await releaseIdleSessions({ rt, teamId, sessions: release })
    released.push(...outcome.released)
    for (const item of outcome.failed) failed.push({ teamId, ...item })
  }
  const detail = released.length === 0 && failed.length === 0
    ? ''
    : `释放 ${released.length} 条闲置任务会话${failed.length === 0 ? '' : `，${failed.length} 条没能释放`}`
  if (detail !== '') log.log('info', 'sessions.swept', { released: released.length, failed: failed.length })
  return { released, failed, detail }
}

async function selfCheckKeyCollision(rt, collide, warn) {
  try {
    const teams = await rt.teams()
    const team = teams[0]
    if (team === undefined) return
    const fresh = await rt.readTeam(team.id)
    const member = Object.keys(fresh?.agents ?? {})[0]
    if (typeof member !== 'string') return
    if (collide(rt.root, team.id, member) !== true) {
      warn(
        `调度器的串行通道 key 与团队锁 key 撞了（root=${rt.root}，team=${team.id}，agent=${member}）：` +
          '派单事务会被判成 lock-reentered',
      )
    }
  } catch (error) {
    warn(`通道 key 自检没做成（不影响派单）：${String(error?.message ?? error)}`)
  }
}

/**
 * 叫醒一个成员：**发起，不等待**（Task 14 §8-5）。
 *
 * 单独成一个函数是为了让"不 await"这件事**可测**：`config.kick` 可以是一个返回 Promise
 * 的探针，用例断言"边处理完时探针还没结清"（如果入口 `await` 了它，链会卡在探针上）。
 * 生产不传 `config.kick`，就是调度器自己的 `kickAgent`（它是 fire-and-forget）。
 *
 * @param {object} scheduler
 * @param {string} teamId
 * @param {string} agentId
 * @param {(teamId: string, agentId: string) => unknown} [kick]
 */
function kickWithoutAwait(scheduler, teamId, agentId, kick) {
  if (typeof kick === 'function') {
    kick(teamId, agentId)
    return
  }
  scheduler.kickAgent(teamId, agentId)
}

/**
 * 订阅 `agent/status`，**总是**返回一个可调用的解绑函数（即使只订阅了一半、或 `ctx.on`
 * 抛错）—— 卸载时要无条件能解绑。
 *
 * 两种取消方式都接住：Cordis 的 `ctx.on` 返回 disposer；若宿主返回的是一张"事件名 → 监听
 * 集合"的表（个别版本），那就再问一次 `ctx.off`。两条都试，谁在就用谁。
 *
 * @param {object} ctx
 * @param {(event: object) => void} handler
 * @param {(message: string) => void} warn
 * @returns {() => void}
 */
/**
 * 从 `session/event` 的载荷里取会话 id。
 *
 * 实测形状：`{ surfaceManager: { log: [...] }, header: { id } }`，另外几种可能的兜底
 * （`payload.sessionId` / `payload.agent.id`）也认 —— 宿主换形状时不该整条链路静默失效。
 *
 * @param {unknown} event
 * @returns {string | null}
 */
function sessionIdOfEvent(event) {
  if (event === null || typeof event !== 'object') return null
  for (const candidate of [event.sessionId, event?.id, event?.header?.id, event?.agent?.id, event?.session?.id]) {
    if (typeof candidate === 'string' && candidate !== '') return candidate
  }
  return null
}

/**
 * 订阅 `session/event`，**总是**返回一个可调用的解绑函数（形状与 {@link subscribeStatus} 一致）。
 *
 * @param {object} ctx
 * @param {(event: unknown) => void} handler
 * @param {(message: string) => void} warn
 * @returns {() => void}
 */
function subscribeSessionEvent(ctx, handler, warn) {
  let off = null
  try {
    if (typeof ctx?.on === 'function') {
      const returned = ctx.on('session/event', handler)
      if (typeof returned === 'function') off = returned
    }
  } catch (error) {
    warn(`订阅 session/event 失败（轮次失败不会自动收尾任务）：${String(error?.message ?? error)}`)
  }
  return () => {
    if (off !== null) {
      try {
        off()
      } catch {
        // 已经解绑过了。
      }
      off = null
    }
  }
}

function subscribeStatus(ctx, handler, warn) {
  let off = null
  try {
    if (typeof ctx?.on === 'function') {
      const returned = ctx.on('agent/status', handler)
      if (typeof returned === 'function') off = returned
    }
  } catch (error) {
    warn(`订阅 agent/status 失败（闲置边不会触发补 work）：${String(error?.message ?? error)}`)
  }
  return () => {
    if (off !== null) {
      try {
        off()
      } catch {
        // 已经解绑过了。
      }
      off = null
      return
    }
    try {
      if (typeof ctx?.off === 'function') ctx.off('agent/status', handler)
    } catch {
      // 同上。
    }
  }
}

/**
 * 订阅 `agent/pre-step`：**普通会话里的 `@Agent` 派给团队**（2026-12-08 用户报的真问题）。
 *
 * ## 为什么必须挂在这里
 *
 * 用户在普通会话输入框打 `@Lead 做某事`，`@` 只是宿主的"提及"——它把名字序列化进 prompt
 * 就照常发出去了。插件原先**没有任何**"消息进模型之前"的介入点（三个订阅全是开跑之后的
 * 通知），所以那句话由当前会话的 Agent 自己答完，团队完全没收到。
 *
 * `agent/pre-step` 是唯一能"在消息进入模型之前看一眼、并决定这一步跑不跑"的位置。
 *
 * ## 返回 `reject` 的条件很窄
 *
 * 只有"**确认派给了团队**"才拦这一轮。派活失败一律放行 —— 否则用户打了字、屏幕上一个字
 * 都不出。这个取舍写在 `mention-dispatch.js` 里，这里只负责把两边接起来。
 *
 * @param {object} ctx
 * @param {object} rt
 * @param {(message: string) => void} warn
 * @returns {() => void}
 */
/**
 * 订阅 `agent/pre-step`：**普通会话里的 `@Agent` 派给团队**（2026-12-08 用户报的真问题）。
 *
 * ## ⚠️ `log` 必须当参数传进来（2026-12-09 真机踩到的坑）
 *
 * 这个函数定义在**模块级**，而 `log`（`createLog` 的产物）是 `apply` 的局部变量。
 * 直接写 `log.log(...)` 会抛 `ReferenceError: log is not defined` —— 而它被自己的
 * `try/catch` 吞掉，于是**整条诊断链路静默失效**：注册成功、派活正常，但日志里什么都没有。
 *
 * 这正是这次排查绕远路的直接原因：我加了诊断日志，却因为作用域错了而看不到它。
 * 同样的坑在 `sweepIdleSessions` 上踩过一次（那次是 `rt`）。
 *
 * @param {object} ctx
 * @param {object} rt
 * @param {(message: string) => void} warn - 宿主控制台告警。
 * @param {object} log - **`apply` 里的那个 logger**，必须显式传入（见上）。
 * @returns {() => void}
 */
function subscribePreStep(ctx, rt, warn, log) {
  let off = null
  /**
   * 诊断出口：**写进插件自己的日志**（`agent-team.log`），不是 `warn`。
   *
   * 为什么专门开一个：`warn` 走 `ctx.logger.warn` → 宿主控制台日志，而排障时我们看的是
   * `~/.dsh/agent-team/logs/agent-team.log`。之前"订阅失败"这条信息落在了另一个文件里，
   * 于是表现成"插件什么都没说" —— 那正是这次排查绕远路的原因之一。
   */
  const note = (message) => {
    try {
      log.log('info', 'mention.diag', { message })
    } catch {
      // 日志失败不影响订阅。
    }
    try {
      warn(message)
    } catch {
      // 告警通道失败也不影响。
    }
  }
  /**
   * 这条会话是不是团队自己的（成员会话）。
   *
   * 成员会话的 id 是**我们起的名字**（`agent-team-task-*`），所以按前缀判就够了 ——
   * 不需要读盘查名册（那会把这个热路径变成每轮一次 IO）。
   */
  const teamOfSession = (sessionId) => (String(sessionId ?? '').startsWith('agent-team-') ? 'team' : null)
  /**
   * 挑一个默认团队（`@` 派活的目标）。
   *
   * ## 为什么"第一个"就够了
   *
   * 用户在日常会话里 `@架构师`，心里只有一个团队 —— 面板里当前那个。多团队并存时
   * 也没有第二个人能替用户决定"这句话该给哪一支"，所以取**第一支能干活**的团队，
   * 与面板侧 `pickTeam()` 的既有口径一致。
   *
   * ## 为什么必须异步
   *
   * 团队目录要读盘（`rt.listTeams()`），而 `agent/pre-step` 的 handler 是异步的 ——
   * 直接把 `await` 放在 handler 里即可。**绝不能**在这里退回同步读：先前那版正是把
   * 一个不存在的东西（`pickTeam`）当成同步函数直接调用，`ReferenceError` 被外层 `catch`
   * 兜成"放行给当前会话"，于是 `@` 永远只在自己会话里说一句、从不派活 ——
   * 而日志里那句话看起来像是"设计如此"。
   *
   * @returns {Promise<string>} 团队 id；一支能干的都没有时回空串。
   */
  const pickTeamId = async () => {
    try {
      const listed = await rt.listTeams()
      const teams = Array.isArray(listed?.teams) ? listed.teams : []
      // 停摆的团队不接活：`halted` 的先跳过，否则派进去也没人跑。
      const usable = teams.find((team) => String(team?.id ?? '') !== '' && team?.halted !== true)
      return String(usable?.id ?? '')
    } catch {
      // 读不出来就当没有团队：handler 会走"没有团队"的放行分支，不会白拦这一轮。
      return ''
    }
  }
  /** 派活函数：必须拿"用户凭据"，与面板群输入框完全等价。 */
  const say = async (teamId, text, options) => {
    /**
     * 通道**只造一次**（`group.js` 的契约：每一把通道都是一个"能冒充用户"的持有者）。
     *
     * 面板那一侧是 `web-routes.js` 的 `channelOf(rt)` 缓存的；这里不能用它（模块私有），
     * 所以在 `rt` 上放一个同样语义的入口 —— 装配时**先**由路由造（`createRoutes` 里那次
     * `channelOf(rt)`），这里拿到的是已经存在的那个；没有路由时（比如纯 CLI 宿主）
     * 才由这里补造一把。
     */
    if (typeof rt.groupChannel !== 'function') return { ok: false, reason: 'no-channel' }
    const channel = rt.groupChannel()
    if (channel === null) return { ok: false, reason: 'no-channel' }
    return channel.say(teamId, text, options)
  }
  const handler = async (payload, next) => {
    /**
     * ★ 无条件写一条"钩子被调到了"。
     *
     * 排查 `@` 不派活时最要紧的问题是"这个监听器到底有没有被调用" —— 而之前的日志只在
     * **判定之后**写，于是"没调到"和"调到了但跳过了"在日志里长得一样。这条不设条件，
     * 是区分那两种情况的唯一手段。
     *
     * 用 `info` 而不是 `debug`：默认 `logLevel` 是 `info`，`debug` 会被直接丢掉（等于没写）。
     */
    try {
      log.log('info', 'mention.pre-step', {
        messages: Array.isArray(payload?.messages) ? payload.messages.length : 0,
        turn: payload?.turn ?? null,
        step: payload?.step ?? null,
      })
    } catch {
      // 日志失败不影响派活。
    }
    try {
      /**
       * 传**函数**而不是预算好的值。
       *
       * `agent/pre-step` 是每个 step 都跑的热路径（一轮里可能十几次），而挑团队要读盘。
       * 派活模块只在真的命中 `@` 时才调它 —— 所以"随手说一句话"不再触发目录扫描。
       *
       * 早先这里写的是 `pickTeam()`，一个从未存在过的标识符：它抛 `ReferenceError`
       * 后被下面的 `catch` 兜成"放行给当前会话"，于是 `@` 一直不派活，
       * 而日志看起来完全正常。
       */
      const outcome = await dispatchMentionedInStep({
        rt,
        payload,
        say,
        teamOfSession,
        teamId: pickTeamId,
        /**
         * 派活路径的诊断日志。
         *
         * 事件名按内容分：真派出去是 `mention.dispatched`，其余（跳过 / 拒绝 / 抛错）
         * 一律 `mention.skipped` —— 混用一个事件名会让"到底有没有派出去"无法从日志回答，
         * 而这正是本次要排查的问题。
         */
        log: (message) => {
          try {
            log.log('info', String(message).includes('@ 派活：') ? 'mention.dispatched' : 'mention.skipped', { message })
          } catch {
            // 日志失败不影响派活。
          }
        },
      })
      /**
       * ★ 只有"真的派出去了"才 `reject`（= 这一轮不跑）。
       *
       * 其余所有情况都 `next()`：让当前会话照常回答。这是"宁可多答一次，不可什么都不说"
       * —— 用户打了一句话，屏幕上至少要有个回应。
       */
      if (outcome.handled === true) return { kind: 'reject', reason: 'agent-team-mention' }
    } catch (error) {
      note(`@ 派活的前置钩子出错（放行给当前会话）：${String(error?.message ?? error)}`)
    }
    // 没有 `next` 时就是宿主默认行为（直接跑）。
    return typeof next === 'function' ? next() : undefined
  }
  try {
    if (typeof ctx?.on === 'function') {
      /**
       * ★ `{ global: true }` 是这条订阅**必须**的（2026-12-09 真机排查）。
       *
       * ## 为什么普通 `ctx.on` 收不到
       *
       * 宿主的派发（`@deepseek-ai/cordis` 的 `_resolve`）会按 `thisArg` 的 scope filter
       * 过滤监听器：
       *
       * ```js
       * hook.global || !filter || filter.call(thisArg, hook.ctx)
       * ```
       *
       * 而 `agent/pre-step` 的 `thisArg` 是 `Scoped<Agent>`、payload 里带具体的 `agent`。
       * **不带 `global` 的监听器会被这个 filter 筛掉** —— 现象就是"注册成功、日志里一条
       * 都没有"，而这与"根本没注册"在外部表现完全一样（本次排查卡在这里很久）。
       *
       * `global: true` 让这个 hook 不参与 scope 过滤，任何 Agent 的 pre-step 都会调到它。
       *
       * ## 安全性
       *
       * 放开 scope 不意味着会乱派：`dispatchMentionedInStep` 里自己判了
       * 「不是用户亲手发的 → 不派」「团队自己的会话 → 不派」，那是业务判据，
       * 与 scope 无关。
       */
      const returned = ctx.on('agent/pre-step', handler, { global: true })
      if (typeof returned === 'function') off = returned
      /**
       * 无条件记一条"注册走了哪条路"。
       *
       * 三种结果对应三种完全不同的后续动作，而它们在外部**都表现为"日志里没有 mention"**：
       *
       * | 这条日志 | 含义 | 下一步 |
       * |---|---|---|
       * | `registered` + `hasDisposer: true` | 注册成功 | 若仍无 `mention.pre-step`，是 scope/派发问题 |
       * | `registered` + `hasDisposer: false` | `ctx.on` 没回解绑函数 | 注册可能无效 |
       * | 完全没有这条 | 代码没执行到这里 | 查 effect 有没有抛 |
       */
      note(`agent/pre-step 已订阅（global=true, hasDisposer=${typeof returned === 'function'}）`)
    } else {
      note('ctx.on 不可用，@ 派活无法注册（普通会话里的 @ 不会派给团队）')
    }
  } catch (error) {
    note(`订阅 agent/pre-step 失败（普通会话里的 @ 不会派给团队）：${String(error?.message ?? error)}`)
  }
  return () => {
    if (off !== null) {
      try {
        off()
      } catch {
        // 已经解绑了。
      }
      off = null
    }
  }
}

/**
 * 订阅 `system-prompt/assemble`，**总是**返回一个可调用的解绑函数。
 *
 * 与 {@link subscribeStatus} 同一套"两种取消方式都接住"的做法：Cordis 的 `ctx.on` 返回
 * disposer；个别宿主版本要在 `ctx.off` 上再问一次。
 *
 * 订阅失败只是"兜底那条路没有"，主路径（`team_lead` 当场注册）不受影响 —— 所以 `warn`
 * 一行就够，不拒载。
 *
 * @param {object} ctx
 * @param {Function} handler `(assembly, context, next) => Promise<assembly>`
 * @param {(message: string) => void} warn
 * @returns {() => void}
 */
function subscribeAssemble(ctx, handler, warn) {
  let off = null
  try {
    if (typeof ctx?.on === 'function') {
      const returned = ctx.on('system-prompt/assemble', handler)
      if (typeof returned === 'function') off = returned
    }
  } catch (error) {
    warn(`订阅 system-prompt/assemble 失败（认领过的会话要靠 team_lead 当场装工具）：${String(error?.message ?? error)}`)
  }
  return () => {
    if (off !== null) {
      try {
        off()
      } catch {
        // 已经解绑过了。
      }
      off = null
      return
    }
    try {
      if (typeof ctx?.off === 'function') ctx.off('system-prompt/assemble', handler)
    } catch {
      // 同上。
    }
  }
}

/**
 * 打开账本；失败**不拒载**，回 `null` 并说明后果（模块注释 §1）。
 *
 * 账本是 `rt.db()` 的唯一来源（Task 16 F.5：快照**不会**自己开库，装配层不给就等于
 * `unread` 恒为 `null`）。打不开的典型原因：`node:sqlite` 在这个构建上没有、数据目录
 * 不可写。两种情况下派活都会一律 `ledger-unavailable`（调度器不派单，但**不崩**），
 * 面板的未读角标显示"—"，其余读面照常 —— 所以是降级，不是失败。
 *
 * @param {string} root
 * @param {(message: string) => void} warn
 * @returns {Promise<object | null>}
 */
function openLedger(root, warn) {
  const failed = (error) => {
    warn(`账本打不开（派活会一律 ledger-unavailable，面板未读显示"—"）：${String(error?.message ?? error)}`)
    return null
  }
  try {
    return Promise.resolve(openDb(root)).catch(failed)
  } catch (error) {
    // `openDb` 是 async 函数，正常情况下不会同步抛；这里兜的是"它被换成了同步实现"。
    return Promise.resolve(failed(error))
  }
}

/**
 * 团队工作区目录（物化的 `meta.cwd`）。
 *
 * 约定：`<root>/workspaces/<workspaceId>`，而 `workspaceId` 缺省就是**团队 id**
 * （`create-team` / `ensureSeedTeam` 都这么写）。于是"一个团队一个目录"，两支团队不会
 * 共用一个 cwd。
 *
 * ## 为什么目录由**我们**建，而不是指望宿主
 *
 * `workspacePathOf` 的契约是同步取值（`materialize` 直接塞进 `meta.cwd`），写不成目录。
 * 早先的注释写着"目录由宿主的会话创建过程按需建立"——**宿主并不会建它**，于是
 * `agents.create({ meta: { cwd } })` 拿到一个不存在的 cwd，物化在宿主内部失败
 * （`materialize` 里为此专门 mkdir 过，但那只在派单时才跑到）。
 *
 * 用户要的是"会话的历史与产物落在哪看得见"。所以除了 `materialize` 的那次兜底，
 * 装配期与建团队之后也各建一次（幂等）。
 *
 * @param {string} root
 * @param {string} teamId
 * @param {string} [workspaceId]
 * @returns {string}
 */
/**
 * 把团队工作区登记进宿主，并把名册上已有的会话挂到它下面。
 *
 * 为什么要两件事一起做：宿主的 `workspaceRegistry.create(path, title)` 只登记目录；
 * 会话要出现在这个 Workspace 的会话列表里，还得 `entity.attachSession(sessionId)` ——
 * 而 `attachSession` 会用会话头里的 `cwd` 校验（我们的会话头 `meta.cwd` 正是这个目录，
 * 所以能过）。
 *
 * 全程 best-effort：注册表不在（精简装配 / probe 宿主）就返回 `registered:false`，不报错。
 *
 * @param {object} rt
 * @param {string} teamId
 * @param {string} path
 * @returns {Promise<{ registered: boolean, workspaceId: string | null, attached: number }>}
 */
/**
 * 把宿主 Workspace 列表里**本插件留下的重复条目**收掉，只留 `keepPath` 那一个。
 *
 * 用户 2026-12-05：「智能团队工作区越来越多了，只需要一个即可」。
 *
 * 以前每个团队、每次重建都 `registry.create()` 一次，而 `create()` 只要路径没登记过就
 * 新建一条 —— 于是同一个数据根下攒出一排同名「智能团队」。
 *
 * 判据只有两条，都很保守（**只删自己造成的**）：
 *
 * 1. 路径在本插件的 `workspaces/` 目录下面（`<dataRoot>/workspaces/...`）——
 *    用户自己建的、别的插件建的工作区一律不碰；
 * 2. 不是 `keepPath` 那一个。
 *
 * 只删**登记**，不删目录与会话日志（宿主 `delete()` 的契约就是"保留目录与日志"）。
 * 全流程 best-effort：注册表没有 `list` / `delete` 就什么都不做。
 *
 * @param {object} rt
 * @param {string} keepPath 要保留的那一个（本插件的唯一工作区）
 * @returns {Promise<number>} 收掉了多少条
 */
async function pruneDuplicateWorkspaces(rt, keepPath) {
  let registry
  try {
    registry = typeof rt?.get === 'function' ? rt.get('workspaceRegistry') : undefined
  } catch {
    return 0
  }
  if (registry === null || registry === undefined) return 0
  if (typeof registry.list !== 'function' || typeof registry.delete !== 'function') return 0
  let entities = []
  try {
    entities = registry.list() ?? []
  } catch {
    return 0
  }
  const base = workspaceRootOf(keepPath)
  if (base === null) return 0
  // 旧版按团队分目录（`<root>/workspaces/<workspaceId>`），新版只有一个 `<root>/workspace`。
  // 两代目录不在同一个父目录下，所以"重复"的判据要同时认这两种落点。
  // 旧落点**只认** `<root>/workspaces` 这一个目录 —— 不能放宽到整个数据根，
  // 那会把用户自己建在数据根下的工作区一起删掉。
  const legacyBase = join(base, 'workspaces')
  let removed = 0
  for (const entity of entities) {
    const candidate = typeof entity?.path === 'string' ? entity.path : ''
    if (candidate === '' || samePath(candidate, keepPath)) continue
    if (!isUnder(candidate, legacyBase)) continue
    try {
      const id = typeof entity?.id === 'string' ? entity.id : ''
      if (id === '') continue
      if (await registry.delete(id)) removed += 1
    } catch {
      // 删不掉（另一个窗口在写、或者宿主换了形状）：这一条留着，下一轮再试。
    }
  }
  if (removed > 0 && typeof rt.warn === 'function') {
    rt.warn(`agent-team: 收掉了 ${removed} 条重复的「智能团队」工作区登记（目录与会话日志保留）`)
  }
  return removed
}

/** `<root>/workspaces/<x>` → `<root>/workspaces`（保留路径的上一级）。 */
function workspaceRootOf(keepPath) {
  if (typeof keepPath !== 'string' || keepPath === '') return null
  const normalized = keepPath.replace(/\\/gu, '/').replace(/\/+$/u, '')
  const cut = normalized.lastIndexOf('/')
  return cut <= 0 ? null : normalized.slice(0, cut)
}

/** `child` 是否在 `parent` 目录下面（Windows 大小写不敏感）。 */
function isUnder(child, parent) {
  const a = child.replace(/\\/gu, '/').replace(/\/+$/u, '')
  const b = parent.replace(/\\/gu, '/').replace(/\/+$/u, '')
  const left = process.platform === 'win32' ? a.toLowerCase() : a
  const right = process.platform === 'win32' ? b.toLowerCase() : b
  return left === right || left.startsWith(`${right}/`)
}

async function registerTeamWorkspace(rt, teamId, path, extras = null) {
  const none = { registered: false, workspaceId: null, attached: 0 }
  if (typeof teamId !== 'string' || teamId === '' || typeof path !== 'string' || path === '') return none
  let registry
  try {
    registry = typeof rt?.get === 'function' ? rt.get('workspaceRegistry') : undefined
  } catch {
    registry = undefined
  }
  if (registry === null || registry === undefined || typeof registry.create !== 'function') return none

  let title = '智能团队'
  const named = []
  const agentSessions = []
  try {
    const team = await rt.readTeam(teamId)
    if (typeof team?.name === 'string' && team.name.trim() !== '') title = team.name.trim()
    const nameOfAgent = (agentId) => {
      const record = team?.agents?.[agentId]
      return record !== null && typeof record === 'object' && typeof record.name === 'string' ? record.name : ''
    }
    for (const record of Object.values(team?.agents ?? {})) {
      if (record === null || typeof record !== 'object') continue
      if (typeof record.sessionId !== 'string' || record.sessionId === '') continue
      agentSessions.push(record.sessionId)
      // ★ 会话名**不带团队前缀**（用户 2026-12-05：工作区里的会话都属于这支团队，
      //   前缀只是噪音）。成员会话就叫成员名。
      named.push({ sessionId: record.sessionId, name: typeof record.name === 'string' ? record.name : '' })
    }
    // 任务会话也挂进来：名字 = 「Agent · 任务」，同样不带团队前缀。
    for (const task of Object.values(team?.tasks ?? {})) {
      if (task === null || typeof task !== 'object') continue
      if (typeof task.sessionId !== 'string' || task.sessionId === '') continue
      if (task.kind === 'chat') continue
      agentSessions.push(task.sessionId)
      const agentName = nameOfAgent(task.assignee)
      const subject = typeof task.subject === 'string' ? task.subject.replace(/\s+/gu, ' ').trim() : ''
      named.push({
        sessionId: task.sessionId,
        name: agentName === '' ? subject : (subject === '' ? agentName : `${agentName} · ${subject.slice(0, 40)}`),
      })
    }
  } catch {
    agentSessions.length = 0
    named.length = 0
  }
  // 额外会话（例如心跳重新物化后名册已指向的那条新会话）：名册里往往读不到 ——
  // 重新物化发生在读名册**之后**，`reread` 得等下一拍。这里直接把它并进待挂名单。
  if (extras !== null && typeof extras === 'object' && typeof extras.sessionId === 'string' && extras.sessionId !== '') {
    const already = agentSessions.includes(extras.sessionId)
    if (!already) agentSessions.push(extras.sessionId)
    if (typeof extras.name === 'string' && extras.name !== '' && !named.some((row) => row.sessionId === extras.sessionId)) {
      named.push({ sessionId: extras.sessionId, name: extras.name })
    }
    // 重新物化的会话是**刚建出来的活会话**，宿主内存里还没被任何地方报告过 ——
    // 先把标题写上，侧栏才不会一直显示「未命名」。
    if (typeof extras.name === 'string' && extras.name !== '') {
      try {
        const titles = typeof rt?.get === 'function' ? rt.get('sessionTitle') : undefined
        const sessions = typeof rt?.get === 'function' ? rt.get('sessions') : undefined
        const session = typeof sessions?.get === 'function' ? sessions.get(extras.sessionId) : undefined
        if (titles && typeof titles.rename === 'function' && session !== undefined && session !== null) {
          await titles.rename(session, extras.name)
        }
      } catch {
        // 标题只是展示；活会话还没进 sessions 表（重启恢复中）就跳过，下一次登记会补上。
      }
    }
  }

  // ★ 一个目录只登记**一次**。先问注册表"这个路径是不是已经有工作区"，有就复用它。
  //   反复 `create()` 会让宿主列表里出现一整排同名条目（真机实测，用户 2026-12-05）。
  //   `resolveByPath` 只查本进程已加载的实体，所以还需要 `list()` 兜底一次。
  let entity = null
  try {
    if (typeof registry.resolveByPath === 'function') {
      entity = await registry.resolveByPath(path) ?? null
    }
    if ((entity === null || entity === undefined) && typeof registry.list === 'function') {
      entity = (registry.list() ?? []).find((item) => samePath(item?.path, path)) ?? null
    }
  } catch {
    entity = null
  }
  if (entity === null || entity === undefined) {
    try {
      entity = await registry.create(path, title)
    } catch {
      return none
    }
  }
  if (entity === null || entity === undefined) return none
  // 标题与团队名保持一致（不改路径、不新建实体）。
  /**
   * 标题与团队名保持一致；**并且**把已经坏掉的标题修回来。
   *
   * 真机复现（用户 2026-12-05）：工作区列表里有一条标题是 `�ڶ�֧�Ŷ�` —— 那是「第二支团队」
   * 被以 GBK 发过来、再按 UTF-8 存下来的结果。入口已经拦住了新的（`stringField` 拒绝
   * U+FFFD），但**已经写进去的**不会自己好：`pruneDuplicateWorkspaces` 只删重复条目，
   * 不修标题。
   *
   * 判据只有一条：标题里含 U+FFFD，或者当前标题与团队名不一致。
   * - 含 U+FFFD → 一定是坏的，改写；
   * - 不一致 → 用户改过团队名，跟着改（原来就是这个行为）。
   */
  if (typeof entity.setTitle === 'function' && typeof entity.title === 'string' && entity.title !== title) {
    const brokenTitle = entity.title.includes('�')
    void Promise.resolve(entity.setTitle(title)).catch(() => undefined)
    if (brokenTitle && typeof rt.warn === 'function') {
      rt.warn(`agent-team: 工作区标题是编码损坏的（${JSON.stringify(entity.title)}），已改写为「${title}」`)
    }
  }

  let attached = 0
  if (typeof entity.attachSession === 'function') {
    for (const sessionId of agentSessions) {
      try {
        await entity.attachSession(sessionId)
        attached += 1
      } catch {
        // 会话头里没有 cwd / 目录还对不上 / 会话已经被归档：一条挂不上不影响别的。
      }
    }
  }
  // 会话标题：**只写成员名 / 「Agent · 任务」**，不再加「团队 · 」前缀（用户 2026-12-05）。
  // 失败无所谓（会话还没活 / 服务形状不同都跳过）。
  let titles
  try {
    titles = typeof rt?.get === 'function' ? rt.get('sessionTitle') : undefined
  } catch {
    titles = undefined
  }
  if (titles !== null && titles !== undefined && typeof titles.rename === 'function') {
    let sessions
    try {
      sessions = typeof rt?.get === 'function' ? rt.get('sessions') : undefined
    } catch {
      sessions = undefined
    }
    for (const row of named) {
      if (row.name === '') continue
      try {
        const session = typeof sessions?.get === 'function' ? sessions.get(row.sessionId) : undefined
        if (session === undefined || session === null) continue
        await titles.rename(session, row.name)
      } catch {
        // 标题只是展示：会话还没活 / 服务形状不同都跳过。
      }
    }
  }
  // 登记完之后收掉本插件留下的重复条目（用户 2026-12-05：工作区只要一个）。
  // 放在这里而不是调用方：两条入口（启动链、建团队、任务会话）都会经过它。
  await pruneDuplicateWorkspaces(rt, path)
  return { registered: true, workspaceId: typeof entity.id === 'string' ? entity.id : null, attached }
}

/** 两个路径是不是同一个（Windows 大小写不敏感；只做展示级比较，不碰磁盘）。 */
function samePath(left, right) {
  if (typeof left !== 'string' || typeof right !== 'string') return false
  const normalize = (value) => value.replace(/\\/gu, '/').replace(/\/+$/u, '')
  const a = normalize(left)
  const b = normalize(right)
  return process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b
}

/**
 * 本插件**唯一的**工作区目录（用户 2026-12-05：智能团队工作区越来越多，只要一个）。
 *
 * ## 为什么不再按团队分目录
 *
 * 以前是 `<root>/workspaces/<workspaceId>`，每个团队一个目录，并且每建一支团队就往宿主的
 * Workspace 列表里登记一条 —— 于是"智能团队"会随着建团队 / 重建团队一直变多（真机实测：
 * 同一个数据根下攒出好几条同名的「智能团队」）。
 *
 * 用户的心智模型是"智能团队是一个地方"：一个数据根 = 一个工作区。团队成员与任务会话的
 * `cwd` 都落在这里，`registerTeamWorkspace` 也只登记这一个目录。
 *
 * 老数据不用迁移：名册上的 `workspaceId` 仍原样保留（它只是 id），目录换成这一个即可 ——
 * 旧目录里如果有用户文件，仍然在磁盘上，不会被删。
 *
 * @param {string} root 插件数据根（`$DSH_HOME/agent-team`）
 * @returns {string} 绝对路径
 */
function sharedWorkspacePath(root) {
  return join(root, WORKSPACE_DIR)
}

/** 工作区目录名（唯一的那个）。 */
const WORKSPACE_DIR = 'workspace'

/** 把任意 id 变成一个安全的目录名（去掉路径分隔符、冒号、NUL、`..`）。 */
function safeSegment(value) {
  const text = typeof value === 'string' ? value : ''
  const cleaned = text.replace(/[/\\:\0]/gu, '_').replaceAll('..', '_').trim()
  return cleaned === '' || cleaned === '.' ? 'default' : cleaned
}
